import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as idle } from 'node:timers/promises'
import { createAstraPreview } from '../../src/shadow/astra.mjs'

const completed = (decision, draft='') => ({status:'completed',output:[{
  type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({decision,draft})}]
}]})

function fixture(answer) {
  let time=0
  const calls=[]
  const preview=createAstraPreview({now:()=>time,complete:(payload,signal)=>{
    calls.push({payload,signal})
    return answer(payload,signal)
  }})
  const say=(text,opts={})=>preview.accept({text,who:'群友1',ms:time,at:false,otherAt:false,...opts})
  const view=()=>preview.preview().rows.at(-1)
  async function after(ms) {time+=ms;view();await idle();return view()}
  return {after,say,view,calls}
}

test('Astra 对同一条邀请只判断一次，同时给草稿，仅带上本段化名文本',async()=>{
  const {after,say,calls}=fixture(()=>completed('speak','选绿色，和米白底更搭'))
  say('跳过这一段',{otherAt:true})
  say('封面是米白色的',{name:'真实名',id:'隐藏编号'})
  say('蓝色还是绿色？',{at:true})
  assert.equal((await after(999)).decision,'wait')
  assert.equal(calls.length,0)
  const row=await after(1)
  assert.equal(row.decision,'speak')
  assert.equal(row.draft,'选绿色，和米白底更搭')
  await after(4000)
  assert.equal(calls.length,1)
  const [{payload:p}]=calls
  assert.equal(p.model,'gpt-6.3-astra')
  assert.equal(p.store,false)
  assert.equal(p.tools,undefined)
  assert.equal(p.text.format.strict,true)
  assert.equal(JSON.parse(p.input).length,2)
  assert.doesNotMatch(JSON.stringify(p),/跳过这一段|真实名|隐藏编号/)
})
test('对方在问别人、停聊、普通寒暄、凭证及已遮挡消息不交模型',async()=>{
  for(const [body,opts] of [['大家觉得呢？',{otherAt:true}],['别回了？',{at:true}],['不用回了',{at:true}],['不要插话',{at:true}],['收到'],['验证码是多少？'],['帮忙看看？',{blocked:true}]]){
    const {after,say,calls}=fixture(()=>completed('speak','不应出现'))
    say(body,opts)
    assert.equal((await after(900)).decision,'skip')
    assert.equal(calls.length,0)
  }
})
test('半句话可以等，别人已解决可以跳过，两个结果都没有草稿和自动补问',async()=>{
  for(const d of ['wait','skip']){
    const {after,say,calls}=fixture(()=>completed(d,'不发送'))
    say('大家觉得这个怎么样？')
    const row=await after(1000)
    assert.equal(row.decision,d)
    assert.equal(row.draft,'')
    await after(10000)
    assert.equal(calls.length,1)
  }
})
test('请求错误、拒绝、截断、非法路由或过期回复都不换模型或发规则草稿',async()=>{
  for(const answer of [()=>{throw Error('不可见')},()=>({status:'incomplete'}),()=>({status:'completed',output:[]}),
    ()=>completed('speak','[G:123456]转发'),()=>completed('speak','大家觉得选哪一个？')]){
    const {after,say,calls}=fixture(answer)
    say('大家觉得选哪一个？')
    assert.equal((await after(1000)).draft,'')
    assert.equal(calls.length,1)
  }
  let done
  const {after,say,calls,view}=fixture(()=>new Promise(resolve=>done=resolve))
  say('谁能帮我选一下？')
  await after(1000)
  say('不用了，选好了')
  assert.equal(calls[0].signal.aborted,true)
  done(completed('speak','这条过期了'))
  await idle()
  assert.equal(view().draft,'')
})
test('服务忽略取消信号，超过 20 秒的草稿仍丢弃',async()=>{
  let done
  const {after,say,calls,view}=fixture(()=>new Promise(resolve=>done=resolve))
  say('大家觉得哪个配色好？')
  await after(1000)
  await after(20001)
  done(completed('speak','蓝色'))
  await idle()
  assert.equal(view().decision,'skip')
  assert.equal(view().draft,'')
  assert.equal(calls.length,1)
})
