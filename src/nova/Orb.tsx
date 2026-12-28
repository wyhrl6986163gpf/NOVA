import { useEffect, useRef } from 'react'

// Perspective-projected sphere and tilted orbital planes. Pointer movement changes the rotation.
export function Orb({
  tone,
  active,
  zoom,
  onZoom,
}: {
  tone: string
  active: boolean
  zoom: number
  onZoom: (n: number) => void
}) {
  const live = useRef({ tone, active, zoom, onZoom })
  live.current = { tone, active, zoom, onZoom }
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current!
    const c = el.getContext('2d')!
    let w = 0,
      h = 0,
      frame = 0,
      last = 0,
      angle = 0,
      drag = 0,
      tilt = 0,
      down: { id: number; x: number; y: number } | null = null
    const points = new Map<number, { x: number; y: number }>()
    let pinch = 0,
      initial = 1
    function distance() {
      const [a, b] = [...points.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const resize = new ResizeObserver(() => {
      const d = Math.min(devicePixelRatio, 2)
      w = el.clientWidth
      h = el.clientHeight
      el.width = w * d
      el.height = h * d
      c.setTransform(d, 0, 0, d, 0, 0)
    })
    resize.observe(el)
    const pi = Math.PI,
      tau = 2 * pi
    let seed = 471
    const rand = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const stars = Array.from({ length: 340 }, () => [rand(), rand(), rand(), rand()] as const)
    const nodes = Array.from({ length: 149 }, (_, i) => {
      const y = 1 - (2 * (i + 0.5)) / 149,
        a = i * 2.39996,
        r = Math.sqrt(1 - y * y)
      return { x: r * Math.cos(a), y, z: r * Math.sin(a) }
    })
    const edges = nodes.flatMap((a, i) =>
      nodes
        .slice(0, i)
        .flatMap((b, j) =>
          Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.337 ? [[i, j] as const] : [],
        ),
    )
    const cool = '93,210,255'
    const color = (rgb: string, a: number) => 'rgba(' + rgb + ',' + a + ')'
    function glow(x: number, y: number, r: number, rgb: string, power: number) {
      const g = c.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, color(rgb, power))
      g.addColorStop(0.23, color(rgb, power * 0.46))
      g.addColorStop(0.62, color(rgb, power * 0.12))
      g.addColorStop(1, color(rgb, 0))
      c.fillStyle = g
      c.fillRect(x - r, y - r, 2 * r, 2 * r)
    }
    function dot(x: number, y: number, r: number, fill: string) {
      c.fillStyle = fill
      c.beginPath()
      c.arc(x, y, r, 0, tau)
      c.fill()
    }
    function draw(now: number) {
      frame = requestAnimationFrame(draw)
      if (!w || !h || document.hidden || now - last < (down ? 12 : reduced ? 240 : 32)) return
      const { tone: hot, active, zoom } = live.current
      const dt = Math.min(now - last, 64)
      last = now
      if (!reduced && !points.size) angle += dt * (active ? 0.00042 : 0.00013)
      const t = angle + drag
      c.clearRect(0, 0, w, h)
      c.save()
      c.globalCompositeOperation = 'lighter'
      for (const [x, y, a, b] of stars) {
        dot(
          x * w,
          y * h,
          0.24 + b * 0.78,
          color(a > 0.52 ? cool : hot, 0.18 + a * 0.58 + 0.16 * Math.sin(t * 10 + b * 40)),
        )
      }
      c.translate(w / 2, h * 0.493)
      const R = Math.min(w * 0.31, h * 0.345) * zoom
      c.scale(R / 100, R / 100)
      glow(-52, 2, 166, cool, 0.18)
      glow(57, -8, 173, hot, 0.27)
      c.rotate(-0.195)
      for (const front of [false, true]) {
        c.save()
        c.scale(1, 0.352)
        for (const [r, width] of [
          [114, 1],
          [121, 2],
          [135, 0.7],
          [142, 6],
          [151, 0.8],
          [160, 2],
          [177, 0.6],
          [183, 1],
        ] as const) {
          const n = r === 142 ? 60 : 124
          for (let i = 0; i < n; i++) {
            const a = (i * tau) / n + t * (r % 2 === 0 ? 1 : -0.7)
            if (Math.sin(a) > 0 !== front) continue
            const power =
              (front ? 0.86 : 0.43) *
              (0.36 + 0.35 * Math.cos(3 * a + t * 2) + 0.3 * (i % 7 === 0 ? 1 : 0.45))
            c.beginPath()
            c.arc(0, 0, r, a, a + (tau / n) * (width > 1 ? 0.84 : 0.99))
            c.strokeStyle = color(Math.cos(a) > 0.1 ? hot : cool, power)
            c.lineWidth = width
            c.stroke()
          }
        }
        for (let i = 0; i < 180; i++) {
          const a = t * 0.47 + (i * tau) / 180
          if (Math.sin(a) > 0 !== front) continue
          c.save()
          c.rotate(a)
          c.fillStyle = color(i % 4 ? cool : hot, 0.6)
          c.fillRect(162, -0.39, i % 9 ? 4 : 10, 0.78)
          c.restore()
        }
        c.restore()
        for (let i = 0; i < 6; i++) {
          const a = t * (1 + (i % 3) * 0.8) + i * 1.83
          if (Math.sin(a) > 0 !== front) continue
          const r = [142, 177, 121][i % 3]!,
            x = Math.cos(a) * r,
            y = Math.sin(a) * r * 0.352
          glow(x, y, 10, i % 2 ? cool : hot, 0.97)
          dot(x, y, 1.7, 'white')
        }
        if (front) break
        const p = nodes.map(({ x, y, z }) => {
          const yawZ = z * Math.cos(t) + x * Math.sin(t),
            depth = yawZ * Math.cos(tilt) - y * Math.sin(tilt),
            scale = 100 / (1.025 - depth * 0.19)
          return {
            x: (x * Math.cos(t) - z * Math.sin(t)) * scale,
            y: (y * Math.cos(tilt) + yawZ * Math.sin(tilt)) * scale,
            z: depth,
          }
        })
        for (const [i, j] of edges) {
          const a = p[i]!,
            b = p[j]!
          c.beginPath()
          c.moveTo(a.x, a.y)
          c.lineTo(b.x, b.y)
          c.lineWidth = 0.52
          c.strokeStyle = color(a.x > 0 ? hot : cool, 0.32 + a.z * 0.22)
          c.stroke()
        }
        for (const [i, a] of p.entries()) {
          const rgb = a.x > 0 ? hot : cool
          if (i % 5 === 0) {
            glow(a.x, a.y, 7, rgb, 0.89)
            dot(a.x, a.y, 1.25, '#eeffff')
          } else dot(a.x, a.y, 0.7 + a.z * 0.24, color(rgb, 0.74))
        }
        for (let i = 0; i < 130; i++) {
          const a = i * 2.399 + t * 1.8,
            r = 18 + (i % 69)
          dot(Math.cos(a) * r, Math.sin(a) * r * 0.84, 0.55, color(i % 2 ? cool : hot, 0.9))
        }
        glow(0, 0, 94, hot, 0.65)
        glow(0, 0, 57, cool, 0.7)
        for (let i = 0; i < 6; i++) {
          c.save()
          c.rotate(i * 0.51 + t)
          c.scale(1, 0.59)
          c.beginPath()
          c.arc(0, 0, 29 + i * 3, i, i + 4.4)
          c.strokeStyle = color(i % 2 ? cool : hot, 0.72)
          c.lineWidth = 0.83
          c.stroke()
          c.restore()
        }
        c.save()
        c.scale(1, 0.023)
        glow(0, 0, 155, cool, 0.95)
        c.restore()
        glow(0, 0, 22, '255,255,255', 1)
        dot(0, 0, 5 + Math.sin(t * 9), '#fff')
      }
      c.restore()
    }
    const surface = el.parentElement!
    let moved = false,
      originX = 0,
      originY = 0
    const suppressGestureClick = (e: MouseEvent) => {
      if (moved && e.detail !== 0 && (e.target as Element).closest('.orbit-node, .orb-core')) {
        e.stopPropagation()
        e.preventDefault()
      }
    }
    surface.addEventListener('click', suppressGestureClick, true)
    surface.onpointerdown = (e) => {
      const target = e.target as Element
      const button = target.closest('.orbit-node, .orb-core')
      if (target !== el && !button) return
      moved = points.size > 0
      originX = e.clientX
      originY = e.clientY
      if (points.size >= 2) return
      points.set(e.pointerId, { x: e.clientX, y: e.clientY })
      ;(button || el).setPointerCapture(e.pointerId)
      if (points.size === 2) {
        pinch = Math.max(1, distance())
        initial = live.current.zoom
        down = null
      } else down = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
    surface.onpointermove = (e) => {
      if (!points.has(e.pointerId)) return
      if (Math.hypot(e.clientX - originX, e.clientY - originY) > 8) moved = true
      points.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (points.size === 2) {
        live.current.onZoom((initial * distance()) / pinch)
        return
      }
      if (down?.id === e.pointerId) {
        const dx = e.clientX - down.x,
          dy = e.clientY - down.y
        const radius = Math.max(1, Math.min(w * 0.31, h * 0.345) * live.current.zoom)
        drag -= (dx * Math.cos(0.195) - dy * Math.sin(0.195)) / radius
        tilt = Math.min(
          1.1,
          Math.max(-1.1, tilt + (dy * Math.cos(0.195) + dx * Math.sin(0.195)) / radius),
        )
        down.x = e.clientX
        down.y = e.clientY
      }
    }
    surface.onpointerup =
      surface.onpointercancel =
      surface.onlostpointercapture =
        (e: PointerEvent) => {
          if (!points.delete(e.pointerId)) return
          const left = points.entries().next().value
          down = left ? { id: left[0], ...left[1] } : null
        }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      surface.removeEventListener('click', suppressGestureClick, true)
      surface.onpointerdown =
        surface.onpointermove =
        surface.onpointerup =
        surface.onpointercancel =
        surface.onlostpointercapture =
          null
    }
  }, [])
  return <canvas ref={ref} className="orb" aria-label="NOVA 三维交互星球，拖动旋转，双指缩放" />
}
