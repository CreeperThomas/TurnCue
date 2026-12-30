import {test} from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {EventEmitter} from 'node:events'
import {createHash, randomBytes} from 'node:crypto'
import {checkEventPath,connectEvents} from '../../src/bridge/transport.mjs'

// Only ephemeral loopback sockets. Never contact port 3001 or use real secrets.
const token=randomBytes(32).toString('base64url')
async function fixture(t,handler){
  const server=http.createServer()
  const clients=new Set()
  server.on('connection',s=>{
    clients.add(s)
    s.on('error',()=>{})
    s.on('close',()=>clients.delete(s))
  })
  server.on('upgrade',handler)
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  t.after(()=>{for(const s of clients)s.destroy();server.close()})
  return server.address().port
}
function refuse(s,code='401 Unauthorized'){
  s.end('HTTP/1.1 '+code+'\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
}
function accept(req,s){
  const key=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+key+'\r\n\r\n')
}
const permanent=e=>e.message==='connection refused'&&e.code===undefined
const transient={message:'connection refused',code:'WS_CLOSED'}
test('仅匿名探测的明确网络故障可恢复，其他错误不按消息或外来代码推断',async t=>{
  let code
  t.mock.method(http,'request',options=>{
    assert.equal(options.headers.Authorization,undefined)
    const req=new EventEmitter()
    req.end=()=>req.emit('error',Object.assign(Error('ECONNRESET'),{code}))
    return req
  })
  for(code of ['ECONNRESET','ECONNREFUSED','ETIMEDOUT'])
    await assert.rejects(connectEvents(token,new AbortController().signal,assert.fail,12345),transient,code)
  for(code of [undefined,'WS_CLOSED','ABORT_ERR','HPE_INVALID_STATUS','ENOTFOUND','EACCES'])
    await assert.rejects(connectEvents(token,new AbortController().signal,assert.fail,12345),permanent,code)
})
for(const outcome of ['stop','truncated','reset','deadline']){
  test('匿名探测中断时区分本地超时、网络故障和无效响应 '+outcome,{timeout:4000},async t=>{
    const deadline=new AbortController(),stop=new AbortController()
    const requests=[]
    const port=await fixture(t,(req,s)=>{
      requests.push([req.url,req.headers.authorization])
      if(req.url!=='/event')return refuse(s,'400 Bad Request')
      if(outcome==='stop')return stop.abort()
      if(outcome==='truncated')return s.end('HTTP/1.1 40')
      if(outcome==='reset')return s.destroy()
      deadline.abort(new DOMException('expired','TimeoutError'))
    })
    if(outcome==='deadline')t.mock.method(AbortSignal,'timeout',ms=>{assert.equal(ms,4000);return deadline.signal})
    if(outcome==='stop')await assert.rejects(checkEventPath(port,stop.signal),permanent)
    else await assert.rejects(connectEvents(token,stop.signal,assert.fail,port),outcome==='truncated'?permanent:transient)
    assert.deepEqual(requests,[['/',undefined],['/api',undefined],['/event',undefined]])
  })
}
test('仅对 /event 鉴权，先验证匿名被拒，正式凭据只走请求头，不写业务帧', {timeout:4000},async t=>{
  const paths=[],auth=[],opcodes=[]
  const port=await fixture(t,(req,s)=>{
    paths.push(req.url)
    auth.push(req.headers.authorization)
    if(req.url!=='/event')return refuse(s,'400 Bad Request')
    if(!req.headers.authorization)return refuse(s)
    accept(req,s)
    s.on('data',buf=>{opcodes.push(buf[0]&15);s.end(Buffer.from([136,0]))})
    const frame=Buffer.from(JSON.stringify({time:2}))
    s.write(Buffer.concat([Buffer.from([129,frame.length]),frame]))
  })
  const ctrl=new AbortController()
  const seen=[]
  let verifiedAt
  await connectEvents(token,ctrl.signal,e=>{seen.push(e);ctrl.abort()},port,async signal=>{
    verifiedAt=paths.slice()
    return signal===ctrl.signal
  })
  await new Promise(r=>setTimeout(r,50))
  assert.deepEqual(verifiedAt,['/','/api','/event'])
  assert.deepEqual(paths,['/','/api','/event','/event'])
  assert.deepEqual(auth,[undefined,undefined,undefined,'Bearer '+token])
  assert.deepEqual(seen,[{time:2}])
  assert.ok(opcodes.every(x=>x===8))
})
test('末次归属核对失败、异常或取消时仅做匿名检查，绝不提交令牌',{timeout:4000},async t=>{
  const requests=[]
  const port=await fixture(t,(req,s)=>{
    requests.push([req.url,req.headers.authorization!==undefined])
    refuse(s,req.url==='/event'?'401 Unauthorized':'404 Not Found')
  })
  const anonymous=[['/',false],['/api',false],['/event',false]]
  for(const result of [false,undefined,'true','error','WS_CLOSED','cancel']){
    requests.length=0
    const ctrl=new AbortController()
    let checked
    const attempt=connectEvents(token,ctrl.signal,assert.fail,port,async signal=>{
      checked=requests.slice()
      assert.equal(signal,ctrl.signal)
      if(result==='error')throw Error('inspection failed')
      if(result==='WS_CLOSED')throw Object.assign(Error('inspection failed'),{code:result})
      if(result==='cancel'){ctrl.abort();return true}
      return result
    })
    if(result==='cancel')await attempt
    else await assert.rejects(attempt,permanent)
    assert.deepEqual(checked,anonymous)
    assert.deepEqual(requests,anonymous)
  }
})
for(const outcome of ['anonymous','redirect','redirect with token','wrong token','auth reset','binary','bad-json','server lost']){
  test('异常关闭且不回显令牌或重连 '+outcome,{timeout:4000},async t=>{
    let calls=0
    const port=await fixture(t,(req,s)=>{
      if(req.url==='/'||req.url==='/api')return refuse(s,'400 Bad Request')
      calls++
      if(outcome==='redirect'||(outcome==='redirect with token'&&req.headers.authorization))return s.end('HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 0\r\n\r\n')
      if(outcome==='wrong token'||(!req.headers.authorization&&outcome!=='anonymous'))return refuse(s)
      if(outcome==='auth reset')return s.destroy()
      accept(req,s)
      if(outcome==='binary')s.write(Buffer.from([130,2,123,125]))
      if(outcome==='bad-json')s.write(Buffer.from([129,1,123]))
      if(outcome==='server lost')s.destroy()
    })
    await assert.rejects(connectEvents(token,new AbortController().signal,()=>assert.fail(),port),outcome==='server lost'?transient:permanent)
    // Node may repeat the HTTP Upgrade handshake once on a 401 challenge.
    if(outcome==='wrong token')assert.ok(calls===2||calls===3)
    else assert.equal(calls,['anonymous','redirect'].includes(outcome)?1:2)
  })
}
test('无效凭据、停止状态不得建立连接',async t=>{
  let hit=false
  const port=await fixture(t,(_req,s)=>{hit=true;refuse(s)})
  for(const key of ['abc',token+'\n',null])await assert.rejects(connectEvents(key,new AbortController().signal,()=>{},port))
  await connectEvents(token,AbortSignal.abort(),()=>{},port)
  assert.equal(hit,false)
})
for(const exposed of ['/','/api']){
  test('拒绝混合事件和操作的端口 '+exposed,{timeout:4000},async t=>{
    const calls=[]
    const port=await fixture(t,(req,s)=>{
      calls.push([req.url,req.headers.authorization])
      refuse(s,req.url===exposed?'401 Unauthorized':'400 Bad Request')
    })
    await assert.rejects(connectEvents(token,new AbortController().signal,()=>{},port),permanent)
    assert.ok(calls.some(([url])=>url===exposed))
    assert.ok(calls.every(([,header])=>header===undefined))
  })
}

test('回环端到端联调，仅报告一次指定群的提及，切换账号后终止',{timeout:5000},async t=>{
  const {runSession}=await import('../../src/bridge/session.mjs')
  let write
  const port=await fixture(t,(req,s)=>{
    if(req.url!=='/event')return refuse(s,'400 Bad Request')
    if(req.headers.authorization!=='Bearer '+token)return refuse(s)
    accept(req,s)
    write=event=>{
      const payload=Buffer.from(JSON.stringify({time:Math.floor(Date.now()/1000),self_id:12345,...event}))
      const header=Buffer.alloc(4)
      header[0]=129
      header[1]=126
      header.writeUInt16BE(payload.length,2)
      s.write(Buffer.concat([header,payload]))
    }
    write({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}})
    const msg={post_type:'message',message_type:'group',user_id:76543,group_id:34567,message_id:7,
      message:[{type:'at',data:{qq:12345}},{type:'text',data:{text:'private example'}}]}
    write({...msg,group_id:88888,message_id:8})
    write({...msg,message_type:'private',message_id:9})
    write(msg)
    write(msg)
  })
  const output=[]
  const ctrl=new AbortController()
  t.after(()=>ctrl.abort())
  await runSession({bot:'12345',group:'34567',token},ctrl.signal,event=>{
    output.push(event)
    if(event.state==='ready')write({post_type:'meta_event',meta_event_type:'heartbeat',self_id:55555,status:{online:true,good:true}})
  },(key,signal,receive)=>connectEvents(key,signal,receive,port))
  assert.deepEqual(output.filter(e=>e.state!=='waiting'),[{state:'ready',mentions:1},{state:'error',mentions:0}])
})

test('仅掉线与服务暂时中断可恢复，正常退出、策略拒绝及自定义关闭码不重试',{timeout:8000},async t=>{
  for(const code of [1000,1001,1008,1009,1012,1013,4001]){
    const port=await fixture(t,(req,s)=>{
      if(req.url!=='/event')return refuse(s,'400 Bad Request')
      if(!req.headers.authorization)return refuse(s)
      accept(req,s)
      s.end(Buffer.from([136,2,code>>8,code&255]))
    })
    const allow=[1001,1012,1013].includes(code)
    await assert.rejects(connectEvents(token,new AbortController().signal,assert.fail,port),
      e=>e.message==='connection refused'&&(e.code==='WS_CLOSED')===allow,String(code))
  }
})
