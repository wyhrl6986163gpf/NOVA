import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleStop,
  Cpu,
  Folder,
  Hexagon,
  Laptop,
  MessageSquare,
  Orbit,
  Pin,
  QrCode,
  RefreshCw,
  Search,
  ScanLine,
  SlidersHorizontal,
  Smartphone,
  Wifi,
  X,
  Zap,
} from 'lucide-react'
import { call, forget, local, native, paired, remote, type State, type Model } from './link'
import {
  directoryTag,
  type Provider,
  useAgentDirectory,
  sourceLabel,
  type Target,
  type DirectorySession,
} from './agentDirectory'
import { AgentManager } from './AgentManager'
import { TaskGlobe, tasksFor, tone, matchesTask, taskLabels, type Focus } from './TaskGlobe'
import { useAlerts } from './Alerts'
import { useNovaUpdate } from './Update'
import { PhoneReview } from './PhoneReview'
import { Scanner } from './Scanner'
import { MediaCard, PlainText, type Preview } from './Attachments'
import { Photo } from './Photo'
import { Projects, type Project } from './Projects'
import { groupSessions, useProjectFolders, SessionGroups } from './SessionGroups'
import { SessionButton, SessionActions } from './SessionActions'
import { TaskLine, TaskButton, TaskDetail } from './TaskActivity'
import { Dashboard } from './Dashboard'
import { usePreviewCache } from './previewCache'
import { ModelMenu, effortLabel } from './ModelMenu'
import { useConfirmation } from './Confirmation'
import { useFiles } from './Upload'
import { MessageText, CopyButton } from './MessageText'
import { setNativeBackHandler } from '../assistant/nativeBack'

type Tab = 'home' | 'sessions' | 'settings' | 'chat'
type Panel =
  | ''
  | 'device'
  | 'scan'
  | 'model'
  | 'effort'
  | 'modelEffort'
  | 'agent'
  | 'assign'
  | 'agents'
  | 'diff'
  | 'desktop'
  | 'project'
  | 'thread'
  | 'activity'
  | 'review'
type Candidate = { id: string; title: string; model: string; updatedAt: number }
type Pref = { model?: string; effort?: string }
type Destination = Project | { name: string; projectKey: string; ref?: undefined; path?: undefined }
const draftFor = (project: Destination) => 'new:' + (project.projectKey || project.path)
const tabs = [
  ['home', Orbit, '中枢'],
  ['sessions', MessageSquare, '会话'],
  ['settings', SlidersHorizontal, '设置'],
] as const
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const prefKey = 'nova.agents.v1'
function readPrefs(): Record<string, Pref> {
  try {
    return JSON.parse(localStorage.getItem(prefKey) || '{}') || {}
  } catch {
    return {}
  }
}
function Mark() {
  return (
    <svg width="39" height="39" viewBox="0 0 40 40" fill="none" aria-hidden>
      <path fill="#75eeff" d="m1 32 11-26h6L7 32zm12-14 3-7 10 12-3 7z" />
      <path fill="#b196ff" d="M21 7h6l6 9-3 7zm3 26L35 7h5L29 33z" />
    </svg>
  )
}

export function Nova() {
  const [preview, view] = useState<Preview>()
  const [tab, go] = useState<Tab>('home')
  const [panel, show] = useState<Panel>('')
  const [menuId, setMenuId] = useState('')
  const [state, setState] = useState<State>()
  const [problem, report] = useState('')
  const [notice, notify] = useState('')
  const [input, type] = useState('')
  const [query, search] = useState('')
  const [taskFocus, focusTasks] = useState<Focus>('')
  const confirmation = useConfirmation()
  const update = useNovaUpdate(native, confirmation.ask)
  const [id, select] = useState('')
  const [sending, busy] = useState(false)
  const [switching, setSwitching] = useState('')
  const [onlyProject, filterProject] = useState('')
  const previewMessages = usePreviewCache(
    state,
    id,
    (tab === 'sessions' || tab === 'home') && !panel && !problem ? tab : '',
  )
  const [assignment, assign] = useState<Destination>()
  const [nextAgent, plan] = useState<'codex' | Provider | null>('codex')
  const [agentId, choose] = useState('codex')
  const [prefs, save] = useState(readPrefs)
  const [invite, setInvite] = useState<{ qr: string; expires: number; address: string }>()
  const [seconds, tick] = useState(0)
  const [epoch, reload] = useState(0)
  const [loading, spin] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [destination, target] = useState<Destination>()
  const folders = useProjectFolders()
  const creating = tab === 'chat' && !id && !!destination && remote()
  const keyForDraft = creating ? draftFor(destination) : id
  const canUpload = !!(
    remote() &&
    state?.uploads &&
    state.writable &&
    (creating || state.sessions.some((s) => s.id === id && s.desktop))
  )
  const attachments = useFiles(keyForDraft, canUpload, sending, view, notify)
  const { files } = attachments
  const request = useRef<{ id: string; text: string; requestId: string; files: File[] } | null>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const viewport = useRef(0)
  const drafts = useRef(new Map<string, string>())
  const activeChat = useRef<string | null>(null)
  useLayoutEffect(() => {
    activeChat.current = tab === 'chat' ? keyForDraft : null
  }, [tab, keyForDraft])
  const [away, setAway] = useState(false)
  const directory = useRef<HTMLDivElement>(null)
  const directoryTop = useRef(0)
  const projectBack = useRef<() => boolean>(null)
  const starting = useRef({ id: '', until: 0 })
  const refresh = useCallback(() => reload((n) => n + 1), [])
  const connected = useCallback(() => {
    setState(undefined)
    search('')
    request.current = null
    drafts.current.clear()
    folders.reset()
    attachments.reset()
    type('')
    select('')
    go('sessions')
    show('')
    report('')
    refresh()
  }, [refresh])
  const sessions = state?.sessions || []
  const all = !!state?.allProjects
  const projects = groupSessions(sessions)
  const feeds = useAgentDirectory(state, tab === 'sessions' && !panel && !!state?.online && !problem)
  const unified = feeds.some((f) => f.enabled)
  const multi = !!state?.sharedWorkspaces && unified
  const projectAI = multi && !!(state?.cursorAccess || state?.dshAccess || state?.claudeAccess)
  function pickAgent(p?: Destination) {
    if (!ready) return show('device')
    assign(p)
    show('assign')
  }
  function startWith(which: 'codex' | Provider, p?: Destination) {
    if (!p && which !== 'workbuddy') {
      plan(which)
      show('project')
      return
    }
    if (which === 'codex') {
      if (p) newInProject(p)
      return
    }
    const tag = directoryTag(state, which)
    if (!tag || (which !== 'workbuddy' && !p?.projectKey)) {
      show('')
      notify('项目或授权已变化，请刷新后重试')
      return
    }
    if (tab === 'chat') backToList()
    setDirect({
      agent: which,
      fresh: true,
      tag,
      item: {
        ref: '',
        projectRef: '',
        title: '新对话',
        kind: 'agent',
        updated: 0,
        project: p?.name || '桌面任务',
        projectKey: p?.projectKey,
      },
    })
    show('agents')
  }
  const directoryRows: DirectorySession[] = unified
    ? [...sessions, ...feeds.flatMap((f) => f.rows)].sort(
        (a, b) => (b.recency || b.updatedAt || 0) - (a.recency || a.updatedAt || 0),
      )
    : sessions
  const keyword = query.trim().toLowerCase()
  const filtered = keyword
    ? directoryRows.filter((s) =>
        onlyProject
          ? s.projectKey === onlyProject
          : [s.title, s.project, sourceLabel(s)].join(' ').toLowerCase().includes(keyword),
      )
    : directoryRows
  const visibleGroups = unified || (keyword && all) ? groupSessions(filtered) : projects
  const current = sessions.find((s) => s.id === id)
  const inspected = sessions.find((s) => s.id === menuId)
  const managed = state?.canManage && inspected
  useEffect(() => {
    if ((panel === 'thread' && !managed) || (panel === 'activity' && !inspected)) show('')
  }, [panel, managed, inspected])
  const active = sessions.filter((s) => s.running)
  const waiting = state?.approvals || []
  const [reviewId, setReviewId] = useState<string | number>()
  const reviewing = waiting.find((a) => a.session === id && a.id === reviewId)
  useEffect(() => {
    if (panel === 'review' && (!reviewing || !current || tab !== 'chat')) show('')
  }, [panel, reviewing, current, tab])
  const ready = !!state?.online && !problem
  const tasks = tasksFor(sessions)
  const focus = ready && taskFocus && tasks.some((s) => matchesTask(s, taskFocus)) ? taskFocus : ''
  useEffect(() => {
    if (!focus && taskFocus) focusTasks('')
  }, [focus, taskFocus])
  const visibleTasks = focus ? tasks.filter((s) => matchesTask(s, focus)) : tasks
  const alerts = useAlerts(remote() && ready && !!state?.monitor)
  const agent = state?.agents.find((a) => a.id === agentId)
  const models = agent?.models || []
  const pref = prefs[agentId]
  const existing = !!current?.desktop && tab === 'chat'
  const applying = !!switching && switching === id
  const canSwitch = existing && state?.canConfigure && state.writable
  const blocked =
    !!current?.running ||
    (existing &&
      (!canSwitch ||
        !ready ||
        !!current?.queued ||
        current?.phase === 'attention' ||
        sending ||
        !!switching))
  const desktopModel = existing ? models.find((m) => m.id === current?.model) : undefined
  const model = existing
    ? desktopModel
    : models.find((m) => m.id === (current?.running ? current.model : pref?.model)) ||
      models.find((m) => m.default) ||
      models[0]
  const effort =
    existing || current?.running
      ? current?.effort
      : pref?.effort && model?.efforts.includes(pref.effort)
        ? pref.effort
        : model?.effort
  const modelName = model?.name || (existing ? current?.model : '') || '连接后选择模型'
  const status = ready
    ? waiting.length
      ? '等待授权'
      : active.length
        ? '执行中'
        : '待命'
    : state?.online === false
      ? 'Codex 已退出'
      : problem
        ? '连接中断'
        : '等待连接'
  useEffect(() => {
    if (!local && !paired()) return
    let stopped = false,
      timer = 0,
      version = -1,
      instance = '',
      stateRunning = false
    async function poll() {
      let delay = 1800
      if (!document.hidden)
        try {
          const data = await call<State & { unchanged?: boolean }>({
            op: 'state',
            mobileApprovals: true,
            selected: id,
            quickOpen: !!id,
            backgroundMonitor: true,
            projects: true,
            monitor: true,
            version,
            instance,
          })
          if (stopped) return
          if (!data.unchanged) {
            version = data.version
            instance = data.instance
            stateRunning = data.sessions.some((s) => s.running)
            setState(data)
            if (id && !data.sessions.some((s) => s.id === id)) {
              if (starting.current.id === id && starting.current.until > Date.now()) {
                version = -1
                timer = window.setTimeout(poll, 850)
                return
              }
              show('')
              drafts.current.delete(id)
              attachments.clear(id)
              select('')
              type('')
              go('sessions')
              notify('会话已归档或不再可用')
            }
          }
          report('')
          delay = stateRunning && id ? 850 : 1550
        } catch (e) {
          if (!stopped) report(errText(e))
        }
      if (!stopped) timer = window.setTimeout(poll, delay)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [epoch, id])
  useEffect(() => {
    if (!invite) return
    const timer = setInterval(
      () => tick(Math.max(0, Math.ceil((invite.expires - Date.now()) / 1000))),
      500,
    )
    return () => clearInterval(timer)
  }, [invite])
  useEffect(() => {
    if (state?.paired) {
      setInvite(undefined)
    }
  }, [state?.paired])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => notify(''), 4400)
    return () => clearTimeout(timer)
  }, [notice])
  function latest() {
    following.current = true
    setAway(false)
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }
  useLayoutEffect(() => {
    if (tab === 'sessions' && directory.current) directory.current.scrollTop = directoryTop.current
    if (tab !== 'chat' || !scroll.current) return
    latest()
    const list = scroll.current
    const observer = new ResizeObserver(() => {
      viewport.current = list.clientHeight
      if (following.current) latest()
    })
    observer.observe(scroll.current)
    observer.observe(scroll.current.firstElementChild!)
    return () => observer.disconnect()
  }, [tab, id])
  function backToList() {
    go('sessions')
    select('')
    type('')
  }
  useEffect(() => {
    const back = () => {
      if (confirmation.visible) confirmation.cancel()
      else if (preview) view(undefined)
      else if ((panel === 'project' || panel === 'agents') && projectBack.current?.()) return true
      else if (panel === 'modelEffort') show('model')
      else if (panel) show('')
      else if (tab === 'chat') backToList()
      else if (tab !== 'home') {
        go('home')
        select('')
      } else return false
      return true
    }
    setNativeBackHandler(back)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirmation.visible && (panel || preview)) {
        event.preventDefault()
        back()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      setNativeBackHandler(null)
      window.removeEventListener('keydown', onKey)
    }
  }, [tab, panel, preview, confirmation.visible])
  useEffect(() => view(undefined), [id])
  useEffect(() => {
    if (!alerts.target || !ready) return
    if (sessions.some((s) => s.id === alerts.target)) {
      show('')
      openChat(alerts.target)
    } else notify('会话已归档或授权已失效')
    alerts.clear()
  }, [alerts.target, ready, state])
  function openChat(next = '') {
    if (!next && !ready) return show('device')
    if (!next && remote()) {
      if (multi) return pickAgent()
      plan('codex')
      if (!state?.canCreate) return notify('请在电脑端 Codex 设置里确认会话授权')
      return show('project')
    }
    target(undefined)
    if (id !== next || tab !== 'chat') type(drafts.current.get(next) || '')
    request.current = null
    select(next)
    go('chat')
  }
  function newInProject(p: Destination) {
    target(p)
    request.current = null
    type(drafts.current.get(draftFor(p)) || '')
    select('')
    go('chat')
    show('')
  }
  function searchSessions(value: string) {
    filterProject('')
    search(value)
    folders.clearSearch()
    directoryTop.current = 0
    if (directory.current) directory.current.scrollTop = 0
  }
  function config(next: Model, strength = next.effort) {
    const updated = { ...prefs, [agentId]: { model: next.id, effort: strength } }
    save(updated)
    localStorage.setItem(prefKey, JSON.stringify(updated))
  }
  async function phoneControl() {
    if (!current || !ready || sending || switching) return
    const release = current.phoneOwned
    if (
      release &&
      !(await confirmation.ask(
        '释放会话？',
        '释放',
        '后台进程将退出，电脑上的 Codex 可以再次打开该会话。聊天记录保留。',
      ))
    )
      return
    if (activeChat.current !== id) return
    setSwitching(id)
    try {
      const invoke = (action: string) =>
        call<{ id: string; needsFork?: boolean; forked?: boolean; settingsConfirmed?: boolean }>({
          op: 'phoneControl',
          mobileApprovals: true,
          id,
          action,
        })
      const r = await invoke(release ? 'release' : 'claim')
      if (activeChat.current !== id) return
      if (r.needsFork) {
        const ok = await confirmation.ask(
          '电脑正在使用这条会话',
          '创建手机分支',
          '从最近已完成的一轮继续。原会话保留，进行中的任务、待授权请求和草稿不会转移。两个会话共用项目文件，请避免同时修改同一文件。',
        )
        if (!ok || activeChat.current !== id) return
        const branch = await invoke('fork')
        if (!branch.forked || !branch.id || branch.id === id) throw Error('未能确认分支，请刷新会话列表')
        if (activeChat.current !== id) return
        starting.current = { id: branch.id, until: Date.now() + 15000 }
        openChat(branch.id)
        notify(
          branch.settingsConfirmed === false
            ? '分支已创建，请重新核对模型和推理强度'
            : '已打开独立分支，请在这里发送新指令',
        )
      } else notify(release ? '已释放会话' : '已接管 · 空闲 10 分钟后自动释放')
    } catch (e) {
      notify(errText(e))
    } finally {
      setSwitching('')
      refresh()
    }
  }
  async function selectModel(next: Model, strength = next.effort) {
    show('')
    if (!existing) {
      config(next, strength)
      return
    }
    if (!current || blocked || !canSwitch) return
    if (next.id === current.model && (strength || '') === (current.effort || '')) return
    setSwitching(id)
    try {
      const apply = (openDesktop: boolean) =>
        call<{ model: string; effort: string; needsDesktop?: boolean }>({
          openDesktop,
          allowPrompt: true,
          op: 'threadModel',
          id,
          model: next.id,
          effort: strength || '',
          beforeModel: current.model,
          beforeEffort: current.effort || '',
        })
      let result = await apply(false)
      if (result.needsDesktop) {
        if (activeChat.current !== id) return
        const ok = await confirmation.ask(
          '在电脑上打开这条会话？',
          '打开并切换',
          'Codex 正占用「' +
            current.title +
            '」。继续后电脑会显示这条会话，并尝试切换到 ' +
            next.name +
            (strength ? ' · ' + effortLabel(strength) : '') +
            '。不会发送消息。',
        )
        if (!ok || activeChat.current !== id) return
        result = await apply(true)
      }
      if (result.model !== next.id || (result.effort || '') !== (strength || ''))
        throw Error('电脑未确认切换，请刷新')
      setState((prev) =>
        prev && prev.instance === state?.instance
          ? {
              ...prev,
              sessions: prev.sessions.map((s) =>
                s.id === id ? { ...s, model: result.model, effort: result.effort } : s,
              ),
            }
          : prev,
      )
      if (activeChat.current === id)
        notify('已同步到电脑 · ' + next.name + (strength ? ' · ' + effortLabel(strength) : ''))
    } catch (e) {
      notify(errText(e))
    } finally {
      setSwitching('')
      refresh()
    }
  }
  async function run(body: Record<string, unknown>) {
    try {
      await call(body)
      refresh()
    } catch (e) {
      notify(errText(e))
    }
  }
  async function send() {
    if (applying) return
    if (!ready || (!model && !existing)) return show('device')
    if ((!input.trim() && !files.length) || sending) return
    if (files.length && !canUpload) return notify('电脑端暂不支持接收附件')
    if (id && !current) return
    if (remote() && !creating && (tab !== 'chat' || !current?.desktop)) return go('sessions')
    if (current?.desktop && (!state?.writable || problem)) return
    if (
      !request.current ||
      request.current.id !== id ||
      request.current.text !== input ||
      (files.length && request.current.files !== files) ||
      request.current.files.length !== files.length
    )
      request.current = { id, text: input, requestId: crypto.randomUUID(), files }
    const { requestId } = request.current
    busy(true)
    try {
      if (files.length) await attachments.upload(requestId, creating ? requestId : id)
      const result = await call<{
        id: string
        queued?: boolean
        controlled?: boolean
        background?: boolean
      }>({
        mobileApprovals: true,
        verifySettings: existing && !!state?.canConfigure,
        op: creating ? 'newChat' : 'send',
        ref: creating ? destination.ref : undefined,
        projectKey: creating && !destination.ref ? destination.projectKey : undefined,
        requestId,
        count: files.length || undefined,
        agent: agentId,
        id: creating ? requestId : tab === 'chat' ? id : '',
        model: existing ? current?.model : model?.id,
        effort,
        text: input.trim(),
      })
      request.current = null
      if (files.length) attachments.clear(keyForDraft)
      if (result.controlled) notify('已发送到手机接管的会话')
      else if (result.background) notify('已排队，正在后台接收')
      else if (result.queued) notify('已加入原会话队列，等待电脑上的 Codex 接收')
      if (drafts.current.get(keyForDraft) === input) drafts.current.delete(keyForDraft)
      if (tab === 'chat' && activeChat.current !== keyForDraft) {
        refresh()
        return
      }
      if (creating) {
        starting.current = { id: result.id, until: Date.now() + 15000 }
        if (destination.projectKey) folders.expand(destination.projectKey, true)
      }
      select(result.id)
      latest()
      go('chat')
      type((typed) => (typed === input ? '' : typed))
      refresh()
    } catch (e) {
      notify(errText(e))
      refresh()
    } finally {
      busy(false)
    }
  }
  async function listDesktop() {
    show('desktop')
    spin(true)
    setCandidates([])
    try {
      setCandidates(await call<Candidate[]>({ op: 'desktopList' }))
    } catch (e) {
      notify(errText(e))
    } finally {
      spin(false)
    }
  }
  async function share(thread: Candidate, shared: boolean) {
    if (
      !shared &&
      !(await confirmation.ask(
        '共享会话',
        '确认共享',
        '共享「' +
          thread.title +
          '」的近期对话到配对手机？' +
          (state?.writable ? '手机可发送追问，沿用电脑原会话的模型和权限。' : '手机仅可查看。'),
      ))
    )
      return
    spin(true)
    try {
      await call({ op: shared ? 'unshareDesktop' : 'shareDesktop', id: thread.id })
      refresh()
      if (!shared) {
        show('')
        go('sessions')
        notify('已共享，手机上打开「会话」即可查看')
      } else notify('已停止共享。已排队的消息仍由电脑处理。')
    } catch (e) {
      notify(errText(e))
    } finally {
      spin(false)
    }
  }
  async function invitePhone() {
    spin(true)
    try {
      const next = await call<NonNullable<typeof invite>>({ op: 'invite' })
      setInvite(next)
      tick(120)
    } catch (e) {
      notify(errText(e))
    } finally {
      spin(false)
    }
  }
  async function disconnect() {
    if (
      !(await confirmation.ask(
        '解除手机绑定？',
        '解除绑定',
        '解除后需要重新扫码才能连接。电脑上正在执行的任务会继续运行。',
        true,
      ))
    )
      return
    try {
      await call({ op: 'revoke' })
    } catch (e) {
      if (!native) {
        notify(errText(e))
        return
      }
      notify('仅移除本机凭据，请在电脑上撤销授权')
    }
    await alerts.disable()
    forget()
    folders.reset()
    drafts.current.clear()
    attachments.reset()
    type('')
    setInvite(undefined)
    select('')
    setState(undefined)
    go('home')
    show('')
    report('')
    refresh()
  }
  const deviceButton = (
    <button className={'device ' + (ready ? 'ok' : '')} onClick={() => show('device')}>
      <i />
      <span>
        {ready ? (remote() ? '外网 · ' : '') + state?.host : remote() ? '正在重连' : '连接电脑'}
      </span>
      {local ? <QrCode size={16} /> : <ChevronRight size={15} />}
    </button>
  )
  const picker = (
    <div className={'pick' + (existing ? ' desktop-pick' : '')}>
      {multi ? (
        <button
          disabled={!!sending || !!applying}
          onClick={() =>
            pickAgent(
              creating
                ? destination
                : current?.projectKey
                  ? { name: current.project || '当前项目', projectKey: current.projectKey }
                  : undefined,
            )
          }
        >
          <Hexagon size={16} />
          Codex
          <ChevronDown size={13} />
        </button>
      ) : (
        !existing && (
          <button onClick={() => show('agent')}>
            <Hexagon size={16} /> {agent?.name || 'Codex'} <ChevronDown size={13} />
          </button>
        )
      )}
      <button
        className="model-trigger"
        disabled={blocked}
        aria-haspopup="menu"
        onClick={() => show(ready ? 'model' : 'device')}
      >
        <span>{modelName}</span>
        <ChevronDown size={13} />
      </button>
      {!!model?.efforts.length && (
        <button
          aria-haspopup="menu"
          disabled={blocked}
          onClick={() => show(ready ? 'effort' : 'device')}
        >
          <Zap size={13} />
          {effort ? effortLabel(effort) : '跟随电脑'} <ChevronDown size={13} />
        </button>
      )}
      {existing && (
        <small>
          {applying
            ? '同步中…'
            : current?.running
              ? '运行中'
              : current?.queued
                ? '排队中'
                : !canSwitch
                  ? '跟随电脑'
                  : ''}
        </small>
      )}
    </div>
  )
  const composer =
    current?.desktop && !state?.writable ? (
      <div className="desktop-note">
        <Laptop size={16} />
        只读共享 · 电脑端选模式 2 可启用追问
      </div>
    ) : (
      <div className="composer">
        {current?.backgroundNote && <p className="background-note">{current.backgroundNote}</p>}
        {attachments.tray}
        <div className="input">
          {attachments.picker}
          <textarea
            onPaste={(e) => {
              if (canUpload && e.clipboardData.files.length) {
                e.preventDefault()
                attachments.add(Array.from(e.clipboardData.files))
              }
            }}
            rows={1}
            maxLength={12000}
            value={input}
            placeholder={
              current?.desktop
                ? '发给电脑上的原会话…'
                : current?.running
                  ? '追加指令…'
                  : ready
                    ? '给 Codex 下达指令…'
                    : '连接电脑后发送指令…'
            }
            onChange={(e) => {
              const text = e.target.value
              type(text)
              if (text) drafts.current.set(keyForDraft, text)
              else drafts.current.delete(keyForDraft)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !native) {
                e.preventDefault()
                void send()
              }
            }}
          />
          {(current?.phoneTurn || (current?.running && !current.desktop)) &&
          !input.trim() &&
          !files.length ? (
            <button
              className="stop"
              aria-label="停止"
              onClick={() =>
                void run(
                  current?.phoneTurn
                    ? {
                        op: 'phoneControl',
                        mobileApprovals: true,
                        action: 'interrupt',
                        id,
                        turnId: current.phoneTurn,
                      }
                    : { op: 'stop', id },
                )
              }
            >
              <CircleStop />
            </button>
          ) : (
            <button
              className="send"
              disabled={applying || sending || (ready && !input.trim() && !files.length)}
              aria-label="发送指令"
              onClick={() => void send()}
            >
              {sending ? <RefreshCw className="spin" /> : <ArrowUp />}
            </button>
          )}
        </div>
        {(existing || (!current?.desktop && !remote()) || creating) && picker}
      </div>
    )
  const sessionRow = (s: DirectorySession, index: number, shortcut = false) => (
    <SessionButton
      threadId={s.id}
      key={s.id}
      open={() => {
        if (s.target) {
          if (!ready) return show('device')
          setDirect(s.target)
          show('agents')
        } else openChat(s.id)
      }}
      menu={
        state?.canManage && !s.target && s.desktop
          ? () => {
              notify('')
              setMenuId(s.id)
              show('thread')
            }
          : undefined
      }
    >
      {home ? (
        <TaskLine s={s} index={index} ready={ready} />
      ) : (
        <>
          {!all && !unified && (
            <span className={'symbol ' + (s.running ? 'live' : '')}>
              {s.desktop ? <Laptop size={20} /> : <Bot size={20} />}
            </span>
          )}
          <span className="grow">
            <strong>
              {!!s.pinnedAt && !shortcut && <Pin className="thread-pin" size={13} aria-label="已置顶" />}
              {s.title}
            </strong>
            {unified ? (
              <small className={'session-source ' + s.agent}>
                {sourceLabel(s)}
                {shortcut ? ' · ' + s.project : ''}
              </small>
            ) : (
              shortcut && <small>{s.project}</small>
            )}
            {!all && !unified && (
              <small>
                {s.project || (s.desktop ? '电脑原会话' : 'Codex')} · {s.model}
              </small>
            )}
          </span>
          <span className={waiting.some((a) => a.session === s.id) ? 'amber' : s.running ? 'aqua' : ''}>
            {waiting.some((a) => a.session === s.id) ? (
              '待授权'
            ) : s.phase && s.phase !== 'idle' && !['done', 'interrupted'].includes(s.phase) ? (
              <span style={{ color: 'rgb(' + tone(s) + ')' }}>
                {ready ? s.activity : '离线'}
                {s.running && s.queued ? ' +' + s.queued : ''}
              </span>
            ) : (all || unified) && s.updatedAt && s.activity !== '等待电脑接收' ? (
              new Date(s.updatedAt * 1000).toLocaleDateString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
              })
            ) : (
              s.activity
            )}
          </span>
          <ChevronRight size={15} />
        </>
      )}
    </SessionButton>
  )
  const home = tab === 'home'
  const firstRun = native && !paired()
  const independent = !!state?.independentAgents
  const needsShare = remote() && ready && (!all || state?.codexReady === false) && !sessions.length
  const hasCursor = independent && state?.canAgents && state.cursorAccess
  const hasBuddy = independent && state?.canAgents && state.workbuddyAccess
  const [direct, setDirect] = useState<Target>()
  const [agentTarget, setAgentTarget] = useState<'cursor' | 'workbuddy' | undefined>()
  useEffect(() => {
    if (panel !== 'agents') {
      setAgentTarget(undefined)
      setDirect(undefined)
    }
  }, [panel])
  const quickAgents =
    ready && (hasCursor || hasBuddy) ? (
      <div className="ai-shortcuts">
        {hasCursor && (
          <button
            onClick={() => {
              setAgentTarget('cursor')
              show('agents')
            }}
          >
            <Bot size={17} />
            Cursor
            <ChevronRight size={15} />
          </button>
        )}
        {hasBuddy && (
          <button
            className="buddy"
            onClick={() => {
              setAgentTarget('workbuddy')
              show('agents')
            }}
          >
            <Bot size={17} />
            WorkBuddy
            <ChevronRight size={15} />
          </button>
        )}
      </div>
    ) : null
  const chooseAgents = (
    <section className="nova-setup">
      <small>{firstRun ? '首次连接 · Windows + Android' : '已连接 · ' + state?.host}</small>
      <h2>{firstRun ? '从手机接手电脑上的 AI' : quickAgents ? '打开智能体会话' : '选择要使用的 AI'}</h2>
      {firstRun ? (
        <ol>
          <li>电脑打开 NOVA，点「手机绑定」。</li>
          <li>生成绑定码，用这台手机扫码。</li>
          <li>在电脑点 AI 旁的「管理」并授权。</li>
        </ol>
      ) : quickAgents ? (
        quickAgents
      ) : (
        <p>
          {independent
            ? '在电脑「接入中心」任选 Codex、Cursor 或 WorkBuddy，点「管理」登录并授权。'
            : '请升级电脑端 NOVA，在接入中心点「管理」完成授权。'}
        </p>
      )}
      <button
        className={quickAgents ? 'ai-more' : 'primary'}
        onClick={() => show(firstRun ? 'scan' : 'agents')}
      >
        {firstRun ? (
          <>
            <ScanLine />
            扫码绑定电脑
          </>
        ) : (
          <>
            <Bot />
            {quickAgents ? '管理与接入其他 AI' : '管理智能体'}
          </>
        )}
      </button>
    </section>
  )
  const largeMenu = panel === 'model' && models.length > 8
  const fullPage =
    largeMenu || ['agents', 'project', 'activity', 'desktop', 'diff', 'review'].includes(panel)
  const titles = {
    device: '连接电脑',
    assign: '选择智能体',
    agent: '指定 AI',
    model: '选择模型',
    effort: '推理强度',
    modelEffort: '推理强度',
    diff: '本轮文件改动',
    desktop: '电脑上的 Codex 会话',
    activity: '本轮任务',
    review: '确认授权',
    project: '新对话',
    thread: '会话操作',
    agents: '智能体接入中心',
    scan: '扫码绑定电脑',
  }
  const panelBack = () => show(panel === 'modelEffort' ? 'model' : '')
  const sessionRows = home
    ? visibleTasks
        .slice(
          0,
          Math.max(
            4,
            visibleTasks.filter(
              (s) => s.running || s.queued || s.phase === 'queued' || s.phase === 'attention',
            ).length,
          ),
        )
        .map((s, i) => (
          <div className="task-entry" key={s.id}>
            {sessionRow(s, i)}
            <TaskButton
              s={s}
              inspect={() => {
                notify('')
                setMenuId(s.id)
                show('activity')
              }}
            />
          </div>
        ))
    : []
  return (
    <main className={'nova ' + tab}>
      {home && (
        <header inert={!!panel || !!preview}>
          <button
            className="brand"
            aria-label="NOVA 首页"
            onClick={() => {
              go('home')
              select('')
            }}
          >
            <Mark />
            <b>NOVA</b>
          </button>
          {!firstRun && deviceButton}
          {remote() ? (
            <button className="scan-shortcut" onClick={() => show('agents')}>
              <Bot size={20} />
              智能体
            </button>
          ) : (
            native && (
              <button className="scan-shortcut" aria-label="扫码绑定" onClick={() => show('scan')}>
                <ScanLine size={20} />
                扫码
              </button>
            )
          )}
        </header>
      )}
      {tab !== 'chat' && (
        <nav inert={!!panel || !!preview}>
          {tabs.map(([key, Icon, name]) => (
            <button
              key={key}
              className={key === tab ? 'chosen' : ''}
              onClick={() => {
                go(key)
                select('')
              }}
            >
              <Icon size={21} />
              {name}
              {key === 'settings' && update.available && <i className="update-dot" />}
            </button>
          ))}
        </nav>
      )}
      {home && (
        <TaskGlobe
          inactive={!!panel || !!preview}
          tasks={tasks}
          ready={ready}
          status={status}
          bound={paired()}
          needsShare={needsShare}
          projects={projects.length || (local && state ? 1 : 0)}
          open={openChat}
          inspect={(id) => {
            notify('')
            setMenuId(id)
            show('activity')
          }}
          focus={focus}
          change={focusTasks}
          browse={() => {
            searchSessions('')
            go('sessions')
          }}
          connect={() => show(firstRun ? 'scan' : needsShare ? 'agents' : 'device')}
        />
      )}
      <section
        inert={!!panel || !!preview}
        className={home && tasks.length >= 4 ? 'console task-list' : 'console'}
      >
        {home && (firstRun || needsShare)
          ? chooseAgents
          : home && (
              <>
                <Dashboard
                  enabled={!!state?.canUsage && ready}
                  instance={state?.instance}
                  sessions={sessions}
                  refresh={refresh}
                  focus={focus ? taskLabels[focus] + '任务' : ''}
                  alerts={native && remote() && !alerts.enabled ? () => go('settings') : undefined}
                  all={() => {
                    searchSessions('')
                    go('sessions')
                  }}
                  browse={(s) => {
                    searchSessions(s.project || s.agent)
                    filterProject(s.projectKey || '')
                    go('sessions')
                  }}
                >
                  <div className="feed" key={focus}>
                    {sessionRows.length ? (
                      sessionRows
                    ) : (
                      <button className="blank" onClick={() => (ready ? openChat() : show('device'))}>
                        <span className="symbol">
                          {ready ? <Bot /> : local ? <QrCode /> : <Laptop />}
                        </span>
                        <span className="grow">
                          <strong>{ready ? 'Codex 已就绪' : '连接你的工作站'}</strong>
                          <small>
                            {ready
                              ? state?.paired
                                ? '手机已连接，暂时没有可用的会话'
                                : local
                                  ? '点击右上角配对手机，或直接下达指令'
                                  : '发送第一条指令，开始协作'
                              : problem || '扫码连接局域网或外网'}
                          </small>
                        </span>
                        <ChevronRight size={18} />
                      </button>
                    )}
                  </div>
                </Dashboard>
                {!remote() && composer}
              </>
            )}
        {tab === 'sessions' && (firstRun || (needsShare && !unified))
          ? chooseAgents
          : tab === 'sessions' && (
              <>
                {!unified && quickAgents}
                {ready && local && (
                  <button className="desktop-open" onClick={listDesktop}>
                    <Laptop size={18} />
                    共享电脑上的 Codex 会话
                    <ChevronRight size={15} />
                  </button>
                )}
                <div className="directory">
                  <label className="thread-search">
                    <Search size={17} />
                    <input
                      aria-label="搜索会话"
                      value={query}
                      onChange={(e) => searchSessions(e.target.value)}
                      placeholder={unified ? '搜索项目、会话或 AI' : all ? '搜索项目或会话' : '搜索会话'}
                      enterKeyHint="search"
                    />
                    {query && (
                      <button aria-label="清空搜索" onClick={() => searchSessions('')}>
                        <X size={15} />
                      </button>
                    )}
                  </label>
                  {remote() && ready && !state?.canCreate && !multi ? (
                    <button onClick={() => show('agents')}>智能体</button>
                  ) : (
                    <button onClick={() => openChat()}>{ready ? '新对话' : '连接电脑'}</button>
                  )}
                </div>
                {problem && (
                  <button className="connection-error" onClick={() => show('device')}>
                    {problem}
                    <ChevronRight size={15} />
                  </button>
                )}
                {ready &&
                  feeds.map((f) =>
                    f.enabled && (f.error || f.loading) ? (
                      <div className="directory-state" key={f.agent} role="status">
                        <span>
                          {f.name} · {f.error || '同步会话中…'}
                        </span>
                        {f.error && <button onClick={f.retry}>重试</button>}
                      </div>
                    ) : null,
                  )}
                <div
                  className="feed"
                  ref={directory}
                  onScroll={(e) => {
                    directoryTop.current = e.currentTarget.scrollTop
                  }}
                >
                  {filtered.length ? (
                    all || unified ? (
                      <SessionGroups
                        groups={visibleGroups}
                        folders={folders}
                        searching={!!keyword}
                        ready={ready}
                        canCreate={!!state?.canCreate || projectAI}
                        shared={projectAI}
                        start={(name, projectKey) =>
                          multi ? pickAgent({ name, projectKey }) : newInProject({ name, projectKey })
                        }
                        row={sessionRow}
                      />
                    ) : (
                      filtered.map((s, i) => sessionRow(s, i))
                    )
                  ) : (
                    <div className="empty">
                      <MessageSquare />
                      <h3>
                        {!ready
                          ? '先连接电脑'
                          : feeds.some((f) => f.loading)
                            ? '正在同步会话'
                            : directoryRows.length
                              ? '没有匹配的会话'
                              : '暂无可显示的会话'}
                      </h3>
                      {query && ready ? (
                        <button
                          className="primary"
                          onClick={() => {
                            searchSessions('')
                            refresh()
                          }}
                        >
                          查看全部会话
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={() =>
                            ready && remote() && !state?.canCreate && !multi
                              ? show('agents')
                              : openChat()
                          }
                        >
                          {ready
                            ? remote() && !state?.canCreate && !multi
                              ? '管理智能体'
                              : '开始新会话'
                            : '连接电脑'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
        {tab === 'chat' && (
          <>
            <div className="chat-bar">
              <button aria-label="返回会话列表" onClick={backToList}>
                <ArrowLeft size={21} />
              </button>
              <div className="grow">
                <strong>{current?.title || (id ? '正在同步…' : '新对话')}</strong>
                <small className={!ready ? 'amber' : ''}>
                  {!ready ? '连接中断' : current?.activity || '就绪'} ·{' '}
                  {current?.project || (creating && destination.name) || state?.project} ·{' '}
                  {current?.model || modelName}
                </small>
              </div>
              {current && ready && state?.canControl && (
                <button
                  className={'phone-control' + (current.phoneOwned ? ' owned' : '')}
                  onClick={() => void phoneControl()}
                  disabled={!!switching || sending}
                  title={current.phoneOwned ? '释放会话' : '手机接管'}
                >
                  <Smartphone size={15} />
                  {current.phoneOwned ? '已接管' : '手机接管'}
                </button>
              )}
              {current?.diff && <button onClick={() => show('diff')}>查看改动</button>}
              {!ready && <button onClick={() => show('device')}>连接电脑</button>}
            </div>
            <div className="thread">
              <div
                className="history"
                ref={scroll}
                onScroll={(e) => {
                  const list = e.currentTarget
                  if (following.current && viewport.current !== list.clientHeight) return
                  following.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48
                  setAway(!following.current)
                }}
              >
                <div className="messages">
                  {!current && (
                    <div className="empty">
                      <Bot />
                      <h3>Codex</h3>
                      {creating ? (
                        <button
                          onClick={() => {
                            plan('codex')
                            show('project')
                          }}
                        >
                          <Folder size={16} />
                          {destination.name}
                          <ChevronDown size={16} />
                        </button>
                      ) : (
                        state?.project
                      )}{' '}
                      · {modelName}
                    </div>
                  )}
                  {current && !current.messages && (
                    <div className="preview-status">
                      {previewMessages?.length ? '最近内容 · 正在同步' : '正在读取会话…'}
                    </div>
                  )}
                  {(current?.messages || previewMessages)?.map((msg, i) =>
                    msg.role === 'user' || msg.role === 'queued' ? (
                      <div className="outgoing" key={i}>
                        {!!msg.attachments?.length && (
                          <div className="sent-files">
                            {msg.attachments.map((file) => (
                              <MediaCard
                                key={id + file.key}
                                id={id}
                                file={file}
                                view={view}
                                notify={notify}
                              />
                            ))}
                          </div>
                        )}
                        {msg.text && (
                          <div className="msg user">
                            <PlainText text={msg.text} />
                          </div>
                        )}
                        {msg.role === 'queued' && <small>已排队 · 等待电脑接收</small>}
                      </div>
                    ) : (
                      <div className={'msg ' + msg.role} key={i}>
                        <div className="byline">
                          <small>
                            {msg.role === 'tool'
                              ? '工具调用'
                              : msg.role === 'error'
                                ? '请求失败'
                                : 'Codex'}{' '}
                            {msg.model}
                          </small>
                          {msg.role === 'ai' && msg.text && (
                            <CopyButton value={msg.text} label="复制回复" />
                          )}
                        </div>
                        {msg.text &&
                          (msg.role === 'ai' ? (
                            <MessageText text={msg.text} />
                          ) : (
                            <PlainText text={msg.text} />
                          ))}
                        {msg.attachments?.map((file) => (
                          <MediaCard
                            key={id + file.key}
                            id={id}
                            file={file}
                            view={view}
                            notify={notify}
                          />
                        ))}
                      </div>
                    ),
                  )}
                  {current?.running && (
                    <div className="working">
                      <Activity size={16} />
                      {current.activity}
                    </div>
                  )}
                </div>
              </div>
              {away && (
                <button className="jump" aria-label="回到最新消息" onClick={latest}>
                  <ArrowDown size={18} />
                </button>
              )}
            </div>
            {waiting
              .filter((a) => a.session === id)
              .slice(0, 1)
              .map((a) =>
                state?.canControl ? (
                  <button
                    key={a.id}
                    className="phone-request"
                    onClick={() => {
                      setReviewId(a.id)
                      show('review')
                    }}
                  >
                    <strong>待授权 · {a.kind}</strong>
                    <span>
                      查看请求 <ChevronRight size={16} />
                    </span>
                  </button>
                ) : (
                  <div className="approval" key={a.id}>
                    <b>请求授权 · {a.kind}</b>
                    <pre>{a.detail}</pre>
                    <button onClick={() => void run({ op: 'approve', request: a.id, id, allow: false })}>
                      拒绝
                    </button>
                    <button onClick={() => void run({ op: 'approve', request: a.id, id, allow: true })}>
                      仅允许本次
                    </button>
                  </div>
                ),
              )}
            {composer}
          </>
        )}
        {tab === 'settings' && (
          <div className="settingsPane">
            <h4>电脑连接</h4>
            <div className="group">
              <button onClick={() => show('device')}>
                <Laptop />
                <span className="grow">
                  {state?.host || '连接电脑'}
                  <small>
                    {problem || (ready ? (state?.paired ? '手机已配对' : '电脑端在线') : '未连接')}
                  </small>
                </span>
                <ChevronRight />
              </button>
              {remote() && (
                <button onClick={() => show('agents')}>
                  <Bot />
                  智能体接入中心
                  <ChevronRight />
                </button>
              )}
              {remote() && state?.projectAccess !== undefined && (
                <button onClick={() => {
                  if (!state.projectAccess) return notify('请在电脑 NOVA → 偏好设置开启「允许手机管理项目」')
                  plan(null)
                  show('project')
                }}>
                  <Folder />
                  项目管理<span>{state.projectAccess ? '已授权' : '未授权'}</span>
                  <ChevronRight />
                </button>
              )}
              {native && (
                <button onClick={() => show('scan')}>
                  <ScanLine />
                  扫码绑定电脑
                  <ChevronRight />
                </button>
              )}
              {state && state.codexReady !== false && (
                <div>
                  <Folder />
                  {all ? 'Codex 会话' : '当前项目'}{' '}
                  <span>
                    {all
                      ? projects.length + ' 个项目 · ' + sessions.length + ' 条会话'
                      : state.project + ' · ' + (state.writable ? '项目可写' : '只读')}
                  </span>
                </div>
              )}
            </div>
            {native && !firstRun && state?.codexReady !== false && alerts.panel}
            {native && update.panel}
            {!firstRun && (!remote() || state?.canCreate) && (
              <>
                <h4>{remote() ? 'Codex 新对话' : 'AI 与模型'}</h4>
                <div className="group">
                  {!remote() && (state?.agents.length ?? 0) > 1 && (
                    <button onClick={() => show('agent')}>
                      <Bot />
                      指定 AI <span>{agent?.name || 'Codex'}</span>
                      <ChevronRight />
                    </button>
                  )}
                  <button aria-haspopup="menu" onClick={() => show(ready ? 'model' : 'device')}>
                    <Cpu />
                    默认模型 <span>{modelName}</span>
                    <ChevronRight />
                  </button>
                  {!!model?.efforts.length && (
                    <button aria-haspopup="menu" onClick={() => show(ready ? 'effort' : 'device')}>
                      <Zap />
                      推理强度<span>{effort ? effortLabel(effort) : '跟随模型'}</span>
                      <ChevronRight />
                    </button>
                  )}
                  {ready && !remote() && (
                    <button
                      onClick={async () => {
                        spin(true)
                        try {
                          await call({ op: 'refresh' })
                          refresh()
                          notify('模型列表已更新')
                        } catch (e) {
                          notify(errText(e))
                        } finally {
                          spin(false)
                        }
                      }}
                      disabled={loading}
                    >
                      <RefreshCw className={loading ? 'spin' : ''} />
                      刷新电脑模型列表
                    </button>
                  )}
                </div>
                <p>
                  {remote()
                    ? '这里只设置 Codex 新对话。其他智能体的模型选项以各自会话为准。'
                    : '新会话使用此处选择的模型。共享会话沿用电脑上的设置。'}
                </p>
              </>
            )}
            <footer>NOVA Community 2.28.0　·　社区预览版</footer>
          </div>
        )}
      </section>
      {preview && (
        <Photo
          preview={preview}
          close={() => view(undefined)}
          notify={notify}
          attach={
            canUpload && !sending
              ? (file) => {
                  if (attachments.add([file], preview.blob)) view(undefined)
                }
              : undefined
          }
        />
      )}
      {panel === 'scan' && <Scanner done={connected} close={() => show('')} />}
      {panel && panel !== 'scan' && (
        <div
          className={fullPage ? 'page-layer' : 'shade'}
          onClick={fullPage ? undefined : () => show('')}
        >
          <section
            key={panel}
            className={'sheet sheet-' + panel + (fullPage ? ' full-page' : '')}
            role={fullPage ? 'region' : 'dialog'}
            aria-labelledby={panel === 'project' ? 'project-title' : undefined}
            aria-label={panel === 'project' ? undefined : titles[panel]}
            aria-modal={fullPage ? undefined : true}
            onClick={(e) => e.stopPropagation()}
          >
            {panel === 'agents' && (
              <AgentManager
                switchAgent={
                  multi
                    ? (p) => {
                        go('sessions')
                        pickAgent(p)
                      }
                    : undefined
                }
                initial={agentTarget}
                direct={direct}
                refresh={refresh}
                state={state}
                backRef={projectBack}
                ask={confirmation.ask}
                close={() => show('')}
                sessions={() => {
                  show('')
                  go('sessions')
                }}
              />
            )}
            {panel !== 'agents' && panel !== 'project' && panel !== 'thread' && (
              <div className="head">
                {(fullPage || panel === 'modelEffort') && (
                  <button className="back" aria-label="返回" onClick={panelBack}>
                    <ArrowLeft size={21} />
                  </button>
                )}
                <h2>{titles[panel]}</h2>
                {!fullPage && (
                  <button aria-label="关闭" onClick={() => show('')}>
                    <X />
                  </button>
                )}
              </div>
            )}
            {panel === 'review' && reviewing && current && (
              <PhoneReview
                key={reviewing.id}
                session={current}
                request={reviewing.id}
                ready={ready}
                finish={(message) => {
                  if (activeChat.current === id) show((prev) => (prev === 'review' ? '' : prev))
                  notify(message)
                  refresh()
                }}
              />
            )}
            {panel === 'activity' && inspected && (
              <TaskDetail
                s={inspected}
                ready={ready}
                open={() => {
                  show('')
                  openChat(inspected.id)
                }}
              />
            )}
            {panel === 'thread' && managed && (
              <SessionActions
                key={managed.id}
                session={managed}
                ready={ready}
                close={() => show('')}
                done={(action, message, name) => {
                  if (action === 'archive') {
                    drafts.current.delete(managed.id)
                    attachments.clear(managed.id)
                  }
                  setState(
                    (prev) =>
                      prev && {
                        ...prev,
                        sessions:
                          action === 'archive'
                            ? prev.sessions.filter((s) => s.id !== managed.id)
                            : prev.sessions.map((s) =>
                                s.id !== managed.id
                                  ? s
                                  : action === 'rename'
                                    ? { ...s, title: name }
                                    : {
                                        ...s,
                                        pinnedAt: action === 'pin' ? Date.now() / 1000 : undefined,
                                        customSection: undefined,
                                      },
                              ),
                      },
                  )
                  if (action === 'pin' && !keyword && directory.current) directory.current.scrollTop = 0
                  show('')
                  notify(message)
                  refresh()
                }}
              />
            )}
            {panel === 'project' && (
              <Projects
                backRef={projectBack}
                key={String(state?.projectAccess)}
                projectAccess={state?.projectAccess}
                externalOnly={!state?.canCreate}
                close={() => show('')}
                select={(p) => {
                  const folder = state?.projectAccess && p.projectKey ? { name: p.name, projectKey: p.projectKey } : p
                  if (nextAgent) startWith(nextAgent, folder)
                  else pickAgent(folder)
                }}
              />
            )}
            {panel === 'desktop' && local && (
              <>
                <p>
                  只列出当前账号在本项目的近期会话。请在 Codex
                  桌面端保持目标会话打开，手机追问将在当前轮结束后执行。关闭共享不会取消已提交的消息。
                </p>
                {loading && <p>正在连接 Codex…</p>}
                {!loading && !candidates.length && (
                  <p>没有找到可共享的会话，请检查项目目录和登录账号。</p>
                )}
                {candidates.map((t) => {
                  const shared = sessions.some((s) => s.desktop && s.id === t.id)
                  return (
                    <button
                      className="session"
                      disabled={loading}
                      key={t.id}
                      onClick={() => void share(t, shared)}
                    >
                      <span className="grow">
                        <strong>{t.title}</strong>
                        <small>
                          {new Date(t.updatedAt * 1000).toLocaleString('zh-CN')} · {t.model}
                        </small>
                      </span>
                      <span className={shared ? 'amber' : 'aqua'}>{shared ? '停止共享' : '共享'}</span>
                    </button>
                  )
                })}
              </>
            )}
            {panel === 'device' && (
              <>
                {problem && <p className="error">{problem}</p>}
                {local ? (
                  <>
                    <p>
                      <Wifi size={15} /> {state?.host} · {state?.project} ·{' '}
                      {state?.writable ? '项目可写' : '只读'}
                    </p>
                    <button className="desktop-open" onClick={listDesktop}>
                      <Laptop size={18} />
                      共享电脑上的 Codex 会话
                      <ChevronRight size={15} />
                    </button>
                    {state?.paired ? (
                      <p className="aqua">一台手机已配对</p>
                    ) : (
                      <>
                        {invite && seconds > 0 ? (
                          <>
                            <img className="qr" src={invite.qr} alt="NOVA 手机配对二维码" />
                            <p>
                              {invite.address} · {seconds} 秒后失效
                            </p>
                          </>
                        ) : null}
                        <p>
                          在同一 Wi-Fi 下打开诺瓦安卓版，点击「连接电脑」扫码。配对后手机可查看和操作本次
                          NOVA 会话，请勿分享二维码。
                        </p>
                        <button className="primary" disabled={loading} onClick={invitePhone}>
                          <QrCode />
                          {invite ? '刷新配对码' : '生成配对码'}
                        </button>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <p>
                      {remote()
                        ? '已保存设备绑定。电脑在线时自动重连，Wi-Fi 和手机流量都能使用。切换智能体无需扫码。'
                        : '电脑打开 NOVA「手机绑定」生成绑定码，扫码后在「接入中心」选择要使用的 AI。'}
                    </p>
                    {!native && <code>npm run nova</code>}
                    {native ? (
                      <button className="primary" onClick={() => show('scan')}>
                        <ScanLine />
                        {remote() ? '扫描新绑定码' : '扫码连接 · 支持外网'}
                      </button>
                    ) : (
                      <a className="primary" href="http://127.0.0.1:43821/">
                        <Laptop />
                        打开本机控制台
                      </a>
                    )}
                    {!native && (
                      <p>
                        <Smartphone size={15} /> 手机连接需要安装诺瓦安卓版。网页版仅支持本机控制台。
                      </p>
                    )}
                  </>
                )}
                {(local ? state?.paired : paired()) && (
                  <button className="danger" onClick={disconnect}>
                    解除绑定
                  </button>
                )}
              </>
            )}

            {panel === 'assign' && (
              <>
                <p>
                  {assignment ? '项目 · ' + assignment.name : '为新对话选择 AI'}
                  {tab === 'chat' || assignment ? '。新对话独立保存，不转发原消息、草稿或附件。' : ''}
                </p>
                <div className="group">
                  {state?.canCreate && (
                    <button onClick={() => startWith('codex', assignment)}>
                      <Hexagon />
                      Codex<span>模型与推理强度</span>
                      <ChevronRight />
                    </button>
                  )}
                  {(['cursor', 'dsh', 'claude', 'workbuddy'] as const).map(
                    (which) =>
                      directoryTag(state, which) && (
                        <button
                          key={which}
                          onClick={() =>
                            startWith(which, which === 'workbuddy' ? undefined : assignment)
                          }
                        >
                          <Bot />
                          {which === 'claude'
                            ? 'Claude Code'
                            : which === 'dsh'
                              ? 'DSH'
                              : which === 'cursor'
                                ? 'Cursor'
                                : 'WorkBuddy'}
                          <span>
                            {which === 'workbuddy'
                              ? '独立桌面任务'
                              : assignment
                                ? '同项目新对话'
                                : '选择项目'}
                          </span>
                          <ChevronRight />
                        </button>
                      ),
                  )}
                </div>
                {state?.workbuddyAccess && (
                  <p>WorkBuddy 使用电脑当前目录和模型，不能自动切换到指定项目。</p>
                )}
                <button className="desktop-open" onClick={() => show('agents')}>
                  管理智能体
                  <ChevronRight />
                </button>
              </>
            )}
            {panel === 'agent' && (
              <div className="group">
                {(state?.agents || [{ id: 'codex', name: 'Codex' }]).map((a) => (
                  <button
                    key={a.id}
                    aria-pressed={agentId === a.id}
                    onClick={() => {
                      choose(a.id)
                      show('')
                    }}
                  >
                    <Bot />
                    {a.name}
                    {agentId === a.id && <Check className="aqua" />}
                  </button>
                ))}
              </div>
            )}
            {(panel === 'model' || panel === 'modelEffort' || panel === 'effort') && (
              <ModelMenu
                models={models}
                model={model}
                effort={effort}
                reasoning={panel !== 'model'}
                expanded={largeMenu}
                showEffort={() => show('modelEffort')}
                select={selectModel}
              />
            )}
            {panel === 'diff' && <pre>{current?.diff}</pre>}
          </section>
        </div>
      )}
      {native && update.available && home && !panel && update.banner}
      {confirmation.dialog}
      {notice && !confirmation.visible && (
        <div role="alert" className="toast">
          {notice}
        </div>
      )}
    </main>
  )
}
