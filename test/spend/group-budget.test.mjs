import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {ledger} from '../../src/spend/ledger.mjs'
import {openGateway,isRetryableModelFailure} from '../../src/spend/gateway.mjs'
import {packyRates} from '../../src/spend/packy.mjs'
import {schema} from '../../src/shadow/decision.mjs'
import {catalog,directory,key,models} from './packy-fixtures.mjs'

const first='98765432101',second='98765432102'
const start=Date.UTC(2026,11,30,23,59,59,999)
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'qq-budget-'))
  const path=join(dir,'usage.sqlite')
  const handles=[]
  t.after(()=>{
    for(const db of handles)db.close()
    rmSync(dir,{recursive:true,force:true})
  })
  let time=start
  const now=()=>time
  const add=db=>{handles.push(db);return db}
  return {path,book:group=>add(ledger(path,now,group)),sql:()=>add(new DatabaseSync(path)),advance:ms=>{time+=ms}}
}

test('单群占当天上限一半，所有群六成，私聊可以使用剩余全部额度',t=>{
  const f=fixture(t),a=f.book(first),b=f.book(second),direct=f.book()
  a.hold('a',null,7.5e6)
  assert.throws(()=>f.book(first).hold('x',null,1),/group/)
  b.hold('b',null,1.5e6)
  assert.throws(()=>f.book(second).hold('x',null,1),/group/)
  a.settle('a',6.5e6)
  b.hold('released',null,1e6)
  assert.throws(()=>a.hold('x',null,1),/group/)
  direct.hold('private',null,6e6)
  assert.throws(()=>direct.hold('x',null,1),/day/)
  assert.deepEqual(direct.usage(),{day:15,month:15,dayLimit:15})
  assert.equal(readFileSync(f.path).includes(first),false)
  f.advance(1)
  direct.hold('all',null,10e6)
  assert.equal(direct.usage().day,10)
  b.settle('b',0)
  assert.equal(direct.usage().month,23.5)
  f.advance(86400_000)
  assert.deepEqual(a.usage(),{day:0,month:0,dayLimit:15})
  a.hold('new',null,5e6)
})

test('旧账及未结预扣只扣一次，旧客户端继续写入也保留四成余量',t=>{
  const f=fixture(t),db=f.sql()
  db.exec('CREATE TABLE charge(id TEXT PRIMARY KEY,job TEXT,day TEXT NOT NULL,cap INTEGER NOT NULL,paid INTEGER) STRICT')
  const old=db.prepare("INSERT INTO charge(id,day,cap,paid) VALUES(?,'2026-12-30',?,?)")
  old.run('old paid',4e6,3e6)
  old.run('old hold',1e6,null)
  const a=f.book(first),b=f.book(second),direct=f.book()
  old.run('legacy process',1e6,null)
  a.hold('first',null,5_000_000)
  b.hold('second',null,1_000_000)
  assert.throws(()=>b.hold('over',null,1),/group/)
  direct.settle('old hold',0)
  b.hold('more',null,600_000)
  assert.throws(()=>b.hold('over',null,1),/group/)
  direct.hold('private',null,4_400_000)
  assert.equal(direct.usage().day,15)
})

test('临时日限按 UTC 生效，向下取整，新私聊实付不重复扣减群额度，任务上限不变',t=>{
  const f=fixture(t),a=f.book(first),b=f.book(second),direct=f.book(),db=f.sql()
  db.prepare("INSERT INTO daily_budget VALUES('2026-12-30',?)").run(20_000_001)
  direct.hold('private',null,4e6)
  a.hold('job','game',5e6)
  assert.throws(()=>b.hold('task','game',1),/task/)
  a.hold('first',null,5e6)
  assert.throws(()=>a.hold('over',null,1),/group/)
  b.hold('second',null,2e6)
  assert.throws(()=>b.hold('over',null,1),/group/)
  direct.hold('private2',null,4_000_001)
  f.advance(1)
  assert.equal(b.usage().dayLimit,15)
  assert.throws(()=>b.hold('over',null,7_500_001),/group/)
})

test('月末只按剩余月限分配群额度，月初恢复',t=>{
  const f=fixture(t)
  f.advance(-20*86400_000)
  const direct=f.book(),a=f.book(first),b=f.book(second)
  for(let i=0;i<20;i++){
    direct.hold(String(i),null,i===19?5e6:10e6)
    f.advance(86400_000)
  }
  a.hold('first',null,2.5e6)
  b.hold('second',null,.5e6)
  assert.throws(()=>b.hold('over',null,1),/group/)
  direct.hold('private',null,2e6)
  assert.throws(()=>direct.hold('more',null,1),/month/)
  f.advance(86400_001)
  a.hold('new year',null,5e6)
})

test('来源标记写入异常时预扣一并回滚，不会留下无来源的订单',t=>{
  const f=fixture(t),a=f.book(first),db=f.sql()
  db.exec("CREATE TRIGGER refuse BEFORE INSERT ON charge_scope BEGIN SELECT RAISE(IGNORE); END")
  assert.throws(()=>a.hold('one',null,5e6))
  assert.equal(a.usage().day,0)
  db.exec('DROP TRIGGER refuse')
  a.hold('one',null,5e6)
  assert.equal(a.usage().day,5)
})

test('两个独立进程同时开账，合并未结算预扣也不能突破群池',async t=>{
  const f=fixture(t)
  const url=new URL('../../src/spend/ledger.mjs',import.meta.url)
  const main=`import {ledger} from '${url.href}'
    const [,path,group]=process.argv
    const book=ledger(path,()=>${start},group)
    for(let i=0;i<20;i++){
      try{book.hold(group+'-'+i,null,250000)}
      catch(error){if(error.message!=='group')throw error}
    }
    book.close()`
  await Promise.all([first,second].map(group=>promisify(execFile)(process.execPath,['--input-type=module','-e',main,f.path,group])))
  assert.equal(f.book().usage().day,9)
})

test('真实群网关必须指定可信群号，群预览、图片、Astra 和 Sol 每次都在 POST 前预扣',async t=>{
  t.mock.method(Date,'now',()=>start)
  const f=fixture(t),direct=f.book(),other=f.book(second)
  let posts=0
  const fetcher=async url=>{
    if(url===directory)return Response.json(catalog())
    posts++
    return new Response('',{status:503})
  }
  const opts={path:f.path,groupOnly:true,group:first,allowGroupSol:true,allowVision:true,credential:async()=>key,fetcher}
  assert.throws(()=>openGateway({groupOnly:true,path:f.path}))
  for(const group of [null,12345,'00001','name','12345\n']){
    assert.throws(()=>openGateway({...opts,group}))
  }
  assert.throws(()=>openGateway({...opts,groupOnly:false,directOnly:true,allowGroupSol:false}))
  const gw=openGateway(opts)
  t.after(()=>gw.close())
  const input=JSON.stringify({scope:'group',context:{},lines:[{text:'早上好',who:'群友1',at:true,self:false}]})
  const packet={format:'responses',body:{model:models[0],input,instructions:'测试',reasoning:{effort:'low'},
    text:{format:{type:'json_schema',name:'turn',strict:true,schema}},stream:false,store:false,max_output_tokens:320}}
  const picture={role:'user',content:[{type:'input_text',text:input},
    {type:'input_image',detail:'low',image_url:'data:image/jpeg;base64,/9j/3P/Z'}]}
  other.hold('other',null,7.5e6)
  f.book(first).hold('same',null,1.5e6)
  for(const body of [packet.body,{...packet.body,model:models[2]},{...packet.body,input:[picture]}]){
    await assert.rejects(gw.complete({...packet,body}),error=>!isRetryableModelFailure(error))
  }
  assert.equal(gw.calls,0)
  assert.equal(posts,0)
  other.settle('other',0)
  await assert.rejects(gw.complete(packet),isRetryableModelFailure)
  const price=packyRates(catalog(),models[0])
  const held=price(Buffer.byteLength(JSON.stringify(packet.body))+256,320)
  assert.equal(posts,1)
  assert.equal(direct.usage().day,(1.5e6+held)/1e6)
  gw.close()
  const charged=openGateway({...opts,fetcher:async(url,{body})=>{
    if(url===directory)return Response.json(catalog())
    return Response.json({model:JSON.parse(body).model,usage:{input_tokens:100,output_tokens:10}})
  }})
  t.after(()=>charged.close())
  await charged.complete(packet)
  const actual=price(100,10)
  assert.equal(direct.usage().day,(1.5e6+held+actual)/1e6)
  f.book(first).hold('last',null,6e6-held-actual)
  assert.throws(()=>f.book(first).hold('over',null,1),/group/)
  await assert.rejects(charged.complete(packet))
  assert.equal(charged.calls,1)
})
