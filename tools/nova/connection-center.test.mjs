import test from 'node:test'
import assert from 'node:assert/strict'
import { ConnectionCenter } from './connection-center.mjs'
import { platformAdapter } from './agent-platform.mjs'

function fixture(initial, checks, opts = {}) {
  const events = []
  let app = initial
  let clock = 1000
  const center = new ConnectionCenter({
    apps: {
      list: async () => ['codex','cursor','workbuddy'].map(id => ({id, state:app})),
      launch: async (id, valid) => {
        assert.ok(valid())
        events.push('launch ' + id)
        app = 'running'
      },
    },
    platform: {install: async (id) => {events.push('install ' + id); app = 'stopped'}},
    login: async () => {events.push('login')},
    pending: () => false,
    verify: async (id) => {events.push('verify ' + id); return checks.shift() || 'login'},
    now: () => clock,
    wait: async (ms) => {clock += ms},
    ...opts,
  })
  return { center, events, advance: (ms) => { clock += ms } }
}

test('Windows setup installs only after an explicit request, starts and verifies the chosen desktop app', async () => {
  const {center,events,advance} = fixture('missing',['offline','offline','login','ready'])
  assert.equal(await center.start('codex'), 'manual')
  assert.deepEqual(events,['verify codex'])
  assert.equal(await center.start('codex',{install:true}),'ready')
  assert.deepEqual(events,['verify codex','install codex','verify codex','launch codex','verify codex','verify codex'])
  assert.deepEqual(center.status().codex,{active:false,phase:'ready'})
  advance(60001)
  assert.deepEqual(center.status(),{})
})

test('unknown targets, combined grants and duplicate installs cannot start', async () => {
  const {center} = fixture('missing',['ready'])
  assert.throws(() => center.start('../bad'))
  assert.throws(() => center.start('cursor',{grant: () => {}}))
  const first = center.start('cursor',{install:true})
  assert.throws(() => center.start('cursor'))
  assert.throws(() => center.start('workbuddy',{install:true}))
  await first
})

test('Cursor waits for the component and initiates login exactly once', async () => {
  const {center, events} = fixture('stopped',['missing','missing','login','ready'])
  assert.equal(await center.start('cursor'), 'ready')
  assert.deepEqual(events.filter(x=>!x.startsWith('verify')),['launch cursor','login'])
  const retry = fixture('running',['login','login'])
  assert.equal(await retry.center.start('cursor'), 'expired')
  assert.equal(retry.events.filter(x=>x==='login').length,1)
})

test('app/account checks never approve mobile access without a valid local grant', async () => {
  let count=0
  const grant=()=>count++
  const {center,events} = fixture('missing',['ready','ready'])
  assert.equal(await center.start('workbuddy',{install:true}), 'ready')
  assert.deepEqual(events,['install workbuddy','launch workbuddy','verify workbuddy'])
  assert.equal(count,0)
  assert.equal(await center.start('workbuddy',{grant}), 'ready')
  assert.equal(count,1)
  let valid=true
  const check=fixture('running',[],{verify:async()=>{valid=false;return 'ready'}})
  assert.equal(await check.center.start('workbuddy',{valid:()=>valid,grant}), 'canceled')
  assert.equal(count,1)
})

test('timeout and cancellation never trigger a late WorkBuddy grant', async () => {
  let granted=false
  const grant=()=>{granted=true}
  const pending = fixture('running',[],{verify:async()=> 'desktop'})
  assert.equal(await pending.center.start('workbuddy',{grant}),'expired')
  const {center}=fixture('running',[],{verify:async()=>{center.clear('workbuddy');return 'ready'}})
  assert.equal(await center.start('workbuddy',{grant}),'canceled')
  assert.deepEqual(center.status(),{})
  assert.equal(granted,false)
})

test('installer failure falls back to the official website without leaking installer output', async () => {
  const {center}=fixture('missing',[],{platform:{install:async()=>{throw Error('private')}}})
  assert.equal(await center.start('workbuddy',{install:true}),'manual')
  assert.deepEqual(center.status(),{workbuddy:{active:false,phase:'manual'}})
})

test('WorkBuddy only restores its window on an explicit connect and verifies again before granting', async () => {
  const checks = []
  let granted = 0
  const {center} = fixture('running', [], {
    verify: async (_, passive) => { checks.push(passive); return passive ? 'ready' : 'desktop' },
  })
  assert.equal(await center.start('workbuddy',{ grant: () => granted++ }), 'ready')
  assert.deepEqual(checks, [false, true])
  assert.equal(granted, 1)
})

test('macOS never launches Windows tools or accepts arbitrary IDs', async () => {
  const pending=platformAdapter('darwin')
  assert.equal(pending.supportsInstall,false)
  await assert.rejects(pending.run('status'))
  await assert.rejects(pending.install('cursor'))
  const adapter=platformAdapter('darwin',{run:async id=>id,install:async id=>id})
  assert.equal(await adapter.run('codex'),'codex')
  assert.equal(await adapter.install('cursor'),'cursor')
  await assert.rejects(adapter.run('install-cursor'))
  await assert.rejects(adapter.install('/tmp/test'))
})
