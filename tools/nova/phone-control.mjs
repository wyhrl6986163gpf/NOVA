import { resolve } from 'node:path'
import { Codex } from './codex.mjs'
import { PhoneApprovals } from './phone-approvals.mjs'

export const reviewPolicy = { approvalPolicy: 'on-request', approvalsReviewer: 'user' }
const unavailable = '会话授权发生变化，请刷新后再试'
const occupied = '任务或消息仍在处理中，请稍后再试'
const canonical = (path) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
const idleMs = 10 * 60 * 1000

// One private stdio connection per controlled thread. Closing that process
// releases the writer without interacting with the Windows desktop.
export class PhoneControl {
  #owners = new Map()
  constructor(hub, notify, makeWorker = () => new Codex(hub.cwd)) {
    this.hub = hub
    this.makeWorker = makeWorker
    this.approvals = new PhoneApprovals(hub, notify)
  }
  owner(id) {
    return this.#owners.get(id)?.rpc
  }
  activeTurn(id) {
    return this.#owners.get(id)?.turnId
  }
  async interrupt(id, turnId, valid) {
    const o = this.#owners.get(id)
    if (!o || !turnId || turnId !== o.turnId || !valid()) throw Error('本轮已结束，请刷新')
    const [thread] = await this.hub.desktopThreads.list(id)
    if (!valid() || thread?.id !== id || this.owner(id) !== o.rpc || o.turnId !== turnId)
      throw Error('任务已变化，请刷新')
    await o.rpc.call('turn/interrupt', { threadId: id, turnId })
    return { id }
  }
  reset(id) {
    this.approvals.cancel(id)
    for (const [key, o] of this.#owners) if (!id || id === key) o.rpc.close()
  }
  async #idle(id, o) {
    if (o.running || this.approvals.has(id) || this.hub.sessions.get(id)?.busy) return false
    const [read, queue] = await Promise.all([
      o.rpc.call('thread/read', { threadId: id }),
      o.rpc.call('thread/queue/list', { threadId: id, limit: 1 }),
    ])
    return (
      read.thread.status?.type === 'idle' &&
      !queue.data.length &&
      !o.running &&
      !this.approvals.has(id) &&
      !this.hub.sessions.get(id)?.busy
    )
  }
  async release(id) {
    const o = this.#owners.get(id)
    if (!o || !(await this.#idle(id, o))) throw Error(occupied)
    o.rpc.close()
    return { id }
  }
  async #open(params, method, valid, path, ongoing = valid) {
    if (!valid()) throw Error(unavailable)
    if (this.#owners.size >= 6) throw Error('请先释放一个空闲的手机后台会话')
    const rpc = this.makeWorker()
    try {
      await rpc.initialize()
      if (!valid()) throw Error(unavailable)
      const r = await rpc.call(method, { ...params, ...reviewPolicy })
      const t = r.thread
      if (
        !valid() ||
        !t.id ||
        t.archived ||
        canonical(t.cwd) !== canonical(path) ||
        (method === 'thread/resume' ? t.id !== params.threadId : t.id === params.threadId) ||
        this.owner(t.id)
      )
        throw Error(unavailable)
      if (
        r.approvalPolicy !== 'on-request' ||
        r.approvalsReviewer !== 'user' ||
        !['readOnly', 'workspaceWrite'].includes(r.sandbox?.type)
      )
        throw Error('当前 Codex 权限配置不支持手机审批')
      const id = t.id
      const o = { rpc, running: false, last: Date.now() }
      this.#owners.set(id, o)
      const live = () => ongoing() && this.owner(id) === rpc && !rpc.closed
      this.approvals.bind(rpc, id, live)
      rpc.on('event', ({ method, params: p }) => {
        if (p?.threadId !== id) return
        o.last = Date.now()
        if (method === 'turn/started') {
          o.running = true
          o.turnId = p.turn?.id
          this.hub.version++
        }
        if (method === 'turn/completed' && p.turn?.id === o.turnId) {
          o.running = false
          o.turnId = undefined
          this.hub.version++
        }
      })
      const timer = setInterval(async () => {
        if (Date.now() - o.last < idleMs || o.checking) return
        o.checking = true
        try {
          if ((await this.#idle(id, o)) && Date.now() - o.last >= idleMs) rpc.close()
        } catch {
        } finally {
          o.checking = false
        }
      }, 30000)
      timer.unref()
      rpc.once('closed', () => {
        clearInterval(timer)
        if (this.#owners.get(id) === o) this.#owners.delete(id)
        this.hub.version++
      })
      this.hub.version++
      return { id, rpc, thread: t }
    } catch (e) {
      rpc.close()
      throw e
    }
  }
  async start(params, valid) {
    return this.#open(params, 'thread/start', valid, params.cwd)
  }
  async claim(id, fork, valid, ongoing = valid) {
    if (!valid() || !this.hub.writable) throw Error(unavailable)
    if (this.owner(id)) return { id }
    const d = this.hub.desktopThreads
    const [entry] = await d.list(id)
    const { thread } = await this.hub.rpc.call('thread/read', { threadId: id, includeTurns: false })
    if (!entry || thread.id !== id || thread.archived || !valid()) throw Error(unavailable)
    const params = { threadId: id, excludeTurns: true }
    const { data } = await this.hub.rpc.call('thread/turns/list', {
      threadId: id,
      limit: 20,
      sortDirection: 'desc',
      itemsView: 'summary',
      deferImages: true,
    })
    if (!valid()) throw Error(unavailable)
    if (!fork) {
      if (thread.status?.type === 'active' || (data[0] && data[0].completedAt == null))
        return { needsFork: true }
      const q = await this.hub.rpc.call('thread/queue/list', { threadId: id, limit: 1 })
      if (!valid()) throw Error(unavailable)
      if (q.data.length) throw Error('原会话有未接收的消息，请先等待队列清空')
      try {
        const result = await this.#open(params, 'thread/resume', valid, thread.cwd)
        return { id: result.id }
      } catch (e) {
        if (/active writer/i.test(e.message)) return { needsFork: true }
        throw e
      }
    }
    const completed = data.find((t) => t.status === 'completed' && t.completedAt != null)
    if (!completed) throw Error('还没有可复制的已完成轮次，请在该项目新建对话')
    const branch = await this.#open(
      { ...params, lastTurnId: completed.id, threadSource: 'nova_mobile', deferGoalContinuation: true },
      'thread/fork',
      valid,
      thread.cwd,
      ongoing,
    )
    const model = this.hub.models.find((m) => m.id === thread.model)
    const effort = thread.reasoningEffort
    let settingsConfirmed =
      (!thread.model || branch.thread.model === thread.model) &&
      (!effort || branch.thread.reasoningEffort === effort)
    if (!settingsConfirmed && model && (!effort || model.efforts.includes(effort)) && valid()) {
      try {
        await branch.rpc.call('thread/settings/update', {
          threadId: branch.id,
          model: model.id,
          effort: effort || undefined,
        })
        const { thread: read } = await branch.rpc.call('thread/read', { threadId: branch.id })
        settingsConfirmed = read.model === model.id && (!effort || read.reasoningEffort === effort)
      } catch {}
    }
    await branch.rpc
      .call('thread/name/set', { threadId: branch.id, name: '手机 · ' + entry.title.slice(0, 66) })
      .catch(() => {})
    await d.catalog(true)
    if (!d.includes(branch.id) || !valid()) {
      branch.rpc.close()
      throw Error('分支已创建，请刷新会话列表查看')
    }
    return { id: branch.id, forked: true, settingsConfirmed }
  }
}
