import { useRef, useState } from 'react'
import { FileText, Paperclip, X } from 'lucide-react'
import { useUrl, type Preview } from './Attachments'
import { call } from './link'

const valid = /\.(png|jpe?g|gif|webp|pdf|txt|md|log|csv|json|docx|xlsx|pptx|zip|mp4|webm|mp3|wav)$/i
const image = /\.(png|jpe?g|gif|webp)$/i
function Thumb({ file, open }: { file: File; open: (p: Preview) => void }) {
  const url = useUrl(image.test(file.name) ? file : undefined)
  return url ? (
    <button aria-label={'预览 ' + file.name} onClick={() => open({ blob: file, name: file.name })}>
      <img src={url} alt={file.name} />
    </button>
  ) : (
    <span>
      <FileText size={16} />
      {file.name}
    </span>
  )
}

export function useFiles(
  id: string,
  enabled: boolean,
  locked: boolean,
  open: (p: Preview) => void,
  notify: (s: string) => void,
) {
  const [drafts, change] = useState<Record<string, File[]>>({})
  const [progress, update] = useState<{ id: string; percent: number }>()
  const input = useRef<HTMLInputElement>(null)
  const files = drafts[id] || []
  const job = useRef<AbortController | null>(null)
  function reset() {
    job.current?.abort()
    change({})
  }
  function clear(key: string) {
    change((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }
  function add(incoming: File[], replace?: Blob) {
    if (!enabled || locked) {
      notify('请等待电脑连接或上一次发送结束')
      return false
    }
    if (!incoming.length) return false
    if (
      incoming.some((f) => !valid.test(f.name) || f.name.length > 160 || /[\\/\x00-\x1f:]/.test(f.name))
    ) {
      notify('不支持此文件，请选 PNG、JPG、WebP、GIF 或常用文档、音视频和 ZIP')
      return false
    }
    const next = files.filter((f) => f !== replace).concat(incoming)
    if (
      next.length > 5 ||
      next.some((f) => !f.size) ||
      next.reduce((n, f) => n + f.size, 0) > 24 * 1024 * 1024
    ) {
      notify('最多 5 个非空文件，合计不超过 24 MB')
      return false
    }
    change((prev) => ({ ...prev, [id]: next }))
    return true
  }
  async function upload(requestId: string, thread: string) {
    const total = files.reduce((n, f) => n + f.size, 0)
    if (!total) return
    const controller = new AbortController()
    job.current = controller
    let done = 0
    update({ id, percent: 0 })
    const check = () => {
      if (controller.signal.aborted) throw Error('已取消上传')
    }
    try {
      for (const [index, file] of files.entries()) {
        let offset = 0
        while (offset < file.size) {
          check()
          const bytes = new Uint8Array(await file.slice(offset, offset + 48 * 1024).arrayBuffer())
          check()
          const base64 = btoa(String.fromCharCode(...bytes))
          const body = {
            op: 'upload',
            id:thread,
            requestId,
            index,
            name: file.name,
            size: file.size,
            offset,
            base64,
          }
          const part = await call<{ next: number }>(body).catch(async (e) => {
            if (!/离线|网络|中断/.test(String(e))) throw e
            await new Promise((r) => setTimeout(r, 850))
            check()
            return call<{ next: number }>(body)
          })
          check()
          if (!Number.isSafeInteger(part.next) || part.next <= offset || part.next > file.size)
            throw Error('电脑接收失败，请重新发送')
          done += part.next - offset
          offset = part.next
          update({ id, percent: Math.floor((100 * done) / total) })
        }
      }
    } finally {
      job.current = null
      update(undefined)
    }
  }
  const picker = enabled && (
    <>
      <input
        type="file"
        hidden
        multiple
        ref={input}
        onChange={(e) => {
          const selected = Array.from(e.target.files || [])
          e.target.value = ''
          add(selected)
        }}
      />
      <button
        className="attach"
        aria-label="添加图片或附件"
        disabled={locked}
        onClick={() => input.current?.click()}
      >
        <Paperclip size={21} />
      </button>
    </>
  )
  const tray = files.length > 0 && (
    <div className="tray">
      <div>
        {files.map((file, i) => (
          <div className="pending-file" key={i}>
            <Thumb file={file} open={open} />
            <button
              aria-label={'移除 ' + file.name}
              disabled={locked}
              onClick={() => change((prev) => ({ ...prev, [id]: files.filter((f) => f !== file) }))}
            >
              <X size={15} />
            </button>
          </div>
        ))}
      </div>
      {progress?.id === id && (
        <section>
          上传中 {progress.percent}% <progress max={100} value={progress.percent} />
          <button onClick={() => job.current?.abort()}>取消</button>
        </section>
      )}
    </div>
  )
  return { files, upload, picker, tray, add, clear, reset }
}
