import { AgentRegistry, agentOperation, changesAgent } from './agent-registry.mjs'
import { cursorProjects, directory } from './cursor-history.mjs'
import { readUsage } from './usage.mjs'
import { PhoneControl } from './phone-control.mjs'
import { Monitor } from './monitor.mjs'
import { Inbox } from './uploads.mjs'
import { sharedFolder } from './cursor-control.mjs'
import { basename } from 'node:path'
import { Projects, projectKey } from './projects.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { secret, valid, seal, open, endpoint } from '../../src/nova/secure-link.mjs'
export const digest = (key) => createHash('sha256').update(key).digest('hex')
const newDevice = () => ({ nova: 2, access: secret(), key: secret() })

export class RemoteHost {
  #inbox = new Inbox()
  #projects
  #workspace = new Projects(null)
  #roots = []
  #browse = false
  #folderConsent = randomUUID()
  get folderConsent() { return this.#folderConsent }
  get projectAccess() { return this.paired && this.#browse }
  setProjectAccess(enabled, consent) {
    if (!this.paired || !this.hub.writable || consent !== this.#folderConsent || typeof enabled !== 'boolean')
      throw Error('绑定或项目权限已变化，请重新确认')
    this.#persistProject(enabled, enabled ? this.#roots : [])
    this.#workspace.reset()
    this.#projects.reset()
    this.#folderConsent = randomUUID()
    this.hub.version++
  }
  #persistProject(enabled, roots) {
    const oldGrant = this.#browse, oldRoots = this.#roots
    this.#browse = enabled
    this.#roots = roots
    try { this.#persist() } catch (e) {
      this.#browse = oldGrant
      this.#roots = oldRoots
      throw e
    }
  }
  #host
  #monitor
  #usage
  #previewing = false
  #watching = false
  #lastSubscription = 0
  #lastTest = 0
  #monitorSupported = null
  #lastWatch = 0
  lastPhoneRequest = 0
  get alerts() {
    return {
      monitorSupported: this.#monitorSupported,
      connecting: this.paired && Date.now() - this.#lastWatch < 35000,
      subscribed: this.paired && Date.now() - this.#lastSubscription < 35000,
      test: this.#monitor.testStatus,
    }
  }
  testNotification(id) {
    if (!this.alerts.subscribed || !this.#watching) throw Error('请先开启后台任务通知，等待手机连接')
    if (!this.#canUse(id)) throw Error('请选择已授权的会话')
    if (Date.now() - this.#lastTest < 30000) throw Error('请稍后再测试')
    this.#lastTest = Date.now()
    this.#monitor.testCompletion(id)
  }
  #device = newDevice()
  #seen = new Map()
  #abort = new AbortController()
  #poll
  expires = 0
  paired = false
  connected = false
  #save
  #all = false
  #allowed
  #sent
  #access = false
  #cursor = false
  #dsh = false
  #claude = false
  #claudeEpoch = 0
  #dshEpoch = 0
  #cursorEpoch = 0
  #generation = 0
  #agents
  #workbuddy = false
  #wbEpoch = 0
  #wbInvite
  #wbCooldown = 0
  get workbuddyRequest() {
    if (!this.#access || this.#workbuddy || !this.#wbInvite || Date.now() >= this.#wbInvite.expires)
      return
    return this.#wbInvite.id
  }
  finishWorkbuddyRequest(id, accept) {
    if (!id || this.workbuddyRequest !== id) throw Error('连接请求已过期，请从手机重新发起')
    if (accept) this.setWorkbuddyAccess(true)
    else this.#wbInvite = undefined
  }
  #connectWorkbuddy(body) {
    if (this.workbuddyAccess) return { status: 'connected' }
    if (body.op === 'agentConnect') {
      if (!this.workbuddyRequest) {
        if (this.#wbCooldown > Date.now()) throw Error('请稍后再请求连接')
        this.#wbInvite = { id: randomUUID(), expires: Date.now() + 120000 }
        this.#wbCooldown = Date.now() + 15000
      }
      return { status: 'pending', ticket: this.workbuddyRequest }
    }
    return {
      status: this.workbuddyRequest && this.workbuddyRequest === body.ticket ? 'pending' : 'ended',
    }
  }
  #refs = {
    claude: randomUUID(),
    dsh: randomUUID(),
    codex: randomUUID(),
    cursor: randomUUID(),
    workbuddy: randomUUID(),
  }
  get codexAccess() {
    return this.paired && (this.#all || this.#allowed.size > 0)
  }
  // Consent can expire while a confirmation dialog is open. Never apply a stale
  // disconnect to a replacement connection, even across a host restart.
  get disconnectRefs() {
    return {
      claude: this.claudeAccess ? this.#refs.claude : undefined,
      dsh: this.dshAccess ? this.#refs.dsh : undefined,
      codex: this.codexAccess ? this.#refs.codex : undefined,
      cursor: this.cursorAccess ? this.#refs.cursor : undefined,
      workbuddy: this.workbuddyAccess ? this.#refs.workbuddy : undefined,
    }
  }
  get codexConsent() {
    return this.paired ? this.#refs.codex : undefined
  }
  disconnectAgent(id, ref) {
    if (
      !this.paired ||
      typeof ref !== 'string' ||
      !Object.hasOwn(this.#refs, id) ||
      this.disconnectRefs[id] !== ref
    )
      throw Error('连接已变化，请刷新后重试')
    if (id === 'codex') this.setScope(false, true)
    else if (id === 'cursor') this.setCursorAccess(false)
    else if (id === 'claude') this.setClaudeAccess(false)
    else if (id === 'dsh') this.setDshAccess(false)
    else this.setWorkbuddyAccess(false)
  }
  get accessRevision() {
    return (
      this.#generation + '.' + (this.#wbEpoch + this.#cursorEpoch + this.#dshEpoch + this.#claudeEpoch)
    )
  }
  get workbuddyAccess() {
    return this.#access && this.#workbuddy
  }
  setWorkbuddyAccess(on) {
    if (on && (!this.#access || !this.paired || !this.hub.writable))
      throw Error('请先允许手机管理智能体')
    this.#persist(undefined, undefined, undefined, undefined, undefined, on)
    this.#wbInvite = undefined
    this.#refs.workbuddy = randomUUID()
    this.#workbuddy = on
    this.#wbEpoch++
    this.#agents.reset('workbuddy')
    this.hub.version++
  }
  get claudeAccess() {
    return this.#access && this.#claude
  }
  setClaudeAccess(on) {
    if (on && (!this.#access || !this.paired || !this.hub.writable))
      throw Error('请先允许手机管理智能体')
    this.#persist(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      on,
    )
    this.#refs.claude = randomUUID()
    this.#claude = on
    this.#claudeEpoch++
    this.#agents.reset('claude')
    this.hub.version++
  }
  get dshAccess() {
    return this.#access && this.#dsh
  }
  setDshAccess(on) {
    if (on && (!this.#access || !this.paired || !this.hub.writable))
      throw Error('请先允许手机管理智能体')
    this.#persist(undefined, undefined, undefined, undefined, undefined, undefined, undefined, on)
    this.#refs.dsh = randomUUID()
    this.#dsh = on
    this.#dshEpoch++
    this.#agents.reset('dsh')
    this.hub.version++
  }
  get cursorAccess() {
    return this.#access && this.#cursor
  }
  setCursorAccess(on) {
    if (on && (!this.#access || !this.paired || !this.hub.writable))
      throw Error('请先允许手机管理智能体')
    this.#persist(undefined, undefined, undefined, undefined, undefined, undefined, on)
    this.#refs.cursor = randomUUID()
    this.#cursor = on
    this.#cursorEpoch++
    this.#agents.reset('cursor')
    this.hub.version++
  }
  get workspaceReview() {
    return this.cursorAccess ? this.#agents.workspaceReview : null
  }
  get agentAccess() {
    return this.#access
  }
  #resetAgents() {
    this.#access = false
    this.#cursor = false
    this.#dsh = false
    this.#claude = false
    this.#generation++
    this.#wbInvite = undefined
    this.#wbCooldown = 0
    this.#workbuddy = false
    this.#agents.reset()
  }
  setAgentAccess(enabled) {
    if (enabled && (!this.paired || !this.hub.writable)) throw Error('请先绑定手机并确认可写权限')
    this.#persist(undefined, undefined, undefined, undefined, enabled)
    if (!enabled) this.#resetAgents()
    this.#access = enabled
    this.hub.version++
  }
  constructor(host, hub, threadId, base = endpoint, { saved = {}, save = () => {}, registry } = {}) {
    if (!valid(host) || (threadId && !hub.sessions.get(threadId)?.desktop))
      throw Error('没有选定已共享的 Codex 会话')
    this.#host = host
    this.base = base
    this.attachHub(hub)
    this.#agents = registry ?? new AgentRegistry(() => cursorProjects())
    this.#save = save
    this.#workspace.extraPaths = () => [
      ...this.#agentPaths(),
      ...(this.#all && this.codexReady ? this.hub.desktopThreads.projectPaths() : []),
    ]
    this.#workspace.register = (path) => {
      if (!this.projectAccess || !directory(path)) throw Error('请选择有效的项目目录')
      const roots = [path, ...this.#roots.filter((p) => projectKey(p) !== projectKey(path))]
      if (roots.length > 250) throw Error('已保存 250 个项目，无法再添加')
      this.#persistProject(true, roots)
      this.hub.version++
    }
    this.#allowed = new Set(saved.ids ?? (threadId ? [threadId] : []))
    this.#all = saved.allProjects === true
    this.#sent = new Map(saved.sent || [])
    if (saved.device) {
      if (!valid(saved.device.key) || !valid(saved.device.access)) throw Error('绑定信息异常')
      // Prior versions granted Cursor alongside phone management, only under full scope.
      const legacy = saved.independentAgents !== true
      this.#access = saved.agentAccess === true && (!legacy || this.#all)
      this.#cursor = this.#access && (legacy || saved.cursorAccess === true)
      this.#claude = this.#access && saved.claudeAccess === true
      this.#dsh = this.#access && saved.dshAccess === true
      this.#workbuddy = this.#access && saved.workbuddyAccess === true
      this.#browse = saved.projectAccess === true
      if (this.#browse && Array.isArray(saved.workspaceRoots))
        this.#roots = saved.workspaceRoots.filter((s) => typeof s === 'string').slice(0,250)
      this.#device = saved.device
      this.paired = true
    }
  }
  #agentPaths() {
    return [
      ...new Set([
        ...(this.projectAccess ? this.#roots : []),
        ...(this.cursorAccess ? [...cursorProjects(), ...(this.#agents?.paths?.('cursor') || [])] : []),
        ...(this.claudeAccess ? this.#agents?.paths?.('claude') || [] : []),
        ...(this.dshAccess ? this.#agents?.paths?.('dsh') || [] : []),
      ]),
    ].filter((p) => directory(p))
  }
  get codexReady() {
    return this.hub.rpc !== null && !this.hub.rpc?.closed
  }
  // Replacing just the Codex backend must not tear down pairing, agent queues or the relay.
  attachHub(hub) {
    this.hub?.phone.reset()
    this.#projects?.reset()
    this.#workspace.reset()
    this.#inbox.clear()
    this.#usage = undefined
    this.hub = hub
    this.#monitor = new Monitor(hub)
    this.#projects = new Projects(hub)
    this.#projects.extraPaths = () => this.#agentPaths()
    hub.phone = new PhoneControl(hub, (id) => this.#monitor.attention(id))
  }
  get shared() {
    return [...this.#allowed]
  }
  get allProjects() {
    return this.#all
  }
  setScope(all, forget = false) {
    if (this.#all === all && !forget) return
    this.#persist(undefined, forget ? [] : this.shared, undefined, all)
    this.#refs.codex = randomUUID()
    if (forget) this.#allowed.clear()
    this.#usage = undefined
    this.hub.phone.reset()
    this.#projects.reset()
    this.#workspace.reset()
    this.#inbox.clear()
    this.#all = all
    this.#lastSubscription = 0
    this.#monitor = new Monitor(this.hub)
    this.hub.desktopThreads.clear()
    this.hub.version++
  }
  #canUse(id) {
    if (!this.codexReady) return false
    if (this.#all) return this.hub.desktopThreads.includes(id) && this.hub.sessions.get(id)?.desktop
    return this.#allowed.has(id) && this.hub.sessions.get(id)?.desktop
  }
  #persist(
    device = this.paired ? this.#device : null,
    ids = this.shared,
    sent = [...this.#sent],
    allProjects = this.#all,
    access = this.#access,
    workbuddy = this.#workbuddy,
    cursor = this.#cursor,
    dsh = this.#dsh,
    claude = this.#claude,
  ) {
    this.#save({
      device,
      ids,
      sent,
      allProjects,
      independentAgents: true,
      projectAccess: !!device && this.#browse,
      workspaceRoots: device && this.#browse ? this.#roots : [],
      agentAccess: !!device && access,
      claudeAccess: !!device && access && claude,
      dshAccess: !!device && access && dsh,
      cursorAccess: !!device && access && cursor,
      workbuddyAccess: !!device && access && workbuddy,
    })
  }
  setShared(id, value) {
    if (!value) this.#inbox.clear()
    if (value && !this.hub.sessions.get(id)?.desktop) throw Error('未找到该会话')
    const next = new Set(this.#allowed)
    if (value) next.add(id)
    else next.delete(id)
    if (next.size > 10) throw Error('最多同时共享 10 条电脑会话')
    this.#persist(undefined, [...next])
    this.#refs.codex = randomUUID()
    this.#allowed = next
    this.hub.version++
  }
  revoke() {
    this.#usage = undefined
    this.hub.phone.reset()
    this.#projects.reset()
    this.#inbox.clear()
    this.#persist(null, [], [], false)
    this.#folderConsent = randomUUID()
    this.#workspace.reset()
    this.#browse = false
    this.#roots = []
    this.#refs.codex = randomUUID()
    this.#allowed.clear()
    this.#all = false
    this.hub.desktopThreads?.clear?.()
    this.hub.version++
    this.#resetAgents()
    this.#sent.clear()
    this.#monitorSupported = null
    this.lastPhoneRequest = 0
    this.#lastWatch = 0
    this.#lastSubscription = 0
    this.#monitor = new Monitor(this.hub)
    this.paired = false
    this.expires = 0
    this.#device = newDevice()
    this.connected = false
    this.#poll?.abort()
  }
  get invitation() {
    return !this.paired && this.expires > Date.now() && this.connected ? this.#device : null
  }
  renew() {
    if (this.paired) throw Error('请先解除原手机绑定')
    this.expires = Date.now() + 120000
    this.#device = newDevice()
    this.connected = false
    this.#poll?.abort()
  }
  close() {
    this.#usage = undefined
    this.hub.phone.reset()
    this.#projects.reset()
    this.#inbox.clear()
    this.#resetAgents()
    this.#abort.abort()
    this.#poll?.abort()
    this.connected = false
  }
  async #handle(device, packet) {
    const { id, body } = await open(device.key, 'nova-computer', packet)
    for (const [k, until] of this.#seen) if (until < Date.now()) this.#seen.delete(k)
    if (device !== this.#device || this.#seen.has(id)) throw Error('Duplicate or revoked')
    this.#seen.set(id, Date.now() + 120000)
    let response
    if (!this.paired) {
      if (body.op !== 'pair' || this.expires <= Date.now()) throw Error('Invalid invitation')
      const next = newDevice()
      this.#persist(next)
      this.#device = next
      this.paired = true
      this.expires = 0
      response = { device: this.#device }
    } else if (body.op === 'revoke') {
      this.revoke()
      response = {}
    } else {
      this.lastPhoneRequest = Date.now()
      const backend = this.hub
      const codexRef = this.#refs.codex
      const folderConsent = this.#folderConsent
      const createAllowed = () =>
        this.#refs.codex === codexRef &&
        this.#all &&
        this.hub === backend &&
        this.codexReady &&
        authenticated()
      const authenticated = () =>
        this.hub.writable && device === this.#device && this.paired && !this.#abort.signal.aborted
      try {
        if (body.op === 'watch') {
          this.#lastWatch = Date.now()
          if (this.#watching) throw Error('已有通知连接')
          this.#watching = true
          const monitor = this.#monitor
          if (monitor.accepts(body.cursor)) this.#lastSubscription = Date.now()
          const valid = () =>
            device === this.#device &&
            this.#monitor === monitor &&
            this.paired &&
            !this.#abort.signal.aborted
          const allowed = (id) => valid() && this.#canUse(id)
          const refresh = async () => {
            if (!valid()) throw Error('授权已变更')
            await monitor.refresh(this.#all && this.codexReady, allowed)
          }
          return {
            pending: monitor
              .watch(body.cursor, refresh, allowed, this.#abort.signal)
              .then((data) => (valid() ? seal(device.key, 'nova-phone', id, data) : ''))
              .finally(() => {
                this.#watching = false
              }),
          }
        } else if (body.op === 'usage' && createAllowed()) {
          if (!this.#usage || Date.now() - this.#usage.at > 60000)
            this.#usage = { at: Date.now(), data: readUsage(this.hub.rpc) }
          return {
            pending: this.#usage.data.then((data) =>
              seal(device.key, 'nova-phone', id, createAllowed() ? data : { error: '范围已变更' }),
            ),
          }
        } else if (body.op === 'previews') {
          if (!Array.isArray(body.ids) || body.ids.length > 4) throw Error('预览数量超限')
          if (this.#previewing) return seal(device.key, 'nova-phone', id, [])
          const valid = (threadId) =>
            device === this.#device &&
            this.paired &&
            !this.#abort.signal.aborted &&
            this.#canUse(threadId)
          this.#previewing = true
          return {
            pending: this.hub.desktopThreads
              .previews(body.ids, valid)
              .catch(() => [])
              .then((items) =>
                seal(
                  device.key,
                  'nova-phone',
                  id,
                  items.filter((x) => valid(x.id)),
                ),
              )
              .finally(() => {
                this.#previewing = false
              }),
          }
        } else if (body.op === 'state') {
          this.#monitorSupported = body.monitor === true
          // The selected thread is re-authorized by sync. Defer the catalog and global monitor until the next poll.
          const opening = body.quickOpen === true && body.version === -1 && this.#canUse(body.selected)
          if (this.codexReady && this.#all && !opening)
            await this.hub.desktopThreads.catalog(body.version === -1).catch(() => {})
          if (body.monitor === true && !opening && this.codexReady) {
            const monitor = this.#monitor
            const sync = monitor.refresh(
              this.#all && this.codexReady,
              (id) => monitor === this.#monitor && device === this.#device && this.#canUse(id),
            )
            if (body.backgroundMonitor === true) void sync.catch(() => {})
            else await sync.catch(() => {})
          }
          if (backend !== this.hub) throw Error('正在刷新会话')
          if (device !== this.#device) throw Error('已解除绑定')
          response = await this.hub.action({
            op: 'state',
            selected: this.#canUse(body.selected) ? body.selected : '',
            version: body.version,
            instance: body.instance,
          })
          if (backend !== this.hub) throw Error('正在刷新会话')
          if (!response.unchanged)
            response = {
              ...response,
              paired: true,
              online: true,
              independentAgents: true,
              sessionDirectory: true,
              sharedWorkspaces: true,
              projectAccess: !!authenticated() && this.projectAccess,
              dshAccess: this.dshAccess,
              claudeAccess: this.claudeAccess,
              codexReady: this.codexReady,
              disconnectRefs: this.disconnectRefs,
              cursorAccess: this.cursorAccess,
              allProjects: this.#all,
              monitor: true,
              uploads: !!this.hub.writable,
              agentManager: true,
              workbuddyAccess: this.workbuddyAccess,
              workbuddyConnect: this.hub.installed === true,
              canAgents: !!authenticated() && this.#access,
              canCreate: !!createAllowed(),
              canManage: !!createAllowed(),
              canConfigure: !!createAllowed(),
              canPreview: true,
              canUsage: !!createAllowed(),
              project: this.#all ? '全部项目' : response.project,
              canControl: !!createAllowed(),
              approvals:
                createAllowed() && body.mobileApprovals === true
                  ? this.hub.phone.approvals.list((id) => this.#canUse(id))
                  : [],
              sessions: response.sessions
                .filter((s) => this.#canUse(s.id))
                .map((s) =>
                  !createAllowed() || body.mobileApprovals !== true
                    ? s
                    : {
                        ...s,
                        phoneOwned: !!this.hub.phone.owner(s.id),
                        phoneTurn: this.hub.phone.activeTurn(s.id),
                        ...(this.hub.phone.approvals.has(s.id)
                          ? { activity: '等待手机授权', phase: 'attention' }
                          : {}),
                      },
                )
                .sort((a, b) =>
                  this.#all ? (b.recency || b.updatedAt) - (a.recency || a.updatedAt) : 0,
                )
                .map((s) =>
                  this.#all && !body.projects ? { ...s, title: '[' + s.project + '] ' + s.title } : s,
                ),
            }
        } else if (body.op === 'agentDisconnect') {
          if (this.#abort.signal.aborted || typeof body.agent !== 'string') throw Error('连接已失效')
          this.disconnectAgent(body.agent, body.ref)
          response = { disconnected: body.agent }
        } else if (body.op === 'agentConnect' || body.op === 'agentConnectState') {
          if (
            !authenticated() ||
            !this.#access ||
            this.hub.installed !== true ||
            body.agent !== 'workbuddy'
          )
            throw Error('请先在电脑端允许手机管理智能体')
          response = this.#connectWorkbuddy(body)
        } else if (body.op === 'workspace') {
          const consent = folderConsent
          const revision = this.accessRevision
          const valid = () => authenticated() && backend === this.hub && this.projectAccess &&
            this.#folderConsent === consent && revision === this.accessRevision && codexRef === this.#refs.codex
          if (!valid()) throw Error('请在电脑 NOVA 的偏好设置开启「允许手机管理项目」')
          if (body.action === 'projects') response = await this.#workspace.list()
          else if (body.action === 'drives') response = await this.#workspace.drives()
          else if (body.action === 'folders') response = await this.#workspace.folders(body.ref, body)
          else if (body.action === 'createProject') {
            const token = 'workspace:' + body.requestId
            if (this.#sent.has(token) && this.#sent.get(token) > Date.now()) throw Error('项目已提交，请刷新项目列表')
            if (typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.requestId))
              throw Error('项目请求无效')
            for (const [key, until] of this.#sent) if (until < Date.now()) this.#sent.delete(key)
            this.#sent.set(token, Date.now() + 120000)
            response = await this.#workspace.submit({ ...body, op: 'createProject' }, valid)
          } else throw Error('无效的项目操作')
          if (!valid()) throw Error('项目权限已变化，请刷新')
        } else if (agentOperation(body)) {
          const op = agentOperation(body)
          const epoch = this.#generation,
            dshEpoch = this.#dshEpoch,
            claudeEpoch = this.#claudeEpoch,
            cursorEpoch = this.#cursorEpoch,
            wbEpoch = this.#wbEpoch
          const allowed = (id) =>
            id === 'claude'
              ? claudeEpoch === this.#claudeEpoch && this.claudeAccess
              : id === 'dsh'
                ? dshEpoch === this.#dshEpoch && this.dshAccess
                : id === 'cursor'
                  ? cursorEpoch === this.#cursorEpoch && this.cursorAccess
                  : id !== 'workbuddy' || (wbEpoch === this.#wbEpoch && this.workbuddyAccess)
          const valid = () =>
            authenticated() &&
            this.#access &&
            this.#generation === epoch &&
            (op.op !== 'agentSession' || allowed(op.agent))
          if (!valid()) throw Error('请在电脑端 NOVA 接入中心开启手机管理，并为此应用授权')
          if (op.op === 'agentSession' && op.action === 'new' && op.projectKey !== undefined) {
            if (
              !['cursor', 'dsh', 'claude'].includes(op.agent) ||
              op.ref ||
              op.projectRef ||
              typeof op.projectKey !== 'string'
            )
              throw Error('请重新选择项目')
            const path =
              this.#agentPaths().find((p) => projectKey(p) === op.projectKey) ||
              (createAllowed()
                ? (await this.#projects.list()).projects.find((p) => p.projectKey === op.projectKey)
                    ?.path
                : undefined)
            if (!directory(path) || !valid() || (!createAllowed() && !this.#agentPaths().includes(path)))
              throw Error('项目不可用，请重新选择')
            op[sharedFolder] = path
          }
          if (changesAgent(op)) {
            for (const [key, until] of this.#sent) if (until < Date.now()) this.#sent.delete(key)
            if (this.#sent.has(id)) throw Error('重复消息')
            this.#sent.set(id, Date.now() + 120000)
            this.#persist()
          }
          return {
            pending: this.#agents
              .handle(op, valid, allowed)
              .catch((e) => ({ error: e.message }))
              .then((result) =>
                seal(device.key, 'nova-phone', id, valid() ? result : { error: '授权已失效' }),
              ),
          }
        } else if (
          body.op === 'agentProjects' &&
          authenticated() &&
          (this.cursorAccess || this.dshAccess || this.claudeAccess)
        ) {
          response = {
            projects: this.#agentPaths().map((path) => ({
              projectKey: projectKey(path),
              name: basename(path),
              path,
            })),
          }
        } else if (body.op === 'projects' && createAllowed()) {
          response = await this.#projects.list()
          if (!this.projectAccess) delete response.home
        } else if (['folders','drives','createProject'].includes(body.op) && !this.projectAccess) {
          throw Error('请在电脑 NOVA 的偏好设置开启「允许手机管理项目」')
        } else if (body.op === 'drives' && createAllowed()) {
          response = await this.#projects.drives()
        } else if (body.op === 'folders' && createAllowed()) {
          response = await this.#projects.folders(body.ref, body)
        } else if (
          [
            'newChat',
            'createProject',
            'manageThread',
            'threadModel',
            'phoneControl',
            'review',
            'decide',
          ].includes(body.op) &&
          createAllowed()
        ) {
          for (const [key, until] of this.#sent) if (until < Date.now()) this.#sent.delete(key)
          if (this.#sent.has(id)) throw Error('重复消息')
          this.#sent.set(id, Date.now() + 120000)
          this.#persist()
          if (['phoneControl', 'review', 'decide'].includes(body.op)) {
            const valid = () => createAllowed() && this.#canUse(body.id)
            if (!valid() || body.mobileApprovals !== true) throw Error('当前会话不支持手机授权')
            if (body.op !== 'phoneControl')
              response = await this.hub.phone.approvals.respond(body, valid)
            else if (body.action === 'interrupt')
              response = await this.hub.phone.interrupt(body.id, body.turnId, valid)
            else if (body.action === 'release') response = await this.hub.phone.release(body.id)
            else if (['claim', 'fork'].includes(body.action))
              response = await this.hub.phone.claim(
                body.id,
                body.action === 'fork',
                valid,
                createAllowed,
              )
            else throw Error('无效的操作')
          } else if (body.op === 'threadModel') {
            response = await this.hub.desktopThreads.configure(
              body,
              () => createAllowed() && this.#canUse(body.id),
            )
          } else if (body.op === 'manageThread') {
            const valid = () => createAllowed() && this.#canUse(body.id)
            if (!valid()) throw Error('会话访问权限已变更')
            response = await this.hub.desktopThreads.manage(body, valid)
          } else {
            const authorized = () => createAllowed() && folderConsent === this.#folderConsent
            response = await this.#projects.submit(body, authorized, (targetId) =>
              this.#inbox.prepare(body, authorized, targetId),
            )
          }
        } else if (
          body.op === 'upload' &&
          this.hub.writable &&
          (this.#canUse(body.id) || (createAllowed() && body.id === body.requestId))
        ) {
          response = this.#inbox.add(body)
        } else if (body.op === 'attachment' && this.#canUse(body.id)) {
          response = await this.hub.desktopThreads.attachment(body.id, body.key, body.offset)
          if (!this.#canUse(body.id)) throw Error('已停止共享')
        } else if (body.op === 'send' && this.#canUse(body.id) && body.agent === 'codex') {
          // Persist authenticated message IDs before enqueue so a host restart cannot replay a send.
          for (const [key, until] of this.#sent) if (until < Date.now()) this.#sent.delete(key)
          if (this.#sent.has(id)) throw Error('重复消息')
          this.#sent.set(id, Date.now() + 120000)
          this.#persist()
          const background = createAllowed()
            ? {
                valid: () => createAllowed() && this.#canUse(body.id),
                mobileApprovals: body.mobileApprovals === true,
                model: body.verifySettings === true ? body.model : undefined,
                effort: body.effort,
              }
            : undefined
          if (body.count !== undefined) {
            const valid = () =>
              device === this.#device && !this.#abort.signal.aborted && this.#canUse(body.id)
            response = await this.hub.desktopThreads.enqueue(
              body.id,
              () => this.#inbox.prepare(body, valid),
              body.requestId,
              background,
            )
          } else
            response = await this.hub.action(
              {
                op: 'send',
                id: body.id,
                agent: 'codex',
                text: body.text,
                requestId: body.requestId,
              },
              false,
              background,
            )
        } else throw Error('外网模式仅允许在已共享的电脑会话内追问')
        if (['projects', 'drives', 'folders', 'createProject'].includes(body.op) &&
            (folderConsent !== this.#folderConsent || !createAllowed())) throw Error('项目授权已变更')
      } catch (e) {
        response = { error: e.message }
      }
    }
    if (['projects', 'drives', 'folders', 'createProject'].includes(body.op) &&
      (!this.#all || (body.op !== 'projects' && !this.projectAccess)))
      response = { error: '请开启项目管理并在新版手机端选择目录' }
    if (body.op !== 'pair' && body.op !== 'revoke' && this.#device !== device) throw Error('已解除绑定')
    return seal(device.key, 'nova-phone', id, response)
  }
  async run() {
    const stop = this.#abort.signal
    const post = (route, body, signal) =>
      fetch(this.base + route, {redirect:'error',
        method: 'POST',
        headers: { Authorization: 'Bearer ' + this.#host, 'X-Nova-Mailbox': '2' },
        redirect: 'error',
        body,
        signal,
      })
    let registered
    while (!stop.aborted) {
      if (!this.paired && registered === this.#device && Date.now() >= this.expires) {
        this.connected = false
        await wait(500)
        continue
      }
      const device = this.#device
      this.#poll = new AbortController()
      try {
        const res = await post(
          '/listen',
          digest(device.access),
          AbortSignal.any([this.#poll.signal, AbortSignal.timeout(26000)]),
        )
        if (!res.ok) throw Error('Relay ' + res.status)
        registered = device
        this.connected = true
        if (res.status === 204) continue
        const { id, packet } = await res.json()
        let answer = ''
        try {
          answer = await this.#handle(device, packet)
        } catch {}
        // Notification long polls must not block a chat request or a revocation.
        if (answer?.pending) {
          void answer.pending
            .catch(() => '')
            .then((packet) =>
              post(
                '/answer',
                JSON.stringify({ id, packet }),
                AbortSignal.any([stop, AbortSignal.timeout(10000)]),
              ),
            )
            .catch(() => {})
          continue
        }
        const reply = await post(
          '/answer',
          JSON.stringify({ id, packet: answer }),
          AbortSignal.any([stop, AbortSignal.timeout(10000)]),
        )
        // A phone can cancel a request while changing screens. The relay is still healthy.
        if (!reply.ok && reply.status !== 404) throw Error('Delivery ' + reply.status)
      } catch (e) {
        this.connected = false
        if (!stop.aborted && !this.#poll.signal.aborted) await wait(2500)
      }
    }
  }
}
