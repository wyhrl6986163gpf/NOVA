import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { exchange, secret } from '../../src/nova/secure-link.mjs'
import { classify } from './monitor.mjs'
import { readActivity } from './task-stats.mjs'
import { relay } from './relay.mjs'
import { digest, RemoteHost } from './remote-host.mjs'
import { supervise } from './supervisor.mjs'

test('remote launcher recovers from crashes, respects normal stop and limits rapid retries', async () => {
  const exits = [1, 1, 0]
  const waits = []
  const wait = async (ms) => waits.push(ms)
  const log = () => {}
  await supervise(async () => exits.shift(), wait, log)
  assert.deepEqual(waits, [2000, 5000])
  waits.length = 0
  await supervise(async () => 1, wait, log)
  assert.deepEqual(waits, [2000, 5000, 15000, 30000, 60000])
  waits.length = 0
  await supervise(async () => 0, wait, log)
  assert.deepEqual(waits, [])
})

test('encrypted remote link restricts the owner, rejects stale invitations and supports revocation', async () => {
  const hostKey = secret()
  const server = relay(digest(hostKey)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const session = { id: 'one', desktop: true }
  let calls = 0
  const hub = {
    sessions: new Map([['one', session]]),
    desktopThreads: {
      async attachment(id, key, offset) {
        assert.deepEqual([id, key, offset], ['one', 'image', 0])
        return { offset, size: 8, base64: 'iVBORw0KGgo=' }
      },
    },
    action: async (b) => {
      if (b.op === 'send') {
        calls++
        return { id: b.id }
      }
      return { sessions: [session, { id: 'other' }], approvals: [{ command: 'hidden' }] }
    },
  }
  const host = new RemoteHost(hostKey, hub, 'one', base)
  host.renew()
  const runner = host.run()
  try {
    for (let i = 0; i < 50 && !host.invitation; i++) await wait(15)
    const invite = host.invitation
    assert.ok(invite)
    await assert.rejects(exchange({ ...invite, access: secret() }, { op: 'pair' }, base))
    await assert.rejects(exchange({ ...invite, key: secret() }, { op: 'pair' }, base))
    const { device } = await exchange(invite, { op: 'pair' }, base)
    await wait(80)
    await assert.rejects(exchange(invite, { op: 'pair' }, base))
    assert.equal(host.lastPhoneRequest, 0)
    const state = await exchange(device, { op: 'state' }, base)
    assert.ok(host.lastPhoneRequest > 0)
    const file = { op: 'attachment', id: 'one', key: 'image', offset: 0 }
    const part = await exchange(device, file, base)
    assert.equal(Buffer.from(part.base64, 'base64').toString('hex'), '89504e470d0a1a0a')
    assert.ok((await exchange(device, { ...file, id: 'other' }, base)).error)
    assert.deepEqual(state.sessions, [session])
    assert.deepEqual(state.approvals, [])
    for (const op of ['approve', 'desktopList', 'shareDesktop', 'send', 'stop', 'pair']) {
      assert.ok((await exchange(device, { op, id: 'other' }, base)).error)
    }
    assert.equal(calls, 0)
    assert.equal((await exchange(device, { op: 'send', id: 'one', agent: 'codex' }, base)).id, 'one')
    assert.equal(calls, 1)
    await exchange(device, { op: 'revoke' }, base)
    assert.equal(host.lastPhoneRequest, 0)
    await wait(80)
    await assert.rejects(exchange(device, { op: 'state' }, base))
  } finally {
    host.close()
    server.close()
    server.closeAllConnections()
    await runner
  }
})
test('binding survives restart, multiple threads are opt-in and revocation survives restart', async () => {
  const key = secret()
  const server = relay(digest(key)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const sessions = new Map(['a', 'b', 'c'].map((id) => [id, { id, desktop: true }]))
  const sends = []
  const hub = {
    sessions,
    version: 0,
    action: async (b) => {
      if (b.op === 'send') {
        sends.push(b.id)
        return { id: b.id }
      }
      return { sessions: Array.from(sessions.values()) }
    },
  }
  let saved = { ids: ['a'] },
    host,
    runner
  const start = async () => {
    host = new RemoteHost(key, hub, null, base, {
      saved,
      save: (data) => {
        saved = structuredClone(data)
      },
    })
    if (!host.paired) host.renew()
    runner = host.run()
    for (let i = 0; i < 150 && !host.connected; i++) await wait(25)
  }
  try {
    await start()
    const { device } = await exchange(host.invitation, { op: 'pair' }, base)
    const call = (body) => exchange(device, body, base)
    host.setShared('b', true)
    host.close()
    await runner
    await start()
    assert.ok(host.paired)
    assert.throws(() => host.renew())
    const list = async () => (await call({ op: 'state' })).sessions.map((s) => s.id)
    assert.deepEqual(await list(), ['a', 'b'])
    await call({ op: 'send', id: 'b', agent: 'codex' })
    host.setShared('b', false)
    assert.ok((await call({ op: 'send', id: 'b', agent: 'codex' })).error)
    assert.ok((await call({ op: 'send', id: 'c', agent: 'codex' })).error)
    host.setShared('a', false)
    assert.deepEqual(await list(), [])
    assert.deepEqual(sends, ['b'])
    await call({ op: 'revoke' })
    host.close()
    await runner
    await start()
    assert.equal(host.paired, false)
    await assert.rejects(list())
  } finally {
    host?.close()
    server.close()
    server.closeAllConnections()
    await runner
  }
})
test('only local scope setting expands access, switching back drops unlisted conversations', async () => {
  const key = secret()
  const server = relay(digest(key)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const sessions = new Map()
  const hub = {
    version: 0,
    sessions,
    desktopThreads: {
      clear() {
        sessions.clear()
      },
      async catalog() {
        for (const id of ['a', 'b']) sessions.set(id, { id, desktop: true, project: id })
      },
      includes: (id) => sessions.has(id),
    },
    action: async (b) => (b.op === 'send' ? { id: b.id } : { sessions: [...sessions.values()] }),
  }
  let saved
  const host = new RemoteHost(key, hub, null, base, { saved: { ids: ['a'] }, save: (x) => (saved = x) })
  host.setScope(true)
  assert.ok(saved.allProjects)
  host.renew()
  const run = host.run()
  try {
    for (let i = 0; i < 80 && !host.invitation; i++) await wait(15)
    const { device } = await exchange(host.invitation, { op: 'pair' }, base)
    const call = (body) => exchange(device, body, base)
    const state = await call({ op: 'state', projects: true })
    assert.ok(state.allProjects)
    assert.equal(state.agentManager, true)
    assert.equal(state.canAgents, false)
    assert.ok((await call({ op: 'agentList' })).error)
    assert.ok((await call({ op: 'agents/enable' })).error)
    hub.writable = true
    host.setAgentAccess(true)
    assert.ok((await call({ op: 'setup/install/cursor' })).error)
    assert.ok((await call({ op: 'setup/authorize/workbuddy/0.0' })).error)
    assert.equal(saved.agentAccess, true)
    assert.equal(saved.workbuddyAccess, false)
    assert.ok((await call({ op: 'agentSession', agent: 'workbuddy', action: 'catalog' })).error)
    const connect = { op: 'agentConnect', agent: 'workbuddy' }
    const connectionState = { op: 'agentConnectState', agent: 'workbuddy' }
    assert.ok((await call(connect)).error)
    hub.installed = true
    assert.ok((await call({ ...connect, agent: 'cursor' })).error)
    const first = await call(connect)
    assert.equal(first.status, 'pending')
    assert.equal(first.ticket, host.workbuddyRequest)
    assert.equal((await call(connect)).ticket, first.ticket)
    assert.equal(saved.workbuddyAccess, false)
    assert.throws(() => host.finishWorkbuddyRequest('wrong', true))
    assert.equal((await call({ ...connectionState, ticket: first.ticket })).status, 'pending')
    host.finishWorkbuddyRequest(first.ticket, false)
    assert.equal((await call({ ...connectionState, ticket: first.ticket })).status, 'ended')
    assert.throws(() => host.finishWorkbuddyRequest(first.ticket, true))
    assert.ok((await call(connect)).error)
    host.setAgentAccess(false)
    assert.ok((await call(connect)).error)
    host.setAgentAccess(true)
    const stale = await call(connect)
    host.setAgentAccess(false)
    host.setAgentAccess(true)
    assert.throws(() => host.finishWorkbuddyRequest(stale.ticket, true))
    const pending = await call(connect)
    assert.ok((await call({ op: 'workbuddy/accept/' + pending.ticket })).error)
    assert.equal(host.workbuddyAccess, false)
    host.finishWorkbuddyRequest(pending.ticket, true)
    assert.equal((await call({ ...connectionState, ticket: pending.ticket })).status, 'connected')
    assert.throws(() => host.finishWorkbuddyRequest(pending.ticket, true))
    assert.equal(saved.workbuddyAccess, true)
    assert.equal((await call({ op: 'state', projects: true })).workbuddyAccess, true)
    assert.ok((await call({ op: 'agentSession', agent: 'workbuddy', action: 'decide' })).error)
    assert.equal((await call({ op: 'state', projects: true })).canAgents, true)
    assert.match((await call({ op: 'agentLaunch', agent: 'cmd.exe' })).error, /无权/)
    assert.match((await call({ op: 'cursorNew', projectRef: 'fake', cwd: process.cwd() })).error, /授权/)
    host.setAgentAccess(false)
    assert.equal(saved.workbuddyAccess, false)
    assert.throws(() => host.setWorkbuddyAccess(true))
    assert.ok((await call({ op: 'cursorState' })).error)
    host.setAgentAccess(true)
    host.setCursorAccess(true)
    assert.equal(state.sessions.length, 2)
    assert.equal((await call({ op: 'send', id: 'b', agent: 'codex' })).id, 'b')
    assert.ok((await call({ op: 'send', id: 'unknown', agent: 'codex' })).error)
    host.setScope(false)
    assert.equal(saved.allProjects, false)
    assert.equal(saved.agentAccess, true)
    assert.equal(saved.cursorAccess, true)
    host.setAgentAccess(false)
    assert.equal(saved.cursorAccess, false)
    assert.ok((await call({ op: 'cursorCatalog' })).error)
    assert.ok((await call({ op: 'scope/all' })).error)
    assert.deepEqual((await call({ op: 'state', projects: true })).sessions, [])
    assert.ok((await call({ op: 'send', id: 'b', agent: 'codex' })).error)
  } finally {
    host.close()
    server.close()
    server.closeAllConnections()
    await run
  }
})
test('turn monitoring requires terminal evidence, recognizes tool use and explicit approval flags', () => {
  const turn = { status: 'interrupted', completedAt: null }
  assert.equal(classify(turn, null, null, 100, 90), 'thinking')
  assert.equal(
    classify(turn, null, { type: 'commandExecution', status: 'inProgress' }, 100, 85),
    'executing',
  )
  assert.equal(classify(turn, null, null, 500, 85), 'uncertain')
  assert.equal(
    classify(turn, { type: 'active', activeFlags: ['waitingOnApproval'] }, null, 100, 90),
    'attention',
  )
  assert.equal(classify({ ...turn, completedAt: 99 }, null, null, 100, 90), 'interrupted')
  assert.equal(classify({ status: 'failed', completedAt: 99 }, null, null, 100, 90), 'failed')
  assert.equal(classify({ status: 'completed', completedAt: 99 }, null, null, 100, 90), 'done')
})

test('tool counts and successful edits stay within a turn, including overlapping pages', async () => {
  const turn = { id: 'one' }
  const patch = (id, path, type, diff, status = 'completed') => ({
    item: { id, type: 'fileChange', status, changes: [{ path, kind: { type }, diff }] },
  })
  const first = patch('a', 'private.txt', 'add', 'private\nother\n')
  const edit = patch(
    'b',
    'private.txt',
    'update',
    '--- private\n+++ private\n@@ -1 +1 @@\n-old\n+new\n+more\n',
  )
  const last = patch('c', 'second.txt', 'delete', 'a\nb')
  const failed = patch('d', 'ignore', 'add', 'bad', 'failed')
  const command = {
    item: {
      id: 'cmd',
      type: 'commandExecution',
      command: 'npm run test --private',
      status: 'inProgress',
      aggregatedOutput: 'private',
    },
    startedAtMs: 42,
  }
  const pages = [
    [command, failed, last],
    [last, edit, first],
  ]
  const rpc = {
    call: async (method, p) => {
      assert.equal(method, 'thread/items/list')
      assert.equal(p.threadId, 'shared')
      assert.equal(p.deferOutput.commandExecution, true)
      if (p.turnId !== 'one') return { data: [] }
      return { data: pages[p.cursor || 0], nextCursor: p.cursor ? null : 1 }
    },
  }
  const scan = (prev) => readActivity(rpc, 'shared', turn, prev, () => true)
  const a = await scan()
  assert.deepEqual(a.summary.recent[0], { label: '运行测试', status: 'running', at: 42 })
  assert.equal(a.summary.calls, 5)
  assert.equal(a.summary.files, 2)
  assert.equal(a.summary.added, 4)
  assert.equal(a.summary.removed, 3)
  assert.doesNotMatch(JSON.stringify(a), /private|other|second\.txt/)
  command.item.status = 'completed'
  pages[0].unshift({
    item: { type: 'mcpToolCall', id: 'mcp', status: 'completed', arguments: 'private' },
  })
  const b = await scan(a)
  assert.equal(b.summary.calls, 6)
  assert.equal(b.summary.added, 4)
  assert.equal(b.summary.recent[1].status, 'done')
  assert.doesNotMatch(JSON.stringify(b.summary), /private|mcpToolCall/)
  const reset = await readActivity(rpc, 'shared', { id: 'two' }, b, () => true)
  assert.equal(reset.summary.calls, 0)
  assert.equal(reset.summary.files, 0)
  await assert.rejects(readActivity(rpc, 'shared', turn, b, () => false))
})
test('monitor exposes only the latest turn metrics and freezes time at completion', async () => {
  const { Monitor } = await import('./monitor.mjs')
  const turn = { id: 'one', startedAt: 10, completedAt: 22, durationMs: 12100, status: 'completed' }
  const s = { desktop: true, id: 'chat', activity: '已完成' }
  const hub = {
    version: 0,
    sessions: new Map([['chat', s]]),
    desktopThreads: { catalog: async () => {} },
    rpc: {
      call: async (method) =>
        method === 'thread/turns/list'
          ? { data: [turn] }
          : {
              data: [
                {
                  item: {
                    id: 'cmd',
                    type: 'commandExecution',
                    command: 'Get-Content private',
                    aggregatedOutput: 'secret',
                    status: 'completed',
                  },
                },
                {
                  item: {
                    id: 'edit',
                    type: 'fileChange',
                    changes: [
                      {
                        path: 'private',
                        kind: { type: 'update' },
                        diff: '@@ -1 +1 @@\n-secret\n+other',
                      },
                    ],
                    status: 'completed',
                  },
                },
              ],
            },
    },
  }
  await new Monitor(hub).refresh(true, () => true)
  assert.equal(s.stats.calls, 2)
  assert.equal(s.stats.recent[0].label, '读取文件')
  assert.equal(s.stats.files, 1)
  assert.equal(s.endedAt, 22)
  assert.equal(s.durationMs, 12100)
  assert.doesNotMatch(JSON.stringify(s), /private|secret|Get-Content/)
})
test('encrypted background watch does not block chat, skips history and delivers a completion only once', async () => {
  const key = secret()
  const server = relay(digest(key)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const session = { id: 'chat', desktop: true, title: 'private', messages: [{ text: 'secret message' }] }
  let turn = { id: 'turn', status: 'interrupted', startedAt: Date.now() / 1000, completedAt: null }
  const hub = {
    sessions: new Map([['chat', session]]),
    version: 0,
    desktopThreads: { list: async () => [session] },
    rpc: { call: async (m) => (m === 'thread/turns/list' ? { data: [turn] } : { data: [] }) },
    action: async (b) => (b.op === 'send' ? { id: b.id } : { sessions: [session] }),
  }
  const host = new RemoteHost(key, hub, 'chat', base)
  host.renew()
  const runner = host.run()
  try {
    for (let i = 0; i < 100 && !host.invitation; i++) await wait(15)
    const { device } = await exchange(host.invitation, { op: 'pair' }, base)
    const call = (b) => exchange(device, b, base)
    const start = await call({ op: 'watch', cursor: '' })
    assert.deepEqual(start.events, [])
    const watch = call({ op: 'watch', cursor: start.cursor })
    await wait(90)
    assert.equal((await call({ op: 'send', id: 'chat', agent: 'codex' })).id, 'chat')
    const state = await call({ op: 'state', monitor: true })
    assert.equal(state.sessions[0].running, true)
    turn = { ...turn, status: 'completed', completedAt: Math.floor(Date.now() / 1000) }
    const result = await watch
    assert.deepEqual(result.events, [{ id: 'chat', phase: 'done' }])
    assert.ok(!JSON.stringify(result).includes('private'))
    assert.notEqual(result.cursor, start.cursor)
    const pending = call({ op: 'watch', cursor: result.cursor })
    for (let i = 0; i < 50 && !host.alerts.subscribed; i++) await wait(15)
    await wait(90)
    assert.throws(() => host.testNotification('not-shared'))
    host.testNotification('chat')
    const test = await pending
    assert.deepEqual(test.events, [{ id: 'chat', phase: 'done' }])
    assert.equal(host.alerts.test, 'pending')
    assert.throws(() => host.testNotification('chat'))
    turn = { ...turn, id: 'new-turn', status: 'failed', error: { message: 'test' } }
    const receipt = call({ op: 'watch', cursor: test.cursor })
    await wait(180)
    assert.equal(host.alerts.test, 'acknowledged')
    await receipt
    assert.deepEqual((await call({ op: 'watch', cursor: '' })).events, [])
    assert.equal(session.running, false)
  } finally {
    host.close()
    server.close()
    server.closeAllConnections()
    await runner
  }
})

test('mobile management validates scope, confirmation, activity and native Codex sections', async (t) => {
  const { Hub } = await import('./hub.mjs')
  const { EventEmitter } = await import('node:events')
  const rpc = new EventEmitter()
  const thread = { id: 'chat', source: 'vscode', cwd: process.cwd(), name: '原名' }
  let queued = false,
    running = false,
    visible = true,
    writes = 0,
    revoke = false
  const hub = new Hub(rpc, [], thread.cwd, true)
  rpc.call = async (method, params) => {
    if (method === 'thread/list') return { data: visible ? [thread] : [] }
    assert.equal(params.threadId, thread.id)
    if (method === 'thread/queue/list') {
      if (revoke) host.setScope(false)
      return { data: queued ? [{}] : [] }
    }
    if (method === 'thread/turns/list')
      return { data: [running ? { status: 'interrupted' } : { status: 'completed', completedAt: 1 }] }
    writes++
    if (method === 'thread/name/set') thread.name = params.name
    else if (method === 'thread/section/move') {
      assert.ok(params.sectionId === '01984de2-8f74-7c91-a3b2-5c5e937cf318' || params.sectionId === null)
      thread.section = params.sectionId ? { id: params.sectionId } : null
    } else if (method === 'thread/archive') visible = false
    else throw Error(method)
    return {}
  }
  const key = secret(),
    device = { key: secret(), access: secret() }
  const server = relay(digest(key)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const host = new RemoteHost(key, hub, null, base, { saved: { device, allProjects: true } })
  const runner = host.run()
  t.after(async () => {
    host.close()
    server.close()
    server.closeAllConnections()
    await runner
  })
  for (let i = 0; i < 100 && !host.connected; i++) await wait(15)
  const state = () => exchange(device, { op: 'state', version: -1, projects: true }, base)
  const manage = (action, extra = {}) =>
    exchange(device, { op: 'manageThread', action, id: thread.id, ...extra }, base)
  assert.ok((await state()).canManage)
  assert.ok((await manage('pin', { id: 'other' })).error)
  assert.ok((await manage('delete')).error)
  assert.ok((await manage('rename', { name: '   ' })).error)
  assert.ok((await manage('archive')).error)
  hub.writable = false
  assert.ok((await manage('pin')).error)
  hub.writable = true
  visible = false
  assert.ok((await manage('pin')).error)
  visible = true
  const archive = () => manage('archive', { confirmed: true })
  queued = true
  assert.ok((await archive()).error)
  queued = false
  running = true
  assert.ok((await archive()).error)
  running = false
  thread.section = { id: 'custom' }
  assert.ok((await manage('pin')).error)
  assert.ok((await manage('unpin')).error)
  assert.equal(writes, 0)
  await manage('pin', { confirmed: true })
  assert.ok((await state()).sessions[0].pinnedAt)
  await manage('unpin')
  assert.ok(!(await state()).sessions[0].pinnedAt)
  await manage('rename', { name: ' 新标题 ' })
  assert.equal((await state()).sessions[0].title, '新标题')
  revoke = true
  assert.ok((await archive()).error)
  assert.ok((await manage('pin')).error)
  assert.equal(writes, 3)
  host.setScope(true)
  revoke = false
  await state()
  assert.equal((await archive()).id, thread.id)
  assert.equal((await state()).sessions.length, 0)
  assert.equal(writes, 4)
})

test('mobile project, new chat, authenticated multi-part upload and exact queue target', async (t) => {
  const { Hub } = await import('./hub.mjs')
  const { EventEmitter } = await import('node:events')
  const { randomUUID } = await import('node:crypto')
  const { join } = await import('node:path')
  const { mkdtemp, realpath, rm, readFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { transcript } = await import('./attachments.mjs')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nova-mobile-test-')))
  const prev = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = root
  t.after(async () => {
    if (prev) process.env.LOCALAPPDATA = prev
    else delete process.env.LOCALAPPDATA
    await rm(root, { recursive: true, force: true })
  })
  const id = randomUUID(),
    hostKey = secret(),
    device = { key: secret(), access: secret() }
  const projects = [{ id: 'project', name: 'Test', roots: [{ path: root }] }]
  const threads = [{ id, source: 'vscode', cwd: root, model: 'test' }]
  const rpc = new EventEmitter()
  const queued = [],
    started = []
  rpc.call = async (method, p) => {
    if (method === 'thread/list') return { data: threads }
    if (method === 'project/list') return { data: projects }
    if (method === 'project/create') {
      const project = { ...p, id: 'created' }
      projects.push(project)
      return { project }
    }
    if (method === 'thread/start') {
      const thread = { ...p, id: randomUUID(), source: 'appServer' }
      threads.push(thread)
      return { thread }
    }
    if (method === 'turn/start') {
      started.push(p)
      return {}
    }
    if (method === 'thread/queue/add') {
      queued.push(p)
      return { queuedSubmission: { id: 'q' } }
    }
    throw Error(method)
  }
  const hub = new Hub(rpc, [{ id: 'test', efforts: [] }], root, true)
  await hub.desktopThreads.catalog(true)
  const server = relay(digest(hostKey)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const host = new RemoteHost(hostKey, hub, null, base, { saved: { device, allProjects: true } })
  const runner = host.run()
  t.after(async () => {
    host.close()
    server.close()
    server.closeAllConnections()
    await runner
  })
  for (let i = 0; i < 100 && !host.connected; i++) await wait(15)
  const call = (body) => exchange(device, body, base)
  assert.ok((await call({ op: 'drives' })).error)
  host.setProjectAccess(true, host.folderConsent)
  const {
    projects: [{ ref }],
  } = await call({ op: 'projects' })
  assert.ok((await call({ op: 'folders', ref: root })).error)
  const make = (name) => call({ op: 'createProject', name, folder: true, ref, requestId: randomUUID() })
  assert.ok((await make('../oops')).error)
  const created = await make('示例')
  assert.equal(created.path, join(root, '示例'))
  const create = {
    op: 'newChat',
    ref: created.ref,
    requestId: randomUUID(),
    text: 'demo',
    model: 'test',
    cwd: 'bad',
  }
  const first = await call(create)
  assert.ok(first.id)
  assert.equal(first.id, (await call(create)).id)
  assert.equal(threads.at(-1).cwd, created.path)
  assert.equal(started.length, 1)
  const groups = await call({ op: 'state', projects: true })
  const selected = groups.sessions.find((s) => s.id === first.id)
  assert.equal(selected.projectKey, created.projectKey)
  const direct = {
    ...create,
    ref: undefined,
    projectKey: selected.projectKey,
    requestId: randomUUID(),
    cwd: root,
  }
  const directResult = await call(direct)
  assert.ok(directResult.id)
  assert.equal(threads.at(-1).cwd, created.path)
  assert.equal(threads.at(-1).projectId, 'created')
  assert.equal((await call(direct)).id, directResult.id)
  assert.ok((await call({ ...direct, projectKey: root, requestId: randomUUID() })).error)
  assert.equal(started.length, 2)
  const requestId = randomUUID()
  const upload = {
    op: 'upload',
    id,
    requestId,
    index: 0,
    offset: 0,
    name: 'test.png',
    size: 8,
    base64: 'iVBORw0KGgo=',
  }
  assert.ok((await call({ ...upload, id: 'unauthorized' })).error)
  assert.ok((await call({ ...upload, name: '../a.png' })).error)
  assert.ok((await call({ ...upload, name: 'tool.exe' })).error)
  assert.ok((await call({ ...upload, size: 250000000 })).error)
  assert.deepEqual(await call(upload), { next: 8 })
  const doc = {
    ...upload,
    index: 1,
    name: 'report.txt',
    size: 50000,
    base64: Buffer.alloc(49152, 66).toString('base64'),
  }
  assert.deepEqual(await call(doc), { next: 49152 })
  assert.deepEqual(await call(doc), { next: 49152 })
  assert.deepEqual(
    await call({ ...doc, offset: 49152, base64: Buffer.alloc(848, 67).toString('base64') }),
    { next: 50000 },
  )
  const send = { op: 'send', agent: 'codex', id, requestId, count: 2, text: '查看' }
  assert.ok((await call({ ...send, id: first.id })).error)
  assert.equal((await call(send)).queued, true)
  assert.equal((await call(send)).queued, true)
  assert.equal(queued.length, 1)
  assert.equal(queued[0].threadId, id)
  assert.equal(queued[0].input[1].type, 'localImage')
  const { entries, messages } = transcript([{ type: 'userMessage', content: queued[0].input }], root, id)
  assert.equal(messages[0].text, '查看')
  assert.equal(entries.size, 2)
  assert.equal(
    (await readFile([...entries.values()].find((f) => f.name.endsWith('.txt')).file)).length,
    50000,
  )
  host.setScope(false)
  assert.match((await call({ op: 'drives' })).error, /项目管理/)
  assert.ok((await call({ ...direct, requestId: randomUUID() })).error)
  assert.ok((await call({ op: 'folders', ref })).error)
  assert.ok((await call(create)).error)
  assert.ok((await call(upload)).error)
})

test('project picker browses issued drives and registers only the chosen real folder', async (t) => {
  const { Projects } = await import('./projects.mjs')
  const { randomUUID } = await import('node:crypto')
  const { mkdtemp, realpath, rm, mkdir, writeFile, symlink } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nova-drives-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  const drive = join(root, 'data')
  const other = join(root, 'other')
  await mkdir(drive)
  await mkdir(other)
  await writeFile(join(drive, 'not-a-folder.txt'), 'sample')
  await symlink(other, join(drive, 'link'), process.platform === 'win32' ? 'junction' : 'dir')
  await Promise.all(Array.from({ length: 153 }, (_, i) => mkdir(join(drive, 'folder' + i))))
  const created = []
  const hub = {
    desktopThreads: { projectPaths: () => [] },
    rpc: {
      call: async (op, body) => {
        if (op === 'project/list') return { data: created }
        assert.equal(op, 'project/create')
        const project = { ...body, id: randomUUID() }
        created.push(project)
        return { project }
      },
    },
  }
  const picker = new Projects(hub, async () => [
    { path: drive, type: 'Fixed' },
    { path: other, type: 'Removable' },
  ])
  const { drives } = await picker.drives()
  assert.equal(drives.length, 2)
  const { ref } = drives[0]
  const first = await picker.folders(ref)
  assert.equal(first.folders.length, 150)
  assert.equal(first.next, 150)
  const tail = await picker.folders(ref, { offset: first.next })
  assert.equal(tail.folders.length, 3)
  assert.equal(tail.next, null)
  assert.equal((await picker.folders(ref, { query: 'FOLDER152' })).folders.length, 1)
  assert.equal((await picker.folders(ref, { query: 'link' })).folders.length, 0)
  assert.equal((await picker.folders(ref, { query: '.txt' })).folders.length, 0)
  await assert.rejects(picker.folders(drive))
  await assert.rejects(picker.folders(ref, { offset: -1 }))
  await assert.rejects(picker.create({ ref, folder: false, name: 'root' }, () => true))
  for (const name of ['..', '..\\secret', 'C:', 'aux.txt', 'test.'])
    await assert.rejects(picker.create({ ref, folder: true, name }, () => true))
  assert.equal(created.length, 0)
  const chosen = tail.folders.at(-1)
  await picker.create(
    { ref: chosen.ref, name: 'supplied-name', folder: false, requestId: randomUUID() },
    () => true,
  )
  assert.equal(created[0].roots[0].path, chosen.path)
  assert.equal(created[0].name, chosen.name)
  await picker.create({ ref: chosen.ref, folder: false, requestId: randomUUID() }, () => true)
  assert.equal(created.length, 1)
  const child = await picker.create(
    { ref, name: '新建项目', folder: true, requestId: randomUUID() },
    () => true,
  )
  assert.equal(child.path, join(drive, '新建项目'))
  await rm(other, { recursive: true })
  await assert.rejects(picker.folders(drives[1].ref))
  picker.reset()
  await assert.rejects(picker.folders(ref))
})

test('thread settings validate scope and freshness, preserve permissions and verify the readback', async () => {
  const { Hub } = await import('./hub.mjs')
  const { EventEmitter } = await import('node:events')
  const rpc = new EventEmitter()
  const thread = {
    id: 'chat',
    name: 'one',
    cwd: process.cwd(),
    source: 'vscode',
    status: { type: 'idle' },
    model: 'first',
    reasoningEffort: 'high',
  }
  let turn,
    queue = [],
    allowed = true
  const calls = []
  rpc.call = async (method, params) => {
    if (method === 'thread/list') return { data: [thread] }
    if (method === 'thread/read') return { thread: { ...thread } }
    if (method === 'thread/turns/list') return { data: turn ? [turn] : [] }
    if (method === 'thread/queue/list') return { data: queue }
    assert.equal(method, 'thread/settings/update')
    calls.push(params)
    thread.model = params.model
    thread.reasoningEffort = params.effort
    return {}
  }
  const hub = new Hub(
    rpc,
    [
      { id: 'first', efforts: ['low', 'high'] },
      { id: 'other', efforts: ['high'] },
    ],
    process.cwd(),
    true,
  )
  const desktop = hub.desktopThreads
  await desktop.catalog(true)
  const change = (args = {}) =>
    desktop.configure(
      {
        id: 'chat',
        beforeModel: 'first',
        beforeEffort: 'high',
        model: 'other',
        effort: 'high',
        approvalPolicy: 'never',
        ...args,
      },
      () => allowed,
    )
  await assert.rejects(change({ id: 'unshared' }))
  await assert.rejects(change({ model: 'invalid' }))
  await assert.rejects(change({ effort: 'low' }))
  await assert.rejects(change({ beforeEffort: 'low' }))
  allowed = false
  await assert.rejects(change())
  allowed = true
  hub.writable = false
  await assert.rejects(change())
  hub.writable = true
  queue = [{}]
  await assert.rejects(change())
  queue = []
  turn = { status: 'interrupted' }
  await assert.rejects(change())
  turn = null
  assert.equal(calls.length, 0)
  assert.deepEqual(await change(), { model: 'other', effort: 'high' })
  assert.deepEqual(calls, [{ threadId: 'chat', model: 'other', effort: 'high' }])
  assert.equal(hub.sessions.get('chat').model, 'other')
  thread.reasoningEffort = 'low'
  await desktop.catalog(true)
  assert.equal(hub.sessions.get('chat').effort, 'low')
})

test('remote preview only returns authorized text tails and usage strips account details', async () => {
  const { Hub } = await import('./hub.mjs')
  const { EventEmitter } = await import('node:events')
  const { readUsage } = await import('./usage.mjs')
  const rpc = new EventEmitter()
  const thread = { id: 'chat', name: 'one', cwd: process.cwd(), source: 'vscode' }
  let visible = true
  rpc.call = async (method, params) => {
    if (method === 'thread/list') return { data: visible ? [thread] : [] }
    if (method === 'thread/turns/list') {
      assert.equal(params.threadId, 'chat')
      assert.equal(params.limit, 2)
      return {
        data: [
          {
            items: [
              { type: 'agentMessage', text: 'text' },
              { type: 'commandExecution', command: 'private' },
            ],
          },
        ],
      }
    }
    if (method === 'account/usage/read')
      return {
        summary: { lifetimeTokens: 120, accountId: 'private' },
        dailyUsageBuckets: [{ startDate: '2026-12-01', tokens: 45 }],
      }
    if (method === 'account/rateLimits/read')
      return {
        accountId: 'private',
        rateLimits: { credits: 'private', primary: { usedPercent: 14, windowDurationMins: 10080 } },
      }
    throw Error(method)
  }
  const hub = new Hub(rpc, [], process.cwd(), true)
  await hub.desktopThreads.catalog(true)
  const read = () => hub.desktopThreads.previews(['chat', 'other'], (id) => id === 'chat')
  const tail = await read()
  assert.equal(tail[0].messages[0].text, 'text')
  assert.ok(!JSON.stringify(tail).includes('private'))
  visible = false
  assert.deepEqual(await read(), [])
  const result = await readUsage(rpc)
  assert.equal(result.lifetime, 120)
  assert.equal(result.days[0].tokens, 45)
  assert.equal(result.windows[0].used, 14)
  assert.ok(!JSON.stringify(result).includes('private'))
})

test('background handoff resumes only the original authorized idle queue without replaying input', async () => {
  const { receiveQueued } = await import('./background.mjs')
  const { EventEmitter } = await import('node:events')
  for (const scenario of [
    'ready',
    'busy',
    'foreign',
    'already taken',
    'revoked',
    'occupied',
    'approval',
    'mixed',
  ]) {
    let allowed = true,
      closed = false
    const session = { id: 'B' }
    const entry = { session, pending: new Map([['client', { queueId: 'q' }]]) }
    const resumes = [],
      replies = []
    const worker = new EventEmitter()
    worker.initialize = async () => {
      if (scenario === 'revoked') allowed = false
    }
    worker.close = () => {
      closed = true
    }
    worker.send = (r) => replies.push(r)
    worker.call = async (method, p) => {
      assert.equal(p.threadId, 'B')
      if (method === 'thread/resume') {
        resumes.push(p)
        if (scenario === 'occupied') throw Error('already has an active writer')
        worker.emit('event', { method: 'turn/started', params: { threadId: 'B' } })
        if (scenario === 'approval')
          worker.emit('event', {
            method: 'item/commandExecution/requestApproval',
            params: { threadId: 'B' },
            id: 20,
          })
        worker.emit('event', { method: 'turn/completed', params: { threadId: 'B' } })
        return { thread: { id: 'B' } }
      }
      if (method === 'thread/read') return { thread: { status: { type: 'idle' } } }
      if (method === 'thread/queue/list') return { data: [] }
      throw Error(method)
    }
    const hub = {
      version: 1,
      desktopThreads: { list: async (id) => [{ id }] },
      rpc: {
        call: async (method, p) => {
          assert.equal(p.threadId, 'B')
          if (method === 'thread/queue/list')
            return {
              data:
                scenario === 'foreign'
                  ? [{ id: 'other' }]
                  : scenario === 'already taken'
                    ? []
                    : scenario === 'mixed'
                      ? [{ id: 'q' }, { id: 'other' }]
                      : [{ id: 'q' }],
            }
          if (method === 'thread/turns/list')
            return { data: [{ status: 'interrupted', completedAt: scenario === 'busy' ? null : 1 }] }
          throw Error(method)
        },
      },
    }
    await receiveQueued({
      hub,
      entry,
      valid: () => allowed,
      makeWorker: () => worker,
      wait: async () => {},
    })
    const expected = ['ready', 'approval', 'occupied'].includes(scenario)
    assert.deepEqual(resumes, expected ? [{ threadId: 'B', excludeTurns: true }] : [], scenario)
    if (expected || scenario === 'revoked') assert.equal(closed, true)
    assert.equal(entry.owner, undefined)
    assert.deepEqual(
      replies,
      scenario === 'approval' ? [{ id: 20, result: { decision: 'decline' } }] : [],
    )
  }
})

test('mobile send cannot silently use a different desktop model, effort, or revoked scope', async () => {
  const { Hub } = await import('./hub.mjs')
  const { EventEmitter } = await import('node:events')
  const rpc = new EventEmitter()
  const thread = { id: 'B', source: 'vscode', cwd: process.cwd(), model: 'm', reasoningEffort: 'low' }
  let submitted = 0
  rpc.call = async (method, p) => {
    if (method === 'thread/list') return { data: [thread] }
    assert.equal(method, 'thread/queue/add')
    assert.equal(p.threadId, 'B')
    submitted++
    return { queuedSubmission: { id: 'queue' } }
  }
  const hub = new Hub(rpc, [], process.cwd(), true)
  await hub.desktopThreads.catalog(true)
  let counter = 0
  const send = (model, effort, valid) =>
    hub.action(
      { op: 'send', text: 'test', agent: 'codex', id: 'B', requestId: 'phone-message-id-' + ++counter },
      false,
      { model, effort, valid: () => valid },
    )
  await assert.rejects(send('m', 'high', true))
  await assert.rejects(send('other', 'low', true))
  await assert.rejects(send('m', 'low', false))
  assert.equal(submitted, 0)
  counter = 0 // same request ID as the preflight failure
  await send('m', 'low', true)
  assert.equal(submitted, 1)
})
test('phone decisions are encrypted, bound to review + session, one-shot and invalidated on revoke', async (t) => {
  const { EventEmitter } = await import('node:events')
  const hostKey = secret(),
    device = { key: secret(), access: secret() }
  const sessions = new Map(['A', 'B'].map((id) => [id, { id, desktop: true }]))
  const hub = {
    version: 1,
    writable: true,
    sessions,
    desktopThreads: {
      includes: (id) => sessions.has(id),
      catalog: async () => {},
      list: async (id) => [sessions.get(id)],
    },
    action: async () => ({ sessions: [...sessions.values()] }),
  }
  const server = relay(digest(hostKey)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const host = new RemoteHost(hostKey, hub, null, base, { saved: { device, allProjects: true } })
  const running = host.run()
  t.after(async () => {
    host.close()
    server.close()
    server.closeAllConnections()
    await running
  })
  for (let i = 0; i < 100 && !host.connected; i++) await wait(15)
  const call = (body) => exchange(device, { mobileApprovals: true, ...body }, base)
  const workers = ['A', 'B'].map((threadId) => {
    const rpc = new EventEmitter()
    rpc.sent = []
    rpc.send = (x) => rpc.sent.push(x)
    hub.phone.approvals.bind(rpc, threadId, () => true)
    rpc.emit('event', {
      method: 'item/commandExecution/requestApproval',
      id: 5,
      params: {
        threadId,
        turnId: 't',
        itemId: 'i',
        command: 'echo private-' + threadId,
        availableDecisions: ['accept', 'decline'],
      },
    })
    return rpc
  })
  assert.deepEqual((await call({ op: 'state', mobileApprovals: false })).approvals, [])
  const state = await call({ op: 'state' })
  assert.equal(state.approvals.length, 2)
  assert.equal(state.sessions[0].phase, 'attention')
  assert.ok(!JSON.stringify(state).includes('private-'))
  const request = state.approvals[0].id
  assert.ok((await call({ op: 'review', id: 'B', request })).error)
  const details = await call({ op: 'review', id: 'A', request })
  assert.equal(details.fields[0].value, 'echo private-A')
  const body = { op: 'decide', id: 'A', request, allow: true, review: details.review }
  for (const edit of [{ id: 'B' }, { allow: 'true' }, { review: 'bad' }, { mobileApprovals: false }])
    assert.ok((await call({ ...body, ...edit })).error)
  assert.deepEqual(workers[0].sent, [])
  assert.deepEqual(await call(body), { submitted: true })
  assert.ok((await call(body)).error)
  assert.deepEqual(workers[0].sent, [{ id: 5, result: { decision: 'accept' } }])
  assert.deepEqual(workers[1].sent, [])
  await call({ op: 'revoke' })
  assert.deepEqual(workers[1].sent, [{ id: 5, result: { decision: 'decline' } }])
})

test('phone approvals reject unsupported grants, expire, respect turn resolution and never expand grants', async () => {
  const { EventEmitter } = await import('node:events')
  const { PhoneApprovals } = await import('./phone-approvals.mjs')
  const hub = { sessions: new Map(), version: 0, desktopThreads: { list: async (id) => [{ id }] } }
  const a = new PhoneApprovals(hub, () => {})
  const rpc = new EventEmitter(),
    sent = []
  const valid = () => true
  rpc.send = (m) => sent.push(m.result)
  a.bind(rpc, 's', valid)
  let counter = 0
  const emit = (kind, p = {}) =>
    rpc.emit('event', {
      id: ++counter,
      method: 'item/' + kind + '/requestApproval',
      params: { threadId: 's', turnId: 't', itemId: 'i', ...p },
    })
  const answer = async () => {
    const request = a.list(valid)[0].id
    const { review } = await a.respond({ op: 'review', id: 's', request }, valid)
    return a.respond(
      {
        op: 'decide',
        id: 's',
        request,
        review,
        allow: true,
        scope: 'session',
        permissions: { network: { enabled: true } },
      },
      valid,
    )
  }
  emit('commandExecution', { command: 'x', availableDecisions: ['acceptForSession', 'decline'] })
  emit('fileChange', { grantRoot: 'C:/' })
  emit('commandExecution', { command: 'x'.repeat(49000) })
  emit('commandExecution', { command: 'echo \u202Eforged' })
  assert.deepEqual(sent, Array(4).fill({ decision: 'decline' }))
  rpc.emit('event', {
    method: 'item/started',
    params: {
      threadId: 's',
      turnId: 't',
      item: {
        type: 'fileChange',
        id: 'i',
        changes: [{ path: 'x', kind: { type: 'add' }, diff: '+hi' }],
      },
    },
  })
  emit('fileChange')
  await answer()
  assert.deepEqual(sent.at(-1), { decision: 'accept' })
  const fileSystem = { read: ['x'], write: null }
  emit('permissions', { permissions: { fileSystem, network: null } })
  await answer()
  assert.deepEqual(sent.at(-1), { scope: 'turn', permissions: { fileSystem } })
  emit('commandExecution', { command: 'echo hi' })
  rpc.emit('event', { method: 'serverRequest/resolved', params: { threadId: 's', requestId: counter } })
  assert.ok(!a.has('s'))
  emit('commandExecution', { command: 'echo hi' })
  rpc.emit('event', { method: 'turn/completed', params: { threadId: 's', turn: { id: 't' } } })
  assert.ok(!a.has('s'))
  a.ttl = 10
  emit('permissions', { permissions: { fileSystem } })
  await wait(40)
  assert.deepEqual(sent.at(-1), { scope: 'turn', permissions: {} })
  assert.equal(sent.length, 7)
  assert.ok(!a.has('s'))
})
test('independent installations pair concurrently, cannot swap keys or revoke another phone', async (t) => {
  const legacy = secret()
  const srv = relay(digest(legacy), { multi: true }).listen(0, '127.0.0.1')
  await once(srv, 'listening')
  const base = 'http://127.0.0.1:' + srv.address().port
  const hosts = [legacy, secret(), secret()].map((key, i) => {
    const s = { id: 'only' + i, desktop: true }
    const hub = { version: 0, sessions: new Map([[s.id, s]]), action: async () => ({ sessions: [s] }) }
    const h = new RemoteHost(key, hub, s.id, base)
    h.renew()
    return h
  })
  const runners = hosts.map((h) => h.run())
  t.after(async () => {
    hosts.forEach((h) => h.close())
    srv.close()
    srv.closeAllConnections()
    await Promise.all(runners)
  })
  for (let i = 0; i < 100 && hosts.some((h) => !h.invitation); i++) await wait(15)
  const pairs = await Promise.all(hosts.map((h) => exchange(h.invitation, { op: 'pair' }, base)))
  await wait(90)
  const read = (i) => exchange(pairs[i].device, { op: 'state' }, base)
  for (let i = 0; i < 3; i++)
    assert.deepEqual(
      (await read(i)).sessions.map((s) => s.id),
      ['only' + i],
    )
  await assert.rejects(exchange({ ...pairs[1].device, key: pairs[2].device.key }, { op: 'state' }, base))
  const clash = await fetch(base + '/listen', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + secret(), 'X-Nova-Mailbox': '2' },
    body: digest(pairs[2].device.access),
  })
  assert.equal(clash.status, 409)
  await exchange(pairs[1].device, { op: 'revoke' }, base)
  assert.equal((await read(2)).sessions[0].id, 'only2')
  assert.equal((await read(0)).sessions[0].id, 'only0')
})
import { Apps } from './agents.mjs'
import { CursorControl } from './cursor-control.mjs'
test('desktop apps allow only known ids and coalesce launches', async () => {
  const launched = []
  const apps = new Apps(async (action) => {
    launched.push(action)
    return ['cursor', 'codex', 'workbuddy'].map((id) => ({
      id,
      state: id === action ? 'starting' : 'stopped',
    }))
  })
  await assert.rejects(apps.launch('cursor --help', () => true))
  await assert.rejects(apps.launch('cursor', () => false))
  const good = () => true
  await Promise.all([apps.launch('cursor', good), apps.launch('cursor', good)])
  assert.equal((await apps.list())[0].state, 'stopped')
  assert.equal((await apps.list())[1].state, 'starting')
  assert.deepEqual(launched, ['cursor'])
})

test('Cursor sessions: scoped identifiers, transcript fork, streaming, retries, one-time review, cancel and revocation', async () => {
  const cwd = process.cwd()
  let on,
    resolve,
    changed = false,
    enabled = true
  const calls = [],
    writes = []
  const rpc = {
    initialize: async () => {},
    write: (m) => writes.push(m),
    close() {},
    call: async (method, p) => {
      calls.push({ method, p })
      if (method === 'session/list') return { sessions: [{ sessionId: 'live', cwd, title: 'trial' }] }
      if (method === 'session/new') return { sessionId: 'fresh' }
      if (method === 'session/load') {
        on({
          method: 'session/update',
          params: {
            sessionId: 'live',
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'restored' },
            },
          },
        })
        return {}
      }
      if (method === 'session/prompt')
        return new Promise((r) => {
          resolve = r
        })
      throw Error(method)
    },
  }
  const editor = { id: 'old', title: 'editor', cwd }
  const ctrl = new CursorControl(
    () => [cwd],
    async (id) =>
      id
        ? { ...editor, messages: [{ role: 'user', text: changed ? 'modified' : 'previous' }] }
        : [editor],
    (event) => {
      on = event
      return rpc
    },
  )
  const go = (op, b = {}) => ctrl.handle({ op, ...b }, () => enabled)
  const { items, projects } = await go('cursorCatalog')
  const { projectKey } = await import('./projects.mjs')
  const directory = await go('cursorCatalog', { directory: true })
  assert.deepEqual(directory.projects, [])
  assert.equal(directory.items.length, 2)
  for (const item of directory.items) {
    assert.equal(item.projectKey, projectKey(cwd))
    assert.equal('cwd' in item, false)
  }
  const e = items.find((i) => i.kind === 'editor')
  const a = items.find((i) => i.kind === 'agent')
  await assert.rejects(go('cursorOpen', { ref: 'live' }))
  assert.equal((await go('cursorOpen', a)).messages[0].text, 'restored')
  const h = await go('cursorOpen', e)
  const fork = { ref: e.ref, revision: h.revision, projectRef: projects[0].ref }
  await assert.rejects(go('cursorNew', fork))
  fork.confirmed = true
  changed = true
  await assert.rejects(go('cursorNew', fork))
  changed = false
  const { ref } = await go('cursorNew', fork)
  assert.equal(calls.at(-1).method, 'session/new')
  const msg = { ref, requestId: crypto.randomUUID(), text: 'hello' }
  const { turn } = await go('cursorSend', msg)
  assert.match(calls.at(-1).p.prompt[0].text, /previous/)
  await go('cursorSend', msg)
  assert.equal(calls.filter((c) => c.method === 'session/prompt').length, 1)
  await assert.rejects(go('cursorOpen', a))
  const ask = (id, sessionId, kind) =>
    on({
      id,
      method: 'session/request_permission',
      params: {
        sessionId,
        options: [{ kind, optionId: 'once' }],
        toolCall: { rawInput: { command: 'echo test' } },
      },
    })
  ask(1, 'live', 'allow_once')
  ask(2, 'fresh', 'allow_always')
  assert.deepEqual(
    writes.map((m) => m.result.outcome.outcome),
    ['cancelled', 'cancelled'],
  )
  ask(3, 'fresh', 'allow_once')
  const { request } = (await go('cursorState', { ref })).permission
  assert.equal(writes.length, 2)
  const decision = { ref, turn, request, allow: true }
  await assert.rejects(go('cursorDecide', { ...decision, turn: 'wrong' }))
  await go('cursorDecide', decision)
  await assert.rejects(go('cursorDecide', decision))
  assert.equal(writes.at(-1).result.outcome.optionId, 'once')
  for (const text of ['foo', 'bar'])
    on({
      method: 'session/update',
      params: {
        sessionId: 'fresh',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } },
      },
    })
  assert.equal((await go('cursorState', { ref })).messages.at(-1).text, 'foobar')
  await go('cursorCancel', { ref, turn })
  assert.equal(writes.at(-1).method, 'session/cancel')
  resolve({ stopReason: 'cancelled' })
  await wait(1)
  assert.equal((await go('cursorState', { ref })).running, false)
  enabled = false
  await assert.rejects(go('cursorSend', msg))
  ctrl.reset()
  enabled = true
  await assert.rejects(go('cursorState', { ref }))
})
import { checkSetup } from './agent-setup.mjs'
test('setup reports independently verified capabilities without user or session data', async () => {
  const apps = {
    list: async () => [
      { id: 'cursor', state: 'running' },
      { id: 'workbuddy', state: 'stopped' },
    ],
  }
  const rpc = {
    call: async (method) => {
      assert.equal(method, 'account/read')
      return { account: { email: 'private' } }
    },
  }
  let closes = 0
  const client = (failure = false) => ({
    initialize: async () => {},
    call: async (method) => {
      assert.equal(method, 'session/list')
      if (failure) throw Error('登录 Cursor Agent')
      return { sessions: [{ title: 'secret' }] }
    },
    close() {
      closes++
    },
  })
  const result = await checkSetup(apps, rpc, client)
  assert.deepEqual(result, {
    codex: 'ready',
    cursor: 'ready',
    pending: false,
    codexApp: 'unknown',
    cursorApp: 'running',
    workbuddyApp: 'stopped',
  })
  const locked = await checkSetup(apps, undefined, () => client(true))
  assert.equal(locked.codex, 'offline')
  assert.equal(locked.cursor, 'login')
  assert.equal(locked.cursorApp, 'running')
  assert.equal(
    (
      await checkSetup(
        apps,
        { call: async () => ({ account: null, requiresOpenaiAuth: true }) },
        () => null,
      )
    ).cursor,
    'missing',
  )
  assert.equal(closes, 2)
})
test('Cursor workspace trust is requested only for the exact selected local project and clears on reset', async () => {
  const cwd = process.cwd()
  const client = (workspace) => ({
    initialize: async () => {},
    close() {},
    call: async (method) => {
      if (method === 'session/list') return { sessions: [] }
      if (method === 'session/new') throw Object.assign(Error('trust'), { workspace })
      throw Error('unexpected method')
    },
  })
  for (const workspace of [cwd, cwd + '-other']) {
    const ctrl = new CursorControl(
      () => [cwd],
      async () => [],
      () => client(workspace),
    )
    const catalog = await ctrl.handle({ op: 'cursorCatalog' }, () => true)
    const b = { op: 'cursorNew', projectRef: catalog.projects[0].ref, waitForSession: true }
    await assert.rejects(
      ctrl.handle(b, () => true),
      workspace === cwd ? /确认目录/ : /trust/,
    )
    assert.equal(ctrl.workspaceReview?.cwd, workspace === cwd ? cwd : undefined)
    ctrl.reset()
    assert.equal(ctrl.workspaceReview, null)
  }
})
import { AgentRegistry, agentOperation } from './agent-registry.mjs'
import { WorkBuddyControl } from './workbuddy.mjs'

test('registry isolates concurrent providers and routes legacy Cursor commands', async () => {
  const yes = () => true
  let release
  const registry = new AgentRegistry(
    null,
    { list: async () => [{ id: 'cursor' }, { id: 'demo' }, { id: 'unknown' }] },
    [
      { id: 'cursor', name: 'Cursor', features: ['catalog'], adapter: { handle: async (b) => b.agent } },
      {
        id: 'demo',
        name: 'Demo',
        features: ['open'],
        adapter: { handle: async () => new Promise((r) => (release = r)) },
      },
    ],
  )
  const list = await registry.handle({ op: 'agentList' }, yes, (id) => id === 'cursor')
  assert.deepEqual(
    list.apps.map((a) => a.enabled),
    [true, false],
  )
  const cmd = { op: 'agentSession', action: 'open', agent: 'demo' }
  await assert.rejects(
    registry.handle(cmd, yes, () => false),
    /授权/,
  )
  await assert.rejects(registry.handle({ ...cmd, action: 'send' }, yes, yes), /不支持/)
  const pending = registry.handle(cmd, yes, yes)
  await assert.rejects(registry.handle(cmd, yes, yes), /同步/)
  assert.equal(
    await registry.handle(agentOperation({ op: 'cursorCatalog', agent: 'demo' }), yes, yes),
    'cursor',
  )
  release('ok')
  assert.equal(await pending, 'ok')
})
test('WorkBuddy pins opaque tasks, rejects replayed sends and aborts on revoke', async () => {
  const seen = []
  let signal
  const adapter = new WorkBuddyControl(async (req, s) => {
    signal = s
    seen.push(req)
    if (req.action === 'catalog') return { items: [{ key: 'desktop.key', title: 'demo' }] }
    return { title: 'demo', key: req.action === 'state' ? 'other' : req.key || 'home', messages: [] }
  })
  const call = (b) => adapter.handle(b, () => true)
  const {
    items: [{ ref }],
  } = await call({ action: 'catalog' })
  assert.notEqual(ref, 'desktop.key')
  await assert.rejects(call({ action: 'open', ref: 'desktop.key' }))
  await call({ action: 'open', ref })
  await assert.rejects(call({ action: 'state', ref }), /变化/)
  const send = { action: 'send', ref, requestId: crypto.randomUUID(), text: 'hello' }
  await assert.rejects(call({ ...send, text: 'hello\r\nworld' }))
  await call(send)
  assert.deepEqual(seen.at(-1), { action: 'send', text: 'hello', key: 'desktop.key' })
  await assert.rejects(call(send), /已处理/)
  const pending = call({ action: 'catalog' })
  adapter.reset()
  assert.ok(signal.aborted)
  await assert.rejects(pending, /失效/)
  await assert.rejects(call({ action: 'open', ref }))
})
