import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ScanLine, ShieldCheck, RefreshCw } from 'lucide-react'
import { pair } from './link'

export function Scanner({ done, close }: { done: () => void; close: () => void }) {
  const preview = useRef<HTMLCanvasElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [error, fail] = useState('')
  const [attempt, retry] = useState(0)
  const [status, setStatus] = useState('正在启动相机…')
  useEffect(() => {
    let stopped = false,
      animation = 0,
      stream: MediaStream | undefined
    // Keep the media element offscreen so Android WebView never paints its play poster.
    const camera = document.createElement('video')
    camera.muted = true
    camera.playsInline = true
    const stop = () => {
      cancelAnimationFrame(animation)
      stream?.getTracks().forEach((track) => track.stop())
      camera.srcObject = null
      const view = preview.current
      if (view) view.getContext('2d')?.clearRect(0, 0, view.width, view.height)
    }
    async function run() {
      const { default: decode } = await import('jsqr')
      if (stopped) return
      const view = preview.current!
      const display = view.getContext('2d')!
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } },
      })
      if (stopped) return stop()
      camera.srcObject = stream
      await camera.play()
      if (stopped) return
      setStatus('将电脑上的绑定码放入框内')
      const el = document.createElement('canvas')
      const c = el.getContext('2d', { willReadFrequently: true })!
      const size = (el.width = el.height = 640)
      let nextScan = 0,
        lastFrame = -1
      function scan(now: number) {
        if (stopped) return
        const w = camera.videoWidth,
          h = camera.videoHeight
        animation = requestAnimationFrame(scan)
        if (w && h && camera.readyState >= 2 && view.clientWidth && view.clientHeight) {
          if (lastFrame === camera.currentTime) return
          lastFrame = camera.currentTime
          if (view.width !== w || view.height !== h) {
            view.width = w
            view.height = h
          }
          display.drawImage(camera, 0, 0, w, h)
          if (now < nextScan) return
          nextScan = now + 190
          const scale = Math.max(view.clientWidth / w, view.clientHeight / h)
          const d = Math.min(w, h, (frame.current!.clientWidth * 1.16) / scale)
          c.drawImage(camera, (w - d) / 2, (h - d) / 2, d, d, 0, 0, size, size)
          const result = decode(c.getImageData(0, 0, size, size).data, size, size, {
            inversionAttempts: 'dontInvert',
          })
          if (result) {
            stop()
            setStatus('正在确认设备…')
            void pair(result.data)
              .then(done)
              .catch((e) => {
                if (!stopped) fail(e.message)
              })
            return
          }
        }
      }
      animation = requestAnimationFrame(scan)
    }
    void run().catch(() => {
      stop()
      if (!stopped) fail('相机不可用，请在系统设置中允许 NOVA 使用相机，再重试。')
    })
    return () => {
      stopped = true
      stop()
    }
  }, [done, attempt])
  return (
    <div className="scanner" role="dialog" aria-modal="true" aria-label="扫码绑定电脑">
      <canvas ref={preview} aria-hidden="true" />
      <div className="scan-top">
        <button aria-label="退出扫码" onClick={close}>
          <ChevronLeft size={28} />
        </button>
        扫码绑定电脑
      </div>
      <div className="scan-frame" ref={frame}>
        {error ? (
          <div className="scan-error">
            <ScanLine size={34} />
            <p>{error}</p>
            <button
              onClick={() => {
                fail('')
                setStatus('正在启动相机…')
                retry((n) => n + 1)
              }}
            >
              <RefreshCw size={16} />
              重新扫描
            </button>
          </div>
        ) : (
          <>
            <i />
            <i />
            <i />
            <i />
            <div className="scan-laser" />
            <strong>{status}</strong>
          </>
        )}
      </div>
      <div className="scan-help">
        <b>
          <ShieldCheck size={17} />
          仅扫描本人电脑生成的绑定码
        </b>
        <p>电脑打开 NOVA 管理页，点击「生成绑定码」</p>
        <p>绑定一次，Wi-Fi 和移动网络都能连接</p>
      </div>
    </div>
  )
}
