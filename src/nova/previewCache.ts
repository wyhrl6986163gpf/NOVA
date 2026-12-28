import { useRef, useEffect, useLayoutEffect } from 'react'
import { call, type Session, type State } from './link'

type Tail = { id: string; messages: NonNullable<Session['messages']> }
type RecordItem = Tail & { at: number; stamp?: number }
export function usePreviewCache(state: State | undefined, id: string, browse: string) {
  const cache = useRef(new Map<string, RecordItem>())
  const scope = state && [state.instance, state.allProjects, state.paired].join('/')
  const last = useRef(scope)
  const entries = cache.current
  useLayoutEffect(() => {
    if (scope !== last.current) {
      entries.clear()
      last.current = scope
    }
    const visible = new Set(state?.sessions.map((s) => s.id))
    for (const [k, v] of entries) if (!visible.has(k) || Date.now() - v.at > 300000) entries.delete(k)
    const current = state?.sessions.find((s) => s.id === id)
    if (current?.desktop && current.messages) {
      entries.delete(id)
      entries.set(id, {
        id,
        at: Date.now(),
        stamp: current.updatedAt,
        messages: current.messages
          .slice(-8)
          .map(({ role, text }) => ({ role, text: text.length > 3000 ? '…' + text.slice(-3000) : text }))
          .filter((x) => x.text),
      })
    }
    while (entries.size > 16) entries.delete(entries.keys().next().value!)
  }, [state, id, scope])
  const latest = useRef(state)
  latest.current = state
  useEffect(() => {
    if (!browse || !state?.canPreview) return
    const pane = document.querySelector('.console')
    if (!pane) return
    let stopped = false,
      loading = false,
      timer = 0
    const warm = async () => {
      if (loading || document.hidden || stopped) return
      const area = (
        pane.querySelector('.deck-page') ||
        pane.querySelector('.feed') ||
        pane
      ).getBoundingClientRect()
      const ids = Array.from(pane.querySelectorAll<HTMLElement>('[data-thread]'))
        .filter((el) => {
          const box = el.getBoundingClientRect()
          return box.bottom > area.top && box.top < area.bottom && box.height
        })
        .map((el) => el.dataset.thread!)
        .filter((key) => {
          if (!latest.current?.sessions.some((s) => s.desktop && s.id === key)) return false
          const item = entries.get(key)
          return (
            !item ||
            (Date.now() - item.at > 20000 &&
              latest.current?.sessions.find((x) => x.id === key)?.updatedAt !== item.stamp)
          )
        })
        .slice(0, 4)
      if (!ids.length) return
      const started = Date.now()
      loading = true
      try {
        const data = await call<Tail[]>({ op: 'previews', ids })
        if (stopped || scope !== last.current) return
        for (const item of data) {
          const thread = latest.current?.sessions.find((s) => s.id === item.id)
          if (thread && ids.includes(item.id) && (entries.get(item.id)?.at || 0) < started) {
            entries.set(item.id, { ...item, at: started, stamp: thread.updatedAt })
            if (entries.size > 16) entries.delete(entries.keys().next().value!)
          }
        }
      } catch {
        /* Opening a thread always requests the full conversation. */
      } finally {
        loading = false
      }
    }
    const schedule = () => {
      clearTimeout(timer)
      timer = window.setTimeout(warm, 220)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(pane, { childList: true, subtree: true })
    pane.addEventListener('scroll', schedule, true)
    schedule()
    return () => {
      stopped = true
      clearTimeout(timer)
      observer.disconnect()
      pane.removeEventListener('scroll', schedule, true)
    }
  }, [browse, scope, state?.canPreview])
  return scope === last.current ? entries.get(id)?.messages : undefined
}
