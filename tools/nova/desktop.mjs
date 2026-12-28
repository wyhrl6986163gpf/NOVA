import { resolve, basename, dirname } from 'node:path'
import { transcript, readPart } from './attachments.mjs'
import { randomUUID } from 'node:crypto'
import { receiveQueued } from './background.mjs'
import { updateThreadModel } from './thread-settings.mjs'
import { projectKey } from './projects.mjs'

const canonical = (path) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
const unavailable = '该会话已不属于当前项目或账号，请在电脑上重新选择'
// Codex's seeded Pinned section has the same UUID across profiles. The display name is editable.
const pinnedSection = '01984de2-8f74-7c91-a3b2-5c5e937cf318'
export class DesktopThreads {
  #cache = new Map()
  constructor(hub) {
    this.hub = hub
  }
  #catalog = new Map()
  #checked = 0
  #generation = 0
  async catalog(force = false) {
    if (!force && Date.now() - this.#checked < 3000) return
    const generation = this.#generation
    const threads = await this.list(undefined, true)
    if (generation !== this.#generation) return
    const next = new Map()
    for (const t of threads) if (!next.has(t.id)) next.set(t.id, t)
    const names = new Map()
    for (const t of next.values()) {
      const label = basename(t.cwd).toLowerCase()
      if (!names.has(label)) names.set(label, new Set())
      names.get(label).add(canonical(t.cwd))
    }
    for (const id of this.#cache.keys()) if (!next.has(id)) this.remove(id)
    for (const { cwd, ...t } of next.values()) {
      t.projectKey = projectKey(cwd)
      const project = basename(cwd) || cwd
      let label = project
      if (names.get(basename(cwd).toLowerCase()).size > 1) {
        let parent = dirname(cwd)
        while (
          [...names.get(basename(cwd).toLowerCase())].some(
            (p) => p !== canonical(cwd) && p.endsWith(canonical(cwd).slice(-label.length)),
          )
        ) {
          label = (basename(parent) || parent) + '/' + label
          if (parent === dirname(parent)) break
          parent = dirname(parent)
        }
      }
      const existing = this.#cache.get(t.id)
      if (!existing) this.#add({ ...t, project: label }, '打开查看')
      else if (
        existing.session.recency !== t.recency ||
        JSON.stringify(existing.session.desktopStatus) !== JSON.stringify(t.desktopStatus) ||
        existing.session.project !== label ||
        existing.session.projectKey !== t.projectKey ||
        existing.session.pinnedAt !== t.pinnedAt ||
        existing.session.customSection !== t.customSection ||
        existing.session.updatedAt !== t.updatedAt ||
        existing.session.title !== t.title ||
        existing.session.effort !== t.effort ||
        existing.session.model !== t.model
      ) {
        Object.assign(existing.session, t, { project: label })
        this.hub.version++
      }
    }
    this.#catalog = next
    this.#checked = Date.now()
  }
  includes(id) {
    return this.#catalog.has(id) && this.#cache.has(id)
  }
  projectPaths() {
    return [...new Set([...this.#catalog.values()].map((t) => t.cwd))]
  }
  async list(id, all = false) {
    const { rpc, cwd } = this.hub
    const folder = all ? undefined : this.#catalog.get(id)?.cwd || cwd
    const sources =
      all || this.#catalog.has(id) ? ['vscode', 'appServer', 'cli'] : ['vscode', 'appServer']
    const data = []
    let cursor
    const seen = new Set()
    do {
      const page = await rpc.call('thread/list', {
        ...(folder ? { cwd: folder } : {}),
        archived: false,
        currentAccountOnly: true,
        sourceKinds: sources,
        sortKey: 'updated_at',
        limit: all || id ? 100 : 60,
        cursor,
      })
      data.push(...page.data)
      cursor = page.nextCursor
      if (!all && (!id || page.data.some((t) => t.id === id))) break
      if (cursor && seen.has(cursor)) throw Error('会话列表分页异常，请重试')
      seen.add(cursor)
    } while (cursor)
    return data
      .filter(
        (t) =>
          t.cwd &&
          (!folder || canonical(t.cwd) === canonical(folder)) &&
          !t.parentThreadId &&
          sources.includes(t.source) &&
          (t.originator !== 'community_nova' || t.threadSource === 'nova_mobile') &&
          (!id || t.id === id) &&
          !t.ephemeral &&
          !t.archived &&
          (!this.hub.sessions.has(t.id) || this.hub.sessions.get(t.id).desktop),
      )
      .map((t) => ({
        id: t.id,
        ...(all ? { cwd: t.cwd } : {}),
        title: (t.name || t.preview || 'Codex 会话').trim().slice(0, 80),
        pinnedAt: t.section?.id === pinnedSection ? t.sectionEnteredAt || 1 : undefined,
        customSection: t.section && t.section.id !== pinnedSection ? true : undefined,
        model: t.model || '跟随电脑',
        effort: t.reasoningEffort || '',
        updatedAt: t.updatedAt,
        recency: t.recencyAt || t.updatedAt,
        desktopStatus: t.status,
      }))
  }
  rememberTurn(id, turn) {
    const entry = this.#cache.get(id)
    if (!entry || !turn?.items?.length) return
    const parts = turn.items
      .filter(
        (i) =>
          (i?.type === 'userMessage' &&
            Array.isArray(i.content) &&
            i.content.every((p) => p.type === 'text')) ||
          i?.type === 'agentMessage',
      )
      .slice(-4)
    const { messages } = transcript(parts, this.#catalog.get(id)?.cwd || this.hub.cwd, id)
    entry.tail = messages
      .filter((m) => m.text && !m.attachments?.length)
      .slice(-3)
      .map(({ role, text }) => ({ role, text: text.length > 1200 ? '…' + text.slice(-1200) : text }))
    entry.tailAt = Date.now()
  }
  async previews(ids, valid) {
    if (!Array.isArray(ids) || ids.length > 4) throw Error('预览数量超限')
    const wanted = [...new Set(ids)].filter((id) => valid(id) && this.#cache.has(id))
    if (!wanted.length) return []
    const visible = new Set((await this.list(undefined, true)).map((t) => t.id))
    const items = await Promise.all(
      wanted.map(async (id) => {
        if (!visible.has(id) || !valid(id)) return
        try {
          const entry = this.#cache.get(id)
          if (entry?.tail?.length && Date.now() - entry.tailAt < 90000)
            return { id, messages: entry.tail }
          const { data } = await this.hub.rpc.call('thread/turns/list', {
            threadId: id,
            limit: 2,
            itemsView: 'summary',
            sortDirection: 'desc',
            deferImages: true,
          })
          if (!valid(id)) return
          this.rememberTurn(id, { items: data.reverse().flatMap((t) => t.items) })
          if (entry?.tail?.length) return { id, messages: entry.tail }
        } catch {}
      }),
    )
    return items.filter((item) => item && valid(item.id))
  }
  async configure(body, valid) {
    const entry = this.#cache.get(body.id)
    const check = () => {
      if (!entry || !this.hub.writable || this.#cache.get(body.id) !== entry || !valid())
        throw Error(unavailable)
    }
    check()
    const s = entry.session
    if (s.busy || s.running || s.queued) throw Error('等当前任务和排队消息结束后再切换')
    s.busy = true
    try {
      const result = await updateThreadModel(
        this.hub,
        body,
        check,
        this.hub.phone?.owner(body.id) || entry.owner,
      )
      check()
      if (!result.needsDesktop) Object.assign(s, result)
      return result
    } finally {
      this.#generation++
      this.#checked = 0
      entry.checked = 0
      s.busy = false
      this.hub.version++
    }
  }
  async manage({ id, action, name, confirmed }, valid) {
    const entry = this.#cache.get(id)
    const check = () => {
      if (!entry || !this.hub.writable || this.#cache.get(id) !== entry || !valid())
        throw Error(unavailable)
    }
    check()
    if (entry.session.busy) throw Error('会话正在更新')
    const [thread] = await this.list(id)
    check()
    if (!thread) throw Error(unavailable)
    const rpc = this.hub.rpc
    const params = { threadId: id }
    let method
    if (action === 'rename') {
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.trim().length > 80 ||
        /[\x00-\x1f\x7f]/.test(name)
      )
        throw Error('请输入 1 到 80 个字符的单行会话名称')
      method = 'thread/name/set'
      params.name = name.trim()
    } else if (action === 'pin' || action === 'unpin') {
      if (thread.customSection && (action !== 'pin' || confirmed !== true))
        throw Error('该会话位于自定义分组，请刷新后确认移出分组')
      if (!!thread.pinnedAt === (action === 'pin')) return { id }
      method = 'thread/section/move'
      params.sectionId = action === 'pin' ? pinnedSection : null
    } else if (action === 'archive' && confirmed === true) {
      const busy = '会话仍在运行或有排队消息，结束后再归档'
      const s = entry.session
      if (s.busy || s.queued || s.running || thread.desktopStatus?.type === 'active') throw Error(busy)
      const [turns, queue] = await Promise.all([
        rpc.call('thread/turns/list', {
          threadId: id,
          sortDirection: 'desc',
          itemsView: 'summary',
          limit: 1,
          deferImages: true,
        }),
        rpc.call('thread/queue/list', { threadId: id, limit: 1 }),
      ])
      const turn = turns.data[0]
      if (
        s.busy ||
        s.queued ||
        s.running ||
        queue.data.length ||
        (turn && (turn.completedAt == null || turn.status === 'inProgress'))
      )
        throw Error(busy)
      method = 'thread/archive'
    } else throw Error('无效的会话操作')
    check()
    try {
      await rpc.call(method, params)
    } catch (e) {
      if (/active writer/i.test(e.message))
        throw Error('电脑端仍占用这条会话，请在电脑端归档或关闭该会话后再试')
      throw Error('Codex 未能完成操作，请刷新会话后重试')
    }
    if (this.#cache.get(id) === entry) {
      this.#generation++
      this.#checked = 0
      if (action === 'archive') this.remove(id)
      else {
        if (action === 'rename') entry.session.title = params.name
        else {
          entry.session.pinnedAt = action === 'pin' ? Math.floor(Date.now() / 1000) : undefined
          entry.session.customSection = undefined
        }
        this.hub.version++
      }
    }
    return { id }
  }
  async share(id) {
    if (typeof id !== 'string' || !id) throw new Error(unavailable)
    const [thread] = await this.list(id, !!this.hub.installed)
    if (!thread) throw new Error(unavailable)
    if (!this.#cache.has(id)) {
      if (this.#cache.size >= 10) throw new Error('最多同时共享 10 条电脑会话')
      if (this.hub.installed) {
        this.#catalog.set(id, thread)
        const { cwd, ...summary } = thread
        this.#add({ ...summary, project: basename(cwd), projectKey: projectKey(cwd) }, '同步中')
      } else this.#add(thread, '同步中')
    }
    await this.sync(id, true)
    if (!this.#cache.has(id)) throw new Error(unavailable)
    if (this.#cache.get(id).session.activity === '同步失败') {
      this.remove(id)
      throw new Error('无法读取该会话。请确保电脑端 Codex 已更新并打开该对话。')
    }
    return { id }
  }
  #add(thread, activity) {
    const id = thread.id
    const s = {
      ...thread,
      agent: 'codex',
      desktop: true,
      running: false,
      activity,
      messages: [],
    }
    this.#cache.set(id, { session: s, checked: 0, pending: new Map(), requests: new Map() })
    this.hub.sessions.set(id, s)
    this.hub.version++
  }
  remove(id) {
    this.hub.phone?.reset(id)
    this.#catalog.delete(id)
    if (!this.#cache.delete(id)) return
    this.hub.sessions.delete(id)
    this.hub.version++
  }
  clear() {
    this.#generation++
    this.#catalog.clear()
    this.#checked = 0
    for (const id of this.#cache.keys()) this.remove(id)
  }
  async sync(id, force = false) {
    const entry = this.#cache.get(id)
    if (!entry) return
    if (entry.sync) return entry.sync
    if (!force && Date.now() - entry.checked < 1100) return
    entry.sync = this.#read(entry)
      .catch(() => {
        if (entry.session.activity !== '同步失败') {
          entry.session.activity = '同步失败'
          this.hub.version++
        }
      })
      .finally(() => {
        entry.checked = Date.now()
        entry.sync = null
      })
    return entry.sync
  }
  async checkQueue(threadId) {
    const entry = this.#cache.get(threadId)
    if (!entry?.pending.size) return
    const pending = await this.hub.rpc.call('thread/queue/list', { threadId, limit: 100 })
    for (const [key, item] of entry.pending)
      if (!pending.data.some((q) => q.id === item.queueId)) entry.pending.delete(key)
    if (entry.session.queued !== entry.pending.size) {
      entry.session.queued = entry.pending.size
      this.hub.version++
    }
  }
  async #read(entry) {
    const s = entry.session,
      threadId = s.id
    const [info] = await this.list(threadId)
    if (!info) {
      if (this.#cache.get(threadId) === entry) this.remove(threadId)
      return
    }
    const rpc = this.hub.rpc
    // Another process may label an unfinished turn "interrupted". Never resume it here.
    const { data: turns } = await rpc.call('thread/turns/list', {
      threadId,
      limit: 24,
      itemsView: 'summary',
      sortDirection: 'desc',
      deferImages: true,
    })
    const latest = turns[0]
    const previous = turns
      .slice(1)
      .reverse()
      .flatMap((t) => t.items)
    let latestItems = latest?.items || []
    if (latest) {
      const { data } = await rpc.call('thread/items/list', {
        threadId,
        turnId: latest.id,
        limit: 80,
        sortDirection: 'desc',
        deferImages: true,
        deferOutput: { commandExecution: true, mcpToolCall: true },
      })
      const tail = data.map((x) => x.item).reverse()
      const seen = new Set(tail.map((i) => i.id))
      latestItems = [...latestItems.filter((x) => x.type === 'userMessage' && !seen.has(x.id)), ...tail]
    }
    const { messages, entries } = transcript(
      [...previous, ...latestItems],
      this.#catalog.get(threadId)?.cwd || this.hub.cwd,
      threadId,
    )
    if (this.#cache.get(threadId) !== entry) return
    entry.files = entries
    await this.checkQueue(threadId)
    for (const item of entry.pending.values()) {
      messages.push(item.message)
      for (const [key, file] of item.entries) entries.set(key, file)
    }
    const activity = s.phase
      ? s.activity
      : entry.pending.size
        ? '等待电脑接收'
        : latest?.completedAt == null && latest
          ? '等待结果'
          : '已同步'
    if (this.#cache.get(threadId) !== entry) return
    if (
      s.activity !== activity ||
      s.model !== info.model ||
      s.title !== info.title ||
      s.effort !== info.effort ||
      JSON.stringify(s.messages) !== JSON.stringify(messages)
    ) {
      Object.assign(s, info, { messages, activity })
      this.hub.version++
    }
  }
  async attachment(id, key, offset) {
    const entry = this.#cache.get(id)
    const source = entry?.files?.get(key)
    if (!source || !(await this.list(id))[0] || this.#cache.get(id) !== entry)
      throw Error('会话或附件不可用')
    const result = await readPart(source, offset)
    if (this.#cache.get(id) !== entry || !entry.files?.has(key)) throw Error('附件已不再共享')
    return result
  }
  async enqueue(id, input, requestId, background) {
    const entry = this.#cache.get(id)
    if (!entry || !this.hub.writable) throw new Error('当前为只读共享，请在电脑启动可写模式并重新共享')
    if (typeof requestId !== 'string' || !/^[a-z0-9-]{16,64}$/i.test(requestId))
      throw new Error('缺少消息标识')
    if (entry.requests.has(requestId)) return entry.requests.get(requestId)
    if (entry.session.busy) throw new Error('请等待上一条消息提交')
    const task = this.#submit(entry, input, background, requestId)
    entry.requests.set(requestId, task)
    if (entry.requests.size > 200) entry.requests.delete(entry.requests.keys().next().value)
    try {
      return await task
    } finally {
      entry.session.busy = false
      this.hub.version++
    }
  }
  async #submit(entry, input, background, requestId) {
    const { id } = entry.session
    entry.session.busy = true
    const [info] = await this.list(id)
    if (!info || this.#cache.get(id) !== entry) throw new Error(unavailable)
    const valid = () =>
      !!background && this.hub.writable && this.#cache.get(id) === entry && background.valid()
    if (background) {
      if (!valid()) throw Error(unavailable)
      if (
        background.model &&
        (background.model !== info.model || (background.effort || '') !== info.effort)
      ) {
        // No input or files consumed yet. A retry with the refreshed selection is safe.
        entry.requests.delete(requestId)
        throw Error('会话设置已更新，请确认模型和推理强度后再发送')
      }
    }
    const uploading = typeof input === 'function'
    if (uploading) input = await input()
    if (this.#cache.get(id) !== entry || (background && !valid())) throw new Error(unavailable)
    const clientUserMessageId = randomUUID()
    const owner = this.hub.phone?.owner(id)
    const { queuedSubmission } = await (owner || this.hub.rpc).call('thread/queue/add', {
      threadId: id,
      input,
      clientUserMessageId,
    })
    const { messages, entries } = uploading
      ? transcript([{ type: 'userMessage', content: input }], this.hub.cwd, id)
      : { messages: [{ text: input[0].text }], entries: new Map() }
    entry.pending.set(clientUserMessageId, {
      queueId: queuedSubmission.id,
      message: { ...messages[0], role: 'queued' },
      entries,
    })
    entry.session.queued = entry.pending.size
    if (!entry.session.running) entry.session.activity = '等待电脑接收'
    entry.checked = 0
    if (owner) return { id, queued: true, controlled: true }
    if (valid() && info.desktopStatus?.type === 'notLoaded') {
      delete entry.session.backgroundNote
      if (!entry.receiving) {
        entry.receiving = receiveQueued({
          hub: this.hub,
          entry,
          valid,
          approvals: background.mobileApprovals ? this.hub.phone?.approvals : undefined,
        })
          .catch(() => {
            if (valid() && entry.pending.size) {
              entry.session.backgroundNote = '后台接收未确认，消息已入队，请勿重复发送。'
              this.hub.version++
            }
          })
          .finally(() => {
            entry.receiving = null
          })
      }
      return { id, queued: true, background: true }
    }
    return { id, queued: true }
  }
}
