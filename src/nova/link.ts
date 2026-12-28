import { Capacitor, registerPlugin } from '@capacitor/core'
import { exchange, valid } from './secure-link.mjs'

export type Model = { id: string; name: string; default: boolean; effort: string; efforts: string[] }
export type Agent = { id: string; name: string; models: Model[] }
export type Attachment = { key: string; name: string; label: string; mime: string }
export type Session = {
  id: string
  project?: string
  projectKey?: string
  updatedAt?: number
  recency?: number
  pinnedAt?: number
  customSection?: boolean
  phase?:
    | 'thinking'
    | 'executing'
    | 'queued'
    | 'attention'
    | 'done'
    | 'failed'
    | 'interrupted'
    | 'uncertain'
    | 'idle'
  startedAt?: number
  endedAt?: number
  durationMs?: number
  stats?: {
    calls: number
    files: number
    added: number
    removed: number
    partial: boolean
    recent: { label: string; status: 'running' | 'done' | 'failed' | 'unknown'; at: number }[]
  }
  queued?: number
  backgroundNote?: string
  phoneOwned?: boolean
  phoneTurn?: string
  desktop?: boolean
  agent: string
  title: string
  running: boolean
  activity: string
  model: string
  effort: string
  messages?: { role: string; text: string; model?: string; attachments?: Attachment[] }[]
  diff?: string
}
export type State = {
  uploads?: boolean
  canCreate?: boolean
  canManage?: boolean
  canConfigure?: boolean
  disconnectRefs?: Partial<Record<'codex' | 'cursor' | 'workbuddy' | 'dsh' | 'claude', string>>
  sessionDirectory?: boolean
  sharedWorkspaces?: boolean
  projectAccess?: boolean
  claudeAccess?: boolean
  dshAccess?: boolean
  independentAgents?: boolean
  codexReady?: boolean
  cursorAccess?: boolean
  agentManager?: boolean
  canAgents?: boolean
  workbuddyAccess?: boolean
  workbuddyConnect?: boolean
  canControl?: boolean
  canUsage?: boolean
  canPreview?: boolean
  monitor?: boolean
  allProjects?: boolean
  instance: string
  version: number
  host: string
  project: string
  online: boolean
  writable: boolean
  desktop: boolean
  paired: boolean
  agents: Agent[]
  sessions: Session[]
  approvals: { id: string | number; session: string; kind: string; detail: string }[]
}
type Device = { address: string; pin: string; token: string }
type Body = Record<string, unknown>
const Link = registerPlugin<{ request: (params: Device & { body: Body }) => Promise<Body> }>('NovaLink')
export const native = Capacitor.getPlatform() === 'android'
export const local = location.origin === 'http://127.0.0.1:43821'
const key = 'nova.device.v1'
const external = 'nova.remote.v1'
export const watchCredentials = () => JSON.parse(localStorage.getItem(external) || 'null')
export const remote = () => native && !!localStorage.getItem(external)
export const paired = () => native && (!!localStorage.getItem(key) || remote())
export function forget() {
  localStorage.removeItem(remote() ? external : key)
}

export async function call<T = void>(body: Body, device?: Device): Promise<T> {
  let data: Body
  if (!device && remote()) {
    data = await exchange(JSON.parse(localStorage.getItem(external)!), body)
  } else if (native) {
    const target = device || JSON.parse(localStorage.getItem(key) || 'null')
    if (!target) throw new Error('请先扫码连接电脑')
    data = await Link.request({ ...target, body })
  } else {
    if (!local) throw new Error('请在本机 NOVA 控制台或安卓端连接')
    const response = await fetch('/api/nova', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    data = await response.json()
  }
  if (data.error) throw new Error(String(data.error))
  return data as T
}

export async function pair(raw: string) {
  let info
  try {
    info = JSON.parse(raw)
  } catch {
    throw new Error(
      raw.includes('github.com/wyhrl6986163gpf/NOVA/releases')
        ? '这是下载码，请扫电脑右侧的设备绑定码。'
        : '请扫描 NOVA 电脑端生成的绑定码。',
    )
  }
  const { address, pin, code } = info || {}
  if (info?.nova === 2 && valid(info.access) && valid(info.key)) {
    if(typeof info.relay!=='string'||!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/i.test(info.relay)||new URL(info.relay).origin!==info.relay) throw Error('请扫描社区版的 HTTPS 中转绑定码')
    const response = await exchange(info, { op: 'pair' })
    const d = response.device as { access: string; key: string }
    if (!valid(d?.access) || !valid(d?.key)) throw new Error('外网配对未完成，请刷新配对码')
    localStorage.setItem(external, JSON.stringify({...d,relay:info.relay}))
    localStorage.removeItem(key)
    return
  }
  if (remote()) throw new Error('请先解除外网配对，再扫描局域网码')
  if (
    !/^([0-9]{1,3}\.){3}[0-9]{1,3}$/.test(address) ||
    !/^[A-Za-z0-9+/]{43}=$/.test(pin) ||
    !/^[\w-]{43}$/.test(code)
  )
    throw new Error('无效的 NOVA 配对码')
  const { token } = await call<{ token: string }>({ op: 'pair', code }, { address, pin, token: '' })
  if (!/^[\w-]{43}$/.test(token)) throw new Error('电脑未确认配对')
  localStorage.setItem(key, JSON.stringify({ address, pin, token }))
}
