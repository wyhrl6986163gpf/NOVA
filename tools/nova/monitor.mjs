import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { readActivity } from './task-stats.mjs'

const working = new Set(['thinking', 'executing', 'attention', 'uncertain'])
const tools = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'collabAgentToolCall',
  'webSearch',
  'imageView',
  'imageGeneration',
])
const labels = {
  thinking: '处理中',
  executing: '执行工具',
  queued: '已排队',
  attention: '待确认',
  failed: '失败',
  done: '已完成',
  interrupted: '已中断',
  uncertain: '状态待确认',
  idle: '待命',
}
export function classify(turn, status, latest, now, changed) {
  if (!turn) return 'idle'
  if (turn.completedAt != null) {
    if (turn.error || turn.status === 'failed') return 'failed'
    if (turn.status === 'interrupted') return 'interrupted'
    return turn.status === 'completed' ? 'done' : 'idle'
  }
  if (turn.status === 'failed' && turn.error) return 'failed'
  if (
    status?.type === 'active' &&
    status.activeFlags?.some((x) => ['waitingOnApproval', 'waitingOnUserInput'].includes(x))
  )
    return 'attention'
  if (latest?.status === 'inProgress' && latest.type === 'requestUserInput') return 'attention'
  // A second app-server reports live turns as interrupted until a completion timestamp is committed.
  if (status?.type !== 'active' && turn.status !== 'inProgress' && now - changed > 180)
    return 'uncertain'
  if (latest && tools.has(latest.type) && latest.status === 'inProgress') return 'executing'
  return 'thinking'
}

export class Monitor {
  #last = 0
  #scan
  #started = Math.floor(Date.now() / 1000)
  #cursor = 0
  #history = []
  #observed = new Map()
  #epoch = randomUUID()
  constructor(hub) {
    this.hub = hub
  }
  #testIndex = 0
  #confirmed = false
  attention(id) {
    this.#history.push({ index: ++this.#cursor, id, phase: 'attention' })
    if (this.#history.length > 100) this.#history.shift()
  }
  testCompletion(id) {
    this.#testIndex = ++this.#cursor
    this.#confirmed = false
    this.#history.push({ index: this.#cursor, id, phase: 'done' })
    if (this.#history.length > 100) this.#history.shift()
  }
  get testStatus() {
    return !this.#testIndex ? 'idle' : this.#confirmed ? 'acknowledged' : 'pending'
  }
  accepts(cursor) {
    if (typeof cursor !== 'string' || !cursor.startsWith(this.#epoch + ':')) return false
    const position = Number(cursor.split(':')[1])
    return Number.isSafeInteger(position) && position >= 0 && position <= this.#cursor
  }
  async refresh(all, allowed) {
    if (this.#scan) return this.#scan
    if (Date.now() - this.#last < 2500) return
    this.#scan = this.#update(all, allowed)
      .then(() => {
        this.#last = Date.now()
      })
      .finally(() => {
        this.#scan = null
      })
    return this.#scan
  }
  async #update(all, allowed) {
    const { desktopThreads: threads, sessions } = this.hub
    if (all) await threads.catalog()
    const now = Math.floor(Date.now() / 1000)
    for (const id of this.#observed.keys()) if (!allowed(id)) this.#observed.delete(id)
    const targets = [...sessions.values()]
      .filter((s) => s.desktop && allowed(s.id))
      .sort((a, b) => (b.recency || b.updatedAt || 0) - (a.recency || a.updatedAt || 0))
    for (const [i, s] of targets.entries()) {
      const prev = this.#observed.get(s.id)
      const recency = s.recency || s.updatedAt || 0
      if (s.phase === 'uncertain' && !s.queued && prev?.recency === recency && now - prev.checked < 8)
        continue
      if (
        all &&
        s.desktopStatus?.type !== 'active' &&
        !s.queued &&
        !working.has(s.phase) &&
        s.phase !== 'queued' &&
        prev?.recency === recency &&
        now - prev.checked < (i < 3 ? 9 : 60)
      )
        continue
      if (
        all &&
        i >= 6 &&
        now - recency > 86400 &&
        s.desktopStatus?.type !== 'active' &&
        !s.queued &&
        !working.has(s.phase) &&
        s.phase !== 'queued' &&
        (!prev || prev.recency === recency)
      )
        continue
      try {
        const info = all ? s : (await threads.list(s.id))[0]
        if (!info) {
          threads.remove(s.id)
          continue
        }
        const { data } = await this.hub.rpc.call('thread/turns/list', {
          threadId: s.id,
          limit: 1,
          itemsView: 'summary',
          sortDirection: 'desc',
          deferImages: true,
        })
        const turn = data[0]
        const valid = () => allowed(s.id) && sessions.get(s.id) === s
        const activity =
          turn && (turn.completedAt == null || i < 6 || prev?.activity?.turnId === turn.id)
            ? await readActivity(this.hub.rpc, s.id, turn, prev?.activity, valid).catch(() => undefined)
            : undefined
        const latest = activity?.latest
        if (s.queued) await threads.checkQueue(s.id)
        if (!allowed(s.id) || sessions.get(s.id) !== s) continue
        threads.rememberTurn?.(s.id, turn)
        const stamp = turn?.id + '-' + latest?.id + '-' + latest?.status
        const changed =
          prev?.stamp === stamp
            ? prev.changed
            : prev
              ? now
              : Math.max(turn?.startedAt || 0, recency, latest?.observed || 0)
        const phase = classify(turn, info.desktopStatus, latest, now, changed)
        const event = turn?.id + ':' + phase
        this.#observed.set(s.id, { stamp, changed, recency, checked: now, event, activity })
        if (
          prev?.event !== event &&
          !(phase === 'attention' && this.hub.phone?.approvals.has(s.id)) &&
          ['done', 'failed', 'attention', 'interrupted'].includes(phase) &&
          (prev || phase === 'attention' || (turn.completedAt || 0) >= this.#started)
        ) {
          this.#history.push({ index: ++this.#cursor, id: s.id, phase })
          if (this.#history.length > 100) this.#history.shift()
        }
        const display = s.queued && !working.has(phase) ? 'queued' : phase
        const label = labels[display]
        const running = display === 'thinking' || display === 'executing'
        const stats = display === 'queued' ? undefined : activity?.summary
        if (
          s.phase !== display ||
          s.activity !== label ||
          s.running !== running ||
          s.startedAt !== turn?.startedAt ||
          s.endedAt !== turn?.completedAt ||
          s.durationMs !== turn?.durationMs ||
          JSON.stringify(s.stats) !== JSON.stringify(stats)
        ) {
          Object.assign(s, {
            phase: display,
            activity: label,
            running,
            startedAt: turn?.startedAt,
            endedAt: turn?.completedAt,
            durationMs: turn?.durationMs,
            stats,
          })
          this.hub.version++
        }
      } catch {
        if (sessions.get(s.id) === s && s.phase !== 'uncertain') {
          Object.assign(s, { phase: 'uncertain', activity: labels.uncertain, running: false })
          this.hub.version++
        }
      }
    }
  }
  async watch(cursor, refresh, allowed, signal) {
    if (this.#testIndex && this.accepts(cursor) && Number(cursor.split(':')[1]) >= this.#testIndex)
      this.#confirmed = true
    const until = Date.now() + 19000
    do {
      if (signal.aborted) throw Error('closed')
      await refresh()
      const next = this.#epoch + ':' + this.#cursor
      if (cursor !== next || Date.now() >= until) {
        const since =
          typeof cursor === 'string' && cursor.startsWith(this.#epoch + ':')
            ? Number(cursor.split(':')[1])
            : this.#cursor
        const events = this.#history
          .filter((e) => e.index > since && allowed(e.id))
          .map(({ id, phase }) => ({ id, phase }))
        return { cursor: next, events }
      }
      await delay(1300, undefined, { signal })
    } while (true)
  }
}
