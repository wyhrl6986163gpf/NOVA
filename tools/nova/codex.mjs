import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'

let cachedExecutable

function executable() {
  if (process.env.NOVA_CODEX) return process.env.NOVA_CODEX
  if (process.platform !== 'win32') return 'codex'
  if (cachedExecutable && existsSync(cachedExecutable)) return cachedExecutable
  // A regular Windows terminal may not inherit Codex Desktop's application PATH.
  const command = [
    '$pkg=Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | Select-Object -First 1',
    "if($pkg){$file=Join-Path $pkg.InstallLocation 'app\\resources\\codex.exe'; if(Test-Path -LiteralPath $file){$file; exit}}",
    '(Get-Command codex.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source',
  ].join('; ')
  const file = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim()
  if (!file) throw new Error('没有找到 Codex，请安装 Codex 桌面版或指定 NOVA_CODEX')
  cachedExecutable = file
  return file
}

export class Codex extends EventEmitter {
  #pending = new Map()
  #next = 0
  constructor(cwd) {
    super()
    const child = (this.child = spawn(executable(), ['app-server', '--listen', 'stdio://'], {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    }))
    child.stderr.on('error', () => this.close()).resume()
    child.stdin.on('error', () => this.close())
    child.once('error', () => this.close())
    child.once('exit', () => this.close())
    const lines = createInterface({ input: child.stdout })
    lines.on('error', () => this.close())
    lines.on('line', (line) => {
      if (this.closed) return
      let m
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (m.method) return this.emit('event', m)
      const request = this.#pending.get(m.id)
      if (!request) return
      this.#pending.delete(m.id)
      clearTimeout(request.timeout)
      if (m.error) request.reject(new Error(m.error.message))
      else request.resolve(m.result)
    })
  }
  send(msg) {
    if (this.closed) throw new Error('Codex 已退出，请在电脑重启 NOVA')
    this.child.stdin.write(JSON.stringify(msg) + '\n')
  }
  call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.#next
      this.send({ id, method, params })
      const timeout = setTimeout(() => {
        this.#pending.delete(id)
        reject(new Error('Codex 请求超时，请检查电脑端状态'))
      }, 35000)
      this.#pending.set(id, { resolve, reject, timeout })
    })
  }
  async initialize() {
    await this.call('initialize', {
      clientInfo: { name: 'community_nova', title: 'NOVA', version: '2.5.0' },
      capabilities: { experimentalApi: true },
    })
    this.send({ method: 'initialized' })
  }
  async start() {
    await this.initialize()
    return this.models()
  }
  async models() {
    let cursor
    const models = []
    do {
      const result = await this.call('model/list', { cursor, limit: 100 })
      for (const m of result.data)
        if (!m.hidden)
          models.push({
            id: m.model,
            name: m.displayName,
            default: m.isDefault,
            effort: m.defaultReasoningEffort,
            efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
          })
      cursor = result.nextCursor
    } while (cursor)
    if (!models.length) throw new Error('未获取到模型，请确认电脑已登录 Codex')
    return models
  }
  close() {
    if (this.closed) return
    this.closed = true
    for (const p of this.#pending.values()) {
      clearTimeout(p.timeout)
      p.reject(new Error('无法连接 Codex，请检查 codex 命令和登录状态'))
    }
    this.#pending.clear()
    this.child.kill()
    this.emit('closed')
  }
}
