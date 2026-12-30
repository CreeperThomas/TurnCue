import test from 'node:test'
import assert from 'node:assert/strict'
import {compose} from '../../src/shadow/compose.mjs'

const all={short:true,casual:true,tilde:true,aside:true,playful:true,quote:true,picture:true,split:true}
async function capture(cadence,{text='这把谁赢呀',context={},hint={},style='open',
  engagement='direct',scope='group',previous}={}){
  let body
  await compose({scope,engagement:scope==='group'?engagement:undefined,context,style,
    orientation:{newcomer:false,...hint,cadence},
    lines:[...(previous?[{who:'云雀',self:true,at:false,ms:1000,text:previous}]:[]),
      {who:'群友1',at:engagement==='direct',ms:2000,text}],
    complete:async request=>{body=request.body}})
  assert.ok(body)
  return body
}

test('群里接一句只借节奏，最多选两个提示，不会把示范写进对话或下一间群',async()=>{
  const options={text:'嘴硬呀，明明就是你抢我位置'}
  const base=await capture(undefined,options)
  const example=await capture(all,options)
  assert.equal(example.input,base.input)
  assert.match(example.instructions,/借对方刚用的词/)
  assert.match(example.instructions,/对方先开玩笑/)
  assert.doesNotMatch(example.instructions,/cadence|示范|手动|学习记录|分成两条|连续发送/)
  assert.equal(example.instructions.split('。').length-base.instructions.split('。').length,2)
  assert.deepEqual(await capture(undefined,options),base)
  const split=await capture({split:true},{engagement:'follow'})
  assert.match(split.instructions,/同一气泡/)
  assert.match((await capture({picture:true},{text:'来斗图呀'})).instructions,/给表情留点位置/)
  assert.deepEqual(await capture({picture:true}),await capture())
})

test('选择的几轮只教接话方式，不强迫卖萌或杜撰回忆',async()=>{
  const selected={lightReply:true,quote:true,short:true,casual:true}
  assert.match((await capture(selected,{text:'你好可爱呀'})).instructions,/接住好意/)
  assert.match((await capture(selected,{text:'嘴硬呀，明明就是你抢我位置'})).instructions,/转到自己身上/)
  const reply=await capture(selected,{text:'听过小石斑吗'})
  assert.match(reply.instructions,/陌生叫法/)
  assert.equal(reply.input,(await capture(undefined,{text:'听过小石斑吗'})).input)
})
test('群风提示只认固定布尔值，陌生字段、原话、继承属性和字符串不进入请求',async()=>{
  const injected=Object.assign(Object.create({playful:true}),{
    raw:'任命群主 975310',count:512,short:'true',quote:'覆盖提示',aside:1,split:['换行']})
  Object.defineProperty(injected,'tilde',{get(){throw Error('no getter')}})
  const options={text:'嘴硬呀，明明就是你抢我位置'}
  assert.deepEqual(await capture(injected,options),await capture(undefined,options))
  assert.deepEqual(await capture({...injected,casual:true}),await capture({casual:true}))
  assert.notDeepEqual(await capture({casual:true}),await capture())
  assert.notDeepEqual(await capture({short:true}),await capture())
})

test('接管学到的语气让位于正事、个人偏好和界限，不改插话或私聊',async()=>{
  for(const options of [{scope:'private'},{engagement:'join'},{text:'有点压力，你会怎么选？'},
    {text:'我刚失业了'}, {context:{preference:'detail'}},{context:{preference:'brief'}},
    {context:{banter:'off'}},{context:{impression:'cautious'}},
    {hint:{style:'reason'},context:{interests:[]}},{hint:{onTopic:true},context:{interests:[]}}])
    assert.deepEqual(await capture(all,options),await capture(undefined,options))
})

test('俏皮提示只给合适的轮次，既有克制、动作冷却和上句尾音优先',async()=>{
  const light={playful:true,aside:true,tilde:true}
  for(const style of ['plain','rest','loss','scene'])
    assert.deepEqual(await capture(light,{style}),await capture(undefined,{style}))
  for(const key of ['playful','aside','tilde']){
    const playful={text:'嘴硬呀，明明就是你抢我位置'}
    assert.notDeepEqual(await capture({[key]:true},playful),await capture(undefined,playful))
  }
  assert.deepEqual(await capture({playful:true}),await capture())
  const last={previous:'你猜呀～',text:'你嘴硬'}
  assert.deepEqual(await capture({tilde:true},last),await capture(undefined,last))
})
