import { createServer } from 'node:http'
import { readFileSync, realpathSync, existsSync } from 'node:fs'
import { Apps } from './agents.mjs'
import { ConnectionCenter } from './connection-center.mjs'
import { checkWorkBuddy } from './workbuddy.mjs'
import { checkSetup, checkCodex } from './agent-setup.mjs'
import { claudeRuntime, dshRuntime, loginCursor, cancelLogin, cursorCLI } from './cursor-acp.mjs'
import { Codex } from './codex.mjs'
import { directory } from './cursor-history.mjs'
import { Hub } from './hub.mjs'
import { RemoteHost } from './remote-host.mjs'
import { credential, loadBinding, saveBinding } from './remote-credential.mjs'
import { randomUUID } from 'node:crypto'
import QRCode from 'qrcode'
import { once } from 'node:events'
const localApps = new Apps()
const center = new ConnectionCenter({ apps: localApps, prepareCodex: connectCodex })
let checking
const address = '127.0.0.1:43926'
const download = 'https://github.com/wyhrl6986163gpf/NOVA/releases/latest'
const defaultRoot = realpathSync.native(process.cwd())
const installed = process.argv[2] === '--installed'
let startupMessage = '正在启动 NOVA…'
let rpc,
  retry,
  restoring = false,
  listening = false
// The previous one-time host has no credential export. Leave it running until a local user requests a new code.
const oldOrigin = 'http://127.0.0.1:43925'
async function legacyPost(path, token = '') {
  const res = await fetch(oldOrigin + path, {
    method: 'POST',
    headers: { Origin: oldOrigin, 'Content-Type': 'application/json', 'X-Control': token },
    body: '{}',
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
  })
  if (!res.ok) throw Error('旧版 NOVA 端口繁忙，请先关闭旧版电脑端')
  return res.json()
}
async function invite() {
  if (remote.paired || changing || restoring) throw Error('请检查绑定状态并稍后重试')
  changing = true
  try {
    if (!listening) {
      const old = await legacyPost('/status').catch((e) => {
        if (e.cause?.code !== 'ECONNREFUSED') throw e
      })
      if (old) {
        if (!old.downloadQR || typeof old.paired !== 'boolean' || !/^[-0-9a-f]{36}$/.test(old.token))
          throw Error('请先退出旧版 NOVA')
        await legacyPost('/stop', old.token)
        await new Promise((resolve) => setTimeout(resolve, 900))
      }
      remote.renew()
      listening = true
      void remote.run()
    } else remote.renew()
  } finally {
    changing = false
  }
}
let hub,
  remote,
  downloadQR,
  changing = false,
  stopTimer
const page = !installed && readFileSync(new URL('./remote.html', import.meta.url))
const js = !installed && readFileSync(new URL('./remote-ui.js', import.meta.url))
const token = randomUUID()
async function select(id, value) {
  if (remote.allProjects || changing || restoring) throw Error('正在同步会话，请稍后再试')
  changing = true
  try {
    if (value) {
      if (!remote.codexReady) throw Error('请先在接入中心连接 Codex')
      await hub.desktopThreads.share(id)
      try {
        remote.setShared(id, true)
      } catch (e) {
        hub.desktopThreads.remove(id)
        throw e
      }
    } else {
      remote.setShared(id, false)
      hub.desktopThreads.remove(id)
    }
  } finally {
    changing = false
  }
}
let closing = false
function shutdown() {
  closing = true
  clearTimeout(retry)
  cancelLogin()
  center.close()
  remote?.close()
  server.close()
  server.closeAllConnections()
  rpc?.close()
  pendingRpc?.close()
}
const server = createServer(async (req, res) => {
  const send = (code, obj, type = 'application/json') => {
    res.writeHead(code, {
      'content-type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(Buffer.isBuffer(obj) ? obj : JSON.stringify(obj))
  }
  if (req.headers.host !== address) return send(403, {})
  if (!installed && req.method === 'GET' && req.url === '/') return send(200, page, 'text/html')
  if (!installed && req.method === 'GET' && req.url === '/ui.js') return send(200, js, 'text/javascript')
  if (
    req.method !== 'POST' ||
    req.headers.origin !== 'http://' + address ||
    req.headers['content-type'] !== 'application/json'
  )
    return send(403, {})
  try {
    if (req.url === '/status' && !remote && !closing)
      return send(200, {
        token,
        starting: true,
        installed,
        message: startupMessage,
        center: center.status(),
      })
    if (req.url === '/stop' && req.headers['x-control'] === token) {
      stopTimer ??= setTimeout(shutdown, 400)
      return send(200, { ok: true })
    }
    if (!closing && req.headers['x-control'] === token) {
      if (/^\/setup\/workspace\/[0-9a-f-]{36}$/.test(req.url)) {
        const review = remote?.workspaceReview
        const script = cursorCLI()
        if (
          !review ||
          !script ||
          review.id !== req.url.split('/').at(-1) ||
          directory(review.cwd) !== review.cwd ||
          /[\u202a-\u202e\u2066-\u2069]/.test(review.cwd)
        )
          throw Error('目录请求已失效，请重新选择项目')
        return send(200, { cwd: review.cwd, script })
      }
      const setup = req.url.match(/^\/setup\/(connect|install|cancel)\/(codex|cursor|workbuddy)$/)
      const authorize = req.url.match(
        /^\/setup\/(authorize|install-authorize)\/workbuddy\/([0-9]+\.[0-9]+)$/,
      )
      if (setup || authorize) {
        const id = setup?.[2] ?? 'workbuddy'
        if (setup?.[1] === 'cancel') {
          center.clear(id)
          return send(200, { ok: true })
        }
        const owner = remote
        let authorized = false
        const valid = () =>
          !closing &&
          (!authorize ||
            authorized ||
            !!(
              owner &&
              owner === remote &&
              owner.paired &&
              owner.agentAccess &&
              owner.accessRevision === authorize[2] &&
              !owner.workbuddyAccess
            ))
        // This route exists only on the loopback control server. The phone cannot install apps.
        void center.start(id, {
          install: setup?.[1] === 'install' || authorize?.[1] === 'install-authorize',
          valid,
          grant: authorize
            ? () => {
                owner.setWorkbuddyAccess(true)
                authorized = true
              }
            : undefined,
        })
        return send(200, { ok: true })
      }
      if (req.url === '/setup/check') {
        checking ??= Promise.all([
          checkSetup(localApps, rpc),
          remote?.workbuddyAccess
            ? checkWorkBuddy(true).then(
                () => 'ready',
                () => 'desktop',
              )
            : 'unverified',
        ])
          .then(([status, workbuddy]) => ({ ...status, workbuddy }))
          .finally(() => {
            checking = null
          })
        return send(200, await checking)
      }
      if (/^\/setup\/launch\/(codex|cursor|workbuddy|doubao)$/.test(req.url)) {
        const id = req.url.split('/').at(-1)
        const apps = await localApps.launch(id, () => !closing)
        if (apps.find((a) => a.id === id)?.state === 'missing') throw Error('请先在官网安装应用')
        return send(200, { ok: true })
      }
      if (req.url === '/cursor-login' || req.url === '/setup/login/retry') {
        if (req.url === '/setup/login/retry') cancelLogin()
        await loginCursor()
        return send(200, { ok: true })
      }
    }
    if (!remote || closing) return send(503, { error: '电脑端正在启动' })
    if (req.url === '/status') {
      const invite = remote?.invitation
      const counts = new Map()
      for (const t of hub.sessions.values()) counts.set(t.project, (counts.get(t.project) || 0) + 1)
      return send(200, {
        token,
        installed,
        center: center.status(),
        accessRevision: remote.accessRevision,
        projectAccess: remote.projectAccess,
        folderConsent: remote.folderConsent,
        disconnectRefs: remote.disconnectRefs,
        codexConsent: remote.codexConsent,
        downloadQR,
        overview: remote.allProjects
          ? Array.from(counts, ([project, count]) => ({ project, count }))
          : [],
        paired: !!remote?.paired,
        alerts: remote.alerts,
        lastPhoneRequest: remote.lastPhoneRequest,
        online: !!remote?.connected,
        codexReady: remote.codexReady,
        claudeInstalled: !!claudeRuntime(),
        claudeAccess: remote.claudeAccess,
        dshInstalled: !!dshRuntime(),
        dshAccess: remote.dshAccess,
        cursorAccess: remote.cursorAccess,
        allProjects: remote.allProjects,
        agentAccess: remote.agentAccess,
        workbuddyAccess: remote.workbuddyAccess,
        workbuddyRequest: remote.workbuddyRequest,
        reviewWorkspace: remote.workspaceReview?.id,
        projects: counts.size,
        total: hub.sessions.size,
        shared: remote.allProjects
          ? []
          : remote.shared.map((id) => ({
              id,
              title: hub.sessions.get(id)?.title || '会话暂不可用',
              available: !!hub.sessions.get(id)?.desktop,
            })),
        restoring,
        standby: !listening,
        qr: invite ? await QRCode.toDataURL(JSON.stringify({...invite,relay:remote.base}), { width: 420, margin: 4 }) : null,
        expires: remote?.expires,
      })
    }
    if (req.headers['x-control'] !== token) return send(403, {})
    if (/^\/test-notification\/[0-9a-f-]{36}$/.test(req.url)) {
      remote.testNotification(req.url.split('/')[2])
      return send(200, { ok: true })
    }
    const answer = req.url.match(/^\/workbuddy\/(accept|deny)\/([0-9a-f-]{36})$/)
    if (answer) {
      const current = remote
      if (current.workbuddyRequest !== answer[2]) throw Error('连接请求已结束，请从手机重试')
      if (answer[1] === 'accept') {
        try {
          await checkWorkBuddy()
        } catch (error) {
          if (current.workbuddyRequest === answer[2]) current.finishWorkbuddyRequest(answer[2], false)
          throw error
        }
        if (closing || remote !== current) throw Error('请重新连接')
      }
      current.finishWorkbuddyRequest(answer[2], answer[1] === 'accept')
      return send(200, { ok: true })
    }
    if (req.url === '/workbuddy/enable' || req.url === '/workbuddy/disable') {
      center.clear('workbuddy')
      const current = remote
      if (req.url === '/workbuddy/enable') {
        const version = current.accessRevision
        await checkWorkBuddy()
        if (closing || current !== remote || version !== current.accessRevision)
          throw Error('绑定或授权已变化，请重新确认')
      }
      current.setWorkbuddyAccess(req.url === '/workbuddy/enable')
      return send(200, { ok: true })
    }
    const disconnect = req.url.match(
      /^\/disconnect\/(codex|cursor|workbuddy|dsh|claude)\/([a-f0-9-]{36})$/,
    )
    if (disconnect) {
      remote.disconnectAgent(disconnect[1], disconnect[2])
      if (!['dsh', 'claude'].includes(disconnect[1])) center.clear(disconnect[1])
      return send(200, { ok: true })
    }
    const projectGrant = req.url.match(/^\/projects\/(enable|disable)\/([a-f0-9-]{36})$/)
    if (projectGrant) {
      remote.setProjectAccess(projectGrant[1] === 'enable', projectGrant[2])
      return send(200, { ok: true })
    }
    const authorizeCodex = req.url.match(/^\/codex\/enable\/([a-f0-9-]{36})$/)
    if (authorizeCodex) {
      if (changing || restoring || !remote.codexReady || remote.codexConsent !== authorizeCodex[1])
        throw Error('绑定或连接状态已变更，请重新确认')
      remote.setScope(true)
      await restore()
      return send(200, { ok: true })
    }
    const claudeGrant = req.url.match(/^\/claude\/enable\/([0-9]+\.[0-9]+)$/)
    if (claudeGrant) {
      if (claudeGrant[1] !== remote.accessRevision || !claudeRuntime())
        throw Error('请检查 Claude Code 适配器和手机授权')
      remote.setClaudeAccess(true)
      return send(200, { ok: true })
    }
    const dshGrant = req.url.match(/^\/dsh\/enable\/([0-9]+\.[0-9]+)$/)
    if (dshGrant) {
      if (dshGrant[1] !== remote.accessRevision || !dshRuntime())
        throw Error('请检查 DSH 安装和手机授权')
      remote.setDshAccess(true)
      return send(200, { ok: true })
    }
    const cursorGrant = req.url.match(/^\/cursor\/(enable|disable)\/([0-9]+\.[0-9]+)$/)
    if (cursorGrant) {
      if (cursorGrant[2] !== remote.accessRevision) throw Error('授权已变更，请重新确认')
      remote.setCursorAccess(cursorGrant[1] === 'enable')
      return send(200, { ok: true })
    }
    if (req.url === '/agents/enable' || req.url === '/agents/disable') {
      remote.setAgentAccess(req.url === '/agents/enable')
      return send(200, { ok: true })
    }
    if (req.url === '/renew') await invite()
    else if (req.url === '/revoke') remote.revoke()
    else return send(404, {})
    return send(200, { ok: true })
  } catch (e) {
    send(400, { error: e.message })
  }
})
async function restore(target = hub) {
  if (!remote.codexReady) return
  restoring = true
  try {
    if (remote.allProjects) await target.desktopThreads.catalog(true)
    else
      for (const id of remote.shared) {
        if (target !== hub || closing || !remote.shared.includes(id)) break
        try {
          await target.desktopThreads.share(id)
          if (!remote.shared.includes(id)) target.desktopThreads.remove(id)
        } catch {
          console.warn('一个共享的会话暂不可用')
        }
      }
  } finally {
    restoring = false
  }
}
let workspace, pendingRpc, connecting
function backend(client = null, models = []) {
  const target = new Hub(client, models, workspace, true)
  target.installed = installed
  return target
}
// Only the Codex adapter owns a child process. A missing app or expired login
// never stops the paired transport or replaces another agent's session.
function connectCodex() {
  if (closing || !remote) return 'offline'
  if (connecting) return connecting
  if (rpc && !rpc.closed) return checkCodex(rpc)
  connecting = startCodex().finally(() => {
    connecting = undefined
  })
  return connecting
}
async function startCodex() {
  let client
  try {
    if (!existsSync(workspace) || realpathSync.native(workspace) !== workspace) return 'offline'
    client = pendingRpc = new Codex(workspace)
    await client.initialize()
    const account = await checkCodex(client)
    if (installed && account !== 'ready') return account
    const models = await client.models()
    if (closing || client.closed) return
    rpc = client
    hub = backend(rpc, models)
    remote.attachHub(hub)
    rpc.once('closed', () => {
      rpc = undefined
      if (!closing) remote.attachHub((hub = backend()))
    })
    await restore().catch(() => console.warn('Codex 会话暂时无法恢复'))
    return 'ready'
  } catch {
    return 'offline'
  } finally {
    if (client !== rpc) client?.close()
    pendingRpc = undefined
  }
}
async function start() {
  if (closing) return
  try {
    startupMessage = '正在读取绑定信息…'
    const saved = loadBinding(defaultRoot, installed)
    const root = saved.root
    workspace = installed && saved.allProjects && !existsSync(root) ? defaultRoot : root
    startupMessage = '无法初始化本机的加密凭据，请检查 Windows 用户权限。'
    hub = backend()
    const origin=process.env.NOVA_COMMUNITY_RELAY||'https://relay.invalid'
    if(!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/.test(origin)||new URL(origin).origin!==origin) throw Error('请配置自建 HTTPS 中转域名')
    remote = new RemoteHost(credential(), hub, null, origin, {
      saved,
      save: (data) => saveBinding({ ...data, root }),
    })
    listening = remote.paired
    if (listening) void remote.run()
    console.log('NOVA 2.28 · http://' + address + ' · 退出服务保留设备绑定')
    const requested = process.argv[2]
    const restoreCodex = () => !installed || remote.allProjects || remote.shared.length > 0
    retry = setInterval(() => {
      if (!rpc && !changing && !restoring && restoreCodex()) void connectCodex()
    }, 30000)
    if (restoreCodex()) {
      void Promise.resolve(connectCodex())
        .then(async () => {
          if (
            !installed &&
            requested &&
            !requested.startsWith('--') &&
            !saved.ids.includes(requested) &&
            !remote.allProjects
          )
            await select(requested, true)
        })
        .catch(() => console.warn('指定的 Codex 会话暂不可用'))
    }
  } catch (e) {
    remote?.close()
    remote = null
    if (closing) return
    console.error(e.message)
    retry = setTimeout(start, 15000)
  }
}
downloadQR = await QRCode.toDataURL(download, { width: 420, margin: 4 })
server.listen(43926, '127.0.0.1')
try {
  await once(server, 'listening')
} catch (e) {
  if (e.code !== 'EADDRINUSE') throw e
  console.log('NOVA 控制台已运行或端口被占用')
  process.exit(0)
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)
await start()
