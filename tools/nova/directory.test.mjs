import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkBuddyControl } from './workbuddy.mjs'
import { workbuddyProjects } from './workbuddy-projects.mjs'
import { projectKey } from './projects.mjs'
import { AgentRegistry } from './agent-registry.mjs'

test('WorkBuddy directory only groups unambiguous visible tasks, and opens by sidebar key', async (t) => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'nova-directory-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const base = join(root, 'projects'),
    folder = join(base, 'meta'),
    cwd = join(root, 'demo')
  mkdirSync(folder, { recursive: true })
  mkdirSync(cwd)
  for (const aiTitle of ['unique', 'duplicate', 'duplicate', 'sidebar', 'not visible']) {
    const sessionId = randomUUID()
    writeFileSync(
      join(folder, sessionId + '.jsonl'),
      JSON.stringify({ type: 'ai-title', aiTitle, cwd, sessionId }) + '\n',
    )
  }
  const items = ['unique', 'duplicate', 'sidebar', 'sidebar', 'missing'].map((title, i) => ({
    title,
    key: 'private-' + i,
  }))
  const control = new WorkBuddyControl(
    async (request) => {
      if (request.action === 'directory') return { items }
      assert.deepEqual(request, { action: 'open', key: 'private-3' })
      return { ...items[3], messages: [] }
    },
    (rows) => workbuddyProjects(rows, base),
  )
  const list = () => control.handle({ action: 'catalog', directory: true }, () => true)
  const response = await list()
  assert.equal(response.items.length, 5)
  assert.equal(response.items[0].projectKey, projectKey(cwd))
  assert.equal(response.items[0].project, 'demo')
  assert.ok(
    response.items.slice(1).every((row) => !row.projectKey && row.project === 'WorkBuddy · 未分组'),
  )
  assert.doesNotMatch(JSON.stringify(response), /nova-directory-|private-|not visible/)
  const { ref } = response.items[3]
  assert.equal((await list()).items[3].ref, ref)
  assert.equal((await control.handle({ action: 'open', ref }, () => true)).ref, ref)
  control.reset()
  await assert.rejects(
    control.handle({ action: 'open', ref }, () => true),
    /变化/,
  )
})

test('opening during directory refresh waits and revalidates access', async () => {
  for (const revoke of [true, false]) {
    let end,
      allowed = true
    const adapter = {
      handle: async (b) =>
        b.action === 'catalog'
          ? new Promise((r) => {
              end = r
            })
          : { ref: b.ref },
    }
    const registry = new AgentRegistry(() => [], {}, [
      { id: 'cursor', name: 'Cursor', adapter, features: ['catalog', 'open'] },
    ])
    const run = (action) =>
      registry.handle(
        { op: 'agentSession', agent: 'cursor', action, directory: action === 'catalog', ref: 'current' },
        () => allowed,
        () => allowed,
      )
    const refresh = run('catalog')
    const opening = run('open')
    allowed = !revoke
    end({})
    await refresh
    if (revoke) await assert.rejects(opening, /失效/)
    else assert.equal((await opening).ref, 'current')
  }
})
