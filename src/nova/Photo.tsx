import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowUpRight, Pencil, Square, Circle, Undo2, Check } from 'lucide-react'
import { download, useUrl, type Preview } from './Attachments'

const tools = [
  ['箭头', ArrowUpRight],
  ['画笔', Pencil],
  ['矩形', Square],
  ['圆形', Circle],
] as const
const colors = ['#ff4949', '#ffce34', '#35e2ac', '#54abff', '#ffffff']
type Point = { x: number; y: number }
type Stroke = { points: Point[]; tool: number; color: string; width: number }
const initial = { scale: 1, x: 0, y: 0 }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const center = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

function paint(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  const { points, tool, color, width } = stroke
  const a = points[0]!,
    b = points[points.length - 1]!
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.beginPath()
  if (tool === 2) ctx.rect(a.x, a.y, b.x - a.x, b.y - a.y)
  else if (tool === 3)
    ctx.ellipse(
      (a.x + b.x) / 2,
      (a.y + b.y) / 2,
      Math.abs(b.x - a.x) / 2,
      Math.abs(b.y - a.y) / 2,
      0,
      0,
      2 * Math.PI,
    )
  else {
    ctx.moveTo(a.x, a.y)
    if (tool === 1) for (const p of points) ctx.lineTo(p.x, p.y)
    else {
      ctx.lineTo(b.x, b.y)
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const length = Math.min(5 * width, distance(a, b) * 0.55)
      for (const t of [angle - 0.54, angle + 0.54]) {
        ctx.moveTo(b.x, b.y)
        ctx.lineTo(b.x - length * Math.cos(t), b.y - length * Math.sin(t))
      }
    }
  }
  ctx.stroke()
}

export function Photo({
  preview,
  close,
  attach,
  notify,
}: {
  preview: Preview
  close: () => void
  attach?: (file: File) => void
  notify: (text: string) => void
}) {
  const url = useUrl(preview.blob)
  const stage = useRef<HTMLDivElement>(null),
    photo = useRef<HTMLImageElement>(null),
    canvas = useRef<HTMLCanvasElement>(null)
  const [editing, edit] = useState(false),
    [tool, choose] = useState(0),
    [color, pick] = useState(colors[0]!)
  const [count, setCount] = useState(0),
    [saving, save] = useState(false)
  const history = useRef<Stroke[]>([]),
    draft = useRef<Stroke | null>(null)
  const pointers = useRef(new Map<number, Point>())
  const [pose, setPose] = useState(initial)
  const start = useRef({ point: { x: 0, y: 0 }, span: 0, pose: initial })
  const moved = useRef(false),
    timer = useRef(0)
  const cancel = () => clearTimeout(timer.current)
  useEffect(() => {
    const observer = new ResizeObserver(() => setPose(initial))
    observer.observe(stage.current!)
    return () => {
      observer.disconnect()
      cancel()
    }
  }, [])
  function redraw() {
    const layer = canvas.current!,
      ctx = layer.getContext('2d')!
    ctx.clearRect(0, 0, layer.width, layer.height)
    for (const item of history.current) paint(ctx, item)
    if (draft.current) paint(ctx, draft.current)
  }
  function pixel(p: Point) {
    const c = canvas.current!,
      r = c.getBoundingClientRect()
    return { x: ((p.x - r.left) * c.width) / r.width, y: ((p.y - r.top) * c.height) / r.height }
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || saving) return
    const area = stage.current!,
      pts = pointers.current
    area.setPointerCapture(e.pointerId)
    const p = { x: e.clientX, y: e.clientY }
    pts.set(e.pointerId, p)
    cancel()
    if (pts.size > 1) {
      moved.current = true
      draft.current = null
      if (editing) redraw()
      const [a, b] = [...pts.values()]
      start.current = { point: center(a!, b!), span: Math.max(1, distance(a!, b!)), pose }
      return
    }
    moved.current = false
    start.current = { point: p, span: 0, pose }
    if (editing) {
      const c = canvas.current!,
        r = c.getBoundingClientRect()
      if (!r.width || p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) return
      draft.current = { points: [pixel(p)], tool, color, width: Math.max(1, (3 * c.width) / r.width) }
    } else {
      timer.current = window.setTimeout(() => {
        moved.current = true
        void download(preview)
          .then((ok) => {
            if (ok) notify('已保存到手机')
          })
          .catch((e) => notify(e.message))
      }, 550)
    }
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const pts = pointers.current,
      s = start.current
    if (!pts.has(e.pointerId)) return
    const p = { x: e.clientX, y: e.clientY }
    pts.set(e.pointerId, p)
    if (pts.size === 1 && distance(s.point, p) < 6 && !moved.current && !editing) return
    moved.current = true
    cancel()
    if (pts.size === 1 && editing) {
      const current = draft.current
      if (current) {
        if (current.tool !== 1) current.points.length = 1
        current.points.push(pixel(p))
        redraw()
      }
      return
    }
    if (pts.size === 1 && s.span) return
    const [a, b] = [...pts.values()]
    const pos = b ? center(a!, b) : p
    const scale = b ? Math.max(1, Math.min(6, (s.pose.scale * distance(a!, b)) / s.span)) : s.pose.scale
    const area = stage.current!.getBoundingClientRect(),
      img = photo.current!
    function shift(value: number, origin: number, old: number, offset: number, limit: number) {
      return Math.min(
        limit,
        Math.max(-limit, value - origin - ((old - origin - offset) * scale) / s.pose.scale),
      )
    }
    setPose({
      scale,
      x: shift(
        pos.x,
        area.left + area.width / 2,
        s.point.x,
        s.pose.x,
        Math.max(0, (img.offsetWidth * scale - area.width) / 2),
      ),
      y: shift(
        pos.y,
        area.top + area.height / 2,
        s.point.y,
        s.pose.y,
        Math.max(0, (img.offsetHeight * scale - area.height) / 2),
      ),
    })
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    cancel()
    const pts = pointers.current
    if (!pts.delete(e.pointerId)) return
    if (e.type === 'pointercancel') {
      moved.current = true
      draft.current = null
      if (editing) redraw()
    }
    if (pts.size) return
    if (editing) {
      if (draft.current && draft.current.points.length > 1) {
        history.current.push(draft.current)
        setCount(history.current.length)
      }
      draft.current = null
    }
  }
  async function finish() {
    if (!attach || saving || !count) return
    save(true)
    try {
      const c = canvas.current!,
        out = document.createElement('canvas')
      out.width = c.width
      out.height = c.height
      const ctx = out.getContext('2d')!
      ctx.drawImage(photo.current!, 0, 0, c.width, c.height)
      ctx.drawImage(c, 0, 0)
      const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'))
      if (!blob) throw Error('无法生成标记图片')
      attach(new File([blob], '标记-' + Date.now() + '.png', { type: 'image/png' }))
    } catch (e) {
      notify(String(e))
    } finally {
      save(false)
    }
  }
  return (
    <div
      className="photo"
      role="dialog"
      aria-label="图片预览"
      aria-modal="true"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        ref={stage}
        className="photo-stage"
        onClick={()=>{ if(!editing&&!moved.current)close() }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div
          className="photo-layer"
          style={{ transform: 'translate(' + pose.x + 'px,' + pose.y + 'px) scale(' + pose.scale + ')' }}
        >
          <img
            ref={photo}
            src={url || undefined}
            alt={preview.name}
            draggable={false}
            onLoad={(e) => {
              const { naturalWidth: w, naturalHeight: h } = e.currentTarget
              const factor = Math.min(1, 4096 / Math.max(w, h), Math.sqrt(12000000 / (w * h)))
              canvas.current!.width = Math.max(1, Math.round(w * factor))
              canvas.current!.height = Math.max(1, Math.round(h * factor))
            }}
          />
          <canvas ref={canvas} />
        </div>
      </div>
      {!editing && attach && (
        <button className="mark-photo" onClick={() => edit(true)}>
          <Pencil size={17} />
          标记
        </button>
      )}
      {editing && (
        <div className="mark-tools">
          <div>
            {tools.map(([label, Icon], i) => (
              <button key={label} aria-label={label} aria-pressed={tool === i} onClick={() => choose(i)}>
                <Icon size={21} />
              </button>
            ))}
            <button
              aria-label="撤销"
              disabled={!count || saving}
              onClick={() => {
                history.current.pop()
                setCount(history.current.length)
                redraw()
              }}
            >
              <Undo2 size={21} />
            </button>
          </div>
          <div>
            <button
              disabled={saving}
              onClick={() => {
                history.current = []
                draft.current = null
                setCount(0)
                redraw()
                edit(false)
              }}
            >
              取消
            </button>
            {colors.map((c) => (
              <button
                key={c}
                aria-label={'颜色 ' + c}
                aria-pressed={c === color}
                onClick={() => pick(c)}
              >
                <i style={{ background: c }} />
              </button>
            ))}
            <button
              className="mark-done"
              disabled={!count || saving || !attach}
              onClick={() => void finish()}
            >
              <Check size={16} />
              完成
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
