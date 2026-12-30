import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {openPrivate} from '../../src/private/session.mjs'
import {privateWriter} from '../../src/core/models.mjs'
const actor='56123',origin='P:'+actor
const result=draft=>({status:'completed',output:[{type:'message',role:'assistant',content:[
  {type:'output_text',text:JSON.stringify({draft})}]}]})
function fixture(t,{delay,progress=false,uncertain=false}={}){
  let at=1700000000000,reads=0,stops=0,seq=0,enabled=true
  const sent=[],calls=[],tasks=[]
  const tools={capable:f=>enabled&&(f!=='progress'||progress),pressure:()=>0,
    lookup:async(text,{authorize})=>{
      assert.ok(await authorize())
      reads++
      return {fact:'上海最高降水概率70%',date:'2026-12-31',source:'Open-Meteo',dynamic:true,weather:true,rain:70}
    }}
  const room=openPrivate({clock:{now:()=>at,sleep:async ms=>{at+=ms}},tools,adminPeer:actor,bound:true,
    writer:privateWriter.id,studyGrant:async valid=>valid(),onUncertain:()=>{stops++;enabled=false},
    timers:{setTimeout(fn,ms){const task={fn,ms};tasks.push(task);return task},clearTimeout(task){if(task)task.deleted=true}},
    complete:async req=>{
      const payload=JSON.parse(req.body.input)
      calls.push(payload)
      if(delay)await delay
      return result(payload.context.reference?'记得带伞哦，有70%的降雨概率。':'我在听呢')
    },
    send:async(_,packet,valid)=>{
      if(!valid())return
      sent.push(packet.text)
      return uncertain?undefined:{ok:true,id:String(500+sent.length)}
    }})
  room.approve(actor)
  t.after(()=>room.close())
  return {sent,calls,room,get reads(){return reads},get stops(){return stops},disable:()=>{enabled=false},
    async tick(){await flush();at+=4000;tasks.find(x=>x.ms===4000&&!x.deleted)?.fn();await flush()},
    msg:text=>room.handle({origin,actor,source:String(++seq),text})}
}
test('普通私聊直达角色，实时信息独立取证，角色只看事实，不自行填来源',async t=>{
  const f=fixture(t)
  await f.msg('今天有点累了')
  assert.equal(f.reads,0)
  await f.msg('上海明天会下雨吗？')
  assert.equal(f.reads,1)
  assert.equal(f.calls.length,2)
  assert.equal(f.calls[1].context.reference,'上海最高降水概率70%')
  assert.match(f.sent.at(-1),/70%.*Open-Meteo.*12月31日/)
})
test('慢查询进度只发一次，不算最终送达。丢失回执或关闭权限不能再发',async t=>{
  for(const stop of ['unknown','off','ok']){
    const wait=Promise.withResolvers()
    const f=fixture(t,{progress:true,delay:wait.promise,uncertain:stop==='unknown'})
    const p=f.msg('上海明天会下雨吗？')
    await f.tick()
    assert.equal(f.sent.length,1)
    if(stop==='off')f.disable()
    wait.resolve()
    const r=await p
    assert.equal(f.stops,stop==='unknown'?1:0)
    assert.equal(f.sent.length,stop==='ok'?2:1)
    assert.equal(r.sent,stop==='ok')
    if(stop==='ok')assert.match(f.sent[1],/Open-Meteo/)
  }
})

test('否定传图的配文拒绝上传，能不能帮看不误拒绝',async()=>{
  const {declinePicture}=await import('../../src/private/picture.mjs')
  for(const text of ['不上传','不上云','仅限本机','只在本机识别','不 外 传','能不能不发给模型','不要联网','本地处理就好'])assert.equal(declinePicture(text),true,text)
  for(const text of ['能不能帮我看看','可不可以看一下右边','你觉得好不好看'])assert.equal(declinePicture(text),false,text)
})
