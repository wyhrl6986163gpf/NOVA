import { useEffect, useRef, useState } from 'react'
import { call, type Session, type State } from './link'

export type Provider = 'cursor' | 'workbuddy' | 'dsh' | 'claude'
export type DirectoryItem = {
  ref: string
  projectRef: string
  project: string
  projectKey?: string
  title: string
  kind: 'agent' | 'editor'
  updated: number
}
export type Target = { agent: Provider; item: DirectoryItem; tag: string; fresh?: boolean }
export type DirectorySession = Session & { target?: Target }
type Catalog = { items: DirectoryItem[]; active?: string; cliError?: string; historyError?: string }
type Feed = { tag: string; data?: Catalog; error?: string; loading?: boolean }

export function directoryTag(state: State | undefined, agent: Provider) {
  const grant = state?.disconnectRefs?.[agent]
  return state?.sessionDirectory &&
    state.canAgents &&
    grant &&
    (agent === 'claude'
      ? state.claudeAccess
      : agent === 'dsh'
        ? state.dshAccess
        : agent === 'cursor'
          ? state.cursorAccess
          : state.workbuddyAccess)
    ? state.instance + '/' + grant
    : ''
}

export function sourceLabel(s: DirectorySession) {
  return s.agent === 'claude'
    ? 'Claude Code'
    : s.agent === 'dsh'
      ? 'DSH'
      : s.agent === 'workbuddy'
        ? 'WorkBuddy'
        : s.agent === 'cursor'
          ? s.target?.item.kind === 'editor'
            ? 'Cursor · 编辑器历史'
            : 'Cursor'
          : 'Codex'
}

function useFeed(agent: Provider, tag: string, active: boolean) {
  const [feed, set] = useState<Feed>({ tag: '' })
  const [revision, reload] = useState(0)
  const pending = useRef<{ tag: string; request: Promise<Catalog> } | undefined>(undefined)
  useEffect(() => {
    if (!tag) {
      set({ tag: '' })
      return
    }
    if (!active) return
    let stopped = false,
      timer = 0,
      running = false
    async function update() {
      if (stopped || running || document.hidden) return
      window.clearTimeout(timer)
      running = true
      set((old) => ({ tag, data: old.tag === tag ? old.data : undefined, loading: true }))
      const job =
        pending.current?.tag === tag
          ? pending.current
          : {
              tag,
              request: call<Catalog>({ op: 'agentSession', agent, action: 'catalog', directory: true }),
            }
      pending.current = job
      try {
        const data = await job.request
        if (!stopped) set({ tag, data, error: data.cliError || data.historyError })
      } catch (e) {
        if (!stopped) set({ tag, error: (e as Error).message || '读取失败' })
      } finally {
        running = false
        if (pending.current === job) pending.current = undefined
        if (!stopped) timer = window.setTimeout(update, 60000)
      }
    }
    timer = window.setTimeout(update, 0)
    document.addEventListener('visibilitychange', update)
    return () => {
      stopped = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', update)
    }
  }, [agent, tag, active, revision])
  const current: Feed = tag === feed.tag ? feed : { tag, loading: !!tag }
  const data = current.data
  const rows: DirectorySession[] = (data?.items || []).map((item) => {
    const running = item.ref === data?.active
    return {
      id: agent + ':' + item.ref,
      agent,
      title: item.title,
      project: item.project,
      projectKey: item.projectKey,
      updatedAt: Math.floor(item.updated / 1000),
      running,
      phase: running ? 'executing' : 'idle',
      activity: running ? '执行中' : '',
      model: '',
      effort: '',
      target: { agent, item, tag },
    }
  })
  return {
    agent,
    name:
      agent === 'claude'
        ? 'Claude Code'
        : agent === 'dsh'
          ? 'DSH'
          : agent === 'cursor'
            ? 'Cursor'
            : 'WorkBuddy',
    enabled: !!tag,
    rows,
    loading: current.loading && !data,
    error: current.error,
    retry: () => reload((r) => r + 1),
  }
}
export function useAgentDirectory(state: State | undefined, active: boolean) {
  const cursor = useFeed('cursor', directoryTag(state, 'cursor'), active)
  const buddy = useFeed('workbuddy', directoryTag(state, 'workbuddy'), active)
  const dsh = useFeed('dsh', directoryTag(state, 'dsh'), active)
  const claude = useFeed('claude', directoryTag(state, 'claude'), active)
  return [cursor, buddy, dsh, claude]
}
