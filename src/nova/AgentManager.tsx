import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  ArrowLeft,
  ArrowUp,
  Box,
  Bot,
  CircleStop,
  ChevronRight,
  Folder,
  Laptop,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react'
import { directoryTag, type DirectoryItem as Item, type Target } from './agentDirectory'
import { call, type State } from './link'
import { MessageText } from './MessageText'
import type { Ask } from './Confirmation'
import './agents.css'

const apps = {
  codex: ['Codex', Terminal, '项目与会话'],
  cursor: ['Cursor', Box, 'Agent 会话与编辑器历史'],
  claude: ['Claude Code', Terminal, '需安装本机 ACP 适配器'],
  doubao: ['豆包工作', Bot, '应用状态与启动'],
  dsh: ['DSH', Bot, 'DeepSeek Harness · 按需启动'],
  workbuddy: ['WorkBuddy', Bot, '桌面会话'],
} as const
const labels = { running: '运行中', stopped: '未启动', starting: '启动中', missing: '未检测到' }
type App = {
  id: string
  name?: string
  state: keyof typeof labels
  enabled?: boolean
  features?: string[]
  mode?: string
}
type Catalog = {
  items: Item[]
  projects: { ref: string; name: string; path: string }[]
  active?: string
  cliError?: string
  historyError?: string
}
type Control = { key: 'model' | 'effort'; current: string; options: { id: string; name: string }[] }
type Chat = {
  controls?: Control[]
  projectKey?: string
  ref: string
  title: string
  project: string
  editor?: boolean
  revision?: string
  messages: { role: 'user' | 'ai'; text: string }[]
  notice?: string
  activity?: string
  running?: boolean
  turn?: string
  permission?: { request: string; title: string; detail: string }
  withContext?: boolean
}
type Page =
  'options' | 'opening' | 'connect' | 'guide' | 'main' | 'list' | 'projects' | 'chat' | 'review'
type Props = {
  switchAgent?: (p?: { name: string; projectKey: string }) => void
  direct?: Target
  initial?: 'cursor' | 'workbuddy'
  refresh: () => void
  state?: State
  backRef: RefObject<(() => boolean) | null>
  ask: Ask
  close: () => void
  sessions: () => void
}

export function AgentManager({
  switchAgent,
  direct,
  initial,
  refresh,
  state,
  backRef,
  ask,
  close,
  sessions,
}: Props) {
  const [page, navigate] = useState<Page>(direct ? 'opening' : 'main')
  const [rows, update] = useState<App[]>([])
  const [option, chooseOption] = useState<Control['key']>('model')
  const [provider, selectProvider] = useState<string>(direct?.agent || 'cursor')
  const selected: App | undefined =
    rows.find((row) => row.id === provider) ??
    (direct
      ? { id: provider, state: 'running', mode: provider === 'workbuddy' ? 'desktop' : 'acp' }
      : undefined)
  const name =
    selected?.name ||
    (provider === 'claude'
      ? 'Claude Code'
      : provider === 'dsh'
        ? 'DSH'
        : provider === 'workbuddy'
          ? 'WorkBuddy'
          : 'Cursor')
  const agentName = provider === 'cursor' ? 'Cursor Agent' : name
  const supports = (action: string) =>
    selected?.features?.includes(action) ??
    (['dsh', 'claude'].includes(provider) ? action !== 'editor' : provider === 'cursor')
  function command(action: string, agent = provider) {
    if (!direct && agent === 'cursor' && !rows.find((r) => r.id === agent)?.features)
      return { op: 'cursor' + action.charAt(0).toUpperCase() + action.slice(1) }
    return { op: 'agentSession', action, agent }
  }
  const [catalog, setCatalog] = useState<Catalog>()
  const [chat, view] = useState<Chat>()
  const [filter, setFilter] = useState<Item['kind']>('agent')
  const [query, search] = useState('')
  const [draft, type] = useState('')
  const [busy, setBusy] = useState('')
  const [error, warn] = useState('')
  const [problem, report] = useState('')
  const request = useRef(0),
    feed = useRef<HTMLDivElement>(null),
    bottom = useRef(true)
  const drafts = useRef(new Map<string, string>())
  const enabled = state?.canAgents
  const independent = state?.independentAgents
  const cursorGranted = !!enabled && (!independent || !!state?.cursorAccess)
  const codexShared =
    !!state?.online && state.codexReady !== false && (state.allProjects || state.sessions.length > 0)
  type AppId = keyof typeof apps
  const [editing, edit] = useState<AppId>('codex')
  const [justDisconnected, markDisconnected] = useState<string>()
  const [appLabel, AppIcon] = apps[editing]
  const desktopApp = rows.find((row) => row.id === editing)
  const grant = (id: AppId) => id==='doubao'?undefined:state?.disconnectRefs?.[id]
  function authorized(id: AppId) {
    if (state?.disconnectRefs) return !!grant(id) && grant(id) !== justDisconnected
    if (id === 'claude') return !!state?.claudeAccess
    if (id === 'doubao') return false
    if (id === 'dsh') return !!state?.dshAccess
    return id === 'codex' ? codexShared : id === 'cursor' ? cursorGranted : !!state?.workbuddyAccess
  }
  function manage(id: AppId) {
    edit(id)
    move('guide')
  }
  async function disconnect(id: AppId) {
    const ref = grant(id)
    if (
      !ref ||
      busy ||
      !(await ask(
        '断开 ' + apps[id][0] + '？',
        '确认断开',
        '将撤销这款 AI 的手机会话访问，可能中断正在处理的任务。桌面账号、历史记录、手机绑定和其他 AI 不受影响。',
        true,
      ))
    )
      return
    await run<{ disconnected: string }>({ op: 'agentDisconnect', agent: id, ref }, (result) => {
      if (result.disconnected !== id) return
      markDisconnected(ref)
      setCatalog(undefined)
      view(undefined)
      refresh()
      move('main')
    })
  }
  function openApp(id: AppId) {
    if (id === 'codex') sessions()
    else if (id === 'workbuddy' && state?.workbuddyConnect) void connectWorkBuddy(true)
    else list(id)
  }
  const howTo: Record<AppId, string> = {
    claude: '电脑安装并登录 Claude Code，再配置 Claude Agent ACP 适配器，在 NOVA 中单独授权。',
    doubao: '在电脑安装并登录豆包工作。可以查看运行状态和启动应用，暂不支持在 NOVA 读写会话。',
    dsh: '在电脑接入中心打开 DSH 设置，安装 DeepSeek Harness 命令行组件并配置本机账号后点「授权接入」。',
    codex:
      '在电脑的 Codex 设置中登录并点「授权接入」。确认后手机可查看全部未归档会话、浏览文件夹、新建和管理项目与对话，还可接管任务并审批操作。',
    cursor:
      '在电脑的 Cursor 设置中登录 Cursor Agent，再点「授权接入」。首次使用项目时，请核对电脑上的目录信任提示。',
    workbuddy:
      '电脑打开 WorkBuddy，登录并展开任务侧栏。在电脑设置中授权，或从手机请求连接后在电脑确认。',
  }
  const notes: Record<AppId, string> = {
    claude: '兼容模式，模型和会话能力由本机适配器决定。',
    doubao: '仅可查看状态和启动。',
    dsh: '使用电脑上的 DeepSeek Harness 配置。恢复会话保留上下文，旧消息不会回放。',
    codex: state?.allProjects
      ? '在「会话」按项目打开对话。新对话的模型和推理强度可在手机设置中调整。'
      : '已保留旧版授权的对话。需要完整功能时请先断开，再在电脑上重新授权。',
    cursor: 'Agent 会话可直接续聊。编辑器历史可以作为新对话的上下文，原记录保持不变。',
    workbuddy: '会同步切换电脑窗口。需要保持桌面解锁，工具权限在电脑确认。',
  }
  const allowed = authorized(editing)
  const canOpen = allowed && (editing === 'codex' ? codexShared : enabled)
  const canRequest = editing === 'workbuddy' && !allowed && enabled && state?.workbuddyConnect
  function offButton(id: AppId) {
    return (
      <button
        className="ag-off"
        aria-label={'断开 ' + apps[id][0]}
        disabled={!grant(id) || !authorized(id) || !!busy || !state?.online}
        onClick={() => void disconnect(id)}
      >
        断开
      </button>
    )
  }
  const permission = chat?.permission
  const [retry, setRetry] = useState<{ id: string; text: string; ref: string }>()
  function move(next: Page) {
    request.current++
    setBusy('')
    warn('')
    report('')
    search('')
    navigate(next)
  }
  function accept(data: Chat) {
    bottom.current = true
    view(data)
    type(drafts.current.get(data.ref) || '')
    move('chat')
  }
  async function run<T>(body: Record<string, unknown>, done: (v: T) => void) {
    const id = ++request.current
    setBusy(String(body.action || body.agent || body.op))
    warn('')
    report('')
    try {
      const session =
        body.action === 'open' ||
        body.action === 'new' ||
        body.op === 'cursorOpen' ||
        body.op === 'cursorNew'
      let data = await call<T & { opening?: string }>(session ? { ...body, waitForSession: true } : body)
      const started = Date.now()
      while (session && data.opening && id === request.current) {
        if (Date.now() - started > 150000) throw Error(name + ' 启动超时，请刷新会话列表')
        setBusy('cursorOpening')
        await new Promise((resolve) => setTimeout(resolve, 1400))
        if (id !== request.current) return
        data = await call<T & { opening?: string }>({ ...command('opening'), ticket: data.opening })
      }
      if (id === request.current) done(data)
    } catch (e) {
      if (id === request.current) warn((e as Error).message)
    } finally {
      if (id === request.current) setBusy('')
    }
  }
  function list(agent = provider) {
    if (agent !== provider) {
      selectProvider(agent)
      setCatalog(undefined)
      view(undefined)
      type('')
      setRetry(undefined)
    }
    move('list')
    void run<Catalog>(command('catalog', agent), (data) => {
      setCatalog(data)
      setFilter(agent !== 'cursor' || data.items.some((x) => x.kind === 'agent') ? 'agent' : 'editor')
    })
  }
  const wb = rows.find((r) => r.id === 'workbuddy')
  const [wbHint, setWbHint] = useState('')
  async function connectWorkBuddy(refresh = false) {
    if (!state?.workbuddyConnect) {
      manage('workbuddy')
      return
    }
    move('connect')
    if (!refresh && (!wb || wb.state === 'missing')) {
      setWbHint('先在电脑安装 WorkBuddy 并登录，再点下方按钮。')
      return
    }
    const id = ++request.current
    const current = () => id === request.current
    setBusy('connect')
    try {
      let candidate = wb
      if (refresh || !candidate) {
        const { apps } = await call<{ apps: App[] }>({ op: 'agentList' })
        if (!current()) return
        update(apps)
        candidate = apps.find((r) => r.id === 'workbuddy')
      }
      if (!candidate || candidate.state === 'missing')
        throw Error('先在电脑安装 WorkBuddy 并登录，再点下方按钮。')
      let app: App = candidate
      if (app.state === 'stopped' || app.state === 'starting') {
        setWbHint('正在打开电脑上的 WorkBuddy…')
        for (let i = 0; i < 9 && current(); i++) {
          const { apps }: { apps: App[] } = await call<{ apps: App[] }>(
            i === 0 && app.state === 'stopped'
              ? { op: 'agentLaunch', agent: 'workbuddy' }
              : { op: 'agentList' },
          )
          if (!current()) return
          update(apps)
          app = apps.find((r) => r.id === 'workbuddy') || app
          if (app.state === 'running') break
          await new Promise((resolve) => setTimeout(resolve, 1700))
        }
      }
      if (!current()) return
      if (app.state !== 'running') throw Error('请打开电脑上的 WorkBuddy 并完成登录。')
      if (!app.enabled) {
        setWbHint('请在电脑上的 NOVA 弹窗中点「允许连接」。')
        type LinkResult = { status: 'pending' | 'connected' | 'ended'; ticket?: string }
        let result = await call<LinkResult>({ op: 'agentConnect', agent: 'workbuddy' })
        const ticket = result.ticket
        const end = Date.now() + 125000
        while (current() && result.status === 'pending' && Date.now() < end) {
          await new Promise((resolve) => setTimeout(resolve, 2000))
          if (!current()) return
          result = await call<LinkResult>({ op: 'agentConnectState', agent: 'workbuddy', ticket })
        }
        if (!current()) return
        if (result.status !== 'connected')
          throw Error('连接未完成。请确认电脑已解锁、WorkBuddy 已登录，再重试。')
        update((prev) => prev.map((r) => (r.id === 'workbuddy' ? { ...r, enabled: true } : r)))
      }
      list('workbuddy')
    } catch (e) {
      if (current()) {
        setWbHint((e as Error).message)
        setBusy('')
      }
    }
  }
  function back() {
    if (page === 'options') {
      move('chat')
      return true
    }
    if (page === 'main' || (direct && page !== 'review')) return false
    if (page === 'connect') {
      move('main')
      return true
    }
    if (page === 'guide') move('main')
    else if (page === 'review') move('chat')
    else if (page === 'list') {
      move('main')
      setCatalog(undefined)
      view(undefined)
    } else if (page === 'projects') move('list')
    else {
      if (chat?.editor) move('list')
      else list()
      view(undefined)
    }
    return true
  }
  useLayoutEffect(() => {
    backRef.current = back
    return () => {
      backRef.current = null
    }
  })
  useEffect(() => {
    if (
      (provider === 'claude' && !state?.claudeAccess && !['main', 'guide'].includes(page)) ||
      (provider === 'dsh' && !state?.dshAccess && !['main', 'guide'].includes(page)) ||
      (!enabled && page !== 'main' && page !== 'guide') ||
      (provider === 'cursor' &&
        !cursorGranted &&
        page !== 'main' &&
        page !== 'guide' &&
        page !== 'connect') ||
      (provider === 'workbuddy' &&
        state?.workbuddyAccess === false &&
        page !== 'main' &&
        page !== 'connect' &&
        page !== 'guide')
    ) {
      move('main')
      update([])
      setCatalog(undefined)
      view(undefined)
      type('')
      drafts.current.clear()
      setRetry(undefined)
    }
  }, [enabled, state?.claudeAccess, state?.dshAccess, state?.workbuddyAccess, cursorGranted])
  const tag = direct && directoryTag(state, direct.agent)
  function openDirect() {
    if (direct && tag === direct.tag)
      void run<Chat>(
        direct.fresh
          ? { ...command('new', direct.agent), projectKey: direct.item.projectKey }
          : { ...command('open', direct.agent), ref: direct.item.ref },
        accept,
      )
  }
  useEffect(() => {
    if (!direct) return
    if (tag !== direct.tag) {
      close()
      return
    }
    const timer = window.setTimeout(openDirect, 0)
    return () => window.clearTimeout(timer)
  }, [direct, tag])
  useEffect(() => {
    if (direct || !initial || !enabled) return
    // The shortcut is consumed on mount only. Defer until after strict-mode setup.
    const timer = window.setTimeout(() => {
      if (initial === 'cursor' && cursorGranted) list('cursor')
      if (initial === 'workbuddy' && state?.workbuddyAccess) void connectWorkBuddy(true)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [])
  useEffect(
    () => () => {
      request.current++
    },
    [],
  )
  useEffect(() => {
    if (!enabled || busy) return
    const main = page === 'main' || page === 'guide'
    if (!main && !((page === 'chat' || page === 'review') && chat?.running)) return
    let ended = false,
      timer = 0
    const generation = request.current
    const valid = () => !ended && generation === request.current
    async function poll() {
      if (!document.hidden)
        try {
          if (main) {
            const data = await call<{ apps: App[] }>({ op: 'agentList' })
            if (valid()) update(data.apps)
          } else {
            const data = await call<Chat>({ ...command('state'), ref: chat?.ref })
            if (valid()) {
              view(data)
              if (page === 'review' && data.permission?.request !== permission?.request) {
                move('chat')
                warn('审批请求已结束或发生变化，请重新查看。')
                return
              }
            }
          }
          if (valid()) report('')
        } catch (e) {
          if (valid()) report((e as Error).message)
        }
      if (valid())
        timer = window.setTimeout(poll, main ? 5000 : selected?.mode === 'desktop' ? 2600 : 1100)
    }
    void poll()
    return () => {
      ended = true
      clearTimeout(timer)
    }
  }, [page, enabled, busy, chat?.ref, chat?.running, permission?.request])
  useLayoutEffect(() => {
    if (feed.current && bottom.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [page, chat?.messages])
  const current =
    catalog?.items.find((i) => i.ref === chat?.ref) ??
    (direct?.item.ref === chat?.ref ? direct?.item : undefined)
  const matches = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase())
  const items = catalog?.items.filter((i) => i.kind === filter && matches(i.project + ' ' + i.title))
  const projects = catalog?.projects.filter((i) => matches(i.path))
  async function fork() {
    if (
      !current ||
      !chat?.editor ||
      !(await ask(
        '用这段历史新建会话？',
        '新建会话',
        '首次发送时，会把最近最多 12 条消息（共 1.6 万字以内）作为背景交给 Cursor Agent。编辑器原对话保持不变。',
      ))
    )
      return
    void run<Chat>(
      {
        ...command('new'),
        ref: chat.ref,
        revision: chat.revision,
        confirmed: true,
        projectRef: current.projectRef,
      },
      accept,
    )
  }
  function send() {
    if (!chat || !draft.trim() || busy || chat.running) return
    const data =
      retry?.ref === chat.ref && retry.text === draft
        ? retry
        : { id: crypto.randomUUID(), ref: chat.ref, text: draft }
    if (selected?.mode === 'desktop' && /[\r\n]/.test(draft.trim())) {
      warn('WorkBuddy 暂时只支持单行文字')
      return
    }
    setRetry(data)
    void run<Chat>({ ...command('send'), ref: data.ref, text: data.text, requestId: data.id }, (s) => {
      drafts.current.delete(s.ref)
      setRetry(undefined)
      type('')
      bottom.current = true
      view(s)
    })
  }
  function decide(allow: boolean) {
    void run<Chat>(
      { ...command('decide'), ref: chat?.ref, turn: chat?.turn, request: permission?.request, allow },
      (s) => {
        view(s)
        move('chat')
      },
    )
  }
  return (
    <>
      <div className="head">
        <button
          className="back"
          aria-label="返回"
          onClick={() => {
            if (!back()) close()
          }}
        >
          <ArrowLeft />
        </button>
        <h2>
          {
            {
              options: option === 'model' ? '选择模型' : '推理强度',
              opening: direct?.item.title,
              main: '智能体接入中心',
              guide: appLabel + ' 设置',
              connect: '连接 WorkBuddy',
              list: name,
              projects: '选择项目',
              chat: chat?.title,
              review: '确认工具调用',
            }[page]
          }
        </h2>
        {enabled &&
          (page === 'main' ||
            page === 'list' ||
            (page === 'chat' && selected?.mode === 'desktop' && !chat?.running)) && (
            <button
              aria-label="刷新智能体"
              disabled={!!busy}
              onClick={() =>
                page === 'main'
                  ? void run<{ apps: App[] }>({ op: 'agentList' }, (d) => update(d.apps))
                  : page === 'chat'
                    ? void run<Chat>({ ...command('state'), ref: chat?.ref }, view)
                    : list()
              }
            >
              <RefreshCw size={18} />
            </button>
          )}
      </div>
      {(error || problem) && (
        <div className="ag-tip" role="alert">
          {error || problem}
        </div>
      )}
      {page === 'options' ? (
        <div className="ag-scroll">
          <div className="group">
            {chat?.controls
              ?.filter((o) => o.key === option)
              .map((o) =>
                o.options.map((v) => (
                  <button
                    key={v.id}
                    disabled={!!busy}
                    aria-pressed={o.current === v.id}
                    onClick={() => {
                      if (v.id === o.current) return move('chat')
                      void run<Chat>(
                        {
                          ...command('configure'),
                          ref: chat.ref,
                          key: o.key,
                          before: o.current,
                          value: v.id,
                        },
                        (data) => {
                          view(data)
                          move('chat')
                        },
                      )
                    }}
                  >
                    {v.name}
                    {o.current === v.id && <span>已选</span>}
                  </button>
                )),
              )}
          </div>
        </div>
      ) : page === 'opening' ? (
        <div className="empty">
          {error ? (
            <button className="primary" onClick={direct?.fresh ? close : openDirect}>
              {direct?.fresh ? '返回核对会话' : '重新打开'}
            </button>
          ) : (
            <span role="status">正在打开 {name} 会话…</span>
          )}
        </div>
      ) : page === 'guide' ? (
        <div className="ag-scroll" key={editing}>
          <section className={'ag-card ag-setup ' + editing}>
            <div className="ag-row">
              <div className="ag-logo">
                <AppIcon />
              </div>
              <div className="ag-grow">
                <b>{appLabel}</b>
                <small className={allowed ? 'running' : ''}>
                  {editing === 'doubao' ? '仅启动' : allowed ? '已授权' : '未授权'}
                  {desktopApp && enabled ? ' · ' + labels[desktopApp.state] : ''}
                </small>
              </div>
              {editing !== 'doubao' && offButton(editing)}
            </div>
            <p>{allowed ? notes[editing] : howTo[editing]}</p>
            {!allowed && editing !== 'codex' && !enabled && (
              <p>请先在电脑 NOVA「接入中心」点「允许管理」。</p>
            )}
            {allowed && editing === 'codex' && !codexShared && (
              <p>请在电脑打开 Codex 并确认登录，再重新检测。</p>
            )}
            {(canOpen || canRequest) && (
              <button className="ag-link" disabled={!!busy} onClick={() => openApp(editing)}>
                <MessageSquare size={16} />
                {canRequest ? '连接 WorkBuddy' : '打开' + appLabel + '会话'}
                <ChevronRight size={18} />
              </button>
            )}
          </section>
          <section className="ag-card ag-setup">
            <div className="ag-row">
              <Laptop size={19} />
              <b>{state?.host || '已绑定电脑'}</b>
            </div>
            <p>
              {state?.disconnectRefs
                ? '在电脑 NOVA「接入中心」点对应的「管理」，可安装、登录、验证或重新授权。'
                : '如需在手机上断开单个 AI，请先更新电脑端 NOVA 至 2.26 或更高版本。'}
            </p>
            {enabled && desktopApp?.state === 'stopped' && (
              <button
                className="ag-link"
                disabled={!!busy}
                onClick={() =>
                  void run<{ apps: App[] }>({ op: 'agentLaunch', agent: editing }, (d) => update(d.apps))
                }
              >
                启动 {appLabel}
                <ChevronRight size={18} />
              </button>
            )}
            <button
              className="ag-link"
              disabled={!!busy}
              onClick={() => {
                refresh()
                if (enabled) void run<{ apps: App[] }>({ op: 'agentList' }, (d) => update(d.apps))
              }}
            >
              <RefreshCw size={16} />
              刷新连接状态
              <ChevronRight size={18} />
            </button>
          </section>
          <p className="ag-note">断开只撤销这款 AI 的手机会话权限。重新接入需要电脑确认。</p>
        </div>
      ) : page === 'connect' ? (
        <div className="ag-scroll">
          <div className="ag-host">
            <Laptop size={18} />
            <strong>{state?.host || '已绑定电脑'}</strong>
            <span>{busy ? '正在连接' : '等待连接'}</span>
          </div>
          <div className="ag-guide">
            <b>{busy ? '在电脑上确认' : '连接 WorkBuddy'}</b>
            <p role="status">{wbHint}</p>
            {!busy && (
              <button className="ag-start" onClick={() => void connectWorkBuddy(true)}>
                重新连接
              </button>
            )}
            <b>连接后能做什么</b>
            <p>手机可以查看任务、打开原对话和发送消息。电脑会同步切换到对应任务。</p>
            <b>使用时</b>
            <p>保持电脑解锁，打开 WorkBuddy 主窗口。需要操作文件等权限时，在电脑上确认。</p>
          </div>
        </div>
      ) : page === 'main' ? (
        <div className="ag-scroll">
          <div className="ag-host">
            <Laptop size={17} />
            <strong>{state?.host || '已绑定电脑'}</strong>
            <span>{state?.online && !problem ? '电脑在线' : '等待连接'}</span>
          </div>
          {(Object.keys(apps) as AppId[])
            .filter((i) => !['dsh', 'claude', 'doubao'].includes(i) || state?.sharedWorkspaces)
            .map((id) => {
              const [label, Icon, desc] = apps[id]
              const app = rows.find((r) => r.id === id)
              const linked = authorized(id)
              const status = id === 'doubao' ? '仅启动' : linked ? '已授权' : '未授权'
              return (
                <section className={'ag-card ag-provider ' + id} key={id}>
                  <div className="ag-row">
                    <div className="ag-logo">
                      <Icon size={22} />
                    </div>
                    <div className="ag-grow">
                      <b>{label}</b>
                      <small className={linked ? 'running' : ''}>{status}</small>
                    </div>
                    <div className="ag-actions">
                      {id !== 'doubao' && offButton(id)}
                      <button
                        className="ag-manage"
                        disabled={!!busy}
                        aria-label={'管理 ' + label}
                        onClick={() => manage(id)}
                      >
                        管理
                      </button>
                    </div>
                  </div>
                  <p className="ag-detail">
                    {app && enabled && !problem ? labels[app.state] + ' · ' : ''}
                    {id === 'workbuddy' ? '桌面会话 · 需电脑解锁' : desc}
                  </p>
                </section>
              )
            })}
          <p className="ag-note">
            {!state?.disconnectRefs
              ? '更新电脑端至 NOVA 2.26 后，可分别断开应用。'
              : '点「管理」查看连接状态和接入步骤。已授权的 AI 也可以从「会话」直接打开。'}
          </p>
        </div>
      ) : page === 'list' || page === 'projects' ? (
        <>
          {page === 'list' && (
            <div className="ag-row ag-tabs">
              {(['agent', 'editor'] as const)
                .filter((k) => k === 'agent' || supports('editor'))
                .map((k) => (
                  <button
                    key={k}
                    aria-pressed={k === filter}
                    onClick={() => {
                      setFilter(k)
                      search('')
                    }}
                  >
                    {k === 'agent' ? '可续聊' : '编辑器历史'}{' '}
                    {catalog?.items.filter((i) => i.kind === k).length}
                  </button>
                ))}
              <button
                disabled={
                  !supports('new') || !catalog || !!catalog.cliError || !!busy || !!catalog.active
                }
                onClick={() =>
                  selected?.mode === 'desktop'
                    ? void run<Chat>(command('new'), accept)
                    : move('projects')
                }
              >
                <Plus size={16} />
                新对话
              </button>
            </div>
          )}
          {selected?.mode === 'desktop' && (
            <div className="ag-sub">仅列出电脑侧栏已加载的任务，打开时会切换桌面窗口。</div>
          )}
          <label className="ag-search">
            <Search size={17} />
            <input
              type="search"
              value={query}
              onChange={(e) => search(e.target.value)}
              placeholder={page === 'list' ? '搜索会话或项目' : '搜索项目目录'}
            />
          </label>
          {busy && (
            <div className="ag-note" role="status">
              {busy === 'catalog' || busy === 'cursorCatalog'
                ? '正在同步 ' + name + ' 会话…'
                : busy === 'cursorOpening'
                  ? selected?.mode === 'desktop'
                    ? '正在切换桌面任务…'
                    : name + ' 正在准备工作区，首次打开可能需要一两分钟…'
                  : '正在打开会话…'}
            </div>
          )}
          {page === 'list' && (catalog?.cliError || catalog?.historyError) && (
            <div className="ag-tip">
              {[catalog.cliError, catalog.historyError].filter(Boolean).join(' · ')}
              {catalog.cliError && (
                <div className="ag-row">
                  <button
                    className="ag-how"
                    disabled={!!busy}
                    onClick={() =>
                      manage(
                        provider === 'claude'
                          ? 'claude'
                          : provider === 'dsh'
                            ? 'dsh'
                            : provider === 'workbuddy'
                              ? 'workbuddy'
                              : 'cursor',
                      )
                    }
                  >
                    管理连接
                  </button>
                  <button className="ag-how" disabled={!!busy} onClick={() => list()}>
                    重新检测
                  </button>
                </div>
              )}
            </div>
          )}
          <div className="ag-scroll" key={page + filter}>
            {page === 'projects'
              ? projects?.map((p) => (
                  <button
                    key={p.ref}
                    disabled={!!busy}
                    className="ag-entry"
                    onClick={() => void run<Chat>({ ...command('new'), projectRef: p.ref }, accept)}
                  >
                    <Folder size={18} />
                    <span>
                      {p.name}
                      <small>{p.path}</small>
                    </span>
                    <ChevronRight size={17} />
                  </button>
                ))
              : items?.map((i) => (
                  <button
                    key={i.ref}
                    disabled={!!busy}
                    className="ag-entry"
                    onClick={() => void run<Chat>({ ...command('open'), ref: i.ref }, accept)}
                  >
                    <span>
                      {i.title}
                      <small>
                        {i.project}
                        {i.updated ? ' · ' + new Date(i.updated).toLocaleDateString('zh-CN') : ''}
                      </small>
                    </span>
                    {catalog?.active === i.ref && <em>执行中</em>}
                    <ChevronRight size={17} />
                  </button>
                ))}
            {!busy && catalog && !(page === 'list' ? items : projects)?.length && (
              <p className="ag-note">
                {query
                  ? '没有匹配结果'
                  : page === 'projects'
                    ? '请从「会话 → 新对话」选择智能体和电脑文件夹。'
                    : filter === 'agent'
                      ? '暂无可续聊的 Agent 会话'
                      : '暂无可查看的编辑器历史'}
              </p>
            )}
          </div>
        </>
      ) : page === 'review' && permission ? (
        <>
          <b>{permission.title}</b>
          <small>{agentName} · {chat?.project} · 仅限当前操作</small>
          <pre className="ag-scroll ag-review" dir="ltr">
            {permission.detail}
          </pre>
          <div className="ag-row ag-controls">
            <button disabled={!!busy} onClick={() => decide(false)}>
              拒绝
            </button>
            <button disabled={!!busy} onClick={() => decide(true)}>
              仅允许本次
            </button>
          </div>
        </>
      ) : (
        chat && (
          <>
            <div className="ag-sub">
              {chat.project} · {chat.editor ? '编辑器历史（只读）' : agentName}
            </div>
            <div
              className="ag-scroll ag-feed"
              ref={feed}
              onScroll={(e) => {
                const el = e.currentTarget
                bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 75
              }}
            >
              {!chat.messages.length && (
                <p className="ag-note">
                  {chat.withContext
                    ? '下一条消息将附带所选历史摘录。'
                    : chat.editor
                      ? '没有可显示的文字消息'
                      : '可以向 ' + agentName + ' 发送消息。'}
                </p>
              )}
              {chat.messages.map((msg, i) => (
                <div key={i} className={'ag-msg ' + msg.role}>
                  {msg.role === 'user' ? msg.text : <MessageText text={msg.text} />}
                </div>
              ))}
            </div>
            {chat.notice && <div className="ag-tip">{chat.notice}</div>}
            {state?.sharedWorkspaces && (
              <div className="acp-picker">
                {switchAgent && (
                  <button
                    disabled={!!busy || chat.running || !!draft}
                    onClick={() => {
                      const projectKey =
                        chat.projectKey || direct?.item.projectKey || current?.projectKey
                      switchAgent(
                        projectKey
                          ? { projectKey, name: direct?.item.project || chat.project }
                          : undefined,
                      )
                    }}
                  >
                    {name} ▾
                  </button>
                )}
                {chat.controls?.map((o) => (
                  <button
                    key={o.key}
                    disabled={!!busy || chat.running}
                    aria-label={o.key === 'model' ? '选择模型' : '推理强度'}
                    onClick={() => {
                      chooseOption(o.key)
                      move('options')
                    }}
                  >
                    {o.options.find((v) => v.id === o.current)?.name || o.current} ▾
                  </button>
                ))}
                {!chat.editor && !chat.controls?.length && (
                  <small>{provider === 'workbuddy' ? '目录和模型跟随电脑' : '模型跟随智能体'}</small>
                )}
              </div>
            )}
            {chat.editor ? (
              catalog?.cliError ? (
                <div className="ag-tip">{catalog.cliError}</div>
              ) : (
                <button
                  className="ag-start"
                  disabled={!!busy || !chat.messages.length || !!catalog?.active}
                  onClick={fork}
                >
                  基于这段历史新建会话
                </button>
              )
            ) : (
              <>
                {permission ? (
                  <button className="ag-start" onClick={() => move('review')}>
                    <ShieldCheck size={18} />
                    查看待确认操作
                  </button>
                ) : (
                  chat.running && <div className="ag-sub">{chat.activity || '处理中…'}</div>
                )}
                <div className="ag-compose">
                  <textarea
                    rows={2}
                    disabled={!!busy}
                    value={draft}
                    maxLength={selected?.mode === 'desktop' ? 2000 : 12000}
                    placeholder={
                      selected?.mode === 'desktop' ? '发送单行文字，最多 2000 字…' : `发给 ${agentName}…`
                    }
                    onChange={(e) => {
                      type(e.target.value)
                      drafts.current.set(chat.ref, e.target.value)
                    }}
                  />
                  {chat.running && !supports('cancel') ? (
                    <span>处理中</span>
                  ) : chat.running ? (
                    <button
                      aria-label="停止任务"
                      disabled={!!busy}
                      onClick={() =>
                        void run<Chat>({ ...command('cancel'), ref: chat.ref, turn: chat.turn }, view)
                      }
                    >
                      <CircleStop />
                    </button>
                  ) : (
                    <button
                      aria-label={`发送给 ${name}`}
                      disabled={!draft.trim() || !!busy}
                      onClick={send}
                    >
                      <ArrowUp />
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )
      )}
    </>
  )
}
