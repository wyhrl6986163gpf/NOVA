import { useState, useEffect } from 'react'
import { Activity, CalendarClock, ChevronRight, Clock3, FileCode2, Wrench } from 'lucide-react'
import type { Session } from './link'
import { tone } from './taskTone'

function format(value: number) {
  const seconds = Math.max(0, Math.floor(value))
  const two = (n: number) => String(n).padStart(2, '0')
  return (
    (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') +
    two(Math.floor(seconds / 60) % 60) +
    ':' +
    two(seconds % 60)
  )
}

export function Elapsed({ s, ready }: { s: Session; ready: boolean }) {
  const [now, set] = useState(Date.now)
  const live = ready && !s.endedAt && (s.running || s.phase === 'attention')
  useEffect(() => {
    if (!live) return
    set(Date.now())
    const timer = window.setInterval(() => set(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [live, s.startedAt])
  if (s.phase === 'queued' || !s.startedAt || (!live && !s.endedAt)) return null
  const elapsed = s.endedAt
    ? s.durationMs != null
      ? s.durationMs / 1000
      : s.endedAt - s.startedAt
    : now / 1000 - s.startedAt
  return (
    <time aria-label="本轮耗时">
      <Clock3 size={12} />
      {format(elapsed)}
    </time>
  )
}

export function Delta({
  stats,
  compact = false,
}: {
  stats: NonNullable<Session['stats']>
  compact?: boolean
}) {
  const count = (n: number) =>
    compact && n >= 1000
      ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
          .format(n)
          .toLowerCase()
      : n
  return (
    <span className="delta">
      <b>+{count(stats.added)}</b>
      <b>−{count(stats.removed)}</b>
    </span>
  )
}

export function TaskLine({ s, index, ready }: { s: Session; index: number; ready: boolean }) {
  const stats = s.stats
  const tool = stats?.recent[0]
  const status = !ready
    ? '离线'
    : s.phase === 'executing' && tool?.status === 'running'
      ? tool.label
      : s.activity
  return (
    <>
      <span className="task-index" style={{ color: ready ? 'rgb(' + tone(s) + ')' : undefined }}>
        {String(index + 1).padStart(2, '0')}
      </span>
      <span className="task-info">
        <span className="task-line">
          <strong>{s.title}</strong>
          <span style={{ color: ready ? 'rgb(' + tone(s) + ')' : undefined }}>
            {status}
            {s.running && s.queued ? ' +' + s.queued : ''}
          </span>
        </span>
        <span className="task-line task-meta">
          <span>{s.project || s.agent}</span>
          {tool && s.phase !== 'executing' && <span className="last-tool">最近·{tool.label}</span>}
          {tool && (
            <span>
              <Wrench size={11} />
              {stats.calls}
            </span>
          )}
          <Elapsed s={s} ready={ready} />
        </span>
      </span>
    </>
  )
}

export function TaskButton({ s, inspect }: { s: Session; inspect: () => void }) {
  const stats = s.stats
  return (
    <button className="task-inspect" onClick={inspect} aria-label={'任务详情 ' + s.title}>
      {stats && stats.files > 0 ? (
        <>
          <span>{stats.files} 文件</span>
          <Delta stats={stats} compact />
        </>
      ) : (
        <Activity size={19} />
      )}
    </button>
  )
}

export function TaskDetail({ s, ready, open }: { s: Session; ready: boolean; open: () => void }) {
  const stats = s.stats
  const tool = stats?.recent[0]
  const status = !ready
    ? '已离线 · 上次同步'
    : s.phase === 'executing' && tool?.status === 'running'
      ? tool.label
      : s.activity
  return (
    <div className="task-detail">
      <div className="task-body">
        <strong>{s.title}</strong>
        <p>
          {[s.project, s.agent === 'codex' ? 'Codex' : s.agent, s.model]
            .filter((v, i, a) => v && a.indexOf(v) === i)
            .join(' · ')}
        </p>
        <div className="task-line">
          <span style={{ color: 'rgb(' + tone(s) + ')' }}>{status}</span>
          <Elapsed s={s} ready={ready} />
        </div>
        {stats ? (
          <>
            <div className="task-numbers">
              <div>
                <Wrench />
                工具调用<strong>{stats.calls} 次</strong>
              </div>
              <div>
                <FileCode2 />
                改动文件<strong>{stats.files} 个</strong>
              </div>
              <div>
                增删行数
                <Delta stats={stats} />
              </div>
            </div>
            {stats.recent.length > 0 && (
              <>
                <h4>最近调用</h4>
                <div className="group tool-list">
                  {stats.recent.map((item, i) => (
                    <div key={i}>
                      <CalendarClock size={16} />
                      <time>
                        {item.at
                          ? new Date(item.at).toLocaleTimeString('zh-CN', { hour12: false })
                          : '—'}
                      </time>
                      {item.label}
                      <span data-status={item.status}>
                        {item.status === 'running'
                          ? !ready
                            ? '未同步'
                            : '进行中'
                          : item.status === 'failed'
                            ? '未成功'
                            : item.status === 'unknown'
                              ? '已结束'
                              : '完成'}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
            <p>
              {stats.partial ? '记录不完整，显示已读取的部分。' : ''}
              按本轮已应用的补丁累计，文件去重。命令或脚本直接写入的改动可能未计入。
            </p>
          </>
        ) : (
          <p>
            {s.phase === 'queued'
              ? '等待电脑接收，任务开始后显示本轮统计。'
              : '这条会话暂时没有可用的工具记录。'}
          </p>
        )}
      </div>
      <button className="primary" onClick={open}>
        进入会话
        <ChevronRight />
      </button>
    </div>
  )
}
