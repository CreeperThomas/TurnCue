import {key as packyKey,catalog as packyCatalog} from '../spend/packy-fixtures.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate as flush} from 'node:timers/promises'
import {runDirect,privateOptions} from '../../src/bridge/direct.mjs'
import {openGroupRegistry} from '../../src/bridge/group-registry.mjs'
import {createDirect} from '../../src/private/relay.mjs'
import {dailyModel} from '../../src/core/models.mjs'
import {openPrivate} from '../../src/private/session.mjs'
import {openGateway} from '../../src/spend/gateway.mjs'

const input={confirmed:true,cloud:true,publish:true,tail:'0123'}
const cred={bot:'20002',peer:'100123',token:'synthetic'.repeat(6)}
const scope={host:true,websocket:true,owner:'31'}

test('仅可选已固定的四位尾号及明确许可，拒绝自选接收人、工具或模型',()=>{
  assert.deepEqual(privateOptions(input),input)
  for(const delta of [{tail:'123'},{hostVerifiesIO:true},{tail:1234},{tail:'1234\n'},{confirmed:1},{cloud:false},{publish:false},
    {group:'10101'},{peer:'10101'},{model:'any'},{mode:'private'},{action:'send'},{text:'any'}]){
    assert.throws(()=>privateOptions({...input,...delta}))
  }
  for(const bad of [undefined,null,[],{},'ok'])assert.throws(()=>privateOptions(bad))
})

async function scenario(options={}){
  const controller=new AbortController()
  const reports=[],rpc=[],deps=[],calls=[]
  const drivers={
    path:name=>{deps.push(name);return ':memory:'},
    inspect:async()=>scope,
    openChannel:(_signal,_fail,delivery,natural,role)=>{
      assert.equal(role,'direct')
      assert.equal(natural,true)
      return async (data,valid)=>{
        rpc.push(data)
        if(data.tail)return options.cred??cred
        if(data.action==='check')return {ok:true}
        assert.equal(data.action,'send')
        assert.equal(valid(),true)
        delivery(true)
        if(options.noReceipt)throw Error('P:100123')
        delivery(false)
        return {ok:true,messageId:'123'}
      }
    },
    gateway:()=>({complete(req){calls.push(req);return 'result'},close(){deps.push('gateway closed')}}),
    createDirect(opts){
      assert.deepEqual(Object.keys(opts).sort(),['authorize','bot','gateway','groupCommand','hostVerifiesIO','onChange','path','peer','publish','signal','stop'])
      assert.equal(opts.bot,cred.bot)
      assert.equal(opts.peer,cred.peer)
      return {snapshot:()=>({ready:true,received:1,calls:1,sent:1,reason:cred.peer,draft:'NO RAW',stopped:false,memory:false}),
        accept:async()=>{
          assert.equal(await opts.authorize(),true)
          if(options.run)return options.run(opts)
          const ask={format:'responses',body:{model:dailyModel.id,input:JSON.stringify({scope:'private'})}}
          assert.equal(await opts.gateway.complete(ask,opts.signal,()=>true),'result')
          assert.deepEqual(await opts.publish('你好呀',()=>true),{ok:true,messageId:'123'})
          opts.stop(false)
        },close(){deps.push('relay closed')}}
    },
    async connect(key,signal,accept,port,matches){
      assert.equal(await matches(signal),true)
      assert.equal(key,cred.token)
      assert.equal(port,13001)
      await accept({})
      assert.ok(signal.aborted)
    },
    ...options.drivers
  }
  await runDirect(input,controller.signal,row=>reports.push(row),drivers)
  assert.doesNotMatch(JSON.stringify(reports),/NO RAW|100123|20002|synthetic|你好呀/)
  return {reports,rpc,deps,calls}
}

test('私聊使用专用数据库与共享费用，发送端只认文字，报告无正文、模型输出或号码',async()=>{
  const {reports,rpc,deps,calls}=await scenario()
  assert.deepEqual(rpc,[input,{action:'check'},{action:'send',text:'你好呀'}])
  assert.equal(calls.length,1)
  assert.deepEqual(deps.sort(),['direct.sqlite','usage.sqlite','relay closed','gateway closed'].sort())
  assert.equal(reports.at(-1).state,'stopped')
  assert.ok(reports.some(x=>x.inFlight===true))
})

test('私聊入口复核固定好友后才修改本机群状态，全部停用后可以只重开指定群',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'direct-controls-'))
  const path=join(dir,'mock.sqlite'),home='43210',other='53376'
  const rooms=openGroupRegistry(cred.bot,undefined,{path})
  const admin=openGroupRegistry(cred.bot,cred.peer,{path})
  t.after(()=>{admin.close();rooms.close();rmSync(dir,{recursive:true,force:true})})
  rooms.ensureHome(home)
  admin.command('start',other,'5')
  const prior=rooms.activeEpoch(other)
  const steps=[]
  let time=1700000000000,seq=10
  const now=()=>time,clock={now,sleep:async ms=>{time+=ms}}
  const {reports,calls}=await scenario({drivers:{
    createDirect:opts=>createDirect({...opts,now,clock}),
    openChannel:()=>async(data,current)=>{
      if(data.tail)return cred
      assert.ok(current())
      steps.push(data.action)
      if(data.action==='check')return {ok:true}
      assert.doesNotMatch(data.text,/43210|53376|20002|100123/)
      return {ok:true,messageId:String(++seq)}
    },
    groupCommand(action,target,source){
      steps.push(action)
      return admin.command(action,target,source)
    },
    async connect(_token,_signal,accept){
      const emit=event=>accept({self_id:+cred.bot,time:Math.floor(now()/1000),...event})
      const say=text=>emit({post_type:'message',message_type:'private',sub_type:'friend',message_id:++seq,
        user_id:+cred.peer,sender:{user_id:cred.peer},message:[{type:'text',data:{text}}]})
      emit({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
      say('/group stop all')
      await flush()
      steps.push(rooms.activeEpoch(home),rooms.activeEpoch(other))
      say('/group start '+other)
      await flush()
      say('/shadow off')
    }
  }})
  assert.deepEqual(steps,['check','stop','send',0,0,'check','start','send'])
  assert.equal(rooms.activeEpoch(home),0)
  assert.ok(rooms.activeEpoch(other)>prior)
  assert.equal(calls.length,0)
  assert.equal(reports.at(-1).state,'stopped')
  assert.doesNotMatch(JSON.stringify(reports),/43210|53376|3376|测试群|尾号/)
})

test('不匹配的尾号、小号自身、异常端口都不启动模型，未知送达只尝试一次',async()=>{
  for(const change of [{peer:'100124'},{bot:cred.peer},{peer:100123},{peer:['100123']},{token:'no'}]){
    const x=await scenario({cred:{...cred,...change}})
    assert.equal(x.reports.at(-1).state,'error')
    assert.equal(x.calls.length,0)
    assert.ok(!x.deps.includes('direct.sqlite'))
  }
  const y=await scenario({drivers:{inspect:async()=>({...scope,error:'ignored'})}})
  assert.equal(y.rpc.length,0)
  const z=await scenario({noReceipt:true})
  assert.equal(z.rpc.filter(x=>x.action==='send').length,1)
  assert.match(z.reports.at(-1).detail,/未知/)
})

test('只允许私聊 Astra，不切换到其他模型或会话',async()=>{
  for(const change of [{format:'chat'}, {model:'other'}, {scope:'group'}]){
    const x=await scenario({run:async opts=>{
      const {format='responses',model=dailyModel.id,scope='private'}=change
      await opts.gateway.complete({format,body:{model,input:JSON.stringify({scope})}},opts.signal,()=>true)
    }})
    assert.equal(x.calls.length,0)
    assert.equal(x.reports.at(-1).state,'error')
    assert.ok(!x.rpc.some(x=>x.action==='send'))
  }
})

test('准备模型请求期间另一窗口停聊或撤回，私聊正文不提交且不产生费用',{timeout:5000},async t=>{
  for(const mode of ['normal','stop','recall']){
    const dir=mkdtempSync(join(tmpdir(),'direct-guard-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const path=name=>join(dir,name)
    const done=Promise.withResolvers()
    let posts=0,prepared=false,spent
    const {rpc}=await scenario({drivers:{createDirect:undefined,path,
      gateway(options){
        const gw=openGateway({...options,
          async credential(){
            if(mode!=='normal'){
              const local=openPrivate({path:path('direct.sqlite')})
              try{
                await local.handle({actor:cred.peer,origin:'P:'+cred.peer,
                  ...(mode==='stop'?{source:'711',text:'/memory stop'}:{source:'710',recall:true})})
              }finally{local.close()}
            }
            prepared=true
            return packyKey
          },
          async fetcher(_url,{method}){
            if(method==='GET')return Response.json(packyCatalog())
            posts++
            return Response.json({status:'completed',output:[]})
          }})
        return {...gw,complete:(...args)=>gw.complete(...args).finally(()=>{
          spent=gw.usage().day
          done.resolve()
        })}
      },
      async connect(_token,_signal,accept){
        const base={self_id:+cred.bot,time:Math.floor(Date.now()/1000)}
        accept({...base,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
        accept({...base,post_type:'message',message_type:'private',sub_type:'friend',user_id:+cred.peer,
          message_id:710,message:[{type:'text',data:{text:'来猜谜吗'}}]})
        await done.promise
      }
    }})
    assert.equal(prepared,true,mode)
    assert.equal(posts,mode==='normal'?1:0,mode)
    assert.equal(spent>0,mode==='normal',mode)
    assert.ok(!rpc.some(row=>row.action==='send'))
  }
})

test('同一轮内心跳、停聊或账号变化后掉线，只在已就绪且未停聊时允许重连',async()=>{
  for(const mode of ['early','ready','pause','switch','error','return']){
    const {reports,calls}=await scenario({drivers:{createDirect:undefined,connect(_token,_signal,accept){
      const base={self_id:+cred.bot,time:Math.floor(Date.now()/1000)}
      if(mode!=='early')accept({...base,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
      if(mode==='pause'||mode==='switch')accept({...base,post_type:'message',message_type:'private',sub_type:'friend',
        self_id:mode==='switch'?12345:base.self_id,user_id:+cred.peer,message_id:42,
        message:[{type:'text',data:{text:'请停止聊天'}}]})
      if(mode==='return')return
      if(mode==='error')throw Error('unexpected')
      throw Object.assign(Error('offline'),{code:'WS_CLOSED'})
    }}})
    assert.equal(calls.length,0,mode)
    assert.equal(reports.some(r=>r.state==='ready'),mode!=='early',mode)
    const end=reports.at(-1)
    assert.equal(end.state,'error',mode)
    assert.equal(end.stopped,mode==='pause',mode)
    assert.equal(end.retryable===true,mode==='ready',mode)
  }
})

test('模拟 OneBot 帧直通私聊适配、Astra 和本地回执，群友正文和账号不出现在请求或面板',
    {timeout:9000},async()=>{
  const controller=new AbortController(),reports=[],rpc=[],calls=[]
  const started=performance.now()
  let submitted,arrived,release
  const delivered=new Promise(resolve=>{release=resolve})
  const wall=setTimeout(()=>controller.abort(),5000)
  const packet=(text,id)=>({post_type:'message',message_type:'private',sub_type:'friend',
    message_id:id,self_id:20002,user_id:100123,time:Math.floor(Date.now()/1000),
    message:[{type:'text',data:{text}}]})
  const fake={status:'completed',output:[{type:'message',role:'assistant',content:[
    {type:'output_text',text:JSON.stringify({decision:'speak',draft:'我先猜，输了不许赖账呀~'})}]}]}
  try{
    await runDirect(input,controller.signal,row=>{reports.push(row);if(row.sent===1)release()},{
      inspect:async()=>scope,path:()=>':memory:',
      openChannel:()=>async(data,valid)=>{
        rpc.push(data)
        if(data.tail)return cred
        if(data.action==='check')return {ok:true}
        assert.ok(valid())
        submitted=performance.now()
        return {ok:true,messageId:'654'}
      },
      gateway:()=>({complete:async req=>{calls.push(req);return fake},close(){}}),
      async connect(token,signal,accept){
        accept({self_id:20002,post_type:'meta_event',meta_event_type:'heartbeat',
          time:Math.floor(Date.now()/1000),status:{online:true,good:true}})
        accept({...packet('他人的原话',10),user_id:999999})
        accept({...packet('群聊原话',11),message_type:'group',group_id:78787})
        arrived=performance.now()
        accept(packet('来一局推理游戏吗',12))
        accept(packet('来一局推理游戏吗',12))
        await Promise.race([delivered,new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))])
        controller.abort()
      }
    })
  }finally{clearTimeout(wall)}
  assert.ok(submitted-arrived>=1000&&arrived>=started)
  assert.equal(calls.length,1)
  assert.equal(calls[0].body.model,dailyModel.id)
  assert.equal(JSON.parse(calls[0].body.input).scope,'private')
  assert.match(calls[0].body.input,/来一局推理游戏吗/)
  assert.doesNotMatch(JSON.stringify(calls),/100123|20002|他人的原话|群聊原话/)
  assert.deepEqual(rpc.slice(1).map(x=>x.action),['check','send'])
  assert.deepEqual(rpc.filter(x=>x.action==='send'),[{action:'send',text:'我是云雀，一个 AI。我先猜，输了不许赖账呀~'}])
  const end=reports.at(-1)
  assert.equal(end.state,'stopped')
  assert.equal(end.received,1)
  assert.equal(end.sent,1)
  assert.equal(end.calls,1)
  assert.equal(end.memory,false)
  for(const row of reports)assert.deepEqual(Object.keys(row).sort(),
    ['calls','detail','inFlight','memory','received','sent','state','stopped'])
  assert.doesNotMatch(JSON.stringify(reports),/推理游戏|100123|20002|赖账|原话/)
})

test('新版面板串起真实中继，合并私信后才回复，恢复只在回执明确时允许',{timeout:9500},async()=>{
  const features={voice:true,stickers:true,media:false,grok:false,proactive:false}
  const controller=new AbortController(),reports=[],rpc=[],calls=[]
  let start,submit,release,config
  const delivered=new Promise(resolve=>release=resolve)
  const wall=setTimeout(()=>controller.abort(),7500)
  const fake={status:'completed',output:[{type:'message',role:'assistant',content:[
    {type:'output_text',text:JSON.stringify({decision:'speak',draft:'先说好，不许改答案～'})}]}]}
  try{
    await runDirect({...input,features},controller.signal,row=>{reports.push(row);if(row.sent===1)release()},{
      inspect:async()=>scope,path:()=>':memory:',
      openChannel:()=>async(data,valid)=>{
        rpc.push(data)
        if(data.tail)return cred
        if(data.action==='check')return {ok:true}
        assert.ok(valid())
        submit=performance.now()
        return {ok:true,messageId:'645'}
      },
      gateway:opts=>{
        config=opts
        return {usage:()=>({day:1,month:2,dayLimit:20}),complete:async req=>{calls.push(req);return fake},close(){}}
      },
      async connect(token,signal,accept){
        const base={self_id:20002,time:Math.floor(Date.now()/1000)}
        accept({...base,post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
        start=performance.now()
        for(const [i,text] of ['/memory on','来一局推理游戏吗','我先猜哦'].entries())
          accept({...base,post_type:'message',message_type:'private',sub_type:'friend',user_id:100123,
            message_id:73+i,message:[{type:'text',data:{text}}]})
        await Promise.race([delivered,new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))])
        throw Object.assign(Error('offline'),{code:'WS_CLOSED'})
      }
    })
  }finally{clearTimeout(wall)}
  assert.deepEqual(rpc[0],input)
  assert.equal(config.allowGrok,false)
  assert.equal(config.allowVision,false)
  assert.equal(calls.length,1)
  assert.deepEqual(JSON.parse(calls[0].body.input).lines.map(x=>x.text),['来一局推理游戏吗','我先猜哦'])
  assert.ok(submit-start>=1150)
  const end=reports.at(-1)
  assert.equal(end.retryable,true)
  assert.equal(end.sent,1)
  assert.equal(end.memory,true)
  assert.deepEqual(end.usage,{day:1,month:2,dayLimit:20})
  assert.doesNotMatch(JSON.stringify(reports),/推理游戏|100123|20002|改答案/)
})

test('持续私聊首次心跳前只恢复网络性断开，拒绝和身份不符不得重试',async()=>{
  for(const mode of ['transient','refused','switched']){
    const {reports,calls}=await scenario({drivers:{managed:true,createDirect:undefined,connect(_token,_signal,accept){
      if(mode==='switched')accept({self_id:12345,time:Math.floor(Date.now()/1000),post_type:'meta_event',
        meta_event_type:'heartbeat',status:{online:true,good:true}})
      if(mode==='refused')throw Error('denied')
      throw Object.assign(Error('offline'),{code:'WS_CLOSED'})
    }}})
    assert.equal(calls.length,0)
    assert.equal(reports.some(r=>r.state==='ready'),false)
    assert.equal(reports.at(-1).retryable===true,mode==='transient',mode)
  }
})

test('授权提交前最后一次核验恰好缺少转发，仅原宿主临时等待可恢复',async()=>{
  for(const [info,retry] of [[{host:true,websocket:false,waitingForQQ:true},true],
    [{...scope,owner:'91'},false],[{error:'scope',host:true,websocket:false},false]]){
    let count=0
    const {reports,calls}=await scenario({drivers:{managed:true,createDirect:undefined,
      inspect:async()=>count++?info:scope,
      async connect(_token,signal,_accept,_port,matches){
        assert.equal(await matches(signal),false)
        throw Error('refused')
      }}})
    assert.equal(count,2)
    assert.equal(calls.length,0)
    assert.equal(reports.at(-1).retryable===true,retry)
  }
})
