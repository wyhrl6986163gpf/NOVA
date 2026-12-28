import { randomBytes, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { basename } from 'node:path'
import QRCode from 'qrcode'
import { DesktopThreads } from './desktop.mjs'

const secret = () => randomBytes(32).toString('base64url')
const requireValue = (ok, msg) => {
  if (!ok) throw new Error(msg)
}
const prompt = (text) => {
  requireValue(
    typeof text === 'string' && text.trim() && text.length <= 12000,
    '指令需为 1 至 12000 字符',
  )
  return [{ type: 'text', text: text.trim(), text_elements: [] }]
}

export class Hub {
  sessions = new Map()
  approvals = new Map()
  version = 1
  instance = randomUUID()
  desktopThreads = new DesktopThreads(this)
  constructor(rpc, models, cwd, writable, link) {
    Object.assign(this, { rpc, models, cwd, writable, link })
    if (!rpc) return
    rpc.on('event', (m) => this.event(m))
    rpc.on('closed', () => {
      this.approvals.clear()
      for (const s of this.sessions.values()) if (s.running) this.finish(s, 'Codex 已退出')
      this.version++
    })
  }
  async pairCode() {
    requireValue(this.link, '没有可用的局域网地址，请在电脑连接 Wi-Fi 后重启')
    const code = secret()
    this.invite = { code, expires: Date.now() + 120000 }
    const qr = await QRCode.toDataURL(JSON.stringify({ ...this.link, code }), { width: 480, margin: 3 })
    return { qr, expires: this.invite.expires, address: this.link.address }
  }
  pair(code) {
    requireValue(
      this.invite && this.invite.expires > Date.now() && code === this.invite.code,
      '二维码已失效，请在电脑重新生成',
    )
    this.invite = null
    this.token = secret()
    this.version++
    return { token: this.token }
  }
  revoke() {
    this.desktopThreads.clear()
    this.token = null
    this.invite = null
    this.version++
  }
  state({ version, instance, selected }, desktop) {
    if (version === this.version && instance === this.instance) return { unchanged: true }
    const sessions = [...this.sessions.values()].reverse().map(({ messages, busy, ...s }) => ({
      ...s,
      busy,
      diff: s.id === selected ? s.diff : undefined,
      messages: s.id === selected ? messages.slice(-60) : undefined,
    }))
    return {
      version: this.version,
      instance: this.instance,
      desktop,
      paired: !!this.token,
      host: hostname(),
      project: basename(this.cwd),
      writable: this.writable,
      online: !this.rpc?.closed,
      agents: this.rpc ? [{ id: 'codex', name: 'Codex', models: this.models }] : [],
      sessions,
      approvals: [...this.approvals.values()],
    }
  }
  finish(s, error) {
    s.running = false
    s.turn = null
    s.activity = error ? '执行失败' : '已结束'
    if (error) s.messages.push({ role: 'error', text: error })
    for (const [id, a] of this.approvals) if (a.session === s.id) this.approvals.delete(id)
    this.version++
  }
  event({ id, method, params: p }) {
    const s = this.sessions.get(p?.threadId)
    if (s?.desktop && id == null) return
    if (id != null) {
      if (
        s &&
        this.writable &&
        (method === 'item/commandExecution/requestApproval' ||
          method === 'item/fileChange/requestApproval')
      ) {
        const detail = [p.command, p.cwd, p.grantRoot, p.networkApprovalContext?.host, p.reason]
          .filter(Boolean)
          .join('\n')
        if (
          detail &&
          !p.grantRoot &&
          (p.command || p.networkApprovalContext?.host) &&
          (!p.kind || p.kind === 'command')
        ) {
          this.approvals.set(id, {
            id,
            session: s.id,
            detail,
            kind: p.command ? '执行命令' : '访问权限',
          })
          this.version++
          return
        }
      }
      if (method.endsWith('/requestApproval')) this.rpc.send({ id, result: { decision: 'decline' } })
      else this.rpc.send({ id, error: { code: -32601, message: 'Unsupported by NOVA' } })
      return
    }
    if (!s) return
    if (method === 'serverRequest/resolved') this.approvals.delete(p.requestId)
    else if (method === 'turn/started') {
      s.running = true
      s.turn = p.turn.id
      s.activity = '正在思考'
    } else if (method === 'turn/completed') {
      if (s.turn && p.turn.id !== s.turn) return
      this.finish(s, p.turn.error?.message || (p.turn.status === 'failed' ? '任务失败' : ''))
      if (p.turn.status === 'interrupted') s.activity = '已停止'
    } else if (
      method === 'item/agentMessage/delta' ||
      (method === 'item/completed' && p.item.type === 'agentMessage')
    ) {
      const key = p.itemId ?? p.item.id
      let msg = s.messages.find((m) => m.key === key)
      if (!msg) {
        msg = { key, role: 'ai', text: '' }
        s.messages.push(msg)
      }
      msg.text = p.item?.text ?? msg.text + p.delta
      s.activity = '正在回复'
    } else if (method === 'item/started') {
      const item = p.item
      s.activity =
        {
          commandExecution: '正在执行命令',
          fileChange: '正在修改文件',
          mcpToolCall: '调用工具',
          webSearch: '正在搜索',
          agentMessage: '正在回复',
        }[item.type] || '正在思考'
      if (item.type === 'commandExecution' || item.type === 'fileChange') {
        s.messages.push({
          role: 'tool',
          text: item.command || item.changes?.map((f) => f.path).join('\n') || s.activity,
        })
      }
    } else if (method === 'turn/diff/updated') s.diff = p.diff.slice(0, 60000)
    else return
    this.version++
  }
  async action(body, desktop = false, background) {
    const { op, id, agent, model, effort, text } = body
    if (op === 'state') {
      if (this.sessions.get(body.selected)?.desktop) await this.desktopThreads.sync(body.selected)
      return this.state(body, desktop)
    }
    if (op === 'attachment' && this.sessions.get(id)?.desktop)
      return this.desktopThreads.attachment(id, body.key, body.offset)
    if (desktop && op === 'desktopList') return this.desktopThreads.list()
    if (desktop && op === 'shareDesktop') return this.desktopThreads.share(id)
    if (desktop && op === 'unshareDesktop') {
      this.desktopThreads.remove(id)
      return {}
    }
    if (op === 'revoke') {
      this.revoke()
      return {}
    }
    if (op === 'invite' && desktop) return this.pairCode()
    if (op === 'refresh') {
      this.models = await this.rpc.models()
      this.version++
      return {}
    }
    if (op === 'approve') {
      const a = this.approvals.get(body.request)
      requireValue(a && a.session === id, '请求已结束')
      this.rpc.send({ id: a.id, result: { decision: body.allow === true ? 'accept' : 'decline' } })
      this.approvals.delete(a.id)
      this.version++
      return {}
    }
    let s = this.sessions.get(id)
    if (s?.desktop) {
      requireValue(op === 'send' && agent === 'codex', '请在电脑处理此操作')
      return this.desktopThreads.enqueue(id, prompt(text), body.requestId, background)
    }
    if (op === 'stop') {
      requireValue(s?.running && s.turn, '没有正在运行的任务')
      await this.rpc.call('turn/interrupt', { threadId: id, turnId: s.turn })
      return { id }
    }
    requireValue(op === 'send' && agent === 'codex', '请选择已接入的 AI')
    const input = prompt(text)
    const m = this.models.find((x) => x.id === model)
    requireValue(m && (!effort || m.efforts.includes(effort)), '请选择电脑支持的模型和推理强度')
    if (!id) {
      requireValue(!this.creating && this.sessions.size < 40, '会话创建中或已达 40 条上限')
      this.creating = true
      try {
        const { thread } = await this.rpc.call('thread/start', {
          cwd: this.cwd,
          model,
          sandbox: this.writable ? 'workspace-write' : 'read-only',
          approvalPolicy: this.writable ? 'on-request' : 'never',
          approvalsReviewer: 'user',
        })
        s = {
          id: thread.id,
          title: text.trim().slice(0, 46),
          agent,
          model,
          effort,
          messages: [],
          running: false,
          activity: '准备就绪',
        }
        this.sessions.set(s.id, s)
      } finally {
        this.creating = false
      }
    }
    requireValue(s && !s.busy, '会话不存在或正在发送')
    const steering = s.running
    requireValue(
      !steering || (s.turn && s.model === model && s.effort === effort),
      '任务运行中，请等本轮完成后再切换模型',
    )
    s.busy = true
    const message = { role: 'user', text: input[0].text, model }
    s.messages.push(message)
    this.version++
    try {
      if (steering) {
        await this.rpc.call('turn/steer', { threadId: s.id, expectedTurnId: s.turn, input })
      } else {
        Object.assign(s, { model, effort, running: true, activity: '正在连接', turn: null, diff: '' })
        const result = await this.rpc.call('turn/start', {
          threadId: s.id,
          input,
          model,
          effort: effort || undefined,
        })
        if (s.running) s.turn = result.turn.id
      }
      return { id: s.id }
    } catch (e) {
      message.role = 'error'
      if (!steering) this.finish(s, e.message)
      throw e
    } finally {
      s.busy = false
      this.version++
    }
  }
}
