import { randomUUID } from 'node:crypto'

const command = 'item/commandExecution/requestApproval'
const file = 'item/fileChange/requestApproval'
const permission = 'item/permissions/requestApproval'
const stale = '授权已失效，请刷新会话'
const unsafe =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|-----BEGIN [\w ]*PRIVATE KEY-----|(?:Bearer\s+|sk-)[\w.-]{16,}/i
const nonempty = (x) => typeof x === 'string' && x.trim()
function describe(method, p, changes) {
  const fields = []
  function add(name, value) {
    if (value != null && value !== '')
      fields.push({ name, value: typeof value === 'string' ? value : JSON.stringify(value, null, 2) })
  }
  let kind,
    accept = { decision: 'accept' }
  if (method === command) {
    if (
      (p.kind && p.kind !== 'command') ||
      (p.availableDecisions != null &&
        (!Array.isArray(p.availableDecisions) || !p.availableDecisions.includes('accept')))
    )
      return
    if (!nonempty(p.command) && !nonempty(p.networkApprovalContext?.host)) return
    kind = p.command ? '执行命令' : '访问网络'
    add('完整命令', p.command)
    add('网络目标', p.networkApprovalContext)
    add('附加权限', p.additionalPermissions)
  } else if (method === file) {
    if (
      p.grantRoot != null ||
      !changes?.length ||
      !changes.every((x) => nonempty(x.path) && x.kind && typeof x.diff === 'string')
    )
      return
    kind = '修改文件'
    for (const change of changes) {
      add('文件路径', change.path)
      add('变更类型', change.kind)
      add('修改内容', change.diff)
    }
  } else if (method === permission) {
    const profile = p.permissions
    if (
      !profile ||
      (!profile.network && !profile.fileSystem) ||
      Object.keys(profile).some((k) => !['network', 'fileSystem'].includes(k))
    )
      return
    kind = '本轮权限'
    const permissions = {}
    if (profile.network) permissions.network = profile.network
    if (profile.fileSystem) permissions.fileSystem = profile.fileSystem
    add('本轮新增权限', permissions)
    accept = { permissions, scope: 'turn' }
  } else return
  add('工作目录', p.cwd)
  add('运行环境', p.environmentId)
  add('请求原因', p.reason)
  if (
    fields.some((f) => !nonempty(f.value) || unsafe.test(f.value) || /\r(?!\n)/.test(f.value)) ||
    JSON.stringify(fields).length > 48000
  )
    return
  return { fields, kind, accept }
}
function reject(method, p) {
  if (method === permission) return { permissions: {}, scope: 'turn' }
  return {
    decision:
      method === command &&
      Array.isArray(p?.availableDecisions) &&
      !p.availableDecisions.includes('decline')
        ? 'cancel'
        : 'decline',
  }
}
// RPC request IDs are process-local. Never expose one as an authorization capability.
export class PhoneApprovals {
  #pending = new Map()
  constructor(hub, notify, ttl = 600000) {
    Object.assign(this, { hub, notify, ttl })
  }
  has(session) {
    return [...this.#pending.values()].some((a) => a.session === session)
  }
  list(allowed) {
    return [...this.#pending.values()]
      .filter((a) => a.valid() && allowed(a.session))
      .map(({ id, kind, session }) => ({ id, kind, session, detail: '' }))
  }
  #finish(a, decision) {
    if (!this.#pending.delete(a.id)) return
    clearTimeout(a.timer)
    this.hub.version++
    if (decision !== undefined && !a.rpc.closed)
      a.rpc.send({ id: a.callback, result: decision ? a.accept : a.reject })
  }
  cancel(session) {
    for (const a of this.#pending.values()) if (!session || a.session === session) this.#finish(a, false)
  }
  async respond({ op, id, request, allow, review }, valid) {
    const a = this.#pending.get(request)
    const check = () => {
      if (
        !a ||
        a.session !== id ||
        this.#pending.get(request) !== a ||
        a.rpc.closed ||
        !a.valid() ||
        !valid() ||
        Date.now() >= a.expires
      )
        throw Error(stale)
    }
    check()
    const [thread] = await this.hub.desktopThreads.list(id)
    check()
    if (thread?.id !== id) {
      this.#finish(a, false)
      throw Error(stale)
    }
    if (op === 'review')
      return {
        fields: a.fields,
        kind: a.kind,
        review: a.review,
        expires: a.expires,
        turn: a.accept.scope === 'turn',
      }
    if (op !== 'decide' || typeof allow !== 'boolean' || review !== a.review) throw Error(stale)
    this.#finish(a, allow)
    return { submitted: true }
  }
  // Only called with an isolated NOVA worker dedicated to one authorized thread.
  bind(rpc, session, valid) {
    const edits = new Map()
    const matches = (a) => a.rpc === rpc && a.session === session
    const closed = () => {
      for (const a of this.#pending.values()) if (matches(a)) this.#finish(a)
      edits.clear()
    }
    rpc.once('closed', closed)
    rpc.on('event', ({ method, id, params: p }) => {
      const belongs = p?.threadId === session
      if (id == null) {
        if (!belongs) return
        const key = JSON.stringify([p.turnId, p.item?.id])
        if (
          method === 'item/started' &&
          p.item?.type === 'fileChange' &&
          edits.size < 12 &&
          JSON.stringify(p.item).length <= 48000
        )
          edits.set(key, p.item.changes)
        if (method === 'item/completed') edits.delete(key)
        if (method === 'turn/completed' || method === 'serverRequest/resolved') {
          if (method === 'turn/completed') edits.clear()
          for (const a of this.#pending.values())
            if (
              matches(a) &&
              (method === 'turn/completed' ? p.turn?.id === a.turnId : p.requestId === a.callback)
            )
              this.#finish(a)
        }
        return
      }
      if (!method.endsWith('/requestApproval'))
        return rpc.send({ id, error: { code: -32601, message: 'Unsupported by NOVA' } })
      const denial = reject(method, p)
      const desc =
        belongs &&
        valid() &&
        nonempty(p.turnId) &&
        nonempty(p.itemId) &&
        this.#pending.size < 32 &&
        describe(method, p, edits.get(JSON.stringify([p.turnId, p.itemId])))
      if (!desc) {
        rpc.send({ id, result: denial })
        const s = this.hub.sessions.get(session)
        if (s && belongs && valid()) {
          s.backgroundNote = '此授权无法完整展示或超出手机授权范围，已拒绝。'
          this.hub.version++
        }
        return
      }
      const a = {
        ...desc,
        id: randomUUID(),
        review: randomUUID(),
        session,
        rpc,
        callback: id,
        valid,
        turnId: p.turnId,
        reject: denial,
        expires: Date.now() + this.ttl,
      }
      a.timer = setTimeout(() => this.#finish(a, false), this.ttl)
      a.timer.unref()
      this.#pending.set(a.id, a)
      this.hub.version++
      this.notify(session)
    })
  }
}
