import { CursorACP, cursorCLI, loginPending } from './cursor-acp.mjs'

// Desktop-only diagnostics. Never send identities, raw session headers or auth data to the UI.
export async function checkCodex(rpc) {
  if (!rpc || rpc.closed) return 'offline'
  let timer
  try {
    const result = await Promise.race([
      rpc.call('account/read', { refreshToken: false }),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 8000)
      }),
    ])
    if (!result) return 'unknown'
    return result.account || result.requiresOpenaiAuth === false ? 'ready' : 'login'
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
  }
}
export async function checkCursor(connect = connectACP) {
  let client
  try {
    client = connect()
    if (!client) return 'missing'
    await client.initialize()
    const data = await client.call('session/list', {}, 11000)
    return Array.isArray(data?.sessions) ? 'ready' : 'unknown'
  } catch (e) {
    return e.message?.includes('登录 Cursor Agent') ? 'login' : 'unknown'
  } finally {
    client?.close()
  }
}
function connectACP() {
  const cli = cursorCLI()
  if (!cli) return null
  return new CursorACP(
    (m) => {
      if (m.id != null) throw Error('unexpected request')
    },
    () => {},
    cli,
  )
}
export async function checkSetup(apps, rpc, connect = connectACP) {
  const [items, codex, cursor] = await Promise.all([
    apps.list().catch(() => []),
    checkCodex(rpc),
    checkCursor(connect),
  ])
  const state = (id) => items.find((a) => a.id === id)?.state || 'unknown'
  return {
    codex,
    cursor,
    pending: loginPending(),
    ...(items.some((x) => x.id === 'doubao') ? { doubaoApp: state('doubao') } : {}),
    codexApp: state('codex'),
    cursorApp: state('cursor'),
    workbuddyApp: state('workbuddy'),
  }
}
