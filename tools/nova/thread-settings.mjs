import { Codex } from './codex.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { join } from 'node:path'

const changed = '电脑上的模型或强度已变化，请刷新后重新选择'
const busy = '请等当前任务和排队消息结束后再切换'
const occupied = '会话被电脑占用，未确认切换。锁屏时请点右上角「手机接管」创建分支。'
const unconfirmed = '未确认切换结果，已重新读取电脑设置'
const matches = (thread, model, effort) =>
  thread.model === model && (thread.reasoningEffort || '') === effort

// Only use native controls for the visible, uniquely named desktop conversation.
// Never launch another turn, change ownership or send text through the composer.
async function visibleMenu(hub, thread, params, check, navigate) {
  if (process.platform !== 'win32' || !thread.name || thread.name.length > 80) throw Error(occupied)
  const threads = await hub.desktopThreads.list(undefined, true)
  const candidates = threads.filter((t) => t.title === thread.name)
  if (candidates.length !== 1 || candidates[0].id !== thread.id) throw Error(occupied)
  check()
  const input = {
    title: thread.name,
    threadId: thread.id,
    navigate,
    original: thread.model,
    before: thread.reasoningEffort,
    model: params.model,
    effort: params.effort,
  }
  const exe = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const file = fileURLToPath(new URL('./composer-settings.ps1', import.meta.url))
  const { stdout } = await promisify(execFile)(
    exe,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
    {
      windowsHide: true,
      timeout: 16000,
      env: { ...process.env, NOVA_PICK: Buffer.from(JSON.stringify(input)).toString('base64') },
    },
  ).catch(() => ({ stdout: 'unconfirmed' }))
  if (stdout.trim() === 'hidden' && !navigate) return false
  if (['unavailable', 'hidden'].includes(stdout.trim())) throw Error(occupied)
  if (stdout.trim() !== 'ok') throw Error(unconfirmed)
  return true
}

export async function updateThreadModel(hub, body, check, backgroundOwner) {
  const { id: threadId, model, effort = '', beforeModel, beforeEffort } = body
  const target = hub.models.find((m) => m.id === model)
  if (
    !target ||
    typeof effort !== 'string' ||
    (target.efforts.length ? !target.efforts.includes(effort) : !!effort)
  )
    throw Error('请选择电脑支持的模型和推理强度')
  const [entry] = await hub.desktopThreads.list(threadId)
  check()
  if (!entry) throw Error('会话已不再共享')
  const read = async (rpc) => (await rpc.call('thread/read', { threadId, includeTurns: false })).thread
  const current = await read(hub.rpc)
  const assertSame = (t, resumed = false) => {
    check()
    const missingModel = !current.model && beforeModel === '跟随电脑'
    const modelOk = missingModel ? !t.model || resumed : t.model === beforeModel
    const effortOk =
      (t.reasoningEffort || '') === beforeEffort ||
      (resumed && !beforeEffort && !current.reasoningEffort)
    if (t.id !== threadId || t.archived || !modelOk || !effortOk) throw Error(changed)
    if (t.status?.type === 'active') throw Error(busy)
  }
  assertSame(current)
  if (matches(current, model, effort)) return { model, effort }
  const idle = async () => {
    const [turns, queue] = await Promise.all([
      hub.rpc.call('thread/turns/list', {
        threadId,
        limit: 1,
        itemsView: 'summary',
        deferImages: true,
        sortDirection: 'desc',
      }),
      hub.rpc.call('thread/queue/list', { threadId, limit: 1 }),
    ])
    const last = turns.data[0]
    if (queue.data.length || (last && (last.completedAt == null || last.status === 'inProgress')))
      throw Error(busy)
    check()
  }
  await idle()
  const params = { threadId, model, effort: effort || undefined }
  let worker
  try {
    let owner = backgroundOwner || hub.rpc
    if (!backgroundOwner && current.status?.type === 'notLoaded') {
      // A temporary client releases the writer after the persisted value is verified.
      worker = new Codex(hub.cwd)
      await worker.initialize()
      await idle()
      assertSame(await read(hub.rpc))
      try {
        await worker.call('thread/resume', { threadId, excludeTurns: true })
        owner = worker
      } catch (e) {
        if (!/active writer/i.test(e.message))
          throw Error('电脑暂时无法加载此会话，请在 Codex 中打开后重试')
        worker.close()
        worker = null
        owner = null
      }
      await idle()
    }
    assertSame(await read(owner || hub.rpc), !!worker)
    if (owner) {
      await owner.call('thread/settings/update', params).catch(() => {
        throw Error('Codex 未接受本次模型设置')
      })
    } else if (!(await visibleMenu(hub, current, params, check, body.openDesktop === true))) {
      if (body.allowPrompt === true) return { needsDesktop: true }
      throw Error(occupied)
    }
    for (let i = 0; i < 12; i++) {
      if (i) await delay(250)
      check()
      if (matches(await read(hub.rpc), model, effort)) return { model, effort }
    }
    throw Error(unconfirmed)
  } finally {
    worker?.close()
  }
}
