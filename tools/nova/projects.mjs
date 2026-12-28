import { createHash, randomUUID } from 'node:crypto'
import { basename, join, parse, resolve } from 'node:path'
import { homedir } from 'node:os'
import { mkdir, readdir, realpath, stat } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const naturalSort = new Intl.Collator('zh-CN', { numeric: true })
async function mountedDrives() {
  if (process.platform !== 'win32') return []
  // Enumerate only drive letters mapped in the same Windows login as NOVA.
  const { stdout } = await exec(
    join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[IO.DriveInfo]::GetDrives() | ForEach-Object { $_.Name + [string]$_.DriveType }',
    ],
    { windowsHide: true, timeout: 7000 },
  )
  return stdout
    .trim()
    .split(/\r?\n/)
    .flatMap((line) => {
      const match = /^([a-z]:\\)(Fixed|Removable|Network|CDRom|Ram)$/i.exec(line)
      return match ? [{ path: match[1], type: match[2] }] : []
    })
}

const key = (value) => (process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value))
// Group and reselect a workspace without adding its absolute path to each thread.
export const projectKey = (path) => createHash('sha256').update(key(path)).digest('base64url')
const safe = (name) =>
  typeof name === 'string' &&
  name.length > 0 &&
  name.length <= 96 &&
  !/^[ ]|[. ]$|[<>:"/\\|?*\x00-\x1f]|^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(name)
const fail = () => {
  throw Error('目录不可用，请重新选择项目')
}
async function verify(path) {
  try {
    if (key(await realpath(path)) !== key(path) || !(await stat(path)).isDirectory()) fail()
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') throw Error('当前 Windows 账户没有访问权限')
    fail()
  }
}
export class Projects {
  #folders = new Map()
  #refs = new Map()
  #registered = new Map()
  #enumerate
  #pending = new Map()
  #root = resolve(process.env.NOVA_PROJECTS_ROOT || join(homedir(), 'NOVA Projects'))
  constructor(hub, enumerate = mountedDrives) {
    this.hub = hub
    this.#enumerate = enumerate
  }
  reset() {
    this.#folders.clear()
    this.#refs.clear()
    this.#registered.clear()
    this.#pending.clear()
  }
  #entry(path, name, projectId, root, drive = false) {
    const value = { path, name, projectId, root, drive }
    const token = JSON.stringify([key(path), projectId, key(root), drive])
    const ref = this.#refs.get(token) || randomUUID()
    this.#refs.set(token, ref)
    this.#folders.set(ref, value)
    return { ref, name, path, project: !!projectId, projectKey: projectKey(path) }
  }
  async drives() {
    const volumes = await this.#enumerate()
    return {
      drives: volumes.map(({ path, type }) => ({
        ...this.#entry(path, path, null, path, true),
        drive: type,
      })),
    }
  }
  async list() {
    const result = [],
      known = new Set()
    const add = (path, name, project) => {
      if (
        !path ||
        path.startsWith('\\\\') ||
        path.startsWith('//') ||
        key(path) === key(parse(path).root) ||
        key(path) === key(homedir()) ||
        known.has(key(path))
      )
        return
      known.add(key(path))
      result.push(this.#entry(resolve(path), name || basename(path), project, resolve(path)))
    }
    const registered = new Map()
    const seen = new Set()
    let cursor
    if (this.hub) do {
      const page = await this.hub.rpc.call('project/list', { limit: 100, cursor })
      for (const p of page.data)
        for (const root of p.roots) {
          registered.set(key(root.path), p.id)
          add(root.path, p.name, p.id)
        }
      cursor = page.nextCursor
      if (cursor && seen.has(cursor)) throw Error('读取 Codex 项目列表失败，请重试')
      seen.add(cursor)
    } while (cursor)
    this.#registered = registered
    if (this.hub) for (const path of this.hub.desktopThreads.projectPaths()) add(path)
    for (const path of this.extraPaths?.() || []) add(path)
    const home = this.#entry(this.#root, basename(this.#root), null, this.#root)
    return { projects: result, home }
  }
  async #get(ref, create = false) {
    const f = this.#folders.get(ref)
    if (!f) fail()
    if (f.root === this.#root && create) await mkdir(this.#root, { recursive: true })
    if ((!f.drive && f.root !== this.#root) || f.projectId) {
      const { projects } = await this.list()
      if (f.projectId) {
        if (this.#registered.get(key(f.path)) !== f.projectId) fail()
      } else if (!projects.some((p) => key(p.path) === key(f.root))) fail()
    }
    await verify(f.path)
    return f
  }
  async folders(ref, { offset = 0, query = '' } = {}) {
    if (!Number.isSafeInteger(offset) || offset < 0 || typeof query !== 'string' || query.length > 255)
      fail()
    const f = this.#folders.get(ref)
    if (f?.path === this.#root) {
      try {
        await stat(f.path)
      } catch (e) {
        if (e.code === 'ENOENT') return { folders: [] }
        throw e
      }
    }
    const { path, root, drive } = await this.#get(ref)
    const filter = query.trim().toLowerCase()
    const dirs = await readdir(path, { withFileTypes: true }).catch((e) => {
      if (e.code === 'EPERM' || e.code === 'EACCES') throw Error('当前 Windows 账户没有访问权限')
      fail()
    })
    const sorted = dirs
      .filter((d) => d.isDirectory() && !d.isSymbolicLink() && d.name.toLowerCase().includes(filter))
      .sort((a, b) => naturalSort.compare(a.name, b.name))
    const page = sorted.slice(offset, offset + 150)
    return {
      next: offset + page.length < sorted.length ? offset + page.length : null,
      folders: page.map((d) => {
        const child = join(path, d.name)
        return this.#entry(child, d.name, this.#registered.get(key(child)) || null, root, drive)
      }),
    }
  }
  async create({ ref, name, folder, requestId }, valid) {
    if (typeof folder !== 'boolean' || (folder && !safe(name)) || !valid()) fail()
    const base = await this.#get(ref, true)
    if (!valid()) fail()
    let path = base.path
    if (folder === true) {
      path = join(path, name)
      try {
        await mkdir(path)
      } catch (e) {
        throw Error(e.code === 'EEXIST' ? '同名文件夹已存在，可直接选择它' : '无法创建文件夹')
      }
    } else {
      if (base.drive && base.path === base.root) throw Error('请选择盘内文件夹')
      name = basename(path)
      await this.list()
      const projectId = this.#registered.get(key(path))
      if (projectId) return this.#entry(path, name, projectId, path)
    }
    await verify(path)
    if (!valid()) fail()
    if (!this.hub) {
      if (key(path) === key(homedir()) || key(path) === key(parse(path).root)) fail()
      this.register(path)
      return this.#entry(path, name, null, path)
    }
    const { project } = await this.hub.rpc.call('project/create', {
      name,
      roots: [{ path }],
      idempotencyKey: requestId,
    })
    this.#registered.set(key(path), project.id)
    return this.#entry(path, project.name, project.id, path)
  }
  async start(body, valid, prepare) {
    let f
    if (!body.ref && body.projectKey) {
      // Group shortcuts resolve against today's authorized account catalog, never a phone-supplied path.
      const { projects } = await this.list()
      const match = projects.find((p) => p.projectKey === body.projectKey)
      if (!match) throw Error('项目已不可用，请刷新会话列表')
      f = this.#folders.get(match.ref)
      await verify(f.path)
    } else f = await this.#get(body.ref)
    if (f.drive && !f.projectId) throw Error('请先选择文件夹创建项目')
    const model = this.hub.models.find((m) => m.id === body.model)
    if (!model || (body.effort && !model.efforts.includes(body.effort)))
      throw Error('请选择电脑支持的模型')
    if (typeof body.text !== 'string' || body.text.length > 12000 || (!body.text.trim() && !body.count))
      throw Error('请填写第一条消息')
    if (!valid()) fail()
    const params = {
      cwd: f.path,
      projectId: f.projectId || undefined,
      model: model.id,
      threadSource: 'nova_mobile',
      sandbox: 'workspace-write',
      approvalPolicy: 'never',
    }
    const control =
      body.mobileApprovals === true && this.hub.phone ? await this.hub.phone.start(params, valid) : null
    const { thread } = control || (await this.hub.rpc.call('thread/start', params))
    if (!valid() || key(thread.cwd) !== key(f.path)) fail()
    const input = body.count
      ? await prepare(thread.id)
      : [{ type: 'text', text: body.text.trim(), text_elements: [] }]
    if (!valid()) fail()
    await (control?.rpc || this.hub.rpc).call('turn/start', {
      threadId: thread.id,
      input,
      model: model.id,
      effort: body.effort || undefined,
    })
    await this.hub.desktopThreads.catalog(true).catch(() => {})
    return { id: thread.id }
  }
  async submit(body, valid, prepare) {
    if (typeof body.requestId !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.requestId)) fail()
    const id = body.op + body.requestId
    if (this.#pending.has(id)) return this.#pending.get(id)
    const task =
      body.op === 'createProject' ? this.create(body, valid) : this.start(body, valid, prepare)
    this.#pending.set(id, task)
    if (this.#pending.size > 100) this.#pending.delete(this.#pending.keys().next().value)
    return task
  }
}
