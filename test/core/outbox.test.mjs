import test from 'node:test'
import assert from 'node:assert/strict'
import {splitReply,outbox} from '../../src/core/outbox.mjs'
test('拒绝空头、跨群、嵌套头和普通对话',()=>{
  for(const s of ['工作台内容','[P:1]\na','[G:1]\n[G:2]\n坏','[G:1]\n '])
    assert.deepEqual(splitReply('G:1',s),[])
  assert.deepEqual(splitReply('G:1','[G:1]\r\na\n\nb\n\nc'),['a','b\n\nc'])
})
test('同会话 FIFO，逐段至少等 1000ms，撤权丢弃，失败不堵队',async()=>{
  let t=0,live=true
  const seen=[], clock={now:()=>t,sleep:async n=>{t+=n}}
  const put=outbox(async(o,p)=>{if(p.text==='bad')throw Error('network');seen.push([t,p.text])},clock)
  const q=s=>put('P:2','[P:2]\n'+s,()=>live)
  await Promise.all([q('甲\n\n乙'),q('丙')])
  assert.deepEqual(seen,[[1000,'甲'],[2000,'乙'],[3000,'丙']])
  await assert.rejects(q('bad'),/network/)
  const old=q('旧');live=false;assert.equal(await old,0)
  live=true;assert.equal(await q('新'),1)
})
test('路由只接受规范字符串，拒绝隐式转换和无效编号',()=>{
  for(const origin of [['G:1'],{toString:()=>'G:1'},Symbol(),null,'G:01','P:0','G:-2','G:1 '])
    assert.deepEqual(splitReply(origin,typeof origin==='string'?'['+origin+']\n正文':'[G:1]\n正文'),[])
})
test('提前唤醒时复查时钟，等待中撤权则不发，语音也按原路延时发送',async()=>{
  let t=0,live=true
  const sent=[],valid=()=>live
  const clock={now:()=>t,sleep:async n=>{t+=Math.min(999,n);if(t>1000)live=false}}
  const put=outbox(async(...args)=>{sent.push([t,...args])},clock)
  assert.equal(await put('G:1','[G:1]\n正文',valid,'clip'),1)
  assert.equal(await put('G:1','[G:1]\n过期',valid),0)
  assert.deepEqual(sent,[[1000,'G:1',{audio:'clip'},valid]])
})
test('同一会话从上条发送完成起算，分段、作品链接与下一条语音分别再等一秒',async()=>{
  let time=0
  const sent=[]
  const clock={now:()=>time,sleep:async ms=>{time+=ms}}
  const put=outbox(async(origin,body)=>{
    sent.push([time,body])
    await Promise.resolve()
    time+=275
  },clock)
  const results=await Promise.all([
    put('G:1','[G:1]\n做好啦\n\nhttps://example.invalid',()=>true),
    put('G:1','[G:1]\n语音',()=>true,'clip')
  ])
  assert.deepEqual(results,[2,1])
  assert.deepEqual(sent,[
    [1000,{text:'做好啦'}],[2275,{text:'https://example.invalid'}],[3550,{audio:'clip'}]
  ])
})
test('第二段最后一毫秒撤权，首段保留且第二段取消',async()=>{
  let time=0
  const sent=[]
  const clock={now:()=>time,sleep:async ms=>{time+=Math.min(999,ms)}}
  const put=outbox((_,body)=>sent.push(body.text),clock)
  assert.equal(await put('P:2','[P:2]\n甲\n\n乙',()=>time<1999),1)
  assert.deepEqual(sent,['甲'])
})
test('首段计入本轮已耗时间，补足一秒并复查提前唤醒和撤权',async()=>{
  let t=450,live=true
  const sent=[],waits=[]
  const clock={now:()=>t,sleep:async n=>{waits.push(n);t+=Math.min(549,n);if(t>=4000)live=false}}
  const put=outbox((_,body)=>sent.push([t,body]),clock)
  const enqueue=at=>put('G:1','[G:1]\n在吗',()=>live,undefined,at)
  assert.equal(await enqueue(0),1)
  assert.deepEqual(waits,[550,1])
  t=2500
  assert.equal(await enqueue(1100),1)
  assert.deepEqual(waits,[550,1])
  t=3900
  assert.equal(await enqueue(3000),0)
  assert.deepEqual(sent,[[1000,{text:'在吗'}],[2500,{text:'在吗'}]])
})
test('耗时已足的首段仍尊重上次完成时间，分段、失败和排队后都留一秒',async()=>{
  let t=2000
  const sent=[]
  const clock={now:()=>t,sleep:async n=>{t+=n}}
  const put=outbox(async(_,body)=>{
    sent.push([t,body.text])
    t+=250
    if(body.text==='失败')throw Error('send failed')
  },clock)
  const enqueue=text=>put('G:1','[G:1]\n'+text,()=>true,undefined,100)
  assert.equal(await enqueue('甲\n\n乙'),2)
  t+=100
  const failure=enqueue('失败')
  const queued=enqueue('丙')
  await assert.rejects(failure,/send failed/)
  assert.equal(await queued,1)
  await assert.rejects(enqueue('失败'),/send failed/)
  await enqueue('丁')
  assert.deepEqual(sent,[[2000,'甲'],[3250,'乙'],[4500,'失败'],[5750,'丙'],[7000,'失败'],[8250,'丁']])
})
test('首段只借用本会话的时间，兼容默认等待和语音，异常时间不缩短等待',async()=>{
  let t=1200
  const sent=[]
  const clock={now:()=>t,sleep:async n=>{t+=n}}
  const put=outbox((origin,body)=>sent.push([t,origin,body]),clock)
  await put('P:1','[P:1]\n原样',()=>true)
  await put('G:2','[G:2]\n别群',()=>true,undefined,0)
  await put('P:1','[P:1]\n音频',()=>true,'voice',0)
  assert.deepEqual(sent,[[2200,'P:1',{text:'原样'}],[2200,'G:2',{text:'别群'}],[3200,'P:1',{audio:'voice'}]])
  for(const at of [undefined,null,'0',NaN,-Infinity,Infinity,-500,Number.MAX_SAFE_INTEGER]){
    t+=2000
    const before=t
    assert.equal(await put('P:1','[P:1]\n等一秒',()=>true,undefined,at),1)
    assert.equal(t-before,1000)
  }
})
