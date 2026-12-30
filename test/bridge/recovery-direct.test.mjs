import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import {createHash,randomBytes} from 'node:crypto'
import {runDirect} from '../../src/bridge/direct.mjs'
import {supervise} from '../../src/bridge/recovery.mjs'
import {connectEvents} from '../../src/bridge/transport.mjs'

function frame(event){
  const data=Buffer.from(JSON.stringify({self_id:12345,time:Math.floor(Date.now()/1000),...event}))
  const header=data.length<126?Buffer.from([129,data.length]):Buffer.from([129,126,0,0])
  if(header.length===4)header.writeUInt16BE(data.length,2)
  return Buffer.concat([header,data])
}

test('私聊回环故障注入，首个心跳前掉线、连续重启后仍核验绑定，策略关闭时立即停止',{timeout:8000},async t=>{
  const controller=new AbortController(),clients=new Set()
  const token=randomBytes(32).toString('base64url')
  const server=http.createServer()
  t.after(()=>{
    controller.abort()
    for(const socket of clients)socket.destroy()
    server.close()
  })
  let sessions=0,checks=0,ms=0,calls=0
  const input={confirmed:true,cloud:true,publish:true,tail:'6789'}
  const reports=[],delays=[],rpc=[],ready=new Set()
  server.on('connection',socket=>{
    clients.add(socket)
    socket.on('error',()=>{})
    socket.on('close',()=>clients.delete(socket))
  })
  server.on('upgrade',(req,socket)=>{
    const refuse=code=>socket.end('HTTP/1.1 '+code+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    if(req.url!=='/event')return refuse('404 Not Found')
    if(req.headers.authorization!=='Bearer '+token)return refuse('401 Unauthorized')
    const key=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+key+'\r\n\r\n')
    const code=++sessions<5?1012:1008
    if(sessions>1)socket.write(frame({post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}}))
    if(sessions===5)socket.write(frame({post_type:'message',message_type:'private',sub_type:'friend',time:1,
      user_id:56789,message_id:1234,message:[{type:'text',data:{text:'断线期间的旧消息'}}]}))
    socket.end(Buffer.from([136,2,code>>8,code&255]))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  const inspect=()=>{checks++;return {host:true,websocket:true,owner:'42'}}
  const {signal}=controller
  await supervise({signal,enabled:true,standby:true,inspect,report:r=>{if(r.state==='ready')ready.add(sessions);reports.push(r)},
    now:()=>ms,wallNow:()=>ms,pause:async delay=>{ms+=delay;delays.push(delay)},
    run:report=>runDirect(input,signal,report,{
      managed:true,inspect,path:()=>':memory:',
      openChannel:()=>async options=>{rpc.push(options);return {token,bot:'12345',peer:'56789'}},
      gateway:()=>({complete(){calls++},close(){}}),
      connect:(key,signal,accept,_,verify)=>connectEvents(key,signal,accept,port,verify)
    })})
  assert.deepEqual(delays,[5000,15000,30000,60000])
  assert.equal(sessions,5)
  assert.equal(checks,sessions*3)
  assert.deepEqual(rpc,Array(sessions).fill(input))
  assert.equal(calls,0)
  assert.deepEqual([...ready],[2,3,4,5])
  assert.equal(reports.filter(r=>r.state==='error').length,1)
  assert.equal(reports.at(-1).state,'error')
  assert.equal(reports.at(-1).retryable,undefined)
  assert.equal(reports.at(-1).received,0)
  assert.doesNotMatch(JSON.stringify(reports),/断线期间的旧消息|12345|56789/)
  assert.ok(!JSON.stringify(reports).includes(token))
})
