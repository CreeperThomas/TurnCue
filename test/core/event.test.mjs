import test from 'node:test'
import assert from 'node:assert/strict'
import {parse,allowed,trigger,prompt} from '../../src/core/event.mjs'
const c={bot:'9',admin:'6',groups:['1'],privateUsers:['8'],triggerKeywords:['星星'],every:2}
const raw={post_type:'message',self_id:9,message_id:-41,message_type:'group',group_id:1,user_id:5,
  sender:{nickname:'甲'},message:[{type:'text',data:{text:'好'}}]}
test('自身、非白名单、身份冒用和非消息都丢弃',()=>{
  for(const patch of [{user_id:9},{group_id:7},{post_type:'notice'},{self_id:8},{user_id:null}])
    assert.equal(parse({...raw,...patch},c),null)
  assert.ok(allowed('P:6','6',c));assert.ok(allowed('P:8','8',c))
  assert.equal(allowed('P:6','8',c),false)
  assert.equal(allowed('G:7','6',c),false)
})
test('计数隔离由调用方按 origin 存储，其他触发重置',()=>{
  const e=parse(raw,c)
  assert.deepEqual(trigger(e,c,0),{reason:'ordinary',count:1})
  assert.deepEqual(trigger(e,c,1),{reason:'累计2条',count:0})
  assert.equal(trigger({...e,text:'星星'},c,1).reason,'kw')
  const at=parse({...raw,message:[...raw.message,{type:'at',data:{qq:'9'}},{type:'reply',data:{id:-8}}]},c)
  assert.equal(at.reply,'-8')
  assert.deepEqual(trigger(at,c,1),{reason:'@',count:0})
  assert.equal(prompt(at,'@','乙：“早”'),'[G:1 @] 甲：好 [引用 乙：“早”]')
  assert.equal(parse({...raw,message:'[CQ:at,qq=9]'},c).at,false)
})

test('拒绝隐式转换伪造的身份、提及和文本',()=>{
  assert.equal(parse({...raw,self_id:[9]},c),null)
  assert.equal(allowed('G:1',9,c),false)
  assert.equal(allowed(['G:1'],'5',c),false)
  assert.equal(parse({...raw,user_id:{toString:null}},c),null)
  assert.equal(parse({...raw,message:[{type:'at',data:{qq:[9]}}]},c),null)
  assert.equal(parse({...raw,message:[{type:'text',data:{text:['星星']}}]},c),null)
})

test('私聊只接受获准的发送者，触发后重置计数',()=>{
  const privateRaw={...raw,message_type:'private'}
  assert.equal(parse(privateRaw,c),null)
  const e=parse({...privateRaw,user_id:'8'},c)
  assert.equal(e.origin,'P:8')
  assert.deepEqual(trigger(e,c,1),{reason:'private',count:0})
  assert.equal(prompt(e,'private'),'[P:8] 甲：好')
})

test('缺失或损坏的白名单拒绝消息，字符串不能用子串匹配身份',()=>{
  for(const list of [undefined,null,{},'15',['1','5',null]]) {
    assert.equal(parse({...raw,message_type:'private'},{...c,privateUsers:list}),null)
    assert.equal(parse(raw,{...c,groups:list}),null)
  }
})

test('聊天保留提及，只有纯文本可交给记忆命令和学习',()=>{
  const segment=text=>({type:'text',data:{text}})
  const read=message=>parse({...raw,message},c)
  assert.equal(read(' /memory on ').memoryText,'/memory on')
  assert.equal(read([segment('我喜欢画画')]).memoryText,'我喜欢画画')
  for(const part of [{type:'at',data:{qq:'7'}},{type:'image'},{type:'reply',data:{id:3}},
    {type:'forward'},{type:'node'},null,{type:'text',data:{text:3}}]) {
    assert.equal(read([segment('/memory '),part,segment('on')]).memoryText,null)
    assert.equal(read([segment('我喜欢'),part,segment('画画')]).memoryText,null)
  }
  const chat=read([{type:'at',data:{qq:'9'}},segment('早')])
  assert.equal(chat.memoryText,null)
  assert.equal(trigger(chat,c).reason,'@')
  assert.equal(chat.text,'早')
  assert.equal(read('[CQ:reply,id=1]/memory on').memoryText,null)
  assert.equal(parse({...raw,message:'/memory on',raw_message:'[CQ:reply,id=1]/memory on'},c).memoryText,null)
  assert.equal(read([segment('我喜欢[CQ:image,file=x]画画')]).memoryText,null)
})
