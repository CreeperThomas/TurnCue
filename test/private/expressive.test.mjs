import assert from 'node:assert/strict'
import test from 'node:test'
import {openPrivate} from '../../src/private/session.mjs'

// The provider deliberately overuses one ending. Count the replies that
// actually got receipts, not requests, skipped turns or media decodes.
const actor='61083',origin='P:'+actor
const sample='我就当是给我夹的啦～ 哼哼'
const image={media:'image'}

async function familiar(t){
  let ms=1780000000000,seq=200,draft
  const requests=[],sent=[]
  const room=openPrivate({bound:true,features:{media:true},
    clock:{now:()=>ms,sleep:async n=>{ms+=n}},
    prepare:async()=>({frames:['synthetic'],seconds:[0]}),
    async complete(request){
      requests.push(request.body)
      const text=JSON.stringify(draft?{decision:'speak',draft}:{decision:'skip',draft:''})
      return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
    },
    async send(route,packet,valid){
      assert.equal(route,origin)
      assert.ok(valid())
      sent.push(packet.text)
      return {ok:true,id:String(++seq)}
    }})
  t.after(()=>room.close())
  room.approve(actor)
  async function say(text,answer,extra={}){
    draft=answer
    const before=sent.length
    const result=await room.handle({actor,origin,text,source:String(++seq),...extra})
    assert.equal(result.sent,!!answer,text)
    assert.equal(sent.length-before,answer?1:0)
    return sent[before]
  }
  await say('/memory on')
  for(let day=0;day<3;day++){
    if(day)ms+=86_400_000
    await say('今天试试拼图吧','我先找灯塔')
    await say('和你聊天很开心','明天继续找小船')
  }
  assert.ok(room.status(actor).familiarity>=.5)
  await say('/memory remember 我喜欢芒果布丁')
  assert.ok(room.status(actor).memories.includes('对方喜欢芒果布丁'))
  await say('灯塔右边有个小黑点','我猜是那条小船')
  return {say,requests}
}

test('熟人私聊图文交替，连续三条已确认回复收起哼哼，沉默不算一次',async t=>{
  const {say,requests}=await familiar(t)
  assert.equal(await say('吃火锅啦，给你夹块肉',sample,image),sample)
  const photo=requests.at(-1)
  const input=JSON.parse(photo.input[0].content[0].text)
  assert.deepEqual(input.context,{})
  assert.deepEqual(input.lines.map(line=>line.text),['吃火锅啦，给你夹块肉'])
  assert.doesNotMatch(JSON.stringify(photo),/芒果布丁|灯塔|小船|61083/)
  await say('等等，还有一盘')
  for(const [question,body,extra] of [
    ['再给你一颗丸子','那这颗我收下了'],
    ['给你看看我的蘸料','我选左边那碗',image],
    ['最后一块豆腐也给你','这回可轮到我了']
  ]){
    const reply=await say(question,body+'～ 哼哼',extra)
    assert.ok(reply.startsWith(body),reply)
    assert.doesNotMatch(reply,/哼哼/u)
  }
  assert.equal(await say('给你夹一块牛肉，馋了吧（坏笑',sample),sample)
})

test('熟人主动逗她也能只接正文，不自动附加动作和语气词',async t=>{
  const {say}=await familiar(t)
  const body='那我就挑最大的那块'
  assert.equal(await say('这盘牛肉你敢不敢先挑（坏笑',body),body)
})

test('认真说事或已经拒绝调侃，去掉卖萌的尾巴仍保留答复',async t=>{
  for(const optOut of [false,true]){
    const {say}=await familiar(t)
    if(optOut)await say('以后别拿我开玩笑')
    const message=optOut?'来吃火锅啦':'这件事我想认真说一下'
    const body=optOut?'你先慢慢吃':'我在听，你慢慢说'
    assert.equal(await say(message,body+'～ 哼哼'),body)
  }
})

test('刚说过不舒服，随后分享午饭照也先收住玩笑，无需上传先前的私聊',async t=>{
  const {say,requests}=await familiar(t)
  await say('我今天胃有点不舒服','今天先歇一会儿')
  const reply=await say('吃午饭啦','慢慢吃，不用急～ 哼哼',image)
  assert.equal(reply,'慢慢吃，不用急')
  assert.doesNotMatch(JSON.stringify(requests.at(-1)),/胃有点不舒服|今天先歇一会儿|芒果布丁/)
})

test('熟人私聊主动对戏允许一个完整句中动作，过后收回，日常询问不触发',async t=>{
  const {say,requests}=await familiar(t)
  const line='你说呢～（往前挪了半步，歪头看着你）现在还不知道嘛～'
  await say('我不知道呀','你想要提示吗')
  assert.doesNotMatch(requests.at(-1).instructions,/完整括号/)
  assert.equal(await say('（抬眼望着你）我就是不知道呀，你猜',line),line)
  assert.match(requests.at(-1).instructions,/完整括号/)
  assert.doesNotMatch(requests.at(-1).instructions,/小枫|撑在你耳侧|强制表演/)
  assert.equal(await say('（抬眼望着你）真不知道呀','其实我也不知道（俯身看你）'),'其实我也不知道')
  assert.doesNotMatch(requests.at(-1).instructions,/完整括号/)
})
