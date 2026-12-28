import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { Hub } from './hub.mjs'
import { projectKey } from './projects.mjs'
import { CursorControl, sharedFolder } from './cursor-control.mjs'
import { AgentRegistry } from './agent-registry.mjs'
import { RemoteHost, digest } from './remote-host.mjs'
import { relay } from './relay.mjs'
import { secret, exchange } from '../../src/nova/secure-link.mjs'

const model = (currentValue) => ({
  type: 'select',
  id: 'model',
  currentValue,
  options: [
    {
      group: 'models',
      options: [
        { value: 'a', name: 'A' },
        { value: 'b', name: 'B' },
      ],
    },
  ],
})
test('DSH uses resume, changes advertised choices only and keeps model state per session', async () => {
  const calls = []
  const cwd = process.cwd()
  const rpc = {
    initialize: async () => {},
    close() {},
    call: async (method, body) => {
      calls.push(method)
      if (method === 'session/list') return { sessions: [{ sessionId: 'one', cwd }] }
      if (method === 'session/resume')
        return {
          configOptions: [
            model('a'),
            { ...model('b'), id: 'reasoning_effort' },
            { ...model('a'), id: 'permissions' },
          ],
        }
      if (method === 'session/set_config_option') return { configOptions: [model(body.value)] }
      throw Error(method)
    },
  }
  const adapter = new CursorControl(
    () => [],
    async () => [],
    () => rpc,
    true,
  )
  const go = (b) => adapter.handle({ op: 'agentSession', agent: 'dsh', ...b }, () => true)
  try {
    const { items } = await go({ action: 'catalog', directory: true })
    const { ref } = items[0]
    const opened = await go({ action: 'open', ref })
    assert.match(opened.notice, /不会回放/)
    assert.deepEqual(
      opened.controls.map((o) => o.key),
      ['model', 'effort'],
    )
    assert.equal(calls.at(-1), 'session/resume')
    const b = { ref, action: 'configure', key: 'model', before: 'a', value: 'b' }
    await assert.rejects(go({ ...b, value: 'forged' }))
    assert.equal((await go(b)).controls[0].current, 'b')
    await assert.rejects(go(b))
    assert.equal(calls.filter((x) => x === 'session/set_config_option').length, 1)
  } finally {
    adapter.reset()
  }
})
for (const agent of ['dsh', 'claude'])
  test('grant, share folder and revoke ' + agent + ' without Codex', async () => {
    const key = secret()
    const server = relay(digest(key)).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const cwd = process.cwd()
    const registry = new AgentRegistry(() => [], {}, [
      {
        id: agent,
        name: agent,
        features: ['new'],
        adapter: {
          reset() {},
          projectPaths: () => [cwd],
          async handle(b) {
            return { ok: b[sharedFolder] === cwd }
          },
        },
      },
    ])
    const hub = Object.assign(new Hub(null, [], cwd, true), { installed: true })
    let saved
    const host = new RemoteHost(key, hub, null, base, { registry, save: (x) => (saved = x) })
    host.renew()
    const job = host.run()
    try {
      for (let i = 0; i < 100 && !host.invitation; i++) await wait(20)
      const { device } = await exchange(host.invitation, { op: 'pair' }, base)
      const call = (body) => exchange(device, body, base)
      host.setAgentAccess(true)
      const newChat = { op: 'agentSession', agent, action: 'new', projectKey: projectKey(cwd) }
      assert.ok((await call(newChat)).error)
      if (agent === 'dsh') host.setDshAccess(true)
      else host.setClaudeAccess(true)
      assert.equal(saved[agent + 'Access'], true)
      const state = await call({ op: 'state' })
      assert.equal(state.sharedWorkspaces, true)
      assert.equal((await call({ op: 'agentProjects' })).projects[0].projectKey, newChat.projectKey)
      assert.ok((await call({ ...newChat, projectKey: 'fake', path: cwd })).error)
      assert.ok((await call(newChat)).ok)
      assert.equal(
        (await call({ op: 'agentDisconnect', agent, ref: state.disconnectRefs[agent] })).disconnected,
        agent,
      )
      assert.equal(saved[agent + 'Access'], false)
      assert.ok((await call(newChat)).error)
    } finally {
      host.close()
      server.close()
      server.closeAllConnections()
      await job
    }
  })
