import { useRef, useState, useEffect } from 'react'
import { X } from 'lucide-react'

export type Ask = (
  title: string,
  action: string,
  description: string,
  danger?: boolean,
) => Promise<boolean>

export function useConfirmation() {
  const [prompt, set] = useState<{
    title: string
    action: string
    description: string
    danger: boolean
  }>()
  const pending = useRef<((ok: boolean) => void) | null>(null)
  const ref = useRef<HTMLDialogElement>(null)
  const ask: Ask = (title, action, description, danger = false) => {
    if (pending.current) return Promise.resolve(false)
    return new Promise((resolve) => {
      pending.current = resolve
      set({ title, action, description, danger })
    })
  }
  useEffect(() => {
    if (prompt) ref.current?.showModal()
  }, [prompt])
  function finish(ok: boolean) {
    ref.current?.close()
    set(undefined)
    const resolve = pending.current
    pending.current = null
    resolve?.(ok)
  }
  return {
    ask,
    visible: !!prompt,
    cancel: () => finish(false),
    dialog: prompt && (
      <dialog
        className="confirm-sheet"
        ref={ref}
        aria-labelledby="confirm-title"
        onCancel={(e) => {
          e.preventDefault()
          finish(false)
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) finish(false)
        }}
      >
        <section className="sheet">
          <div className="head">
            <h2 id="confirm-title">{prompt.title}</h2>
            <button aria-label="关闭确认" onClick={() => finish(false)}>
              <X />
            </button>
          </div>
          <p>{prompt.description}</p>
          <div className="thread-confirm">
            <button onClick={() => finish(false)}>取消</button>
            <button className={prompt.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>
              {prompt.action}
            </button>
          </div>
        </section>
      </dialog>
    ),
  }
}
