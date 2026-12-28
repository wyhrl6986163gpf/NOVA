import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { once, EventEmitter } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { secret, exchange } from '../../src/nova/secure-link.mjs'
import { RemoteHost, digest } from './remote-host.mjs'
import { AgentRegistry } from './agent-registry.mjs'
import { Hub } from './hub.mjs'
import { relay } from './relay.mjs'

import { cursorProjects } from './cursor-history.mjs'
import { realpathSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
test('Cursor can start from a local editor folder without any prior session', () => {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'nova-cursor-workspaces-'))
  try {
    const project = join(root, '项目 A')
    mkdirSync(project)
    for (const [key, folder] of [
      ['a', pathToFileURL(project).href],
      ['b', 'file://other-host/share'],
      ['c', 'https://example.com'],
      ['d', 'invalid'],
    ]) {
      const dir = join(root, 'Cursor', 'User', 'workspaceStorage', key.repeat(32))
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'workspace.json'), JSON.stringify({ folder }))
    }
    assert.deepEqual(cursorProjects(root), [project])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
const empty = () => Object.assign(new Hub(null, [], process.cwd(), true), { installed: true })

for (const agent of ['cursor', 'workbuddy'])
  test('pair and use only ' + agent + ' without a Codex process, then revoke', async () => {
    const other = agent === 'cursor' ? 'workbuddy' : 'cursor'
    const key = secret()
    const server = relay(digest(key)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const ids = ['cursor', 'workbuddy']
    const registry = new AgentRegistry(
      () => [],
      {
        list: async () => ids.map((id) => ({ id, state: 'running' })),
      },
      ids.map((id) => ({
        id,
        name: id,
        features: ['catalog', 'send'],
        adapter: {
          reset() {},
          async handle(body, valid) {
            assert(valid())
            assert.equal(id, agent)
            return { id, action: body.action }
          },
        },
      })),
    )
    let saved
    const host = new RemoteHost(key, empty(), null, base, { registry, save: (s) => (saved = s) })
    assert.throws(() => host.setAgentAccess(true))
    host.renew()
    const run = host.run()
    try {
      for (let i = 0; i < 100 && !host.invitation; i++) await wait(20)
      const { device } = await exchange(host.invitation, { op: 'pair' }, base)
      const call = (body) => exchange(device, body, base)
      const state = () => call({ op: 'state', monitor: true, projects: true })
      const session = (id, action = 'catalog') => call({ op: 'agentSession', agent: id, action })
      const before = await state()
      assert.equal(before.online, true)
      assert.equal(before.codexReady, false)
      assert.equal(before.canAgents, false)
      assert.deepEqual(before.agents, [])
      assert.deepEqual(before.sessions, [])
      assert.ok((await call({ op: 'agentList' })).error)
      host.setAgentAccess(true)
      for (const id of ids) assert.ok((await session(id)).error)
      if (agent === 'cursor') host.setCursorAccess(true)
      else {
        const request = await call({ op: 'agentConnect', agent })
        host.finishWorkbuddyRequest(request.ticket, true)
      }
      assert.equal(saved.allProjects, false)
      assert.equal(saved.cursorAccess, agent === 'cursor')
      assert.equal(saved.workbuddyAccess, agent === 'workbuddy')
      const current = await state()
      assert.equal(current.canAgents, true)
      assert.equal(current.canCreate, false)
      assert.ok((await call({ op: 'drives' })).error)
      assert.ok((await call({ op: 'projects' })).error)
      assert.ok((await call({ op: 'cursor/enable/0.0' })).error)
      assert.ok((await session(other)).error)
      assert.deepEqual(
        (await call({ op: 'agentList' })).apps.filter((app) => app.enabled).map((app) => app.id),
        [agent],
      )
      assert.equal((await session(agent)).id, agent)
      const codex = new Hub(new EventEmitter(), [], process.cwd(), true)
      host.attachHub(codex)
      assert.equal((await state()).codexReady, true)
      host.attachHub(empty())
      assert.equal((await session(agent, 'send')).action, 'send')
      assert.equal(host.paired, true)
      const copy = new RemoteHost(key, empty(), null, base, { saved })
      assert.equal(copy.cursorAccess, agent === 'cursor')
      assert.equal(copy.workbuddyAccess, agent === 'workbuddy')
      copy.close()
      const ref = current.disconnectRefs[agent]
      const disconnect = { op: 'agentDisconnect', agent, ref }
      assert.ok((await call({ ...disconnect, agent: other })).error)
      assert.equal((await call(disconnect)).disconnected, agent)
      assert.ok((await session(agent)).error)
      if (agent === 'cursor') host.setCursorAccess(true)
      else host.setWorkbuddyAccess(true)
      assert.ok((await call(disconnect)).error)
      assert.equal((await session(agent)).id, agent)
      assert.equal((await call({ ...disconnect, ref: host.disconnectRefs[agent] })).disconnected, agent)
      assert.ok((await session(agent)).error)
      host.setScope(true)
      host.revoke()
      assert.equal(saved.allProjects, false)
      assert.deepEqual(saved.ids, [])
      assert.equal(saved.device, null)
      assert.equal(saved.agentAccess, false)
    } finally {
      host.close()
      server.close()
      server.closeAllConnections()
      await run
    }
  })
test('a saved Codex scope must not block agents if Codex is absent; migrate only previously valid grants', async () => {
  const key = secret(),
    device = { nova: 2, access: secret(), key: secret() }
  const server = relay(digest(key)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const saved = { device, allProjects: true, agentAccess: true, workbuddyAccess: true, ids: [] }
  const host = new RemoteHost(key, empty(), null, base, { saved })
  const run = host.run()
  try {
    for (let i = 0; i < 100 && !host.connected; i++) await wait(20)
    const result = await exchange(device, { op: 'state', monitor: true }, base)
    assert.equal(result.online, true)
    assert.equal(result.canCreate, false)
    assert.equal(result.cursorAccess, true)
    assert.equal(result.workbuddyAccess, true)
    const drop = await exchange(
      device,
      { op: 'agentDisconnect', agent: 'codex', ref: result.disconnectRefs.codex },
      base,
    )
    assert.equal(drop.disconnected, 'codex')
    assert.equal(host.codexAccess, false)
    assert.equal(host.cursorAccess, true)
    assert.equal(host.workbuddyAccess, true)
    host.setCursorAccess(false)
    assert.equal(host.workbuddyAccess, true)
    host.setAgentAccess(false)
    assert.equal(host.workbuddyAccess, false)
    const invalid = new RemoteHost(key, empty(), null, base, { saved: { ...saved, allProjects: false } })
    assert.equal(invalid.agentAccess, false)
    invalid.close()
  } finally {
    host.close()
    server.close()
    server.closeAllConnections()
    await run
  }
})

test('disconnect clears every saved Codex grant, including legacy selections, without unpairing', async () => {
  for (const allProjects of [true, false]) {
    const device = { nova: 2, access: secret(), key: secret() }
    const saved = { device, allProjects, ids: ['earlier'], agentAccess: false }
    let after
    const host = new RemoteHost(secret(), empty(), null, undefined, {
      saved,
      save: (data) => (after = data),
    })
    const grant = host.disconnectRefs.codex
    assert.equal(host.allProjects, allProjects)
    assert.throws(() => host.disconnectAgent('codex', undefined))
    assert.throws(() => host.disconnectAgent('toString', grant))
    host.disconnectAgent('codex', grant)
    assert.deepEqual(after.ids, [])
    assert.equal(after.allProjects, false)
    assert.equal(after.device, device)
    assert.equal(host.paired, true)
    host.setScope(true)
    assert.throws(() => host.disconnectAgent('codex', grant))
    assert.equal(host.allProjects, true)
    host.close()
  }
})
