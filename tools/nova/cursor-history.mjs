import { DatabaseSync } from 'node:sqlite'
import { join, isAbsolute, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, realpathSync, statSync, readdirSync, readFileSync, lstatSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'

export function directory(path) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))
  )
    return
  try {
    if (process.platform === 'win32') path = path.replaceAll('/', '\\')
    const real = realpathSync.native(path)
    if (basename(real) && real.toLowerCase() === path.toLowerCase() && statSync(real).isDirectory())
      return real
  } catch {}
}
// A new Cursor installation may have opened folders but no chat history yet.
// Only local, canonical workspace entries from the authorized editor are eligible.
export function cursorProjects(root = process.env.APPDATA) {
  const paths = new Set()
  if (!root) return []
  const base = join(root, 'Cursor', 'User', 'workspaceStorage')
  if (!directory(base)) return []
  try {
    for (const entry of readdirSync(base, { withFileTypes: true }).slice(0, 300)) {
      if (!entry.isDirectory() || !/^[a-f0-9]{32}$/i.test(entry.name)) continue
      try {
        const file = join(base, entry.name, 'workspace.json')
        const meta = lstatSync(file)
        if (!meta.isFile() || meta.size > 16384) continue
        const { folder } = JSON.parse(readFileSync(file, 'utf8'))
        if (typeof folder !== 'string' || !folder.startsWith('file:///')) continue
        const uri = new URL(folder)
        if (uri.hostname || uri.search || uri.hash) continue
        const cwd = directory(fileURLToPath(uri))
        if (cwd) paths.add(cwd)
      } catch {}
    }
  } catch {}
  return [...paths]
}
export function history(file, id) {
  if (!file || !existsSync(file)) return []
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA query_only=ON;PRAGMA busy_timeout=350')
    const rows = db
      .prepare(
        'SELECT composerId,createdAt,lastUpdatedAt,value FROM composerHeaders WHERE isArchived=0 AND isSubagent=0 ' +
          (id ? ' AND composerId=?' : ' ORDER BY recency DESC LIMIT 1000'),
      )
      .all(...(id ? [id] : []))
    const result = []
    for (const r of rows) {
      try {
        const h = JSON.parse(r.value)
        if (
          !/^[a-f0-9-]{36}$/i.test(r.composerId) ||
          h.composerId !== r.composerId ||
          h.isDraft ||
          h.isArchived ||
          h.workspaceIdentifier?.uri?.scheme !== 'file'
        )
          continue
        const cwd = directory(h.workspaceIdentifier.uri.fsPath)
        if (!cwd) continue
        result.push({
          id: r.composerId,
          cwd,
          title: (h.name || h.subtitle || 'Cursor 对话').slice(0, 90),
          updated: Number(r.lastUpdatedAt || r.createdAt) || 0,
          project: basename(cwd),
        })
      } catch {}
    }
    if (!id) return result
    if (!result.length) throw Error('会话已不可用')
    // Read indexed message bubbles only. No secrets, tool output, private state or encrypted blobs.
    const q = db.prepare(
      "SELECT json_extract(value,'$.type') AS role,substr(json_extract(value,'$.text'),1,16000) AS text,json_extract(value,'$.createdAt') AS at FROM cursorDiskKV WHERE key GLOB ? AND length(value)<2097152 AND json_valid(value) AND json_extract(value,'$.type') IN (1,2) AND json_type(value,'$.text')='text' AND length(trim(json_extract(value,'$.text')))>0 AND json_extract(value,'$.toolFormerData') IS NULL ORDER BY at DESC LIMIT 80",
    )
    let remaining = 150000
    const messages = []
    for (const row of q.iterate('bubbleId:' + id + ':*')) {
      if (remaining <= 0) break
      const text = row.text.slice(0, remaining)
      remaining -= text.length
      messages.unshift({ role: row.role === 1 ? 'user' : 'ai', text })
    }
    return { ...result[0], messages }
  } finally {
    db.close()
  }
}
if (parentPort && workerData?.novaHistory) {
  try {
    parentPort.postMessage({
      result: history(
        join(process.env.APPDATA, 'Cursor', 'User', 'globalStorage', 'state.vscdb'),
        workerData.id,
      ),
    })
  } catch {
    parentPort.postMessage({ error: true })
  }
}
