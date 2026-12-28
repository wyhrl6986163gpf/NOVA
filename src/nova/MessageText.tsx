import { memo, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Check, Copy, ExternalLink } from 'lucide-react'
import { native } from './link'

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, set] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      set('已复制')
    } catch {
      set('请长按复制')
    }
    setTimeout(() => set(''), 1800)
  }
  return (
    <button className="copy" aria-label={label} onClick={copy}>
      {result === '已复制' ? <Check size={15} /> : <Copy size={15} />}
      {result || (label === '复制代码' && '复制')}
    </button>
  )
}

function Link({ href, children }: { href?: string; children: ReactNode }) {
  if (!href || !/^https:\/\//i.test(href)) return <>{children}</>
  return (
    <a
      className="message-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={async (e) => {
        if (!native) return
        e.preventDefault()
        const { Browser } = await import('@capacitor/browser')
        await Browser.open({ url: href })
      }}
    >
      {children}
      <ExternalLink size={12} />
    </a>
  )
}

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // No automatic requests for images embedded in remote Markdown.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || '图片'}</Link>,
  table: ({ children }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
  pre: ({ node, children }) => {
    const code = node?.children[0]
    if (code?.type !== 'element') return <pre>{children}</pre>
    const raw = code.children[0]
    const language = /language-([^\s]+)/.exec(String(code.properties.className))?.[1]
    return (
      <div className="snippet">
        <div>
          {language || '代码'}
          {raw?.type === 'text' && <CopyButton value={raw.value.replace(/\n$/, '')} label="复制代码" />}
        </div>
        <pre>{children}</pre>
      </div>
    )
  },
}
const plugins = [remarkGfm]
export const MessageText = memo(function MessageText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown skipHtml remarkPlugins={plugins} components={components}>
        {text}
      </Markdown>
    </div>
  )
})
