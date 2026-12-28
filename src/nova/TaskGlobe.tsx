import { useEffect, useState, type CSSProperties } from 'react'
import { Activity, Minus, Plus, ChevronRight } from 'lucide-react'
import { Orb } from './Orb'
import type { Session } from './link'

import { tone, colors } from './taskTone'
import { Elapsed, Delta } from './TaskActivity'
export { tone }
export const taskLabels = { running: '运行', queued: '排队', attention: '待确认' }
export type Focus = keyof typeof taskLabels | ''
export function matchesTask(s: Session, focus: Focus) {
  if (focus === 'attention') return s.phase === 'attention'
  if (focus === 'running') return s.running
  if (focus === 'queued') return !!s.queued || s.phase === 'queued'
  return true
}
export function tasksFor(sessions: Session[]) {
  const rank = (s: Session) =>
    s.phase === 'attention' ? 0 : s.running ? 1 : s.queued || s.phase === 'queued' ? 2 : 3
  return [...sessions].sort(
    (a, b) => rank(a) - rank(b) || (b.recency || b.updatedAt || 0) - (a.recency || a.updatedAt || 0),
  )
}
export function TaskGlobe({
  tasks,
  inactive,
  ready,
  status,
  bound,
  needsShare,
  open,
  projects,
  focus,
  change,
  browse,
  inspect,
  connect,
}: {
  tasks: Session[]
  inactive: boolean
  ready: boolean
  status: string
  bound: boolean
  needsShare: boolean
  open: (id: string) => void
  projects: number
  focus: Focus
  change: (focus: Focus) => void
  browse: () => void
  inspect: (id: string) => void
  connect: () => void
}) {
  const [zoom, scaleTo] = useState(1)
  const [page, flip] = useState(0)
  const adjust = (n: number) => scaleTo(Math.round(Math.max(0.75, Math.min(2.5, n)) * 100) / 100)
  const active = tasks.filter((s) => matchesTask(s, 'running'))
  const live = tasks.filter(
    (s) => s.running || s.phase === 'attention' || s.queued || s.phase === 'queued',
  )
  const shown = focus
    ? tasks.filter((s) => matchesTask(s, focus))
    : live.length
      ? live
      : tasks.slice(0, 4)
  useEffect(() => flip(0), [focus])
  const pages = Math.max(1, Math.ceil(shown.length / 4))
  const offset = (page % pages) * 4
  const group = shown.slice(offset, offset + 4)
  const lead = group[0]
  const cue = !ready
    ? bound
      ? '连接状态'
      : '连接电脑'
    : needsShare
      ? '智能体'
      : !lead
        ? '新对话'
        : lead.phase === 'attention'
          ? '查看请求'
          : lead.running
            ? '查看进度'
            : lead.queued || lead.phase === 'queued'
              ? '查看排队'
              : '继续会话'
  const hot =
    !ready || !lead ? colors.idle : live.length || lead.phase === 'failed' ? tone(lead) : colors.idle

  return (
    <section
      inert={inactive}
      className="space task-globe"
      style={{ '--zoom': zoom, '--tone': hot } as CSSProperties}
    >
      <Orb active={!!active.length && ready} tone={hot} zoom={zoom} onZoom={adjust} />
      <div className="globe-top">
        {lead && ready && (lead.stats || lead.startedAt) && lead.phase !== 'queued' ? (
          <button
            className="globe-summary"
            aria-label={'查看当前任务 ' + lead.title}
            onClick={() => inspect(lead.id)}
          >
            <Activity size={15} />
            {String(offset + 1).padStart(2, '0')}
            <Elapsed key={lead.id} s={lead} ready={ready} />
            {lead.stats && (
              <>
                <span>
                  {lead.stats.calls} 次<span className="calls-label">调用</span>
                </span>
                {lead.stats.files > 0 && <Delta stats={lead.stats} compact />}
              </>
            )}
          </button>
        ) : (
          <div>
            <Activity size={15} />
            {needsShare
              ? '电脑已连接'
              : ready
                ? focus
                  ? taskLabels[focus] + '任务'
                  : live.length
                    ? '实时任务'
                    : '最近会话'
                : status}
          </div>
        )}
        {ready && !needsShare && (
          <button className="project-link" onClick={browse}>
            {projects} 个项目
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      <button
        className="orb-core"
        aria-label={cue + (ready && lead ? ' ' + lead.title : '')}
        onClick={() => (ready && !needsShare ? open(lead?.id || '') : connect())}
      >
        <span>
          {cue}
          <ChevronRight size={11} />
        </span>
      </button>
      <div className="orbit-labels">
        {group.map((s, i) => {
          const right = i % 2 === 1
          const y = group.length <= 2 ? (i === 0 ? -0.46 : 0.46) : i < 2 ? -0.58 : 0.58
          return (
            <button
              key={s.id}
              className={'orbit-node ' + (right ? 'right' : 'left') + (s.running ? ' busy' : '')}
              style={{ '--node': ready ? tone(s) : colors.uncertain, '--y': y } as CSSProperties}
              aria-label={'打开会话 ' + s.title}
              onClick={() => open(s.id)}
            >
              <span className="node-text">
                <b>{s.project || s.title}</b>
                <small>
                  {!ready
                    ? '离线'
                    : s.phase === 'executing' && s.stats?.recent[0]?.status === 'running'
                      ? s.stats.recent[0].label
                      : s.phase
                        ? s.activity
                        : s.running
                          ? '运行中'
                          : '最近会话'}
                </small>
              </span>
              <span className="node-point">{String(offset + i + 1).padStart(2, '0')}</span>
            </button>
          )
        })}
      </div>
      <div className="globe-controls">
        <div className="zoom-bar">
          <button aria-label="缩小" disabled={zoom <= 0.75} onClick={() => adjust(zoom - 0.25)}>
            <Minus size={15} />
          </button>
          <button aria-label="重置缩放" onClick={() => scaleTo(1)}>
            {Math.round(zoom * 100)}%
          </button>
          <button aria-label="放大" disabled={zoom >= 2.5} onClick={() => adjust(zoom + 0.25)}>
            <Plus size={15} />
          </button>
        </div>
        {pages > 1 ? (
          <button className="page-tasks" onClick={() => flip((page + 1) % pages)}>
            {(page % pages) + 1} / {pages} 下一组
            <ChevronRight size={13} />
          </button>
        ) : (
          <small>点球心直达 · 双指缩放</small>
        )}
      </div>
      <div className="globe-stats">
        {needsShare ? (
          <span>轻点球心打开智能体接入中心</span>
        ) : ready ? (
          <>
            {(Object.keys(taskLabels) as Array<keyof typeof taskLabels>).map((key) => {
              const count = tasks.filter((s) => matchesTask(s, key)).length
              return (
                <button
                  key={key}
                  disabled={!count}
                  aria-pressed={focus === key}
                  className={key}
                  onClick={() => change(focus === key ? '' : key)}
                >
                  <i />
                  {taskLabels[key]}
                  <b>{count}</b>
                </button>
              )
            })}
          </>
        ) : (
          <span>
            {status} · {tasks.length ? '显示上次同步' : bound ? '已绑定，等待自动重连' : '扫码连接电脑'}
          </span>
        )}
      </div>
    </section>
  )
}
