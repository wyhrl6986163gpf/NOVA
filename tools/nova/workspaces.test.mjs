import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { Hub } from './hub.mjs'
import { CursorControl, sharedFolder } from './cursor-control.mjs'
import { AgentRegistry } from './agent-registry.mjs'
import { RemoteHost, digest } from './remote-host.mjs'
import { relay } from './relay.mjs'
import { secret, exchange } from '../../src/nova/secure-link.mjs'

test('NOVA project creation, restart, agent dispatch and revocation with no Codex installation', async (t) => {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'nova-workspace-')))
  const original = process.env.NOVA_PROJECTS_ROOT
  process.env.NOVA_PROJECTS_ROOT = tmp
  t.after(async () => {
    if (original === undefined) delete process.env.NOVA_PROJECTS_ROOT
    else process.env.NOVA_PROJECTS_ROOT = original
    await rm(tmp, { recursive:true, force:true })
  })
  const hostKey = secret(), device = {key:secret(),access:secret()}
  const server = relay(digest(hostKey)).listen(0,'127.0.0.1')
  await once(server,'listening')
  const base = 'http://127.0.0.1:'+server.address().port
  let saved = {device,independentAgents:true}, host, runner
  const boot = async () => {
    const registry = new AgentRegistry(()=>[],{},['dsh','cursor','claude'].map(id=>({
      id, name:id,features:['new'],adapter:{reset(){},async handle(b){return {cwd:b[sharedFolder]}}}
    })))
    host = new RemoteHost(hostKey,new Hub(null,[],tmp,true),null,base,{registry,saved,save:data=>saved=data})
    runner=host.run()
    for(let i=0; i<120 && !host.connected;i++){
      await wait(25)
      if(i===6 && !host.connected) await exchange(device,{op:"state"},base).catch(()=>{})
    }
    assert(host.connected)
  }
  const call = body=>exchange(device,body,base)
  const ws = (action,b={})=>call({op:'workspace',action,...b})
  t.after(async()=>{host.close();server.close();server.closeAllConnections();await runner})
  await boot()
  assert.ok((await ws('drives')).error)
  assert.ok((await call({op:'projects/enable'})).error)
  const consent=host.folderConsent
  host.setProjectAccess(true,consent)
  assert.throws(()=>host.setProjectAccess(false,consent))
  const status=await call({op:'state'})
  assert.equal(status.codexReady,false)
  assert.equal(status.canCreate,false)
  assert.equal(status.projectAccess,true)
  const drives=await ws('drives')
  assert.ok(Array.isArray(drives.drives))
  if(process.platform==='win32') assert.ok(drives.drives.length>0)
  const {home}=await ws('projects')
  assert.ok((await ws('folders',{ref:tmp})).error)
  const create=(name,ref=home.ref)=>ws('createProject',{ref,name,folder:true,requestId:randomUUID()})
  assert.ok((await create('../oops')).error)
  const p=await create('示例项目')
  assert.equal(p.path,join(tmp,'示例项目'))
  const {folders}=await ws('folders',{ref:home.ref})
  assert.equal(folders[0].projectKey,p.projectKey)
  const existing=await ws('createProject',{folder:false,ref:folders[0].ref,requestId:randomUUID()})
  assert.equal(existing.projectKey,p.projectKey)
  assert.equal(saved.workspaceRoots.length,1)
  host.close()
  await runner
  await boot()
  assert.equal((await ws('projects')).projects[0].projectKey,p.projectKey)
  const start=agent=>call({op:'agentSession',agent,action:'new',projectKey:p.projectKey,cwd:tmp})
  assert.ok((await start('cursor')).error)
  host.setAgentAccess(true)
  host.setCursorAccess(true)
  host.setDshAccess(true)
  host.setClaudeAccess(true)
  for(const id of ['cursor','dsh','claude']) assert.equal((await start(id)).cwd,p.path)
  host.setScope(false,true)
  assert.equal(host.projectAccess,true)
  host.setProjectAccess(false,host.folderConsent)
  assert.ok((await start('cursor')).error)
  assert.ok((await ws('folders',{ref:home.ref})).error)
  assert.ok((await call({op:'drives'})).error)
  assert.deepEqual(saved.workspaceRoots,[])
  assert.ok((await stat(p.path)).isDirectory())
  host.setProjectAccess(true,host.folderConsent)
  assert.ok((await create('stale')).error)
  host.revoke()
  assert.equal(saved.projectAccess,false)
})

test('Cursor matches split tool input only within a single session, turn and tool call',async()=>{
  let on,done
  const writes=[]
  const rpc={initialize:async()=>{},close(){},write:m=>writes.push(m),async call(method){
    if(method==='session/list') return {sessions:[{cwd:process.cwd(),sessionId:'test'}]}
    if(method==='session/load') return {}
    if(method==='session/prompt') return new Promise(resolve=>done=resolve)
    throw Error(method)
  }}
  const adapter=new CursorControl(()=>[],async()=>[],event=>{on=event;return rpc})
  const go=(action,params={})=>adapter.handle({op:'agentSession',agent:'cursor',action,...params},()=>true)
  try{
    const {ref}=(await go('catalog')).items[0]
    await go('open',{ref})
    const send=()=>go('send',{ref,requestId:randomUUID(),text:'test'})
    const {turn}=await send()
    const tool=(toolCallId,sessionId='test')=>on({method:'session/update',params:{sessionId,update:{sessionUpdate:'tool_call',kind:'execute',toolCallId,rawInput:{command:'echo demo'}}}})
    const ask=toolCallId=>on({id:17,method:'session/request_permission',params:{sessionId:'test',toolCall:{kind:'execute',toolCallId},options:[{kind:'allow_always',optionId:'permanent'},{kind:'allow_once',optionId:'once'}]}})
    tool('a','other')
    ask('a')
    tool('b')
    ask('another')
    assert.deepEqual(writes.map(m=>m.result.outcome.outcome),['cancelled','cancelled'])
    ask('b')
    const permission=(await go('state',{ref})).permission
    assert.match(permission.detail,/echo demo/)
    const decision={turn,ref,request:permission.request,allow:true}
    await go('decide',decision)
    assert.equal(writes.at(-1).result.outcome.optionId,'once')
    await assert.rejects(go('decide',decision))
    ask('b')
    assert.equal(writes.at(-1).result.outcome.outcome,'cancelled')
    tool('old')
    done({})
    await wait(1)
    await send()
    ask('old')
    assert.equal(writes.at(-1).result.outcome.outcome,'cancelled')
    done({})
  } finally{adapter.reset()}
})
