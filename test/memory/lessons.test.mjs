import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {studyBook} from '../../src/memory/study-book.mjs'
import {lessons} from '../../src/memory/lessons.mjs'

const term='月光缓存',origin='G:84202',actor='96303'
function setup(t){
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  let ms=1000000
  const book=studyBook(db),calls=[]
  const course=lessons(book,{now:()=>ms,wait:async()=>{},research:async(name,{video})=>{
    calls.push({name,video})
    return {sources:[{source:'wiki',kind:'definition',title:term,excerpt:term+'通常指白天存下的好心情'}]}
  }})
  const run=(extra={})=>course.run({origin,actor,source:'1',command:{kind:'learn',term},
    valid:()=>true,authorize:async()=>true,signal:new AbortController().signal,complete:async()=>undefined,...extra})
  return {course,book,calls,run,time:n=>ms+=n,now:()=>ms}
}
test('补课只在回执后保存词义，按房间隔离，原消息撤回或到期不再取用',async t=>{
  const f=setup(t)
  const result=await f.run()
  const hint=(room=origin)=>f.book.hint(room,term,f.now())
  assert.equal(hint(),undefined)
  result.confirm()
  assert.deepEqual(hint(),{term,meaning:'白天存下的好心情'})
  assert.equal(hint('G:12345'),undefined)
  assert.equal(hint('P:'+actor),undefined)
  f.course.revoke(origin,'1')
  assert.equal(hint(),undefined)
  assert.equal(await f.run(),undefined)
  const r=await f.run({source:'2'})
  r.confirm()
  assert.ok(hint())
  f.time(30*86400000)
  assert.equal(hint(),undefined)
})
test('补课短链限同群本人下一条，有效期 90 秒；停用、去重和配额阻断联网',async t=>{
  const f=setup(t)
  await f.run({authorize:async()=>false})
  await f.run({valid:()=>false})
  assert.equal(f.calls.length,0)
  await f.run()
  const video={source:'2',command:{kind:'video',video:'BV1UB4y1J7mn'}}
  assert.equal(await f.run({...video,origin:'G:12345'}),undefined)
  assert.equal(await f.run({...video,actor:'12345'}),undefined)
  f.time(90000)
  assert.equal(await f.run(video),undefined)
  for(let i=10;i<17;i++)await f.run({source:String(i)})
  assert.equal(f.calls.length,7)
})
