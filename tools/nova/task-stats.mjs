import { createHash } from 'node:crypto'
import { normalize } from 'node:path'

// Only send categories, timestamps and counts. Never return shell arguments, paths, patches or output.
const kinds = {
  fileChange: '修改文件',
  dynamicToolCall: '调用工具',
  mcpToolCall: '调用插件',
  collabAgentToolCall: '协作任务',
  webSearch: '联网搜索',
  imageView: '查看图片',
  imageGeneration: '生成图片',
}
function category(x) {
  if (x.type !== 'commandExecution') {
    if (x.type === 'mcpToolCall' || x.type === 'dynamicToolCall') {
      const tool = String(x.tool || '')
      if (x.appContext?.appName === 'Browser' || /browser|cua_repl/i.test(tool)) return '浏览网页'
      if (/web_run|web_search/i.test(tool)) return '联网搜索'
      if (/imagegen|generate_image/i.test(tool)) return '生成图片'
      if (/apply_patch|edit_file/i.test(tool)) return '修改文件'
    }
    return Object.hasOwn(kinds, x.type) ? kinds[x.type] : null
  }
  const action = x.commandActions?.[0]?.type
  if (action === 'read') return '读取文件'
  if (action === 'search') return '搜索代码'
  if (action === 'listFiles') return '浏览目录'
  const cmd = String(x.command || '').slice(0, 1200)
  if (
    /\b(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run\s+)?(?:test|check|lint)|\b(?:pytest|vitest|jest|tsc)\b|node\s+(?:--test|\S*test[-.])/.test(
      cmd,
    )
  )
    return '运行测试'
  if (/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:build|mobile:apk|mobile:sync)|\bgradlew\b/.test(cmd))
    return '构建应用'
  if (/\bgit\s+(?:status|diff|log|show)\b/.test(cmd)) return '检查版本'
  if (/\b(?:rg|grep|Select-String)\s/i.test(cmd)) return '搜索代码'
  if (/\b(?:Get-Content|cat|head|tail)\s/i.test(cmd)) return '读取文件'
  if (/\b(?:Get-ChildItem|ls)\s/i.test(cmd)) return '浏览目录'
  return '运行命令'
}

function fileKey(path) {
  const p = normalize(path)
  return createHash('sha256')
    .update(process.platform === 'win32' ? p.toLowerCase() : p)
    .digest('hex')
}
function delta(change) {
  const d = { key: fileKey(change.path), added: 0, removed: 0 }
  const diff = change.diff
  if (typeof diff !== 'string') {
    d.partial = true
    return d
  }
  if (change.kind?.type === 'add' || change.kind?.type === 'delete') {
    const lines = diff ? diff.split('\n').length - Number(diff.endsWith('\n')) : 0
    d[change.kind.type === 'add' ? 'added' : 'removed'] = lines
  } else {
    let hunk = false
    for (const line of diff.split('\n')) {
      if (line.startsWith('@@')) hunk = true
      else if (hunk && line.startsWith('+')) d.added++
      else if (hunk && line.startsWith('-')) d.removed++
    }
    if (!hunk && diff) d.partial = true
  }
  return d
}
function sample(entry) {
  const x = entry.item
  const label = category(x)
  const status =
    x.status === 'inProgress' && !entry.completedAtMs
      ? 'running'
      : x.status === 'failed' || x.status === 'declined' || x.success === false
        ? 'failed'
        : 'done'
  const changes = x.type === 'fileChange' && x.status === 'completed' ? (x.changes || []).map(delta) : []
  return { id: x.id, label, status, changes, at: entry.startedAtMs || x.startedAtMs || 0 }
}

export function taskSummary(rows, truncated = false) {
  const seen = new Set(),
    files = new Set(),
    recent = []
  let calls = 0,
    added = 0,
    removed = 0,
    partial = truncated
  for (const row of rows) {
    if (!row.label || seen.has(row.id)) continue
    seen.add(row.id)
    calls++
    if (recent.length < 6) recent.push({ label: row.label, status: row.status, at: row.at })
    for (const change of row.changes) {
      files.add(change.key)
      added += change.added
      removed += change.removed
      if (change.partial) partial = true
    }
  }
  return { calls, files: files.size, added, removed, partial, recent }
}

// Codex returns newest first. Reuse the older, settled suffix after an overlapping page.
export async function readActivity(rpc, threadId, turn, previous, valid) {
  const finished = turn.completedAt != null
  const cache = previous?.turnId === turn.id ? previous : null
  if (finished && cache?.finished) return cache
  const rows = []
  let cursor,
    latest,
    observed = 0,
    partial = false
  const seen = new Set()
  for (let page = 0; page < 10; page++) {
    if (!valid()) throw Error('会话已停止共享')
    const result = await rpc.call('thread/items/list', {
      threadId,
      turnId: turn.id,
      sortDirection: 'desc',
      limit: page === 0 && cache ? 24 : 100,
      cursor,
      deferImages: true,
      deferOutput: { commandExecution: true, mcpToolCall: true },
    })
    for (const entry of result.data) {
      const item = entry.item
      if (!item || seen.has(item.id)) continue
      seen.add(item.id)
      if (!latest) latest = { id: item.id, type: item.type, status: item.status }
      if (!page) observed = Math.max(observed, entry.startedAtMs || 0, entry.completedAtMs || 0)
      rows.push(sample(entry))
    }
    cursor = result.nextCursor
    if (!cursor) break
    const tail = rows.at(-1)
    if (cache?.rows && tail && !cache.summary.partial && !finished) {
      const index = cache.rows.findIndex((r) => r.id === tail.id)
      if (index >= 0 && !cache.rows.slice(index + 1).some((r) => r.status === 'running')) {
        rows.push(...cache.rows.slice(index + 1))
        break
      }
    }
    if (page === 9) partial = true
  }
  if (latest) latest.observed = observed / 1000
  const summary = taskSummary(rows, partial || rows.length > 1000)
  if (finished) for (const r of summary.recent) if (r.status === 'running') r.status = 'unknown'
  return { turnId: turn.id, finished, latest, summary, rows: finished ? undefined : rows.slice(0, 1000) }
}
