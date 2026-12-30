import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import http from 'node:http'
import {setImmediate as flush} from 'node:timers/promises'
import {configure} from '../../src/starter/config.mjs'
import {writer} from '../../src/starter/model.mjs'
import {session, incoming} from '../../src/starter/session.mjs'
import {connect} from '../../src/starter/onebot.mjs'

const env = {BOT_NAME:'Nova+',BOT_PROMPT:'只聊星空',MODEL_ID:'test',
  MODEL_BASE_URL:'http://127.0.0.1:1234/v1', QQ_SELF_ID:'10001',QQ_GROUPS:'20001',
  QQ_FRIENDS:'30001, 30002',QQ_TOKEN:'test-token-no-access'}
const config = configure(env,true)
const frame = (message_id,text,extra={}) => ({
  time:Math.floor(Date.now()/1000),self_id:10001,post_type:'message',
  user_id:30001,message_type:'private',sub_type:'friend',message_id,
  message:[{type:'text',data:{text}}],...extra
})
const group = (id,text) => frame(id,text,{message_type:'group',group_id:20001,sub_type:'normal',
  message:[{type:'at',data:{qq:'10001'}},{type:'text',data:{text}}]})
function timing() {
  let n=0
  return {wait:async()=>{},clock:{now:()=>n,sleep:async ms=>{n+=ms}}}
}

test('init never overwrites .env and the default CLI is offline',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'turncue-'))
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  const file=fileURLToPath(new URL('../../turncue.mjs', import.meta.url))
  const run=cmd=>spawnSync(process.execPath,[file,cmd],{cwd,env:{BOT_NAME:'Nova+'},encoding:'utf8',input:'hello\n/exit\n'})
  assert.equal(run('init').status,0)
  const sample=readFileSync(join(cwd,'.env'),'utf8')
  assert.equal(run('init').status,1)
  assert.equal(readFileSync(join(cwd,'.env'),'utf8'),sample)
  assert.match(run('chat').stdout,/Nova\+ › \[offline\] hello/)
})

test('invalid model targets, empty allowlists and accidental live mode fail closed',()=>{
  assert.equal(config.mode,'preview')
  for (const patch of [{MODEL_BASE_URL:'http://example.org'}, {MODEL_BASE_URL:'https://example.org'},
    {QQ_SELF_ID:'bad'}, {QQ_MODE:'Live'}, {QQ_GROUPS:'',QQ_FRIENDS:''},{QQ_GROUPS:'10001,*'},
    {QQ_MODE:'live',MODEL_BASE_URL:'',MODEL_ID:''},{QQ_TOKEN:''}])
    assert.throws(()=>configure({...env,...patch},true))
})

test('local Chat Completions receives custom persona and no QQ metadata, quota blocks before POST',async t=>{
  const calls=[]
  const server=http.createServer(async(req,res)=>{
    let body=''
    for await(const part of req) body+=part
    calls.push({url:req.url,body:JSON.parse(body),auth:req.headers.authorization})
    res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:'看猎户座'}}]}))
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  const write=writer(configure({...env,MODEL_API_KEY:'mock-only',MAX_CALLS_PER_HOUR:'1',
    MODEL_BASE_URL:'http://127.0.0.1:'+server.address().port+'/v1/'},true))
  assert.equal(await write('看什么？'),'看猎户座')
  await assert.rejects(write('再来'),/hourly limit/)
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'/v1/chat/completions')
  assert.equal(calls[0].auth,'Bearer mock-only')
  assert.match(calls[0].body.messages[0].content,/Nova\+.*只聊星空/)
  assert.doesNotMatch(JSON.stringify(calls[0].body),/10001|20001|30001|test-token|云雀/)
})

test('only allowlisted friends and genuine mentions reach the writer',()=>{
  assert.equal(incoming(group(1,'hi'),config).origin,'G:20001')
  assert.equal(incoming(frame(2,'hi'),config).origin,'P:30001')
  for (const e of [frame(3,'hi',{user_id:30003}), frame(4,'hi',{sub_type:'group'}),
    frame(5,'@Nova+ hi',{message_type:'group',group_id:20001}),{...group(6,'hi'),group_id:20002},
    {...group(7,'hi'),self_id:20002},frame(8,'hi',{user_id:10001}),frame(9,'[CQ:at,qq=10001]'),
    {...group(10,'hi'),message:[...group(10,'hi').message,{type:'image'}]}])
    assert.ok(!incoming(e,config))
})

test('corrections cancel stale drafts, recall clears context and stop survives reset',async t=>{
  const tasks=[],sent=[]
  const chat=session(config,{...timing(),report:assert.fail,
    write:(text,history,signal)=>{
      const gate=Promise.withResolvers()
      tasks.push({text,history,signal,...gate})
      return gate.promise
    },send:(origin,packet)=>sent.push([origin,packet.text])})
  t.after(chat.close)
  chat.accept(frame(1,'周六戴什么？'))
  await flush()
  chat.accept(frame(2,'Nova+，不对，改成周日？'))
  await flush()
  assert.equal(tasks[0].signal.aborted,true)
  assert.match(tasks[1].text,/周六.*周日/s)
  tasks[0].resolve('旧回答')
  tasks[1].resolve('新回答')
  await flush()
  assert.deepEqual(sent,[['P:30001','新回答']])
  chat.accept(frame(2,'duplicate'))
  chat.accept(frame(3,'上次说什么？'))
  await flush()
  assert.equal(tasks[2].history.length,2)
  chat.accept({...frame(3,''),post_type:'notice',notice_type:'friend_recall'})
  tasks[2].resolve('late')
  chat.accept(frame(4,'/stop'))
  chat.accept(frame(5,'/reset'))
  chat.accept(frame(6,'暂停中'))
  await flush()
  assert.equal(tasks.length,3)
  chat.accept(frame(7,'/resume'))
  chat.accept(frame(8,'再来'))
  await flush()
  assert.deepEqual(tasks[3].history,[])
  assert.equal(sent.length,1)
})

for (const mode of ['preview','live']) test('OneBot '+mode+' verifies login and binds the destination',async()=>{
  const requests=[],logs=[],ctrl=new AbortController()
  const socket={send:line=>requests.push(JSON.parse(line)),close(){}}
  const done=connect({...config,mode},{open:()=>socket,signal:ctrl.signal,timing:timing(),
    write:async()=> 'draft',report:s=>logs.push(s)})
  const emit=value=>socket.onmessage({data:JSON.stringify(value)})
  socket.onopen()
  emit(group(1,'before login'))
  assert.equal(requests[0].action,'get_login_info')
  emit({echo:requests[0].echo,status:'ok',retcode:0,data:{user_id:10001}})
  await flush()
  emit(group(2,'hello'))
  await flush()
  if (mode==='preview') {
    assert.equal(requests.length,1)
    assert.equal(logs.at(-1),'[preview] draft')
    ctrl.abort()
    await done
  } else {
    assert.equal(requests[1].action,'send_group_msg')
    assert.deepEqual(requests[1].params,{group_id:20001,message:[{type:'text',data:{text:'draft'}}]})
    emit({echo:requests[1].echo,status:'ok',retcode:0,data:{}})
    await assert.rejects(done,/receipts/)
    assert.equal(requests.length,2)
  }
})

test('independent questions stay ordered and different senders never share context',async t=>{
  const calls=[],sent=[]
  const gate=Promise.withResolvers()
  const chat=session(config,{...timing(),report:assert.fail,
    write:async(text,history)=>{
      calls.push({text,history})
      if (calls.length===1) await gate.promise
      return text
    },send:(origin,packet)=>sent.push([origin,packet.text])})
  t.after(chat.close)
  chat.accept(group(1,'带什么？'))
  await flush()
  chat.accept(group(2,'另外，几点？'))
  await flush()
  assert.equal(calls.length,1)
  gate.resolve()
  await flush()
  chat.accept({...group(3,'问好'),user_id:30002})
  await flush()
  assert.equal(calls[1].history.length,2)
  assert.equal(calls[2].history.length,0)
  assert.deepEqual(sent.map(x=>x[1]),['带什么？','另外，几点？','问好'])
})

test('wrong login terminates before generation',async()=>{
  const socket={send:line=>socket.login=JSON.parse(line),close(){}}
  const done=connect(config,{open:()=>socket,write:assert.fail,report:assert.fail})
  socket.onopen()
  socket.onmessage({data:JSON.stringify({echo:socket.login.echo,status:'ok',retcode:0,data:{user_id:10101}})})
  await assert.rejects(done,/OneBot session ended/)
})
