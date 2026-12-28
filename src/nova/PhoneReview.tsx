import { useState, useEffect, useRef } from 'react'
import { ShieldCheck } from 'lucide-react'
import { call, type Session } from './link'

type Review = {
  kind: string
  fields: { name: string; value: string }[]
  review: string
  turn: boolean
  expires: number
}

export function PhoneReview({
  session,
  request,
  ready,
  finish,
}: {
  session: Session
  request: string | number
  ready: boolean
  finish: (message: string) => void
}) {
  const [review, set] = useState<Review>()
  const [problem, fail] = useState('')
  const [now, tick] = useState(Date.now)
  const [busy, sending] = useState(false)
  const lock = useRef(false)
  const id = session.id
  useEffect(() => {
    let live = true
    const timer = setInterval(() => tick(Date.now()), 1000)
    call<Review>({ op: 'review', mobileApprovals: true, id, request })
      .then((r) => {
        if (live) {
          tick(Date.now())
          set(r)
        }
      })
      .catch((e) => {
        if (live) fail(e.message)
      })
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [id, request])
  const seconds = Math.max(0, Math.ceil(((review?.expires || 0) - now) / 1000))
  async function decide(allow: boolean) {
    if (!ready || !review || !seconds || lock.current) return
    lock.current = true
    sending(true)
    try {
      const r = await call<{ submitted: boolean }>({
        op: 'decide',
        id,
        request,
        mobileApprovals: true,
        review: review.review,
        allow,
      })
      if (!r.submitted) throw Error('电脑未确认收到决定，请刷新会话')
      finish(allow ? '已向 Codex 提交允许决定' : '已向 Codex 提交拒绝决定')
    } catch (e) {
      fail(e instanceof Error ? e.message : '请刷新会话')
    }
  }
  return (
    <>
      <div className="review-body">
        <span className="review-kind">
          <ShieldCheck size={19} />
          {review?.kind || '正在核对请求'}
        </span>
        <h3>{session.title}</h3>
        <small>{session.project} · Codex</small>
        {review?.fields.map(({ name, value }, i) => (
          <section key={i}>
            <strong>{name}</strong>
            <pre dir="ltr">{value}</pre>
          </section>
        ))}
        {review && (
          <p>
            {review.turn
              ? '权限将对当前整轮任务生效，直到本轮结束。'
              : '允许后，Codex 可以在本次操作中使用额外权限。'}
            请核对完整内容，无法确定时请选择拒绝。
          </p>
        )}
      </div>
      <div className="review-actions">
        <small role="status">
          {problem ||
            (!ready
              ? '连接已断开'
              : !review
                ? '正在读取电脑上的请求…'
                : !seconds
                  ? '请求已过期'
                  : busy
                    ? '正在提交决定…'
                    : Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒后自动拒绝')}
        </small>
        <div className="thread-confirm">
          <button disabled={!!problem || !ready || busy || !seconds} onClick={() => void decide(false)}>
            拒绝
          </button>
          <button
            className="primary"
            disabled={!!problem || !ready || busy || !seconds}
            onClick={() => void decide(true)}
          >
            {review?.turn ? '允许本轮' : '仅允许本次'}
          </button>
        </div>
      </div>
    </>
  )
}
