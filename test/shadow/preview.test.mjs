import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadow} from '../../src/shadow/preview.mjs'

function setup(model){
  let time=0,stops=0
  const shadow=createShadow({model,now:()=>time,stop:()=>stops++})
  function turn(text,patch={}){
    shadow.accept({who:'群友1',text,ms:time,at:false,otherAt:false,blocked:false,...patch})
  }
  const view=()=>shadow.preview().rows
  function after(ms){time+=ms;return view().at(-1)}
  return {turn,view,after,shadow,stops:()=>stops}
}
test('明确邀请也至少要等 1000ms，普通邀约冷却，直接点名除外',()=>{
  const {turn,after}=setup()
  turn('大家觉得先拼哪里？')
  assert.equal(after(999).draft,'')
  const row=after(1)
  assert.equal(row.decision,'speak')
  assert.match(row.draft,/角/)
  assert.equal(row.source,'rules')
  turn('大家觉得先拼哪里？')
  assert.equal(after(1000).decision,'skip')
  turn('先拼哪里？',{at:true})
  assert.equal(after(1000).decision,'speak')
})
test('群里忙会先等，静下来再判断；无邀请的日常消息不打扰模型',()=>{
  let n=0
  const {turn,after}=setup(()=>{n++})
  turn('我取快递去了')
  assert.equal(after(900).decision,'skip')
  turn('我刚吃完饭',{who:'群友2'})
  assert.equal(after(2000).decision,'wait')
  assert.equal(after(5001).decision,'skip')
  assert.equal(n,0)
})
test('新消息抢先到达时取消旧草稿；模型即使迟到返回也不能复活',async()=>{
  let finish,signal
  const {turn,after,view}=setup((_,s)=>{signal=s;return new Promise(r=>finish=r)})
  turn('推荐一个小游戏？',{at:true})
  assert.equal(after(1000).decision,'wait')
  turn('别开玩笑，我现在难受')
  assert.ok(signal.aborted)
  finish({decision:'speak',draft:'迟到的玩笑'})
  await new Promise(r=>setImmediate(r))
  assert.ok(view().every(row=>row.draft===''&&row.decision==='skip'))
  turn('大家觉得先拼哪块？')
  assert.equal(after(950).decision,'skip')
})
test('群内叫停只清除本人预览，撤回和过期不保留正文',()=>{
  const {turn,after,shadow,view,stops}=setup()
  turn('谁能帮我看看？')
  shadow.accept({recall:true})
  assert.deepEqual(view(),[])
  turn('测试消息')
  assert.equal(after(90001),undefined)
  turn('/shadow off')
  assert.equal(stops(),0)
  turn('还在吗？')
  assert.deepEqual(view(),[])
  turn('大家觉得先拼哪里？',{who:'群友2'})
  turn('停止预览')
  assert.equal(after(1000).who,'群友2')
  assert.equal(view().at(-1).decision,'speak')
  turn('/memory resume')
  turn('还在吗？',{at:true})
  assert.equal(view().at(-1).who,'群友1')
})
test('预览不接受群管理身份，保留其他人的独立请求，清除含本人发言的模型上下文',async()=>{
  let active
  const {turn,view,after,stops}=setup((lines,signal)=>{
    active=signal
    return new Promise(resolve=>signal.addEventListener('abort',()=>resolve({decision:'skip',draft:''})))
  })
  turn('起个名字吧？',{at:true})
  after(1000)
  turn('停止观察',{who:'群友2'})
  assert.equal(active.aborted,false)
  turn('／ＳＨＡＤＯＷ　ｏｆｆ')
  assert.equal(active.aborted,true)
  assert.deepEqual(view(),[])
  assert.equal(stops(),0)
})
test('模型只能读取未被隔离的文字，窗口最多八行，不把其他成员之间的对话传给模型',async()=>{
  const seen=[]
  const {turn,after,view}=setup(async lines=>{seen.push(lines);return {decision:'speak',draft:'叫小橘吧。'}})
  for(let i=0;i<10;i++)turn('约个周末'+i)
  turn('已隐藏',{blocked:true})
  turn('别人的话',{otherAt:true})
  turn('这只橘猫取个什么名字好？',{at:true})
  after(1000)
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(seen[0].map(x=>x.text),['这只橘猫取个什么名字好？'])
  assert.equal(view().length,8)
  assert.equal(view().at(-1).source,'model')
  assert.equal(view().at(-1).draft,'叫小橘吧。')
})
test('本机模型可以主动保持沉默；模型故障只降级为规则预览',async()=>{
  for(const action of ['skip','error']){
    const {turn,after}=setup(async()=>{
      if(action==='error')throw Error('HIDDEN')
      return {decision:'skip',draft:''}
    })
    turn('大家觉得先拼哪里？')
    after(1000)
    await new Promise(r=>setImmediate(r))
    const row=after(30)
    assert.equal(row.source,action==='skip'?'model':'fallback')
    if(action==='skip')assert.equal(row.draft,'')
    else assert.match(row.draft,/角/)
    assert.doesNotMatch(JSON.stringify(row),/HIDDEN/)
  }
})
