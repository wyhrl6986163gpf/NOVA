import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { Apps } from './agents.mjs'
import { connectDsh, connectClaude } from './cursor-acp.mjs'
import { CursorControl } from './cursor-control.mjs'
import { WorkBuddyControl } from './workbuddy.mjs'

const actions = ['catalog', 'open', 'new', 'opening', 'state', 'send', 'cancel', 'decide', 'configure']
const legacy = new Map(
  actions.map((action) => ['cursor' + action[0].toUpperCase() + action.slice(1), action]),
)
export function agentOperation(b) {
  if (b.op === 'agentList' || b.op === 'agentLaunch') return { op: b.op, agent: b.agent }
  const action = legacy.get(b.op)
  if (action) return { ...b, op: 'agentSession', agent: 'cursor', action }
  if (b.op === 'agentSession' && actions.includes(b.action) && typeof b.agent === 'string') return b
}
export const changesAgent = (b) =>
  b.op === 'agentLaunch' || ['new', 'send', 'cancel', 'decide', 'configure'].includes(b.action)

// One independently revocable queue per agent, including long cold starts.
class Channel {
  #opening
  #busy = false
  #directory
  constructor(name, adapter) {
    this.name = name
    this.adapter = adapter
  }
  reset() {
    this.#opening = null
    this.adapter.reset()
  }
  async run(body, valid) {
    if (body.action === 'opening') {
      const job = this.#opening
      if (!job || body.ticket !== job.ticket || Date.now() > job.expires)
        throw Error('会话准备已过期，请重新打开')
      if (job.done) {
        this.#opening = null
        return job.result
      }
      return { opening: job.ticket }
    }
    // A tap on a cached row may race the passive refresh. Only wait for that
    // specific read, and check the original grant again before opening.
    if (body.action === 'open' && this.#directory) {
      await this.#directory.catch(() => {})
      if (!valid()) throw Error('授权已失效')
    }
    if (this.#busy) throw Error('正在同步 ' + this.name + '，请稍后重试')
    if (body.action === 'open' || body.action === 'new') this.#opening = null
    if (body.waitForSession === true && ['open', 'new'].includes(body.action)) {
      const job = (this.#opening = { ticket: randomUUID(), expires: Date.now() + 180000 })
      this.#busy = true
      const task = this.adapter
        .handle(body, valid)
        .catch((e) => ({ error: e.message }))
        .then((result) => {
          if (this.#opening === job && valid()) {
            job.result = result
            job.done = true
          }
          return result
        })
        .finally(() => {
          this.#busy = false
        })
      // A cold launch can take longer than a relay exchange. Start once, then poll by ticket.
      const result = await Promise.race([task, wait(1200, { opening: job.ticket })])
      if (!result.opening && this.#opening === job) this.#opening = null
      return result
    }
    this.#busy = true
    try {
      const task = this.adapter.handle(body, valid)
      if (body.action === 'catalog' && body.directory === true) this.#directory = task
      return await task
    } finally {
      this.#directory = undefined
      this.#busy = false
    }
  }
}

export class AgentRegistry {
  #channels = new Map()
  constructor(
    projects,
    apps = new Apps(),
    providers = [
      { id: 'codex', name: 'Codex', mode: 'codex' },
      {
        id: 'cursor',
        name: 'Cursor',
        mode: 'acp',
        adapter: new CursorControl(projects),
        features: ['catalog', 'open', 'new', 'send', 'state', 'cancel', 'decide', 'configure', 'editor'],
      },
      {
        id: 'claude',
        name: 'Claude Code',
        mode: 'acp',
        adapter: Object.assign(
          new CursorControl(
            () => [],
            async () => [],
            connectClaude,
          ),
          { label: 'Claude Code' },
        ),
        features: ['catalog', 'open', 'new', 'send', 'state', 'cancel', 'decide', 'configure'],
      },
      { id: 'doubao', name: '豆包工作', mode: 'desktop', features: [] },
      {
        id: 'dsh',
        name: 'DSH',
        mode: 'acp',
        adapter: new CursorControl(
          () => [],
          async () => [],
          connectDsh,
          true,
        ),
        features: ['catalog', 'open', 'new', 'send', 'state', 'cancel', 'decide', 'configure'],
      },
      {
        id: 'workbuddy',
        name: 'WorkBuddy',
        mode: 'desktop',
        adapter: new WorkBuddyControl(),
        features: ['catalog', 'open', 'new', 'state', 'send'],
      },
    ],
  ) {
    this.apps = apps
    for (const entry of providers) {
      if (this.#channels.has(entry.id)) throw Error('智能体重复')
      this.#channels.set(entry.id, {
        ...entry,
        channel: entry.adapter ? new Channel(entry.name, entry.adapter) : null,
      })
    }
  }
  paths(id) {
    return this.#channels.get(id)?.adapter?.projectPaths?.() || []
  }
  get workspaceReview() {
    return this.#channels.get('cursor')?.adapter?.workspaceReview
  }
  reset(id) {
    for (const item of this.#channels.values()) if (!id || id === item.id) item.channel?.reset()
  }
  async handle(body, valid, allowed) {
    if (!valid()) throw Error('授权已失效')
    const item = this.#channels.get(body.agent)
    if (body.op === 'agentList' || body.op === 'agentLaunch') {
      if (body.op === 'agentLaunch' && !item) throw Error('无权启动此应用')
      const rows =
        body.op === 'agentList' ? await this.apps.list() : await this.apps.launch(item.id, valid)
      if (!valid()) throw Error('授权已失效')
      return {
        api: 1,
        apps: rows.flatMap((row) => {
          const entry = this.#channels.get(row.id)
          if (!entry) return []
          const { name, mode, features = [] } = entry
          return [{ ...row, name, mode, features, enabled: allowed(row.id) }]
        }),
      }
    }
    if (!item?.channel || !allowed(item.id)) throw Error('请在电脑端 NOVA 接入中心中授权该智能体')
    if (body.action !== 'opening' && !item.features.includes(body.action))
      throw Error('该智能体不支持此操作')
    return item.channel.run(body, () => valid() && allowed(item.id))
  }
}
