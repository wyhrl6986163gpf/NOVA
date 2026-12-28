import { lstat, open, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { directory } from './cursor-history.mjs'
import { projectKey } from './projects.mjs'

const root = join(homedir(), '.workbuddy', 'projects')
const sessionFile = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.jsonl$/i

// Titles only decorate already authorized sidebar entries. Never route a message
// using metadata, or return a transcript, local path or unlisted session.
export async function workbuddyProjects(rows, base = root) {
  const found = new Map()
  const titles = new Set(),
    ambiguous = new Set()
  for (const row of rows) {
    const title = row.title.trim()
    if (!title || titles.has(title)) ambiguous.add(title)
    titles.add(title)
  }
  if (!titles.size || !directory(base)) return found
  const files = []
  try {
    const folders = (await readdir(base, { withFileTypes: true })).filter((x) => x.isDirectory())
    if (folders.length > 500) return found
    for (const folder of folders) {
      const dir = join(base, folder.name)
      if (!directory(dir)) continue
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.isFile() && sessionFile.test(entry.name)) files.push(join(dir, entry.name))
        if (files.length > 512) return found
      }
    }
  } catch {
    return found
  }
  const buffer = Buffer.alloc(256 * 1024)
  for (const file of files) {
    let handle
    try {
      const meta = await lstat(file)
      if (!meta.isFile() || meta.nlink !== 1) continue
      handle = await open(file, 'r')
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n')
      for (const line of lines) {
        if (!line.includes('"ai-title"')) continue
        let record
        try {
          record = JSON.parse(line)
        } catch {
          continue
        }
        if (
          record.type !== 'ai-title' ||
          record.sessionId + '.jsonl' !== basename(file) ||
          typeof record.aiTitle !== 'string'
        )
          continue
        const title = record.aiTitle.trim()
        if (!titles.has(title) || ambiguous.has(title)) continue
        const cwd = directory(record.cwd)
        if (!cwd || found.has(title)) {
          ambiguous.add(title)
          found.delete(title)
          continue
        }
        found.set(title, {
          project: basename(cwd),
          projectKey: projectKey(cwd),
          updated: Math.floor(meta.mtimeMs),
        })
      }
    } catch {
    } finally {
      await handle?.close().catch(() => {})
    }
  }
  return found
}
