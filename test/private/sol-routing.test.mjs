import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {dailyModel,privateModel,solModel} from '../../src/core/models.mjs'
import {privateOptions,runDirect} from '../../src/bridge/direct.mjs'
import {openPrivate} from '../../src/private/session.mjs'
import {createDirect} from '../../src/private/relay.mjs'

// No QQ, account files, keys, generated media or live model requests.
const bot='18201',owner='240123',other='47123'
const options={confirmed:true,cloud:true,publish:true,tail:'0123'}
const features={voice:false,stickers:false,media:true,grok:true,proactive:false}
const configured={...features,sol:true}
function reply(request,draft='我投小橘一票'){
  const content=JSON.stringify({decision:'speak',draft})
  return request.format==='chat'?{choices:[{finish_reason:'stop',message:{role:'assistant',content}}]}:
    {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:content}]}]}
}

function session(t,overrides={}){
  let ms=1700000000000,id=100
  const requests=[]
  const room=openPrivate({bound:true,adminPeer:owner,features:configured,
    clock:{now:()=>ms,sleep:async n=>{ms+=n}},
    prepare:async()=>({frames:['tiny'],seconds:[0]}),
    complete:async r=>{requests.push(r);return reply(r)},
    send:async()=>({ok:true,id:String(++id)}),...overrides})
  t.after(()=>room.close())
  for(const actor of [owner,other])room.approve(actor)
  const say=(text,extra={},actor=owner)=>room.handle({origin:'P:'+actor,actor,source:String(++id),text,...extra})
  return {say,requests,models:()=>requests.map(r=>r.body.model),advance:n=>{ms+=n}}
}

test('Sol 只处理已绑定且明确开启的本人普通私聊，其他已批准用户也不继承',async t=>{
  for(const [override,model] of [
    [{features},dailyModel.id],[{features:{...features,sol:false}},dailyModel.id],
    [{adminPeer:undefined},dailyModel.id],[{bound:false},dailyModel.id],[{},solModel.id]
  ]){
    const f=session(t,override)
    await f.say('小猫叫什么名字好呢')
    await f.say('帮小狗想个名字',{},other)
    await f.say('你在吗',{origin:'G:49710'})
    await f.say('/admin')
    assert.deepEqual(f.models(),[model,dailyModel.id])
    const packet=f.requests[0]
    assert.equal(packet.format,'responses')
    assert.equal(JSON.parse(packet.body.input).scope,'private')
    assert.doesNotMatch(JSON.stringify(packet),/240123|47123|adminPeer/)
  }
})

test('看图请求已开始才补的配文即使是纯文字请求也留在 Astra',async t=>{
  const wait=Promise.withResolvers(),calls=[]
  const f=session(t,{complete:async r=>{
    calls.push(r)
    if(Array.isArray(r.body.input))await wait.promise
    return reply(r,'这一盘看起来很香')
  }})
  const photo=f.say('这盘菜',{media:'image'})
  await flush()
  const caption=f.say('刚端上桌的')
  wait.resolve()
  await Promise.all([photo,caption])
  assert.deepEqual(calls.map(r=>r.body.model),[dailyModel.id,dailyModel.id])
  assert.equal(typeof calls[1].body.input,'string')
  assert.match(JSON.parse(calls[1].body.input).context.visualNote,/很香/)
})

test('长期记忆打开时，图片和未读画面对应的配文过期后不带入 Sol',async t=>{
  for(const input of [{media:'image'},{unseen:true}]){
    const f=session(t)
    await f.say('/memory on')
    await f.say('这盘菜刚端上桌',input)
    f.advance(121_000)
    await f.say('周末去逛哪儿呢')
    assert.deepEqual(f.models(),[dailyModel.id,solModel.id])
    assert.doesNotMatch(JSON.stringify(f.requests[1]),/这盘菜|小橘|visualNote/)
  }
})

test('图、视频、缺失画面和紧跟的追问仍由 Astra 处理，明确换话题回到 Sol',async t=>{
  for(const input of [{media:'image'},{media:'video'},{unseen:true}]){
    const f=session(t)
    await f.say('今晚吃面啦',input)
    await f.say('你想要哪种')
    await f.say('换个话题，来猜个谜吧')
    assert.deepEqual(f.models(),[dailyModel.id,dailyModel.id,solModel.id])
    assert.doesNotMatch(JSON.stringify(f.requests[2]),/今晚吃面|visualNote|base64|你想要哪种/)
  }
})

test('Grok 指令和点播语音不走 Sol，Grok 当条不留在后续请求',async t=>{
  const f=session(t,{features:{...configured,voice:true}})
  await f.say('/grok 说说樱花')
  await f.say('今天一起拼图吗')
  await f.say('用语音说晚安')
  assert.deepEqual(f.models(),[privateModel.id,solModel.id,dailyModel.id])
  assert.doesNotMatch(JSON.stringify(f.requests[1]),/樱花/)
})

test('Sol 启用项仅接收显式布尔值，运行时拒绝跨群、图像与带看图草稿的 Sol 请求',async()=>{
  for(const sol of [null,1,'true',undefined,{}])
    assert.throws(()=>privateOptions({...options,features:{...features,sol}}),/scope/)
  for(const choice of [features,{...features,sol:false},configured]){
    const input={...options,features:choice}
    assert.deepEqual(privateOptions(input),input)
    assert.ok(Buffer.byteLength(JSON.stringify({...input,reconnect:true})+'\n')<=256)
    const calls=[],reports=[]
    let permissions
    await runDirect(input,new AbortController().signal,row=>reports.push(row),{
      inspect:()=>({host:true,websocket:true,owner:'fixture'}),path:()=>':memory:',
      openChannel:()=>async()=>({bot,peer:owner,token:'synthetic'.repeat(4)}),
      gateway:p=>{permissions=p;return {complete:r=>calls.push(r.body.model),close(){}}},
      createDirect({signal,gateway,stop}){
        return {snapshot:()=>({ready:true,model:solModel.id,reason:'Sol 正在判断是否回应'}),close(){},async accept(){
          const payload=JSON.stringify({scope:'private',context:{}})
          const picture=[{role:'user',content:[{type:'input_text',text:payload},{type:'input_image'}]}]
          for(const input of [payload,picture,'{"scope":"group"}','{"scope":"private","context":{"visualNote":"test"}}']){
            try{await gateway.complete({format:'responses',body:{input,model:solModel.id}},signal,()=>true)}
            catch(error){assert.match(error.message,/scope/)}
          }
          stop(false)
        }}
      },connect:async(_key,_signal,accept)=>accept()
    })
    assert.equal(reports.at(-1).state,'stopped')
    assert.equal(permissions.directOnly,true)
    assert.equal(permissions.allowSol===true,choice.sol===true)
    assert.deepEqual(calls,choice.sol?[solModel.id]:[])
    assert.equal(reports.some(r=>r.state==='ready'&&r.model===solModel.id&&r.detail.includes('Sol')),choice.sol===true)
  }
})

test('本人普通文字报告 Sol 状态，群和非本人不触发，Sol 失败不向其他平台重投',async t=>{
  const calls=[],states=[],sends=[],stops=[]
  const controller=new AbortController()
  const now=()=>1700000000000
  const relay=createDirect({bot,peer:owner,features:configured,now,debounce:0,signal:controller.signal,
    authorize:async()=>true,stop:failed=>stops.push(failed),publish:async text=>sends.push(text),
    gateway:{complete:async r=>{calls.push(r.body.model);throw Error('offline')}},
    onChange:()=>states.push(relay.snapshot())})
  t.after(()=>controller.abort())
  const emit=row=>relay.accept({self_id:bot,time:now()/1000,...row})
  emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
  const packet={post_type:'message',message_type:'private',sub_type:'friend',user_id:owner,
    message:[{type:'text',data:{text:'取个名字好吗'}}]}
  emit({...packet,user_id:other,message_id:1})
  emit({...packet,message_type:'group',group_id:other,message_id:2})
  emit({...packet,message_id:3})
  await flush()
  assert.deepEqual(calls,[solModel.id])
  assert.equal(states.some(s=>s.model===solModel.id&&s.reason.includes('Sol 正在')),true)
  assert.match(relay.snapshot().reason,/Sol.*失败/)
  assert.deepEqual(stops,[])
  assert.deepEqual(sends,[])
})

test('千问只起草绑定人的普通私聊，图片追问、Grok、其他联系人不走千问',async t=>{
  const writer='qwen-plus-character',calls=[]
  const f=session(t,{writer,complete:async r=>{
    calls.push(r.body.model)
    if(r.body.model!==writer)return reply(r)
    return {status:'completed',output:[{type:'message',role:'assistant',
      content:[{type:'output_text',text:JSON.stringify({draft:'我想选蓝色'})}]}]}
  }})
  await f.say('帮我选帽子')
  await f.say('今晚吃面啦',{media:'image'})
  await f.say('你想要哪种')
  await f.say('换个话题，来猜个谜吧')
  await f.say('/grok 说说樱花')
  await f.say('哪种更好看呢',{},other)
  assert.deepEqual(calls,[writer,dailyModel.id,dailyModel.id,writer,privateModel.id,dailyModel.id])
})
