import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {seedRoomNotes,openRoomNotes} from '../../src/bridge/room-notes.mjs'
import {configureManualStyle} from '../../src/bridge/manual-style.mjs'

const start=1800000000000
const scope={bot:'12345',group:'54321'}
function setup(t,enabled=true){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let ms=start,rows=[],calls=0
  const read=async()=>{calls++;return {ok:true,self:rows}}
  const open=()=>openRoomNotes(db,{...scope,started:start,now:()=>ms,readActivity:read})
  seedRoomNotes(db,{...scope,rows:[],now:start})
  if(enabled)configureManualStyle(db,true,{learn:true})
  const notes=open()
  return {db,notes,open,manual:notes.manual,calls:()=>calls,now:()=>ms,advance:delta=>{ms+=delta},
    rows:r=>{rows=r},count:()=>db.prepare('select count(*) n from manual_samples').get().n}
}
const row=(n,flags=1+2+4+64,ago=n)=>({id:String(n),time:start/1000+ago,flags})

test('only locally enabled prepared rooms use the manual activity sensor',t=>{
  const f=setup(t,false)
  assert.equal(f.manual,undefined)
  assert.equal(f.calls(),0)
  assert.equal(openRoomNotes(f.db,{...scope,group:'67890',started:start,now:f.now}),undefined)
})
test('group-scoped handoff excludes receipts, coalesces reads and waits after the latest manual message',async t=>{
  const f=setup(t)
  let takeovers=0
  f.manual.onTakeover(()=>takeovers++)
  f.advance(5000)
  f.manual.automated('1')
  f.rows([row(1)])
  assert.equal(await f.manual.guard(f.now()),true)
  f.rows([row(1),row(2),row(3,128)])
  const stale=f.now()
  assert.deepEqual(await Promise.all([f.manual.guard(stale),f.manual.guard(stale)]),[false,false])
  assert.equal(f.calls(),2)
  assert.equal(takeovers,1)
  assert.equal(f.count(),2)
  f.advance(27000)
  assert.equal(await f.manual.guard(f.now()),false)
  f.advance(3000)
  assert.equal(await f.manual.guard(f.now()),true)
  assert.equal(await f.manual.guard(stale),false)
  assert.equal(f.count(),2)
  assert.equal(takeovers,1)
  f.rows([row(4,0,35)])
  assert.equal(await f.manual.guard(f.now()),false)
  assert.equal(f.count(),2)
})
test('no raw samples or private IDs, revoked observations stay forgotten, no training on previous session',async t=>{
  const f=setup(t)
  f.advance(7000)
  f.rows([row(1),row(2),row(3),row(4,1+8)])
  await f.manual.refresh()
  assert.equal(f.count(),4)
  assert.deepEqual(f.manual.cadence(),{short:true,casual:true,quote:true,lightReply:true})
  const item=f.db.prepare('select * from manual_samples').get()
  assert.deepEqual(Object.keys(item).sort(),['day','flags','sample'])
  assert.match(item.sample,/^[0-9a-f]{64}$/)
  f.notes.update({origin:'G:54321',recall:true,source:'2'},{})
  await f.manual.refresh()
  assert.equal(f.count(),3)
  assert.equal(f.manual.cadence(),undefined)
  const next=f.open()
  await next.manual.refresh()
  assert.equal(f.count(),3)
  f.advance(31*86400000)
  f.rows([])
  await next.manual.refresh()
  assert.equal(f.count(),0)
})
test('selected examples influence replies while any new manual messages only pause this group',async t=>{
  const f=setup(t,false)
  const examples=[row(1,77),row(2,128),row(3,71),row(4,87)]
  f.advance(10000)
  configureManualStyle(f.db,true,{examples,now:f.now()})
  const notes=f.open()
  const cue=()=>notes.hints('99999','这就嘴硬啦？',{context:{}},'direct').cadence
  assert.deepEqual(cue(),{short:true,casual:true,quote:true,lightReply:true})
  assert.equal(notes.hints('99999','今天',{context:{}},'join').cadence,undefined)
  f.advance(4000)
  f.rows([row(5,71,14)])
  assert.equal(await notes.manual.guard(f.now()),false)
  assert.equal(f.count(),4)
  notes.update({origin:'G:54321',recall:true,source:'4'},{})
  assert.equal(cue(),undefined)
  assert.throws(()=>configureManualStyle(f.db,true,{now:f.now(),examples:[{...row(3),text:'原话'}]}))
})
test('manual references require current session, latest valid snapshot and less than two minutes',async t=>{
  const f=setup(t)
  f.advance(40000)
  f.rows([row(1,0,-1),row(2),row(3)])
  await f.manual.refresh()
  const known=id=>f.manual.references(id,f.now())
  assert.equal(known('1'),false)
  assert.equal(known('2'),true)
  f.manual.automated('2')
  assert.equal(known('2'),false)
  assert.equal(known('3'),true)
  f.manual.recall('3')
  await f.manual.refresh()
  assert.equal(known('3'),false)
  f.rows([row(4)])
  await f.manual.refresh()
  assert.equal(known('4'),true)
  f.advance(84000)
  assert.equal(known('4'),false)
})
test('bad snapshots are never learned or treated as permission to speak',async t=>{
  const f=setup(t)
  f.advance(10000)
  for(const bad of [[row(1),row(1)],[{...row(1),text:'原文'}],[row(1,512)],[row(1,1,60)],null]){
    f.rows(bad)
    assert.equal(await f.manual.guard(f.now()),false)
  }
  assert.equal(f.count(),0)
  f.rows([row(1)])
  await f.manual.refresh()
  configureManualStyle(f.db,false)
  assert.equal(f.count(),0)
  assert.equal(f.manual.cadence(),undefined)
  assert.equal(await f.manual.guard(f.now()),true)
  assert.equal(f.count(),0)
})
