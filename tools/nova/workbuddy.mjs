import { workbuddyProjects } from './workbuddy-projects.mjs'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const packaged = fileURLToPath(new URL('NOVA.WorkBuddy.exe', root))
const helper = existsSync(packaged)
  ? packaged
  : fileURLToPath(new URL('release/nova/desktop-build/NOVA.WorkBuddy.exe', root))
const changed = '任务已变化，请返回列表重新打开'
function desktop(request, signal) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      helper,
      [],
      { signal, timeout: 16000, windowsHide: true, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
      (err, out) => {
        if (err)
          return reject(
            Error(
              err.code === 'ENOENT'
                ? '请安装新版 NOVA 电脑端'
                : '无法确认 WorkBuddy 状态，请先在电脑核对任务',
            ),
          )
        try {
          const result = JSON.parse(out.replace(/^\uFEFF/, ''))
          if (result.error) reject(Error(result.error))
          else resolve(result)
        } catch {
          reject(Error('无法读取 WorkBuddy，请重新打开任务'))
        }
      },
    )
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(request))
  })
}

// Desktop identities stay on this PC. References expire on reset and cannot address another provider.
export async function checkWorkBuddy(passive = false) {
  const result = await desktop({ action: passive ? 'inspect' : 'probe' }, AbortSignal.timeout(16000))
  if (!result.ready) throw Error('请打开 WorkBuddy 并登录后重试')
}

export class WorkBuddyControl {
  #run
  #refs = new Map()
  #sent = new Map()
  #current
  #revision = 0
  #controller
  constructor(run = desktop, projects = workbuddyProjects) {
    this.projects = projects
    this.#run = run
  }
  reset() {
    this.#revision++
    this.#controller?.abort()
    this.#refs.clear()
    this.#sent.clear()
    this.#current = null
  }
  async handle(b, valid) {
    const rev = this.#revision
    const check = () => {
      if (this.#revision !== rev || !valid()) throw Error('授权已失效')
    }
    check()
    const { action, requestId } = b
    const passive = action === 'catalog' && b.directory === true
    const request = { action: passive ? 'directory' : action }
    let ref = b.ref
    if (action === 'open') {
      request.key = this.#refs.get(ref)
      if (!request.key) throw Error(changed)
    } else if (action === 'new') {
      ref = 'wb:' + randomUUID()
    } else if (action === 'state' || action === 'send') {
      if (!this.#current || ref !== this.#current.ref) throw Error(changed)
      request.key = this.#current.key
      if (action === 'send') {
        const text = typeof b.text === 'string' ? b.text.trim() : ''
        if (!text || text.length > 2000 || /[\x00-\x1f\x7f-\x9f]/u.test(text))
          throw Error('WorkBuddy 仅支持 2000 字以内的单行文字')
        if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId))
          throw Error('请更新手机端')
        for (const [id, until] of this.#sent) if (until < Date.now()) this.#sent.delete(id)
        if (this.#sent.has(requestId)) throw Error('已处理过这次请求，请刷新会话核对后再发')
        request.text = text
        this.#sent.set(requestId, Date.now() + 600000)
      }
    } else if (action !== 'catalog') throw Error('WorkBuddy 不支持此操作')
    const controller = (this.#controller = new AbortController())
    let result
    try {
      result = await this.#run(request, controller.signal)
    } catch (e) {
      check()
      if (action === 'catalog') return { projects: [], items: [], cliError: e.message }
      throw e
    } finally {
      if (this.#controller === controller) this.#controller = null
    }
    check()
    const project = '桌面任务'
    if (action === 'catalog') {
      const folders = passive ? await this.projects(result.items) : new Map()
      check()
      const old = new Map([...this.#refs].map(([id, key]) => [key, id]))
      this.#refs.clear()
      return {
        projects: [],
        items: result.items.slice(0, 200).map(({ key, title }) => {
          const ref = old.get(key) || 'wb:' + randomUUID()
          this.#refs.set(ref, key)
          return {
            ref,
            title: title.slice(0, 160),
            kind: 'agent',
            project: passive ? 'WorkBuddy · 未分组' : project,
            projectRef: '',
            updated: 0,
            ...folders.get(title.trim()),
          }
        }),
      }
    }
    const creating = action === 'send' && this.#current.newTask
    if (!result.key || (!creating && request.key && request.key !== result.key)) throw Error(changed)
    this.#current = {
      ref,
      key: result.key,
      newTask: action === 'new' || (action === 'state' && this.#current.newTask),
    }
    if (!this.#current.newTask) this.#refs.set(ref, result.key)
    let bytes = 0
    const messages = []
    for (const item of result.messages.slice(-60).reverse()) {
      const text = item.text.slice(-20000)
      bytes += Buffer.byteLength(text)
      if (bytes > 90000) break
      messages.unshift({ role: item.role, text })
    }
    return {
      ref,
      title: result.title.slice(0, 160),
      messages,
      project,
      running: result.running,
      activity: 'WorkBuddy 正在处理，授权请在电脑确认',
      notice: '仅同步桌面已加载的文字。请保持电脑解锁，操作期间勿切换任务。',
    }
  }
}
