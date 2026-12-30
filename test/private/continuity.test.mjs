import assert from 'node:assert/strict'
import test from 'node:test'
import {openPrivate} from '../../src/private/session.mjs'
import {draftFor} from '../../src/private/dialogue.mjs'
import {setImmediate as flush} from 'node:timers/promises'
const actor='90123',origin='P:'+actor
const answer=text=>({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({decision:'speak',draft:text})}]}]})
function setup(t,{pause=0,draft='还想再来一局么～'}={}){
  let ms=1780000000000,seq=1
  const sent=[],requests=[],pending=[]
  const clock={now:()=>ms,sleep:async n=>{ms+=n}}
  const room=openPrivate({bound:true,clock,debounce:pause,wait:()=>new Promise(done=>pending.push(done)),
    complete:async req=>{requests.push(req.body);return answer(draft)},
    send:async(dest,pkt)=>{sent.push(pkt.text);return {ok:true,id:String(++seq)}}})
  t.after(()=>room.close())
  room.approve(actor)
  const say=(text,id=++seq)=>room.handle({actor,origin,text,source:String(id)})
  const recall=id=>room.handle({actor,origin,recall:true,source:String(id)})
  return {say,recall,room,sent,requests,pending,advance:n=>ms+=n,lines:()=>JSON.parse(requests.at(-1).input).lines}
}
test('仅绑定私聊在开启记忆后可跨 5 分钟追问，满 45 分钟、关记忆或撤回不残留旧话',async t=>{
  const f=setup(t)
  await f.say('第一次见面')
  f.advance(32_000)
  await f.say('第二句')
  assert.equal(f.lines().length,1)
  await f.say('/memory on')
  await f.say('我负责拼天空，先找屋檐')
  f.advance(5*60_000)
  await f.say('那接下来呢')
  assert.deepEqual(f.lines().map(x=>x.self),[false,true,false])
  f.advance(45*60_000)
  await f.say('今天换张图',505)
  assert.equal(f.lines().length,1)
  await f.recall(505)
  await f.say('记得刚才吗')
  assert.equal(f.lines().length,1)
  await f.say('/memory off')
  await f.say('开始啦')
  assert.equal(f.lines().length,1)
})
test('最近 40 条含已确认的回答，短输入合并后只调用和发言各一次',async t=>{
  const f=setup(t,{pause:1100})
  await f.say('/memory on')
  const batch=['先等等呀','我想到一个点子','我们玩拼图吧'].map(s=>f.say(s))
  await flush()
  assert.equal(f.pending.length,3)
  assert.equal(f.requests.length,0)
  f.pending.splice(0).forEach(r=>r())
  await Promise.all(batch)
  assert.deepEqual(f.lines().map(x=>x.text),['先等等呀','我想到一个点子','我们玩拼图吧'])
  assert.equal(f.sent.length,1)
  assert.equal(f.requests.length,1)
  const g=setup(t)
  await g.say('/memory on')
  for(let i=0;i<24;i++)await g.say('轮到第'+i+'回了')
  assert.equal(g.lines().length,40)
  assert.equal(g.lines().at(-1).text,'轮到第23回了')
})
test('合并窗口内撤回或停聊不会调用模型，也不发送',async t=>{
  for(const op of ['recall','stop']){
    const f=setup(t,{pause:1250})
    const a=f.say('我要说一件事',111)
    await flush()
    if(op==='recall')await f.recall(111)
    else await f.say('/memory stop')
    f.pending.forEach(r=>r())
    await a
    assert.equal(f.requests.length+f.sent.length,0)
  }
})
test('私聊增至 260，按最终 UTF-8 字节舍弃最早整行，最后问题和角色对齐',async()=>{
  let body
  const rows=Array.from({length:30},(_,i)=>({text:'真的很喜欢'.repeat(50)+i,self:i%2===0,ms:i*51000}))
  const status={introduced:true,memory:true,family:'chuhua-v1',memories:['共同经历：推理游戏'] }
  const result=await draftFor(rows,status,async req=>{body=req.body;return answer('谜'.repeat(260))},new AbortController().signal,{bound:true})
  assert.equal(result.draft?.length,260)
  const {lines,context}=JSON.parse(body.input)
  assert.ok(lines.length>8&&lines.length<30)
  assert.ok(Buffer.byteLength(JSON.stringify(body))<=16384)
  assert.equal(lines.at(-1).text,rows.at(-1).text)
  assert.deepEqual(lines.map(x=>x.self),rows.slice(-lines.length).map(x=>x.self))
  assert.deepEqual(context.memories,status.memories)
  assert.equal((await draftFor(rows,status,async()=>answer('谜'.repeat(261)),new AbortController().signal,{bound:true})).decision,'skip')
})
test('明确留下的边界优先于喊累时的家庭玩笑',async()=>{
  const status={introduced:true,memory:true,family:'chuhua-v1',memories:['对方不喜欢被调侃']}
  let body
  await draftFor([{text:'我累了',self:false,ms:1}],status,async req=>{
    body=req.body
    return answer('想歇一会儿就歇一会儿吧～')
  },new AbortController().signal,{bound:true})
  assert.match(body.instructions,/别打趣/)
  assert.doesNotMatch(body.instructions,/两人具体的小动作|谁负责看钟/)
})
test('连续指定两次 Grok，未提交时仅发末条，停聊撤销等待中的请求',async t=>{
  const waits=[],calls=[]
  let ms=1780000000000,seq=100
  const room=openPrivate({bound:true,features:{grok:true,adult:false},debounce:1200,
    clock:{now:()=>ms,sleep:async n=>{ms+=n}},wait:(n)=>new Promise(done=>waits.push({done,n})),
    complete:async r=>{calls.push(r);return {choices:[{finish_reason:'stop',message:{role:'assistant',content:'{"decision":"speak","draft":"那来猜个谜吧"}'}}]}},
    send:async()=>({ok:true,id:String(++seq)})})
  t.after(()=>room.close())
  room.approve(actor)
  const say=text=>room.handle({actor,origin,text,source:String(++seq)})
  const a=say('/grok 最初的问题'),b=say('/grok 最后的问题')
  await flush()
  assert.deepEqual(waits.map(x=>x.n),[1200,1200])
  waits.splice(0).forEach(x=>x.done())
  const pair=await Promise.all([a,b])
  assert.deepEqual(pair.map(x=>x.sent),[false,true])
  assert.equal(calls.length,1)
  assert.equal(JSON.parse(calls[0].body.messages[1].content).lines[0].text,'最后的问题')
  const c=say('/grok 停聊前的问题')
  await say('/memory stop')
  waits.forEach(x=>x.done())
  await c
  assert.equal(calls.length,1)
})

test('刚发午饭照片时不再追问菜单，真正问吃什么仍能正常作答',async()=>{
  const {groundedReply}=await import('../../src/private/picture.mjs')
  const ask={decision:'speak',draft:'来啦～今天中午吃什么好吃的？我先听听菜单解解馋'}
  for(const missed of [true,false]){
    assert.doesNotMatch(groundedReply(ask,'吃午饭啦',missed).draft,/吃什么|菜单/)
    assert.equal(groundedReply(ask,'你想吃什么',missed),ask)
    assert.equal(groundedReply({decision:'skip'},'吃午饭啦',missed).decision,'skip')
  }
  const reaction={decision:'speak',draft:'鸳鸯锅哎，我先占红汤那半边～'}
  assert.equal(groundedReply(reaction,'吃午饭啦',false),reaction)
  assert.doesNotMatch(groundedReply({decision:'speak',draft:'我看见那锅米粉啦'},'吃午饭啦',true).draft,/我看见|米粉/)
})
