import { useState, useRef, useLayoutEffect } from 'react'
import { Check, ChevronRight, Search, Zap, X } from 'lucide-react'
import type { Model } from './link'

const effortNames: Record<string, string> = {
  minimal: '最小',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '超高',
  persistent: '持续',
  none: '关闭',
}
export const effortLabel = (e: string) => effortNames[e] || e

export function ModelMenu({
  models,
  model,
  effort,
  select,
  showEffort,
  reasoning,
  expanded,
}: {
  models: Model[]
  model?: Model
  effort?: string
  select: (next: Model, effort?: string) => void
  showEffort: () => void
  reasoning: boolean
  expanded: boolean
}) {
  const [query, search] = useState('')
  const menu = useRef<HTMLDivElement>(null)
  const list = reasoning
    ? (model?.efforts || []).map((e) => ({
        id: e,
        name: effortLabel(e),
        hint: '',
        selected: effort === e,
        default: e === model?.effort,
        choose: () => model && select(model, e),
      }))
    : models
        .filter((m) => [m.name, m.id].some((v) => v.toLowerCase().includes(query.trim().toLowerCase())))
        .map((m) => ({
          id: m.id,
          name: m.name,
          hint:
            effort && !m.efforts.includes(effort)
              ? m.effort
                ? '切换后使用「' + effortLabel(m.effort) + '」'
                : '不支持调节推理强度'
              : '',
          selected: model?.id === m.id,
          default: m.default,
          choose: () => select(m, effort && m.efforts.includes(effort) ? effort : m.effort),
        }))
  useLayoutEffect(() => {
    const selected =
      menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ??
      menu.current?.querySelector('button')
    selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest' })
  }, [reasoning, expanded])
  return (
    <div className="model-options">
      {reasoning && model && <div className="menu-context">{model.name}</div>}
      {expanded && (
        <label className="menu-search">
          <Search size={17} />
          <input
            value={query}
            placeholder="搜索模型"
            aria-label="搜索模型"
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button aria-label="清空模型搜索" onClick={() => search('')}>
              <X size={16} />
            </button>
          )}
        </label>
      )}
      <div
        className="choice-list"
        ref={menu}
        role="menu"
        aria-label={reasoning ? '推理强度选项' : '模型选项'}
        onKeyDown={(e) => {
          if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
          e.preventDefault()
          const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
          const i = rows.findIndex((b) => b === document.activeElement)
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? rows.length - 1
                : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
          rows[next]?.focus()
        }}
      >
        {list.map((item) => (
          <button
            role="menuitemradio"
            type="button"
            aria-checked={item.selected}
            key={item.id}
            onClick={item.choose}
          >
            <span>
              {item.name}
              {item.hint && <em>{item.hint}</em>}
            </span>
            {item.default && <small>默认</small>}
            {item.selected && <Check size={18} />}
          </button>
        ))}
        {!list.length && (
          <p>
            {reasoning ? '此模型不支持调整推理强度' : query ? '没有匹配的模型' : '暂时没有可用的模型'}
          </p>
        )}
      </div>
      {!reasoning && !!model?.efforts.length && (
        <button className="reasoning-link" onClick={showEffort} aria-haspopup="menu">
          <Zap size={16} />
          推理强度<span>{effort ? effortLabel(effort) : '跟随模型'}</span>
          <ChevronRight size={16} />
        </button>
      )}
    </div>
  )
}
