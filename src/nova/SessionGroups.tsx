import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, Folder, FolderOpen, Pin, Plus } from 'lucide-react'
import type { DirectorySession } from './agentDirectory'

type Group = { key: string; name: string; projectKey?: string; rows: DirectorySession[] }
const storage = 'nova.session-folders.v1'
type Choices = Record<string, boolean>
function readChoices(): Choices {
  try {
    const data = JSON.parse(localStorage.getItem(storage) || '{}')
    return Object.fromEntries(
      Object.entries(data).filter(([k, v]) => k.length === 43 && typeof v === 'boolean'),
    ) as Choices
  } catch {
    return {}
  }
}

export function groupSessions(sessions: DirectorySession[]) {
  const byFolder = new Map<string, Group>()
  for (const session of sessions) {
    const name = session.project || '未分组'
    const key = session.projectKey || 'legacy:' + session.agent + ':' + name
    let group = byFolder.get(key)
    if (!group) {
      group = { key, name, projectKey: session.projectKey, rows: [] }
      byFolder.set(key, group)
    }
    if (!session.target) group.name = name
    group.rows.push(session)
  }
  const groups = [...byFolder.values()]
  // Different paths can have the same basename. Don't expose path hashes as UI labels.
  const byName = new Map<string, Group[]>()
  for (const group of groups) {
    const same = byName.get(group.name) || []
    same.push(group)
    byName.set(group.name, same)
  }
  for (const same of byName.values()) {
    if (same.length < 2) continue
    const labels = new Map<string, Group[]>()
    for (const group of same) {
      const agents = new Set(group.rows.map((s) => s.agent))
      const label =
        agents.size > 1
          ? agents.size + ' 款 AI'
          : ['Codex', 'Cursor', 'WorkBuddy', 'DSH', 'Claude'].find((name) =>
              agents.has(name.toLowerCase()),
            ) || '其他'
      const peers = labels.get(label) || []
      peers.push(group)
      labels.set(label, peers)
    }
    for (const [label, peers] of labels) {
      peers
        .sort((a, b) => a.key.localeCompare(b.key))
        .forEach((group, index) => {
          group.name += ' · ' + label + (peers.length > 1 ? ' (' + (index + 1) + ')' : '')
        })
    }
  }
  return groups
}

export function useProjectFolders() {
  const [expanded, set] = useState<Choices>(readChoices)
  const [matches, search] = useState<Choices>({})
  useEffect(() => {
    try {
      localStorage.setItem(
        storage,
        JSON.stringify(
          Object.fromEntries(
            Object.entries(expanded)
              .filter(([k]) => k.length === 43)
              .slice(-500),
          ),
        ),
      )
    } catch {}
  }, [expanded])
  function expand(key: string, value: boolean, temporary = false) {
    const update = temporary ? search : set
    update((prev) => ({ ...prev, [key]: value }))
  }
  return {
    expanded,
    matches,
    expand,
    clearSearch: () => search({}),
    reset: () => {
      set({})
      search({})
    },
  }
}

export function SessionGroups({
  groups,
  folders,
  searching,
  canCreate,
  shared,
  ready,
  start,
  row,
}: {
  groups: Group[]
  folders: ReturnType<typeof useProjectFolders>
  searching: boolean
  canCreate: boolean
  shared?: boolean
  ready: boolean
  start: (name: string, key: string) => void
  row: (session: DirectorySession, index: number, shortcut?: boolean) => ReactNode
}) {
  const [showPins, togglePins] = useState(true)
  const pins = searching
    ? []
    : groups
        .flatMap((g) => g.rows)
        .filter((s) => s.pinnedAt)
        .sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0))
  return (
    <>
      {pins.length > 0 && (
        <section className="thread-group pinned-threads">
          <div className="folder-line">
            <button
              className="folder-toggle"
              aria-expanded={showPins}
              aria-label="已置顶"
              onClick={() => togglePins(!showPins)}
            >
              <ChevronRight size={15} className="disclosure" />
              <Pin size={18} />
              <strong>已置顶</strong>
              <span className="folder-count">{pins.length}</span>
            </button>
          </div>
          {showPins && <div className="folder-threads">{pins.map((s, i) => row(s, i, true))}</div>}
        </section>
      )}
      {groups.map((group, i) => {
        const open = searching
          ? (folders.matches[group.key] ?? true)
          : (folders.expanded[group.key] ?? i === 0)
        const running = group.rows.filter((s) => s.running).length
        const attention = group.rows.some((s) => s.phase === 'attention')
        const Icon = open ? FolderOpen : Folder
        return (
          <section className="thread-group" key={group.key}>
            <div className="folder-line">
              <button
                className="folder-toggle"
                aria-expanded={open}
                aria-label={group.name}
                onClick={() => folders.expand(group.key, !open, searching)}
              >
                <ChevronRight size={15} className="disclosure" />
                <Icon size={19} />
                <strong>{group.name}</strong>
                <span className="folder-count">{group.rows.length}</span>
                {ready &&
                  (attention ? (
                    <small className="amber">待确认</small>
                  ) : running > 0 ? (
                    <small className="aqua">{running} 运行中</small>
                  ) : null)}
              </button>
              {canCreate && group.projectKey && (shared || group.rows.some((s) => !s.target)) && (
                <button
                  className="folder-new"
                  aria-label={'在 ' + group.name + ' 新建对话'}
                  disabled={!ready}
                  onClick={() => start(group.name, group.key)}
                >
                  <Plus size={19} />
                </button>
              )}
            </div>
            {open && <div className="folder-threads">{group.rows.map((s, j) => row(s, j))}</div>}
          </section>
        )
      })}
    </>
  )
}
