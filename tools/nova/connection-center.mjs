import { setTimeout as delay } from 'node:timers/promises'
import { ids, platformAdapter } from './agent-platform.mjs'
import { checkCodex, checkCursor } from './agent-setup.mjs'
import { loginCursor, loginPending } from './cursor-acp.mjs'
import { checkWorkBuddy } from './workbuddy.mjs'

// Runs only on the computer. State is ephemeral and has no command, account,
// path, login URL or phone credential fields.
export class ConnectionCenter {
  #jobs = new Map()
  constructor({ apps, rpc, prepareCodex, platform = platformAdapter(), login = loginCursor,
    pending = loginPending, verify, wait = delay, now = Date.now }) {
    this.apps = apps
    this.platform = platform
    this.login = login
    this.pending = pending
    this.wait = wait
    this.now = now
    this.verify = verify ?? (async (id, passive) => {
      if (id === 'codex') return prepareCodex ? prepareCodex() : checkCodex(rpc())
      if (id === 'cursor') return checkCursor()
      if (platform.os !== 'win32') return 'unsupported'
      try {
        await checkWorkBuddy(passive)
        return 'ready'
      } catch {
        return 'desktop'
      }
    })
  }
  status() {
    const result = {}
    for (const [id, job] of this.#jobs) {
      if (!job.active && this.now() - job.finished > 60000) continue
      result[id] = { phase: job.phase, active: job.active }
    }
    return result
  }
  clear(id) {
    const job = this.#jobs.get(id)
    if (job) job.canceled = true
    this.#jobs.delete(id)
  }
  close() {
    for (const id of ids) this.clear(id)
  }
  start(id, { install = false, valid = () => true, grant } = {}) {
    if (!ids.includes(id) || (grant && id !== 'workbuddy') || !valid())
      throw Error('接入请求已失效')
    if (this.#jobs.get(id)?.active) throw Error('正在接入，请稍候')
    if (install && [...this.#jobs.values()].some((x) => x.active && x.install))
      throw Error('请等待当前安装完成')
    const job = { phase: 'checking', active: true, install }
    this.#jobs.set(id, job)
    const current = () => !job.canceled && valid()
    const done = this.#connect(id, job, current, grant)
      .catch(() => 'failed')
      .then((phase) => {
        job.phase = current() ? phase : 'canceled'
        job.active = false
        job.finished = this.now()
        return job.phase
      })
    return done
  }
  async #connect(id, job, current, grant) {
    const state = async () => (await this.apps.list(true)).find((app) => app.id === id)?.state
    let app = await state()
    if (!current()) return 'canceled'
    if (app === 'missing' && job.install) {
      job.phase = 'installing'
      try {
        await this.platform.install(id)
      } catch {
        return 'manual'
      }
      if (!current()) return 'canceled'
      app = await state()
      if (app === 'missing') return 'manual'
    }
    const deadline = this.now() + 300000
    let launched = false, loginStarted = false, waiting = false, inspected = false
    while (current() && this.now() < deadline) {
      if (waiting) app = await state()
      if (!current()) return 'canceled'
      if (!['missing', 'running', 'starting', 'stopped'].includes(app)) return 'failed'
      if (id === 'workbuddy' && app === 'missing') return 'manual'
      const result = id === 'workbuddy' && app !== 'running' ? 'desktop'
        : id === 'cursor' && this.pending() ? 'pending'
        : await this.verify(id, inspected)
      if (app === 'running') inspected = true
      if (!current() || this.now() >= deadline) return 'expired'
      if (result === 'ready') {
        // Explicit, revision-bound local consent is required separately from installation.
        if (grant) grant()
        return 'ready'
      }
      if (result === 'unsupported') return 'unsupported'
      if (result === 'login' && id === 'cursor') {
        if (loginStarted) return 'expired'
        loginStarted = true
        job.phase = 'login'
        await this.login()
      } else if (result === 'pending') {
        loginStarted = true
        job.phase = 'login'
      } else if (app === 'missing') {
        return 'manual'
      } else if (app === 'stopped' && !launched) {
        job.phase = 'launching'
        launched = true
        await this.apps.launch(id, current)
      } else if (app === 'starting') {
        job.phase = 'launching'
      } else if (id === 'cursor' && result === 'missing') {
        job.phase = 'component'
      } else if (id === 'workbuddy') {
        job.phase = 'desktop'
      } else if (result === 'login') {
        job.phase = 'login'
      } else if (id === 'codex' && result === 'offline') {
        job.phase = 'checking'
      } else {
        return 'failed'
      }
      waiting = true
      await this.wait(5000)
    }
    return 'expired'
  }
}
