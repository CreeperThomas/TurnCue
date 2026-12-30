import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openGroupLimits} from '../../src/bridge/group-limits.mjs'

const room='12345678901',other='12345678902',actor='98765432109'
function storage(t){
  const dir=mkdtempSync(join(tmpdir(),'qq-rates-')),path=join(dir,'usage.sqlite')
  const handles=[]
  t.after(()=>{
    for(const h of handles)h.close()
    rmSync(dir,{recursive:true,force:true})
  })
  let ms=0
  const add=h=>{handles.push(h);return h}
  return {path,open:extra=>add(openGroupLimits(path,{extra,now:()=>ms})),at:value=>{ms=value},
    db:()=>add(new DatabaseSync(path))}
}

test('个人额度跨群、跨重启，调用和发送独立，按当前目的群取限',t=>{
  const f=storage(t),a=f.open(),b=f.open(true)
  for(const [kind,base,extra] of [['call',6,4],['send',5,3]]){
    for(let i=0;i<extra;i++)assert.equal(a.take(kind,room,actor),true)
    assert.equal(b.take(kind,other,actor),false)
    for(let i=extra;i<base;i++)assert.equal(a.take(kind,room,actor),true)
    assert.equal(f.open().take(kind,room,actor),false)
    assert.equal(b.take(kind,other,'11111'),true)
  }
  a.close();b.close()
  const c=f.open()
  assert.equal(c.take('call',room,actor),false)
  assert.equal(c.take('send',room,actor),false)
  f.at(60_000)
  assert.equal(c.take('call',room,actor),true)
  assert.equal(f.db().prepare('SELECT COUNT(*) AS n FROM group_rate').get().n,1)
})

for(const extra of [false,true])test((extra?'新增群':'原群')+'单群与全群三层限流同时生效，拒绝不占位',t=>{
  const f=storage(t),take=f.open(extra).take,third=f.open(true)
  for(const [kind,perRoom,total] of [['call',extra?8:10,20],['send',extra?6:8,16]]){
    for(let i=0;i<total;i++){
      const id=String(10000+Math.floor(i/perRoom))
      assert.equal(take(kind,id,String(20000+i)),true)
      if((i+1)%perRoom===0)assert.equal(take(kind,id,'33333'),false)
    }
    assert.equal(third.take(kind,other,actor),false)
    assert.equal(f.open().take(kind,room,'44444'),false)
  }
  assert.equal(f.db().prepare('SELECT COUNT(*) AS n FROM group_rate').get().n,36)
})

test('采用滚动一分钟，过整分钟不重置；时钟回退或无效时关闭',t=>{
  const f=storage(t),limits=f.open(true)
  const send=()=>limits.take('send',room,actor)
  f.at(59_000)
  assert.equal(send(),true)
  f.at(59_999)
  assert.equal(send(),true)
  f.at(58_999)
  assert.equal(send(),false)
  for(const ms of [NaN,Infinity,-1,0.1,Number.MAX_SAFE_INTEGER+1]){
    f.at(ms)
    assert.equal(send(),false)
  }
  f.at(60_000)
  assert.equal(send(),true)
  assert.equal(send(),false)
  f.at(118_999)
  assert.equal(send(),false)
  f.at(119_000)
  assert.equal(send(),true)
  assert.equal(send(),false)
  f.at(119_999)
  assert.equal(send(),true)
})

test('只留独立的群与账号摘要，不接受非数字、伪造的操作或失效数据库',t=>{
  const f=storage(t),limits=f.open()
  for(const id of [null,undefined,12345,{},[],false,'','12345\n','01234','文字','1234567890123']){
    assert.equal(limits.take('call',id,actor),false)
    assert.equal(limits.take('send',room,id),false)
  }
  for(const kind of ['invalid','__proto__',null,[],3])assert.equal(limits.take(kind,room,actor),false)
  assert.equal(limits.take('send',room,actor),true)
  const db=f.db(),rows=db.prepare('SELECT * FROM group_rate').all()
  assert.equal(rows.length,1)
  assert.deepEqual(Object.keys(rows[0]),['kind','room','person','at'])
  assert.equal(rows[0].room.length,32)
  assert.equal(rows[0].person.length,32)
  const bytes=readFileSync(f.path)
  for(const id of [room,actor])assert.equal(bytes.includes(id),false)
  db.exec("CREATE TRIGGER deny BEFORE INSERT ON group_rate BEGIN SELECT RAISE(FAIL,'disk'); END")
  f.at(60_000)
  assert.equal(limits.take('call',room,actor),false)
  // Failed inserts must roll back the deletion in the same transaction.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM group_rate').get().n,1)
  db.exec('DROP TRIGGER deny; DROP TABLE group_rate')
  assert.equal(limits.take('send',room,actor),false)
  limits.close()
  assert.equal(limits.take('send',room,actor),false)
  assert.throws(()=>openGroupLimits(''))
  assert.throws(()=>openGroupLimits(f.path,{extra:1}))
  assert.throws(()=>openGroupLimits(join(f.path,'missing')))
})

test('独立进程共用同一账号额度，文件随后重开仍有效',async t=>{
  const f=storage(t)
  const url=new URL('../../src/bridge/group-limits.mjs',import.meta.url)
  const main=`import {openGroupLimits} from '${url.href}'
    const [,path,room,actor]=process.argv
    const limits=openGroupLimits(path,{now:()=>0})
    let count=0
    for(let i=0;i<6;i++)if(limits.take('call',room,actor))count++
    console.log(count)
    limits.close()`
  const workers=await Promise.all([room,other].map(id=>
    promisify(execFile)(process.execPath,['--input-type=module','-e',main,f.path,id,actor])))
  assert.equal(workers.reduce((n,w)=>n+Number(w.stdout),0),6)
  assert.equal(f.open().take('call',room,actor),false)
})
