import {grokKey,hubCatalog,hubPrices,key as packyKey,catalog as packyCatalog} from '../spend/packy-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {createDirect} from '../../src/private/relay.mjs'
import {openGateway} from '../../src/spend/gateway.mjs'
import {dailyModel,privateModel} from '../../src/core/models.mjs'

// Synthetic OneBot, in-memory ledger and local HTTP stubs. Exercise the same
// serialized, size-limited payload as production without accessing any URL.
const bot='92023',peer='71042',other='54002'
const photos={voice:false,stickers:true,images:true,media:false,grok:true,adult:false,proactive:false}
const text=value=>({type:'text',data:{text:value}})
const image={type:'image',data:{get url(){throw Error('untrusted media URL')}}}
const lunch='吃午饭啦'
const hotpot='鸳鸯锅！我先占红汤那边～'
const frame=id=>Buffer.from([255,216,255,...Buffer.from(String(id)),255,217]).toString('base64')
const payload=body=>JSON.parse(typeof body.input==='string'?body.input:body.input[0].content[0].text)
const visual=body=>Array.isArray(body.input)

function fixture(t,{features=photos,decode,receipt,visualReady,textReady,pictures=()=>false,observations,hostVerifiesIO=false,authorize=async()=>true}={}){
  const controller=new AbortController()
  let elapsed=0,seq=4000
  const requests=[],reads=[],sent=[],stops=[],waiting=[]
  const now=()=>1700000000765+elapsed
  const wait=(n,_,{signal}={})=>new Promise((resolve,reject)=>{
    if(signal?.aborted)return reject(signal.reason)
    const abort=()=>reject(signal.reason)
    signal?.addEventListener('abort',abort,{once:true})
    waiting.push({due:elapsed+n,finish(){signal?.removeEventListener('abort',abort);resolve()}})
  })
  async function advance(n=6000){
    const end=elapsed+n
    await flush()
    for(;;){
      waiting.sort((a,b)=>a.due-b.due)
      if(!waiting.length||waiting[0].due>end)break
      const task=waiting.shift()
      elapsed=task.due
      task.finish()
      await flush()
    }
    elapsed=end
    await flush()
  }
  const gateway=openGateway({directOnly:true,allowVision:!!(features.images||features.media),
    allowGrok:features.grok,grokCredential:async()=>grokKey,credential:async()=>packyKey,
    fetcher:async(_url,opts)=>{
      if(opts.method==='GET')return Response.json(_url===hubCatalog?hubPrices():packyCatalog())
      const body=JSON.parse(opts.body)
      requests.push(body)
      if(visual(body)&&visualReady)await visualReady
      if(!visual(body)&&textReady)await textReady
      const draft=visual(body)?hotpot:'那就先尝一口吧'
      const result=JSON.stringify({decision:'speak',draft,...(visual(body)&&observations?{observations}:{})})
      if(body.model===privateModel.id)return Response.json({model:body.model,
        choices:[{finish_reason:'stop',message:{role:'assistant',content:result}}],
        usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}})
      return Response.json({model:body.model,status:'completed',output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:result}]}],usage:{input_tokens:100,output_tokens:20,total_tokens:120}})
    }})
  const relay=createDirect({bot,peer,features,signal:controller.signal,path:':memory:',now,
    clock:{now:()=>elapsed,sleep:wait},wait,authorize,hostVerifiesIO,gateway,
    pictures,readMedia:async(kind,source,current,part)=>{
      reads.push({kind,source,current:current(),...part})
      return Buffer.from(part?source+'-'+part.index:source)
    },
    decode:decode??(async(_kind,bytes)=>({frames:[frame(bytes.toString())],seconds:[0]})),
    publish:async(line,current,attachment)=>{
      sent.push({line,at:elapsed,current:current(),attachment})
      return receipt&&sent.length===1?receipt():{ok:true,messageId:String(98100+sent.length)}
    },stop:failed=>stops.push(failed)})
  t.after(()=>{controller.abort();relay.close();gateway.close()})
  const emit=event=>relay.accept({self_id:+bot,time:Math.floor(now()/1000),...event})
  const say=(message,extra={})=>{
    const id=++seq
    emit({post_type:'message',message_type:'private',sub_type:'friend',target_id:+bot,user_id:+peer,
      sender:{user_id:+peer,nickname:'演练昵称'},message_id:id,message:typeof message==='string'?[text(message)]:message,...extra})
    return String(id)
  }
  const recall=(id,actor=peer)=>emit({post_type:'notice',notice_type:'friend_recall',user_id:+actor,message_id:id})
  const beat=()=>emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
  beat()
  return {say,recall,advance,beat,requests,reads,sent,stops,state:()=>relay.snapshot()}
}

function checkPhoto(f,id,caption){
  assert.equal(f.requests.length,1)
  const [body]=f.requests
  assert.equal(body.model,dailyModel.id)
  assert.equal(visual(body),true)
  assert.deepEqual(f.reads,[{kind:'image',source:id,current:true}])
  const input=payload(body)
  assert.equal(input.scope,'private')
  assert.deepEqual(input.context,{})
  assert.equal(input.lines.length,1)
  assert.ok(input.lines[0].text.includes(caption))
  assert.doesNotMatch(JSON.stringify(body),/演练昵称|71042|92023|上一轮私事|家庭小剧场/)
  assert.equal(body.input[0].content.length,2)
  assert.equal(body.input[0].content[1].image_url,'data:image/jpeg;base64,'+frame(id))
  assert.equal(f.sent.length,1)
  assert.equal(f.sent[0].current,true)
  assert.equal(f.sent[0].attachment,undefined)
  assert.match(f.sent[0].line,/鸳鸯锅/)
  assert.equal(f.state().sent,1)
  assert.equal(f.stops.length,0)
}

test('先发火锅图片，半秒后补「吃午饭啦」只请求和回复一次，续聊只带已确认的文字',async t=>{
  const f=fixture(t)
  f.say('/memory on')
  const id=f.say([image])
  await f.advance(500)
  assert.equal(f.requests.length,0)
  f.say(lunch)
  await f.advance()
  checkPhoto(f,id,lunch)
  assert.ok(f.sent[0].at>=1500)
  f.say('那你想吃哪个')
  await f.advance()
  assert.equal(f.requests.length,2)
  const follow=f.requests[1]
  assert.equal(visual(follow),false)
  const lines=payload(follow).lines
  assert.equal(lines.at(-1).text,'那你想吃哪个')
  assert.ok(lines.some(line=>line.self===true&&line.text.includes('鸳鸯锅')))
  assert.doesNotMatch(JSON.stringify(follow),/base64|看看这张图/)
  assert.equal(f.reads.length,1)
  assert.equal(f.state().sent,2)
  assert.doesNotMatch(JSON.stringify(f.state()),/鸳鸯锅|吃午饭|71042/)
})

test('同条图文可以在图片前后带配字，不把账号、旧私聊或历史偏好塞进看图请求',async t=>{
  for(const parts of [[image,text(lunch)],[text('吃午'),image,text('饭啦')]]){
    const f=fixture(t,{features:{...photos,images:false,media:true}})
    f.say('/memory on')
    f.say('上一轮私事')
    await f.advance()
    const id=f.say(parts)
    await f.advance()
    assert.equal(f.requests.length,2)
    assert.equal(f.sent.length,2)
    assert.equal(visual(f.requests[1]),true)
    assert.equal(f.reads[0].source,id)
    assert.ok(payload(f.requests[1]).lines[0].text.includes(lunch))
    assert.deepEqual(payload(f.requests[1]).context,{})
    assert.doesNotMatch(JSON.stringify(f.requests[1]),/上一轮私事|先尝一口|演练昵称|71042/)
    assert.equal(f.stops.length,0)
  }
})

test('两张照片紧跟配文，只取这轮最后一张，不把前一张拼进去',async t=>{
  const f=fixture(t)
  f.say([image])
  await f.advance(500)
  const second=f.say([image])
  await f.advance(500)
  f.say(lunch)
  await f.advance()
  checkPhoto(f,second,lunch)
})

test('连续看图启用后按发送顺序合并三张图，改口保留图片编号，绑定好友之外的图不参与',async t=>{
  const f=fixture(t,{pictures:()=>true})
  const first=f.say([image])
  await f.advance(500)
  f.say([image],{user_id:other,sender:{user_id:other}})
  const second=f.say([image,image])
  f.say('第二张左上角')
  await f.advance(150)
  f.say('不对，右上角')
  await f.advance()
  assert.deepEqual(f.reads.map(x=>[x.source,x.index,x.count]),[[first,undefined,undefined],[second,0,2],[second,1,2]])
  assert.equal(f.requests.length,1)
  const [request]=f.requests
  const caption=payload(request).lines[0].text
  assert.match(caption,/第二张.*右上角/u)
  assert.doesNotMatch(caption,/左上角/u)
  assert.deepEqual(request.input[0].content.slice(1).map(x=>x.image_url),[first,second+'-0',second+'-1'].map(id=>'data:image/jpeg;base64,'+frame(id)))
  assert.match(request.instructions,/按.*顺序.*编号/u)
  assert.equal(f.sent.length,1)
  assert.equal(f.stops.length,0)
})

test('四张图片请分批，撤回其中一张或者关闭连续看图，都不读取或上传组图',async t=>{
  for(const end of ['single','burst','revoke','off']){
    let enabled=true
    const f=fixture(t,{pictures:()=>enabled})
    const first=f.say(end==='single'?[image,image,image,image]:[image])
    if(end!=='single')f.say([image,image])
    if(end==='burst')f.say([image])
    if(end==='revoke')f.recall(first)
    if(end==='off')enabled=false
    await f.advance()
    assert.equal(f.reads.length+f.requests.length+f.stops.length,0,end)
    if(['single','burst'].includes(end))assert.match(f.sent[0]?.line,/三张|分批/)
    else assert.equal(f.sent.length,0,end)
  }
})

test('观察按图编号只在两分钟内用于同话题追问，关停、撤回、换话题即清除',async t=>{
  for(const end of ['follow','timeout','topic','recall','off']){
    let enabled=true
    const observations=['一只蓝杯','右上角有橙子']
    const f=fixture(t,{pictures:()=>enabled,observations})
    const photo=f.say([image,image,text('有什么区别')])
    await f.advance()
    assert.equal(f.sent.length,1,end)
    assert.doesNotMatch(f.sent[0].line,/蓝杯|橙子/)
    for(let i=0;i<(end==='timeout'?4:2);i++){await f.advance(30_000);f.beat()}
    if(end==='topic'){f.say('明天几点出发');await f.advance()}
    if(end==='recall')f.recall(photo)
    if(end==='off')enabled=false
    f.say('第二张右上角是什么？')
    await f.advance()
    assert.equal(f.requests.filter(visual).length,1)
    const follow=f.requests.slice(1)
    assert.ok(follow.length)
    if(end==='follow'){
      assert.match(payload(follow[0]).context.visualNote,/图2.*橙子/u)
      assert.doesNotMatch(JSON.stringify(payload(follow[0]).lines),/橙子|蓝杯|鸳鸯锅|区别/)
    }else assert.doesNotMatch(JSON.stringify(follow),/蓝杯|橙子|鸳鸯锅|区别/,end)
    assert.doesNotMatch(JSON.stringify(follow),/base64/)
    assert.equal(f.stops.length,0)
  }
})

test('组图上传中改口只复用一次观察，后续撤回使未发摘要消失',async t=>{
  const ready=Promise.withResolvers()
  const f=fixture(t,{pictures:()=>true,visualReady:ready.promise,observations:['小猫','橘子']})
  const id=f.say([image])
  f.say([image,text('第一张左边')])
  await f.advance(3500)
  f.say('说反了，第二张右边')
  ready.resolve()
  await f.advance()
  assert.equal(f.reads.length,2)
  assert.equal(f.requests.filter(visual).length,1)
  assert.equal(f.sent.length,1)
  const follow=payload(f.requests[1])
  assert.match(follow.context.visualNote,/图2.*橘子/)
  assert.doesNotMatch(follow.lines[0].text,/第一张|左边/)
  f.recall(id)
  f.say('第二张里还有什么？')
  await f.advance()
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/橘子|小猫|左边|鸳鸯锅/)
})

test('关掉连续看图再打开，已确认和上传中的摘要都无法复活',async t=>{
  for(const waiting of [false,true]){
    let open=true
    const ready=Promise.withResolvers()
    const f=fixture(t,{pictures:()=>open,visualReady:waiting?ready.promise:undefined,observations:['小黄鸭']})
    f.say([image])
    await f.advance()
    assert.equal(f.requests.filter(visual).length,1)
    open=false
    assert.ok(f.state().ready)
    open=true
    ready.resolve()
    await f.advance()
    assert.equal(f.sent.length,waiting?0:1)
    f.say('刚才那张图里有什么？')
    await f.advance()
    assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/小黄鸭|鸳鸯锅|base64/)
  }
})

test('不把破损的第二张跳过去，不把第三张当成第二张',async t=>{
  const f=fixture(t,{pictures:()=>true,decode:async(_kind,bytes)=>bytes.toString().endsWith('-1')?
    undefined:{frames:[frame(bytes)],seconds:[0]}})
  f.say([image,image,image,text('第二张是什么？')])
  await f.advance()
  assert.equal(f.requests.length,0)
  assert.match(f.sent[0]?.line,/没看清/)
  f.say('你再看一下第二张')
  await f.advance()
  assert.equal(f.reads.length,3)
  assert.ok(!f.requests.some(visual))
})

test('等候改口期间的解码只用一次，追问不刷新原图的到期时间',async t=>{
  const gate=Promise.withResolvers()
  const f=fixture(t,{pictures:()=>true,observations:['星形徽章','蓝色雨伞'],decode:async(_kind,bytes)=>{
    await gate.promise
    return {frames:[frame(bytes)],seconds:[0]}
  }})
  f.say([image])
  await f.advance(3500)
  f.say([image])
  f.say('第二张右下角')
  await f.advance(1600)
  gate.resolve()
  await f.advance()
  assert.equal(f.reads.length,2)
  assert.equal(f.requests.length,1)
  assert.equal(f.requests[0].input[0].content.length,3)
  for(let i=0;i<3;i++){await f.advance(30_000);f.beat()}
  f.say('那左上角呢')
  await f.advance()
  const follow=payload(f.requests.at(-1))
  assert.match(follow.context.visualNote,/蓝色雨伞/)
  assert.match(follow.lines[0].text,/第二张.*左上角/)
  await f.advance(14_000)
  f.say('那右边是什么')
  await f.advance()
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/蓝色雨伞|星形徽章|鸳鸯锅|base64/)
})

test('图或配文在等待合并时被撤回，整轮取消，不提交也不发送',async t=>{
  for(const key of ['image','caption']){
    const f=fixture(t)
    const photo=f.say([image])
    await f.advance(500)
    const caption=f.say(lunch)
    await f.advance(100)
    f.recall(key==='image'?photo:caption)
    await f.advance()
    assert.equal(f.requests.length+f.sent.length,0,key)
    assert.equal(f.stops.length,0)
    f.say('换个话题')
    await f.advance()
    assert.equal(f.requests.length,1)
    assert.doesNotMatch(JSON.stringify(f.requests),/鸳鸯锅|吃午饭|看看这张图|base64/)
  }
})

test('图片后说别上传、停聊、改设置或指定 Grok，不给任何模型附带图片',async t=>{
  for(const op of ['这张图别上传','不要把照片发给模型','/memory stop','/memory off','/grok 猜个谜语']){
    const f=fixture(t)
    f.say([image])
    await f.advance(500)
    f.say(op)
    await f.advance()
    assert.equal(f.reads.length,0,op)
    assert.ok(!f.requests.some(visual),op)
    if(op.startsWith('/memory'))assert.equal(f.requests.length,0,op)
    if(op.startsWith('/grok')){
      assert.equal(f.requests.length,1)
      assert.equal(f.requests[0].model,privateModel.id)
      assert.doesNotMatch(JSON.stringify(f.requests),/看看这张图|base64|吃午饭/)
    }
    assert.equal(f.stops.length,0)
  }
})

test('未启用看图、只许照片时发视频、混杂多媒体、跨群或陌生人都不取媒体',async t=>{
  const off=fixture(t,{features:{...photos,images:false}})
  off.say([image])
  await off.advance(500)
  off.say(lunch)
  await off.advance()
  assert.equal(off.reads.length,0)
  assert.equal(off.requests.some(visual),false)
  const f=fixture(t)
  const video={type:'video',data:{}}
  for(const parts of [[video],[video,text(lunch)],[image,image],[image,video],[image,{type:'reply',data:{id:'2'}}]]){
    f.say(parts)
    await f.advance(4500)
  }
  for(const extra of [{user_id:other,sender:{user_id:other}},{target_id:other},{group_id:other,message_type:'group'}]){
    f.say([image],extra)
    await f.advance(4500)
  }
  assert.equal(f.reads.length+f.stops.length,0)
  assert.equal(f.requests.length,1)
  assert.equal(visual(f.requests[0]),false)
  assert.equal(payload(f.requests[0]).lines.at(-1).text,lunch)
  assert.equal(f.sent.length,2)
  assert.match(f.sent[0].line,/视频/)
})

test('撤回已送达的原图后，后续文字不再复用上次看图答复',async t=>{
  const f=fixture(t)
  const id=f.say([image,text(lunch)])
  await f.advance()
  checkPhoto(f,id,lunch)
  f.recall(id)
  f.say('那你想吃哪个')
  await f.advance()
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests[1]),/鸳鸯锅|吃午饭|看看这张图|base64/)
})

test('解码尚未结束时撤回，迟到的图像不能再送入模型',async t=>{
  const release=Promise.withResolvers()
  const f=fixture(t,{decode:async()=>release.promise})
  const id=f.say([image,text(lunch)])
  await f.advance()
  assert.equal(f.reads.length,1)
  f.recall(id)
  release.resolve({frames:[frame(id)],seconds:[0]})
  await f.advance()
  assert.equal(f.requests.length+f.sent.length+f.stops.length,0)
})

test('只有 QQ 回执能让照片答复进入下轮上下文，提交中的草稿不可见',async t=>{
  const receipt=Promise.withResolvers()
  const f=fixture(t,{receipt:()=>receipt.promise})
  f.say([image,text(lunch)])
  await f.advance()
  assert.equal(f.sent.length,1)
  assert.equal(f.state().sent,0)
  f.say('那你想吃哪个')
  await f.advance()
  assert.equal(f.requests.length,2)
  assert.equal(visual(f.requests[1]),false)
  assert.doesNotMatch(JSON.stringify(f.requests[1]),/鸳鸯锅|看看这张图|base64/)
  receipt.resolve({ok:true,messageId:'73091'})
  await f.advance(2000)
  assert.equal(f.stops.length,0)
})

test('同条图片中的控制字样不执行、不上传，跨人配字或撤回不影响本人的图片',async t=>{
  const f=fixture(t)
  for(const op of ['这张图别上传','/memory on','/grok 说一句话']){
    f.say([image,text(op)])
    await f.advance()
    assert.equal(f.reads.length+f.requests.length+f.sent.length,0,op)
    assert.equal(f.state().memory,false)
  }
  const id=f.say([image])
  await f.advance(200)
  f.recall(id,other)
  f.say('陌生人的内容',{user_id:other,sender:{user_id:other}})
  f.say('另一群的内容',{message_type:'group',group_id:other})
  await f.advance(300)
  f.say(lunch)
  await f.advance()
  checkPhoto(f,id,lunch)
  assert.doesNotMatch(JSON.stringify(f.requests),/陌生人的内容|另一群的内容/)
})

test('配文先到时，半秒后发的照片与文字合并，明确说不要上传仍生效',async t=>{
  const f=fixture(t)
  f.say(lunch)
  await f.advance(500)
  const id=f.say([image])
  await f.advance()
  checkPhoto(f,id,lunch)
  const g=fixture(t)
  g.say('这张图别上传')
  await g.advance(500)
  g.say([image])
  await g.advance()
  assert.ok(!g.requests.some(visual))
})

test('开启长期记忆也不延长图片话题的两分钟临时窗口',async t=>{
  const f=fixture(t)
  f.say('/memory on')
  const id=f.say([image,text(lunch)])
  await f.advance()
  checkPhoto(f,id,lunch)
  for(let i=0;i<4;i++){
    await f.advance(30_000)
    f.beat()
  }
  f.say('那你想吃哪个')
  await f.advance()
  assert.equal(f.requests.length,2)
  assert.doesNotMatch(JSON.stringify(f.requests[1]),/鸳鸯锅|吃午饭|看看这张图|base64/)
})

test('未开启长期记忆，照片回执后半分钟内可续聊，届时文字上下文也会到期',async t=>{
  for(const delay of [20_000,30_000]){
    const f=fixture(t)
    const id=f.say([image,text(lunch)])
    await f.advance()
    checkPhoto(f,id,lunch)
    f.beat()
    await f.advance(delay)
    f.beat()
    f.say('那你想吃哪个')
    await f.advance()
    assert.equal(f.requests.length,2)
    const follow=f.requests[1]
    assert.equal(visual(follow),false)
    assert.equal(payload(follow).lines.some(row=>row.self&&row.text.includes('鸳鸯锅')),delay===20_000)
    assert.equal(f.reads.length,1)
  }
})

test('未开看图、解码失败时，只凭配文回应，明确提醒模型无画面，不猜菜品或重复索要菜单',async t=>{
  for(const [gap,options] of [
    [500,{features:{...photos,images:false}}],
    [500,{decode:async()=>undefined}],
    [500,{decode:async()=>{throw Error('decode')}}],
    [6000,{decode:async()=>undefined}]
  ]){
    const f=fixture(t,options)
    f.say([image])
    await f.advance(gap)
    f.say(lunch)
    await f.advance()
    assert.equal(f.requests.length,1)
    const [body]=f.requests
    assert.equal(visual(body),false)
    assert.equal(payload(body).lines.at(-1).text,lunch)
    assert.match(body.instructions,/没有可看的画面|没有收到画面|没看清/)
    assert.match(body.instructions,/别猜|不要猜/)
    assert.doesNotMatch(JSON.stringify(body),/base64|鸳鸯锅/)
    assert.equal(f.sent.length,1)
    assert.equal(f.stops.length,0)
  }
})

test('图片解码期间补一句话，复用解码中的原件，合并后只上传一次',async t=>{
  const decode=Promise.withResolvers()
  const f=fixture(t,{decode:async()=>decode.promise})
  const id=f.say([image])
  await f.advance(3500)
  assert.equal(f.reads.length,1)
  f.say(lunch)
  await f.advance(1500)
  decode.resolve({frames:[frame(id)],seconds:[0]})
  await f.advance()
  checkPhoto(f,id,lunch)
})

test('图片请求已送出才补配文，复用观察结果，仅发最终回复，草稿不得冒充已发的话',async t=>{
  const visualReady=Promise.withResolvers()
  const f=fixture(t,{visualReady:visualReady.promise})
  f.say([image])
  await f.advance(4000)
  assert.equal(f.requests.filter(visual).length,1)
  assert.equal(f.sent.length,0)
  f.say(lunch)
  await f.advance(2000)
  visualReady.resolve()
  await f.advance()
  assert.equal(f.reads.length,1)
  assert.equal(f.requests.filter(visual).length,1)
  assert.equal(f.requests.length,2)
  assert.equal(f.sent.length,1)
  const merged=payload(f.requests[1])
  assert.equal(merged.lines.at(-1).text,lunch)
  assert.ok(!merged.lines.some(row=>row.self))
  assert.match(merged.context.visualNote,/鸳鸯锅/)
  assert.doesNotMatch(f.sent[0].line,/鸳鸯锅/)
  f.say('那你想吃哪个')
  await f.advance()
  const follow=payload(f.requests[2])
  assert.equal(follow.context.visualNote,undefined)
  assert.doesNotMatch(JSON.stringify(follow.lines),/鸳鸯锅|base64/)
  assert.ok(follow.lines.some(row=>row.self&&row.text.includes('先尝一口')))
})

test('看图关闭时不取图，也不会因为插了一张图就抹掉前面的已确认话题',async t=>{
  const f=fixture(t,{features:{...photos,images:false}})
  f.say('我选了番茄锅')
  await f.advance()
  f.say([image])
  await f.advance(300)
  f.say('开吃啦')
  await f.advance()
  const body=f.requests.at(-1)
  assert.equal(f.reads.length,0)
  assert.ok(payload(body).lines.some(line=>line.text==='我选了番茄锅'))
  assert.match(body.instructions,/没有可看的画面/)
  assert.doesNotMatch(JSON.stringify(body),/base64/)
})

test('单发图解码失败后几秒补充文字，不能把旧图或无依据猜测当成看见的内容',async t=>{
  const f=fixture(t,{decode:async()=>{throw Error('bad image')}})
  f.say([image])
  await f.advance(6200)
  assert.equal(f.requests.length,0)
  f.say(lunch)
  await f.advance()
  assert.match(f.requests[0].instructions,/没有可看的画面/)
  assert.equal(f.sent.length,1)
})

test('识图期间连续改口只整合最新配文，撤回或拒传能作废在途观察',async t=>{
  for(const end of ['correct','withdraw','deny','replace']){
    const ready=Promise.withResolvers()
    const f=fixture(t,{visualReady:ready.promise})
    const id=f.say([image])
    await f.advance(2999)
    assert.equal(f.reads.length,0)
    await f.advance(1001)
    assert.equal(f.requests.length,1)
    f.say('看左边')
    await f.advance(200)
    f.say('说反了，右边')
    if(end==='withdraw')f.recall(id)
    if(end==='deny')f.say('这张图别上传')
    if(end==='replace')f.say([image,text('看看新图')])
    await f.advance(1800)
    ready.resolve()
    await f.advance()
    const changed=end==='replace'
    assert.equal(f.reads.length,changed?2:1)
    assert.equal(f.requests.filter(visual).length,changed?2:1)
    assert.equal(f.sent.length,end==='correct'||changed?1:0)
    assert.equal(f.requests.length,end==='correct'||changed?2:1)
    if(end==='correct'){
      const info=payload(f.requests[1])
      assert.match(info.lines.at(-1).text,/看左边.*说反了，右边/)
      assert.match(info.context.visualNote,/鸳鸯锅/)
    }
    if(changed)assert.doesNotMatch(JSON.stringify(f.requests[1]),/左边|右边/)
  }
})

test('上一条文字已开始生成时，另发照片不能把上一问当配文再次上传',async t=>{
  const f=fixture(t)
  f.say('上一轮私事你还记得吗？')
  await f.advance(500)
  assert.equal(f.requests.length,1)
  f.say([image])
  await f.advance()
  const pictures=f.requests.filter(visual)
  assert.equal(pictures.length,1)
  assert.doesNotMatch(JSON.stringify(pictures),/上一轮私事/)
})

test('整合配文请求发出后连续改口不反复请求，只确认没看清新细节，撤回和失败时不发',async t=>{
  for(const action of ['correct','revoke','fail']){
    const visualReady=Promise.withResolvers(),textReady=Promise.withResolvers()
    const f=fixture(t,{visualReady:visualReady.promise,textReady:textReady.promise})
    const id=f.say([image])
    await f.advance(4000)
    f.say('看左边')
    await f.advance(2000)
    visualReady.resolve()
    await f.advance(800)
    assert.equal(f.requests.length,2)
    assert.match(payload(f.requests[1]).lines.at(-1).text,/左边/)
    for(const caption of ['说反了，右边','再详细一点','要说颜色']){
      f.say(caption)
      await f.advance(1300)
    }
    assert.equal(f.requests.length,2)
    if(action==='revoke')f.recall(id)
    if(action==='fail')textReady.reject(Error('test failure'))
    else textReady.resolve()
    await f.advance(2500)
    assert.equal(f.reads.length,1)
    assert.equal(f.requests.length,2)
    assert.equal(f.sent.length,action==='correct'?1:0)
    if(action==='correct'){
      assert.match(f.sent[0].line,/没看清|看不清/)
      assert.doesNotMatch(f.sent[0].line,/左边|鸳鸯锅|先尝一口/)
    }
  }
})

test('桌面私聊取图和投递各自核验，独立核验只留给模型',async t=>{
  for(const allowed of [true,false]){
    let checks=0
    const f=fixture(t,{hostVerifiesIO:true,authorize:async()=>{checks++;return allowed}})
    f.say([image,text(lunch)])
    await f.advance()
    assert.equal(f.reads.length,1)
    assert.equal(checks,1)
    assert.equal(f.requests.length,Number(allowed))
    assert.equal(f.sent.length,Number(allowed))
  }
})
