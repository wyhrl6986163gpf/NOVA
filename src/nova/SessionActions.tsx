import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Archive, Pencil, Pin, PinOff, X } from 'lucide-react'
import { call, type Session } from './link'

export function SessionButton({
  children,
  threadId,
  open,
  menu,
}: {
  children: ReactNode
  threadId: string
  open: () => void
  menu?: () => void
}) {
  const timer = useRef(0)
  const button = useRef<HTMLButtonElement>(null)
  const start = useRef({ x: 0, y: 0 })
  const suppress = useRef(false)
  function cancel() {
    window.clearTimeout(timer.current)
    timer.current = 0
  }
  useEffect(() => {
    const el = button.current
    // WebView can target the newly opened sheet with a synthetic click on finger lift.
    const end = (event: TouchEvent) => {
      if (suppress.current && event.cancelable) event.preventDefault()
    }
    el?.addEventListener('touchend', end, { passive: false })
    return () => {
      cancel()
      el?.removeEventListener('touchend', end)
    }
  }, [])
  function reveal() {
    cancel()
    suppress.current = true
    menu?.()
  }
  return (
    <button
      ref={button}
      data-thread={threadId}
      className="session"
      aria-haspopup={menu ? 'dialog' : undefined}
      onPointerDown={(e) => {
        cancel()
        suppress.current = false
        if (!menu || !e.isPrimary || e.button !== 0) return
        start.current = { x: e.clientX, y: e.clientY }
        timer.current = window.setTimeout(reveal, 500)
      }}
      onPointerMove={(e) => {
        if (timer.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) {
          cancel()
          suppress.current = true
        }
      }}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onPointerUp={cancel}
      onContextMenu={(e) => {
        if (!menu) return
        e.preventDefault()
        if (!suppress.current && (timer.current || e.button === 2 || e.detail === 0)) reveal()
      }}
      onClick={(e) => {
        if (!suppress.current || e.detail === 0) open()
        suppress.current = false
      }}
    >
      {children}
    </button>
  )
}

const messages = { rename: '已重命名', pin: '已置顶', unpin: '已取消置顶', archive: '已归档' }
type Action = keyof typeof messages

export function SessionActions({
  session,
  ready,
  close,
  done,
}: {
  session: Session
  ready: boolean
  close: () => void
  done: (action: Action, message: string, name: string) => void
}) {
  const [step, set] = useState<'menu' | 'rename' | 'archive' | 'pin'>('menu')
  const [title, edit] = useState(session.title)
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const blocked =
    session.running || session.queued || session.phase === 'attention' || session.phase === 'queued'
  async function apply(action: Action) {
    if (busy || !ready) return
    wait(true)
    report('')
    const name = title.trim()
    try {
      await call({
        op: 'manageThread',
        id: session.id,
        action,
        name: action === 'rename' ? name : undefined,
        confirmed: step === 'archive' || step === 'pin',
      })
      done(action, messages[action], name)
    } catch (e) {
      report(e instanceof Error ? e.message : '操作失败，请稍后再试')
      wait(false)
    }
  }
  return (
    <div className="thread-actions">
      <div className="head">
        <h2>
          {{ menu: session.title, rename: '重命名会话', archive: '归档会话？', pin: '移到置顶？' }[step]}
        </h2>
        <button aria-label="关闭" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      {step === 'menu' ? (
        <div className="thread-choices">
          <button disabled={busy} onClick={() => set('rename')}>
            <Pencil />
            重命名
          </button>
          <button
            disabled={!ready || busy}
            onClick={() =>
              session.customSection ? set('pin') : void apply(session.pinnedAt ? 'unpin' : 'pin')
            }
          >
            {session.pinnedAt ? (
              <>
                <PinOff />
                取消置顶
              </>
            ) : (
              <>
                <Pin />
                置顶
              </>
            )}
          </button>
          <button disabled={busy} onClick={() => set('archive')}>
            <Archive />
            归档
          </button>
        </div>
      ) : step === 'rename' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim() && title.trim() !== session.title) void apply('rename')
          }}
        >
          <input
            aria-label="会话名称"
            value={title}
            onChange={(e) => edit(e.target.value)}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            maxLength={80}
            enterKeyHint="done"
            disabled={busy}
          />
          <button
            className="primary"
            disabled={busy || !ready || !title.trim() || title.trim() === session.title}
          >
            保存
          </button>
        </form>
      ) : (
        <>
          <p>
            {step === 'archive'
              ? blocked
                ? '这条会话还在运行或有待处理的消息，结束后再归档。'
                : '「' +
                  session.title +
                  '」将从手机和电脑的会话列表移除，可在电脑端 Codex 的已归档会话中恢复。'
              : '「' + session.title + '」会离开电脑上的自定义分组，移到置顶区。'}
          </p>
          <div className="thread-confirm">
            <button disabled={busy} onClick={close}>
              取消
            </button>
            <button
              className={step === 'archive' ? 'danger' : 'primary'}
              disabled={!ready || busy || (step === 'archive' && !!blocked)}
              onClick={() => void apply(step)}
            >
              {step === 'archive' ? '确认归档' : '确认置顶'}
            </button>
          </div>
        </>
      )}
      {(!ready || error || busy) && (
        <p role="status">{busy ? '正在同步…' : !ready ? '电脑暂时离线，请重新连接' : error}</p>
      )}
    </div>
  )
}
