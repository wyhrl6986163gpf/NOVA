import { setTimeout as delay } from 'node:timers/promises'
import { reviewPolicy } from './phone-control.mjs'
import { Codex } from './codex.mjs'

// A durable submission already exists. Resume the exact thread if no owner picked it up.
// Do not pass the prompt again or override permissions, cwd or model. Only mobile-capable clients can review.
export async function receiveQueued({
  hub,
  entry,
  valid,
  approvals,
  makeWorker = () => new Codex(hub.cwd),
  wait = delay,
}) {
  const threadId = entry.session.id
  const queue = async (rpc) => (await rpc.call('thread/queue/list', { threadId, limit: 100 })).data
  const eligible = async () => {
    if (!valid() || !entry.pending.size) return false
    const ids = new Set([...entry.pending.values()].map((v) => v.queueId))
    const [pending, turns] = await Promise.all([
      hub.rpc.call('thread/queue/list', { threadId, limit: 100 }),
      hub.rpc.call('thread/turns/list', {
        threadId,
        limit: 1,
        sortDirection: 'desc',
        itemsView: 'summary',
        deferImages: true,
      }),
    ])
    const last = turns.data[0]
    return (
      valid() &&
      !pending.nextCursor &&
      pending.data.length > 0 &&
      pending.data.every((q) => ids.has(q.id)) &&
      (!last || (last.completedAt != null && last.status !== 'inProgress'))
    )
  }
  await wait(900)
  if (!(await eligible())) return
  const worker = makeWorker()
  let running = false,
    blocked = false
  const note = (message) => {
    if (!valid()) return
    entry.session.backgroundNote = message
    hub.version++
  }
  worker.on('event', ({ method, id, params }) => {
    if (params?.threadId === threadId) {
      if (method === 'turn/started') running = true
      if (method === 'turn/completed') running = false
    }
    if (id == null || approvals) return
    blocked = true
    note('后台任务需要交互，未自动批准。请查看会话中的处理结果。')
    if (method.endsWith('/requestApproval')) worker.send({ id, result: { decision: 'decline' } })
    else worker.send({ id, error: { code: -32601, message: 'Interactive request unavailable' } })
  })
  try {
    await worker.initialize()
    const [listed] = await hub.desktopThreads.list(threadId)
    if (!listed || listed.id !== threadId || !valid() || !(await eligible())) return
    approvals?.bind(worker, threadId, valid)
    const { thread } = await worker
      .call('thread/resume', { threadId, excludeTurns: true, ...(approvals ? reviewPolicy : {}) })
      .catch((e) => {
        if (/active writer/i.test(e.message)) return {}
        throw e
      })
    if (!thread || thread.id !== threadId) return
    entry.owner = worker
    entry.checked = 0
    let idle = 0,
      stalled = 0
    while (!worker.closed) {
      await wait(1100)
      const { thread: live } = await worker.call('thread/read', { threadId, includeTurns: false })
      if (approvals?.has(threadId) || running || live.status?.type === 'active' || entry.session.busy) {
        idle = 0
        stalled = 0
        continue
      }
      if ((await queue(worker)).length) {
        idle = 0
        if (++stalled < 12) continue
        if (!blocked) note('消息仍在原会话队列，请勿重复发送。')
        return
      }
      if (running || entry.session.busy) {
        idle = 0
        continue
      }
      if (++idle >= 2) return
    }
  } finally {
    if (entry.owner === worker) delete entry.owner
    entry.checked = 0
    worker.close()
  }
}
