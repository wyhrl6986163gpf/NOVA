import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function cursorCLI() {
  const home = homedir()
  const bases = [
    join(process.env.LOCALAPPDATA || home, 'cursor-agent', 'versions'),
    join(home, '.local', 'share', 'cursor-agent', 'versions'),
    join(
      process.env.APPDATA || home,
      'Cursor',
      'User',
      'globalStorage',
      'anysphere.cursor-agent-worker',
      'agent-cli',
      '.local',
      'share',
      'cursor-agent',
      'versions',
    ),
  ]
  for (const base of bases) {
    if (!existsSync(base)) continue
    for (const name of readdirSync(base)
      .filter((n) => /^\d{4}\.\d\d\.\d\d-[a-z0-9.-]+$/i.test(n))
      .sort()
      .reverse()) {
      const root = join(base, name)
      try {
        const script = join(root, 'index.js')
        if (realpathSync.native(script).toLowerCase() !== script.toLowerCase()) continue
        if (
          JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name ===
          '@anysphere/agent-cli-runtime'
        )
          return script
      } catch {}
    }
  }
}
let login
export const loginPending = () => !!login
export function cancelLogin() {
  const child = login
  login = null
  child?.kill()
}
export async function loginCursor() {
  const cli = cursorCLI()
  if (!cli) throw Error('请先在电脑安装或更新 Cursor Agent')
  if (login) throw Error('请在浏览器完成正在进行的登录')
  const child = (login = spawn(process.execPath, [cli, 'login'], {
    cwd: homedir(),
    windowsHide: true,
    stdio: 'ignore',
  }))
  const timeout = setTimeout(() => {
    if (login === child) cancelLogin()
  }, 300000)
  timeout.unref()
  child.once('close', () => {
    clearTimeout(timeout)
    if (login === child) login = null
  })
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', () => reject(Error('无法打开 Cursor 登录')))
  })
  child.unref()
}
export function dshRuntime() {
  const root = join(process.env.LOCALAPPDATA || homedir(), 'Gartbyte', 'DeepSeekHarness', 'node_modules')
  const node = join(root, 'node-win-x64', 'bin', 'node.exe')
  const cli = join(root, '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (!existsSync(node) || !existsSync(cli)) return
  return { node, cli }
}
export function claudeRuntime() {
  // Use only a deliberately installed ACP adapter. Never install packages at launch.
  const roots = [
    join(process.env.APPDATA || homedir(), 'npm', 'node_modules'),
    join(process.env.LOCALAPPDATA || homedir(), 'Gartbyte', 'ClaudeACP', 'node_modules'),
  ]
  for (const root of roots) {
    const cli = join(root, '@agentclientprotocol', 'claude-agent-acp', 'dist', 'index.js')
    if (existsSync(cli)) return cli
  }
}
export function connectClaude(event, closed) {
  const cli = claudeRuntime()
  if (!cli) throw Error('请在电脑安装 Claude Code 的 ACP 适配器')
  return new CursorACP(event, closed, cli, process.execPath, true)
}
export function connectDsh(event, closed) {
  const runtime = dshRuntime()
  if (!runtime) throw Error('请先在电脑安装 DeepSeek Harness')
  return new CursorACP(event, closed, runtime.cli, runtime.node)
}
export class CursorACP {
  #pending = new Map()
  #n = 0
  constructor(event, closed, cli = cursorCLI(), runtime, claude = false) {
    this.dsh = !!runtime && !claude
    this.label = claude ? 'Claude Code' : runtime ? 'DSH' : 'Cursor'
    if (!cli) throw Error('未检测到 Cursor Agent CLI，请先在电脑安装或更新 Cursor')
    this.event = event
    this.ended = closed
    const child = (this.child = spawn(
      runtime || process.execPath,
      claude ? [cli] : runtime ? [cli, '--profile', 'acp'] : [cli, 'acp'],
      {
        cwd: homedir(),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: runtime
          ? { ...process.env, NO_OPEN_BROWSER: '1' }
          : { ...process.env, NO_OPEN_BROWSER: '1', CURSOR_INVOKED_AS: 'cursor-agent' },
      },
    ))
    child.once('exit', () => this.close())
    child.once('error', () => this.close())
    child.stdin.on('error', () => this.close())
    const lines = createInterface({ input: child.stdout })
    lines.on('error', () => this.close())
    lines.on('line', (line) => {
      let m
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (this.closed || !m) return
      if (m.method) {
        if (m.method === 'session/update' || m.method === 'session/request_permission') {
          try {
            return this.event(m)
          } catch {
            this.close()
            return
          }
        }
        if (m.id != null)
          this.write({ id: m.id, error: { code: -32601, message: 'Unsupported by NOVA' } })
        return
      }
      const p = this.#pending.get(m.id)
      if (!p) return
      this.#pending.delete(m.id)
      clearTimeout(p.timer)
      if (m.error) {
        if (
          m.error.code === -32600 &&
          /Workspace Trust Required/i.test(m.error.message) &&
          typeof m.error.data?.workspacePath === 'string'
        ) {
          p.reject(
            Object.assign(Error('请在电脑上确认 Cursor 项目目录'), {
              workspace: m.error.data.workspacePath,
            }),
          )
          return
        }
        const login =
          /authenticat|login|sign in|not logged/i.test(m.error.message) ||
          (m.error.code === -32000 && !m.error.message)
        p.reject(
          Error(
            claude
              ? '请检查 Claude Code 登录状态与 ACP 适配器'
              : this.dsh
                ? 'DSH 未接受请求，请检查账号配置、模型或会话占用情况'
                : login
                  ? '请在电脑端 NOVA 的「接入中心」中登录 Cursor Agent，完成浏览器授权后刷新'
                  : 'Cursor 未接受本次请求，请确认会话与项目仍可用',
          ),
        )
      } else p.resolve(m.result)
    })
  }
  write(data) {
    if (!this.closed) this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
  }
  call(method, params, ms = 18000) {
    if (this.closed) return Promise.reject(Error(this.label + ' 已断开，请重新进入'))
    return new Promise((resolve, reject) => {
      const id = ++this.#n
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        reject(Error(this.label + ' 响应超时，请重新进入'))
        this.close()
      }, ms)
      this.#pending.set(id, { resolve, reject, timer })
      this.write({ id, method, params })
    })
  }
  async initialize() {
    const r = await this.call('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'nova', version: '2.28.0' },
    })
    if (this.dsh) {
      if (r?.protocolVersion !== 1 || !r.agentCapabilities?.sessionCapabilities?.resume)
        throw Error('请更新 DSH 以使用会话恢复')
      return
    }
    if (r?.protocolVersion !== 1 || !r.agentCapabilities?.loadSession)
      throw Error('请更新智能体以使用会话恢复')
  }
  close() {
    if (this.closed) return
    this.closed = true
    for (const p of this.#pending.values()) {
      clearTimeout(p.timer)
      p.reject(Error(this.label + ' 会话连接已关闭'))
    }
    this.#pending.clear()
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    this.child.kill()
    this.ended()
  }
}
