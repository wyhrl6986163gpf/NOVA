import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import {
  Folder,
  FolderPlus,
  ChevronRight,
  ArrowLeft,
  Search,
  HardDrive,
  X,
  Check,
  Monitor,
  RefreshCw,
} from 'lucide-react'
import { call } from './link'

export type Project = {
  name: string
  ref: string
  path: string
  project: boolean
  drive?: string
  projectKey?: string
}
type List = { projects: Project[]; home: Project }
type Page = { folders: Project[]; next?: number | null }
const driveLabels: Record<string, string> = {
  Fixed: '本地磁盘',
  Removable: '移动磁盘',
  Network: '网络驱动器',
  CDRom: '光驱',
  Ram: '内存盘',
}
type Props = {
  externalOnly?: boolean
  projectAccess?: boolean
  select: (p: Project) => void
  close: () => void
  backRef: Ref<() => boolean>
}
export function Projects({ select, close, backRef, externalOnly, projectAccess }: Props) {
  function request(action: string) {
    return projectAccess ? { op: 'workspace', action } : { op: action }
  }
  const [data, set] = useState<List>()
  const [drives, volumes] = useState<Project[]>([])
  const [stack, navigate] = useState<Project[]>([])
  const [page, show] = useState<Page>({ folders: [] })
  const [error, report] = useState('')
  const [busy, lock] = useState(false)
  const [saving, save] = useState(false)
  const [creating, toggle] = useState(false)
  const [adding, add] = useState(false)
  const [name, type] = useState('')
  const [query, search] = useState('')
  const [retry, reload] = useState(0)
  const here = stack.at(-1)
  const trail = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const seq = useRef(0)
  const filter = here ? query.trim() : ''
  function change(next: Project[]) {
    navigate(next)
    search('')
    report('')
    type('')
    add(false)
  }
  function back() {
    if (saving) return true
    if (adding) add(false)
    else if (here) change(stack.slice(0, -1))
    else if (creating) {
      toggle(false)
      change([])
    } else return false
    return true
  }
  useImperativeHandle(backRef, () => back)
  useEffect(() => {
    const n = ++seq.current
    lock(true)
    report('')
    show({ folders: [] })
    if (listRef.current) listRef.current.scrollTop = 0
    if (trail.current) trail.current.scrollLeft = trail.current.scrollWidth
    const timer = setTimeout(
      async () => {
        try {
          if (here) {
            const res = await call<Page>({ ...request('folders'), ref: here.ref, query: filter })
            if (n === seq.current) show(res)
          } else if (creating) {
            const res = await call<{ drives: Project[] }>(request('drives'))
            if (n === seq.current) volumes(res.drives)
          } else {
            const res = await call<List>(request(externalOnly && !projectAccess ? 'agentProjects' : 'projects'))
            if (n === seq.current) set(res)
          }
        } catch (e) {
          if (n === seq.current) report(e instanceof Error ? e.message : '无法读取电脑目录')
        } finally {
          if (n === seq.current) lock(false)
        }
      },
      filter ? 220 : 0,
    )
    return () => {
      seq.current++
      clearTimeout(timer)
    }
  }, [here, creating, filter, retry, projectAccess, externalOnly])
  async function more() {
    if (!here || busy || !page.next) return
    const n = seq.current
    lock(true)
    try {
      const res = await call<Page>({ ...request('folders'), ref: here.ref, query: filter, offset: page.next })
      if (n === seq.current)
        show({
          ...res,
          folders: [...new Map([...page.folders, ...res.folders].map((p) => [p.ref, p])).values()],
        })
    } catch (e) {
      if (n === seq.current) report(e instanceof Error ? e.message : '无法读取目录')
    } finally {
      if (n === seq.current) lock(false)
    }
  }
  async function create() {
    if (!here || busy || saving) return
    if (!adding && here.project) return select(here)
    save(true)
    report('')
    try {
      const p = await call<Project>({
        ...request('createProject'),
        ref: here.ref,
        folder: adding,
        name: adding ? name.trim() : here.name,
        requestId: crypto.randomUUID(),
      })
      select(p)
    } catch (e) {
      report(e instanceof Error ? e.message : '创建项目失败')
    } finally {
      save(false)
    }
  }
  const recent = [...(data?.projects || [])]
  if (creating && !here && data && !recent.some((p) => p.path === data.home.path))
    recent.unshift(data.home)
  const list = here
    ? page.folders
    : recent.filter((p) => (p.name + ' ' + p.path).toLowerCase().includes(query.trim().toLowerCase()))
  const canChoose = here && !here.drive && here.ref !== data?.home.ref
  return (
    <>
      <div className="head">
        <button
          disabled={saving}
          className="back"
          aria-label={creating ? '返回上一级' : '返回'}
          onClick={() => {
            if (!back()) close()
          }}
        >
          <ArrowLeft size={21} />
        </button>
        <h2 id="project-title">{adding ? '新建文件夹' : creating ? '选择电脑文件夹' : '新对话'}</h2>
        {creating && (
          <button aria-label="刷新目录" disabled={saving || busy} onClick={() => reload(retry + 1)}>
            <RefreshCw size={17} />
          </button>
        )}
        {creating && (
          <button aria-label="关闭" disabled={saving} onClick={close}>
            <X />
          </button>
        )}
      </div>
      <div className="project-sheet">
        {projectAccess === false || (externalOnly && !projectAccess) ? (
          <p>{projectAccess === false ? '可选择已有项目。浏览电脑或新建文件夹，请在电脑 NOVA → 偏好设置开启「允许手机管理项目」。' : '请选择已授权的项目目录。'}</p>
        ) : !creating ? (
          <button
            className="desktop-open"
            disabled={!data || busy}
            onClick={() => {
              toggle(true)
              change([])
            }}
          >
            <FolderPlus size={19} />
            新建项目
            <ChevronRight size={16} />
          </button>
        ) : (
          <div ref={trail} className="breadcrumbs">
            <button disabled={!here || saving} onClick={() => change([])}>
              <Monitor size={16} />
              此电脑
            </button>
            {stack.map((d, i) => (
              <button
                key={d.ref}
                disabled={d === here || saving}
                onClick={() => change(stack.slice(0, i + 1))}
              >
                <ChevronRight size={14} />
                {d.drive ? d.path.slice(0, 2) : d.name}
              </button>
            ))}
          </div>
        )}
        {here && <div className="current-dir">{here.path}</div>}
        {!adding && (
          <label>
            <Search size={16} />
            <input
              aria-label="搜索文件夹"
              placeholder={here ? '搜索当前目录' : creating ? '搜索常用项目' : '搜索项目或文件夹'}
              value={query}
              maxLength={255}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <button aria-label="清空目录搜索" onClick={() => search('')}>
                <X size={16} />
              </button>
            )}
          </label>
        )}
        {error && <p className="error">{error}</p>}
        {adding ? (
          <div className="create-folder">
            <input
              autoFocus
              value={name}
              onChange={(e) => type(e.target.value)}
              maxLength={96}
              placeholder="新文件夹名称"
              aria-label="新文件夹名称"
            />
            <button disabled={saving} onClick={() => add(false)}>
              取消
            </button>
          </div>
        ) : (
          <div className="project-list" ref={listRef}>
            {creating && !here && (
              <>
                <div className="drive-grid">
                  {drives.map((d) => (
                    <button key={d.ref} aria-label={'打开 ' + d.path} onClick={() => change([d])}>
                      <HardDrive size={21} />
                      <span>
                        <b>{d.path.slice(0, 2)}</b>
                        <small>{driveLabels[d.drive || ''] || '磁盘'}</small>
                      </span>
                    </button>
                  ))}
                </div>
                {!busy && !drives.length && !error && <p>没有找到可用的磁盘</p>}
                <h4>常用项目</h4>
              </>
            )}
            {list.map((p) => (
              <button
                className="session"
                key={p.ref || p.projectKey}
                onClick={() => (creating ? change([...stack, p]) : select(p))}
              >
                <Folder size={18} />
                <span className="grow">
                  <strong>{p.name}</strong>
                  {!here && <small>{p.path}</small>}
                </span>
                {here && p.project && <span>已有项目</span>}
                <ChevronRight size={16} />
              </button>
            ))}
            {busy ? (
              <p>正在读取…</p>
            ) : page.next ? (
              <button className="more-folders" onClick={more}>
                加载更多文件夹
              </button>
            ) : (
              !list.length &&
              !error && <p>{query ? '没有匹配项' : here ? '没有子文件夹' : '暂无项目'}</p>
            )}
          </div>
        )}
        {here && (
          <div className="folder-actions">
            {!adding && (
              <button
                disabled={busy || saving || !!error}
                onClick={() => {
                  type('')
                  report('')
                  add(true)
                }}
              >
                <FolderPlus size={18} />
                新建文件夹
              </button>
            )}
            {(adding || canChoose) && (
              <button
                className="primary"
                disabled={busy || saving || (adding ? !name.trim() : !!error)}
                onClick={create}
              >
                <Check size={17} />
                {saving
                  ? '正在创建…'
                  : adding
                    ? '创建项目'
                    : here.project
                      ? '进入已有项目'
                      : '选择此文件夹'}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
