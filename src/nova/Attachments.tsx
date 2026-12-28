import { useEffect, useRef, useState } from 'react'
import { FileText, Image as ImageIcon, ExternalLink } from 'lucide-react'
import { openBlobWithChooser, saveAttachment } from '../assistant/native'
import { call, native, type Attachment } from './link'

type Part = { offset: number; size: number; base64: string }
export type Preview = { blob: Blob; name: string }
async function receive(
  id: string,
  file: Attachment,
  progress: (v: number) => void,
  alive: () => boolean,
) {
  const parts: BlobPart[] = []
  let offset = 0,
    size = 0
  do {
    const part = await call<Part>({ op: 'attachment', id, key: file.key, offset })
    if (!alive()) throw Error('已退出会话')
    if (
      part.offset !== offset ||
      !Number.isSafeInteger(part.size) ||
      part.size <= 0 ||
      part.size > 24 * 1024 * 1024 ||
      (size && part.size !== size)
    )
      throw Error('文件已变化，请重试')
    size = part.size
    const bytes = Uint8Array.from(atob(part.base64), (ch) => ch.charCodeAt(0))
    if (!bytes.length || offset + bytes.length > size) throw Error('文件不完整')
    parts.push(bytes)
    offset += bytes.length
    progress(Math.round((offset / size) * 100))
  } while (offset < size)
  return new Blob(parts, { type: file.mime })
}
export function useUrl(blob?: Blob) {
  const [url, set] = useState('')
  useEffect(() => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    set(url)
    return () => URL.revokeObjectURL(url)
  }, [blob])
  return url
}
export async function openFile({ blob, name }: Preview) {
  if (native) {
    if (!(await openBlobWithChooser(blob, name, blob.type)))
      throw Error('请安装可打开此文件的应用后重试')
  } else {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 15000)
  }
}
export async function download(file: Preview) {
  if (native) return saveAttachment(file.blob, file.name)
  await openFile(file)
  return true
}
export function MediaCard({
  id,
  file,
  view,
  notify,
}: {
  id: string
  file: Attachment
  view: (p: Preview) => void
  notify: (text: string) => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const [blob, set] = useState<Blob>()
  const [progress, update] = useState<number | null>(null)
  const [error, fail] = useState('')
  const image = file.mime.startsWith('image/')
  const url = useUrl(image ? blob : undefined)
  const mounted = useRef(false)
  const fetching = useRef(false)
  const title = file.label || file.name
  const hold = useRef(0)
  const held = useRef(false)
  const point = useRef([0, 0] as [number, number])
  const cancel = () => clearTimeout(hold.current)
  async function load(save = false) {
    if (fetching.current) return
    fetching.current = true
    update(0)
    fail('')
    try {
      const next = blob || (await receive(id, file, update, () => mounted.current))
      if (!mounted.current) return
      if (image) set(next)
      if (save) {
        if (await download({ blob: next, name: file.name })) notify('已保存到手机')
      } else if (!image) await openFile({ blob: next, name: file.name })
    } catch (e) {
      if (save) notify(e instanceof Error ? e.message : '下载失败')
      else if (mounted.current) fail(e instanceof Error ? e.message : '加载失败')
    } finally {
      fetching.current = false
      if (mounted.current) update(null)
    }
  }
  useEffect(() => {
    mounted.current = true
    const observer = new IntersectionObserver((entries) => {
      if (image && entries.some((e) => e.isIntersecting)) {
        observer.disconnect()
        void load()
      }
    })
    if (image && button.current) observer.observe(button.current)
    return () => {
      cancel()
      mounted.current = false
      observer.disconnect()
    }
  }, [file.key, id])
  return (
    <button
      ref={button}
      className={'media-card ' + (image ? 'picture' : 'document')}
      disabled={progress !== null}
      aria-label={(image ? '查看图片 ' : '打开附件 ') + title}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return cancel()
        cancel()
        held.current = false
        point.current = [e.clientX, e.clientY]
        hold.current = window.setTimeout(() => {
          held.current = true
          void load(true)
        }, 550)
      }}
      onPointerMove={(e) => {
        if (Math.hypot(e.clientX - point.current[0], e.clientY - point.current[1]) > 9) cancel()
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      onClick={() => {
        if (held.current) {
          held.current = false
          return
        }
        if (blob && image) view({ blob, name: file.name })
        else void load()
      }}
    >
      {url && !error ? (
        <>
          <img
            draggable={false}
            alt={title}
            src={url}
            onError={() => {
              fail('图片无法解码，请重试')
              set(undefined)
            }}
          />
        </>
      ) : (
        <>
          {image ? <ImageIcon size={19} /> : <FileText size={20} />}
          <span className="grow">
            <strong>{title}</strong>
            <small>
              {error
                ? error + ' · 点按重试'
                : progress !== null
                  ? '接收中 ' + progress + '%'
                  : image
                    ? '加载图片'
                    : '点按打开 · ' + file.name.split('.').pop()?.toUpperCase()}
            </small>
          </span>
        </>
      )}
    </button>
  )
}
export function PlainText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(!?\[[^\]\n]{1,200}\]\(https:\/\/[^\s)]+\))/gi).map((part, i) => {
        const match = /^!?\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/i.exec(part)
        if (!match) return part
        const [, label, url] = match
        return (
          <a
            key={i}
            className="message-link"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={async (e) => {
              if (native) {
                e.preventDefault()
                const { Browser } = await import('@capacitor/browser')
                await Browser.open({ url: url! })
              }
            }}
          >
            {label}
            <ExternalLink size={13} />
          </a>
        )
      })}
    </>
  )
}
