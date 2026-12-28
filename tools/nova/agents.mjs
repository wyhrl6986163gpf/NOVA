import { ids, platformAdapter } from './agent-platform.mjs'

export class Apps {
  constructor(run = platformAdapter().run) {
    this.run = run
  }
  #cache
  #pending
  #since = new Map()
  async list(fresh = false) {
    if (fresh || !this.#cache || Date.now() - this.#cache.at > 3500) {
      if (!this.#pending) this.#pending = this.#update('status').finally(() => (this.#pending = null))
      await this.#pending
    }
    return this.#cache.items
  }
  async #update(action) {
    let rows
    try {
      rows = await this.run(action)
    } catch {
      throw Error(
        action === 'status' ? '读取应用状态失败' : '启动未确认，请检查安装位置、应用签名和系统登录状态',
      )
    }
    const items = (rows.some((r) => r.id === 'doubao') ? [...ids, 'doubao'] : ids).map((id) => {
      let state = rows.find((x) => x.id === id)?.state
      if (!['running', 'stopped', 'starting', 'missing'].includes(state)) throw Error('应用状态不可用')
      if (state === 'starting') this.#since.set(id, Date.now())
      if (state === 'running') this.#since.delete(id)
      if (state === 'stopped' && Date.now() - this.#since.get(id) < 15000) state = 'starting'
      return { id, state }
    })
    this.#cache = { items, at: Date.now() }
    return items
  }
  async launch(id, valid) {
    if ((!ids.includes(id) && id !== 'doubao') || !valid()) throw Error('无权启动此应用')
    while (this.#pending) await this.#pending
    if (!valid()) throw Error('手机授权已失效')
    if (Date.now() - this.#since.get(id) < 15000) return this.list()
    this.#pending = this.#update(id).finally(() => (this.#pending = null))
    return this.#pending
  }
}
