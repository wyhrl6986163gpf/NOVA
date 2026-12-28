import { useEffect, useState, useRef, type ReactNode } from 'react'
import { Bell, ChevronRight, RefreshCw } from 'lucide-react'
import { call, type Session } from './link'
import './dashboard.css'

type Usage = {
  days: { day: string; tokens: number }[]
  windows: { minutes: number | null; used: number; reset: number | null }[]
  lifetime: number | null
  peak: number | null
  streak: number | null
  at: number
}
const format = (n: number | null | undefined) =>
  n == null
    ? '—'
    : Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const date = (d: string) => d.slice(5).replace('-', '/')
const colors = ['#6ae5fc', '#ae95ff', '#49e4ba', '#ffba74', '#748fae']
function UsageCharts({ data, failed }: { data?: Usage; failed: boolean }) {
  const days = data?.days || []
  const [hover, pick] = useState('')
  const peak = Math.max(1, ...days.map((d) => d.tokens))
  const at = days.find((d) => d.day === hover) || days.at(-1)
  if (!data || (!days.length && !data.windows.length && data.lifetime == null))
    return (
      <p className="metric-note">
        {failed || data ? '未获取到 Codex 用量，请检查电脑账号和授权状态' : '正在读取 Codex 账号用量…'}
      </p>
    )
  return (
    <>
      <div className="metrics">
        <div>
          累计 Token<b>{format(data.lifetime)}</b>
        </div>
        <div>
          单日峰值<b>{format(data.peak)}</b>
        </div>
        <div>
          连续使用<b>{data.streak ?? '—'} 天</b>
        </div>
      </div>
      <div className="metric-grid">
        <div className="metric-card">
          <div>
            每日 Token <strong>{at && date(at.day) + ' · ' + format(at.tokens)}</strong>
          </div>
          {at ? (
            <>
              <div className="bars">
                {days.map((d) => (
                  <button
                    key={d.day}
                    aria-label={d.day + ' ' + d.tokens + ' Token'}
                    aria-pressed={at === d}
                    onClick={() => pick(d.day)}
                  >
                    <i style={{ height: Math.max(2, (d.tokens * 100) / peak) + '%' }} />
                  </button>
                ))}
              </div>
              <div className="bar-dates">
                <span>{date(days[0]!.day)}</span>
                <span>{date(days[days.length - 1]!.day)}</span>
              </div>
            </>
          ) : (
            <p>暂无每日记录</p>
          )}
        </div>
        {data.windows.map(({ minutes, used, reset }, i) => (
          <div key={i} className="metric-card quota">
            {minutes === 10080
              ? '周'
              : minutes && minutes % 60 === 0
                ? minutes / 60 + ' 小时'
                : minutes
                  ? minutes + ' 分钟'
                  : ''}
            额度已用
            <svg viewBox="0 0 86 78" role="img" aria-label={'已用 ' + used + '%'}>
              <circle cx="43" cy="39" r="31" />
              <circle
                cx="43"
                cy="39"
                r="31"
                pathLength="100"
                strokeDasharray={Math.min(100, Math.max(0, used)) + ' 100'}
                transform="rotate(-90 43 39)"
                style={{ stroke: used >= 90 ? '#ffad72' : colors[i + 1] }}
              />
              <text x="43" y="44" textAnchor="middle">
                {used}%
              </text>
            </svg>
            {reset && (
              <small>
                {new Date(reset * 1000).toLocaleDateString('zh-CN', {
                  month: 'numeric',
                  day: 'numeric',
                })}{' '}
                重置
              </small>
            )}
          </div>
        ))}
      </div>
      <div className="metric-note">
        Codex 账号 ·{' '}
        {new Date(data.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 更新
      </div>
    </>
  )
}

function ProjectCharts({ sessions, browse }: { sessions: Session[]; browse: (s: Session) => void }) {
  const map = new Map<string, { thread: Session; count: number; active: number }>()
  const counts: [number, number, number, number] = [0, 0, 0, 0]
  for (const s of sessions) {
    const key = s.projectKey || s.project || s.agent
    const project = map.get(key) || { thread: s, count: 0, active: 0 }
    project.count++
    const phase = s.phase === 'attention' ? 2 : s.running ? 0 : s.queued || s.phase === 'queued' ? 1 : 3
    counts[phase]++
    if (phase < 3) project.active++
    map.set(key, project)
  }
  const projects = [...map.values()].sort((a, b) => b.active - a.active || b.count - a.count)
  const peak = Math.max(1, ...projects.map((p) => p.count))
  if (!projects.length) return <p className="metric-note">连接电脑后查看项目情况</p>
  return (
    <>
      <div className="metrics">
        <div>
          项目总数<b>{projects.length}</b>
        </div>
        <div>
          活跃项目<b>{projects.filter((x) => x.active).length}</b>
        </div>
        <div>
          会话总数<b>{sessions.length}</b>
        </div>
      </div>
      <div className="metric-card projects-chart">
        <div className="stack">
          {counts.map(
            (n, i) => n > 0 && <i key={i} style={{ flex: n, background: colors[[2, 0, 3, 4][i]!] }} />,
          )}
        </div>
        <div className="legend">
          {['运行', '排队', '待确认', '其他'].map((name, i) => (
            <span key={i} style={{ color: colors[[2, 0, 3, 4][i]!] }}>
              {name} {counts[i]}
            </span>
          ))}
        </div>
      </div>
      <div className="metric-card project-bars">
        <div>
          项目会话分布<strong>活跃 / 全部</strong>
        </div>
        {projects.map(({ thread: s, count, active }, i) => (
          <button key={s.projectKey || s.project || s.agent} onClick={() => browse(s)}>
            <span>{s.project || s.agent}</span>
            <i>
              <b style={{ background: colors[i % 4], width: (100 * count) / peak + '%' }} />
            </i>
            <small>
              {active} / {count}
            </small>
            <ChevronRight size={12} />
          </button>
        ))}
      </div>
    </>
  )
}

export function Dashboard({
  children,
  enabled,
  instance,
  sessions,
  browse,
  alerts,
  all,
  refresh,
  focus,
}: {
  children: ReactNode
  enabled: boolean
  instance?: string
  sessions: Session[]
  browse: (s: Session) => void
  alerts?: () => void
  all: () => void
  refresh: () => void
  focus: string
}) {
  const [page, change] = useState(1)
  const [data, save] = useState<Usage>()
  const [failed, fail] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const swipe = useRef(false)
  const [epoch, retry] = useState(0)
  useEffect(() => {
    change(1)
  }, [focus])
  useEffect(() => {
    save(undefined)
    fail(false)
  }, [enabled, instance])
  useEffect(() => {
    if (page !== 0 || !enabled) return
    let stopped = false
    const update = async () => {
      if (document.hidden) return
      try {
        const value = await call<Usage>({ op: 'usage' })
        if (!stopped) {
          save(value)
          fail(false)
        }
      } catch {
        if (!stopped) fail(true)
      }
    }
    void update()
    const timer = setInterval(update, 65000)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [page, enabled, instance, epoch])
  return (
    <div
      className="dashboard"
      onTouchStartCapture={(e) => {
        swipe.current = false
        const t = e.touches[0]!
        start.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null
      }}
      onTouchCancelCapture={() => {
        start.current = null
      }}
      onTouchEndCapture={(e) => {
        if (!start.current) return
        const t = e.changedTouches[0]!,
          dx = t.clientX - start.current.x,
          dy = t.clientY - start.current.y
        start.current = null
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.45) return
        swipe.current = true
        window.setTimeout(() => {
          swipe.current = false
        }, 350)
        change(Math.max(0, Math.min(2, page + (dx > 0 ? -1 : 1))))
      }}
      onClickCapture={(e) => {
        if (swipe.current && e.detail) {
          e.preventDefault()
          e.stopPropagation()
          swipe.current = false
        }
      }}
    >
      <div className="deck-head">
        <div className="deck-tabs">
          {['AI 用量', focus || '任务动态', '项目情况'].map((label, i) => (
            <button key={i} aria-pressed={page === i} onClick={() => change(i)}>
              {label}
            </button>
          ))}
        </div>
        <button
          aria-label="刷新任务动态"
          className="refresh-tasks"
          onClick={() => {
            retry(epoch + 1)
            refresh()
          }}
        >
          <RefreshCw size={15} />
        </button>
        {alerts && (
          <button onClick={alerts} aria-label="任务通知">
            <Bell size={16} />
          </button>
        )}
        <button onClick={all} aria-label="全部会话">
          全部
          <ChevronRight size={14} />
        </button>
      </div>
      <div key={page} className={'deck-page page-' + page}>
        {page === 1 ? (
          children
        ) : page === 0 ? (
          <UsageCharts data={data} failed={failed || !enabled} />
        ) : (
          <ProjectCharts sessions={sessions} browse={browse} />
        )}
      </div>
    </div>
  )
}
