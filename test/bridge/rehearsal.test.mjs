import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createHash,randomBytes} from 'node:crypto'
import http from 'node:http'
import {connectEvents} from '../../src/bridge/transport.mjs'
import {runSession} from '../../src/bridge/session.mjs'

// 仅构造本测试的小型 OneBot 事件。WebSocket 的长度以 UTF-8 字节计。
function frame(event){
  const data=Buffer.from(JSON.stringify({time:Math.floor(Date.now()/1000),self_id:12345,...event}))
  const header=data.length<126?Buffer.from([0x81,data.length]):Buffer.from([0x81,126,0,0])
  if(header.length===4)header.writeUInt16BE(data.length,2)
  return Buffer.concat([header,data])
}

test('离线影子联调：单群点名、草稿撤回、客户端只发关闭帧',{timeout:8000},async t=>{
  const token=randomBytes(32).toString('base64url')
  const config={bot:'12345',group:'54321',token,mode:'shadow',consent:true,model:false}
  const controller=new AbortController()
  const server=http.createServer()
  const sockets=new Set(),requests=[]
  t.after(()=>{
    controller.abort()
    for(const socket of sockets)socket.destroy()
    server.close()
  })
  server.on('connection',socket=>{
    sockets.add(socket)
    socket.once('close',()=>sockets.delete(socket))
  })

  let peer,closed,received
  const message={post_type:'message',message_type:'group',group_id:54321,user_id:67890,
    message_id:5,message:[{type:'at',data:{qq:'12345'}},{type:'text',data:{text:'拼图从哪里开始？'}}]}
  server.on('upgrade',(req,socket,head)=>{
    const auth=req.headers.authorization
    requests.push([req.url,auth])
    const refuse=status=>socket.end('HTTP/1.1 '+status+'\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    if(req.url!=='/event')return refuse('404 Not Found')
    if(auth!=='Bearer '+token)return refuse('401 Unauthorized')
    const key=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    peer=socket
    closed=once(socket,'close')
    received=head
    socket.on('data',chunk=>{
      received=Buffer.concat([received,chunk])
      // 等待完整的掩码帧。最终检查整条字节流，避免漏掉合并或拆开的业务帧。
      if(!socket.writableEnded&&received.length>=6+(received[1]&0x7f))socket.end(Buffer.from([0x88,0]))
    })
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+key+'\r\n\r\n')
    socket.write(Buffer.concat([
      {...message,message_id:1},
      {post_type:'meta_event',meta_event_type:'heartbeat',status:{online:true,good:true}},
      {...message,message_id:2,group_id:54322},
      {...message,message_id:3,user_id:12345},
      {...message,message_id:4,message:[{type:'at',data:{qq:'67891'}}]},
      message,message
    ].map(frame)))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const {port}=server.address()
  const reports=[]
  let drafted,cleared,modelCalls=0
  await runSession(config,controller.signal,state=>{
    reports.push(state)
    if(state.state!=='ready')return
    if(!drafted&&state.preview.rows.some(row=>row.draft)){
      drafted=state
      peer.write(frame({post_type:'notice',notice_type:'group_recall',group_id:54321,message_id:5}))
    }else if(drafted&&!state.preview.rows.length){
      cleared=state
      controller.abort()
    }
  },(key,signal,accept)=>connectEvents(key,signal,accept,port),{
    async infer(){modelCalls++;throw Error('离线联调禁止调用模型')}
  })

  assert.deepEqual(requests,[['/',undefined],['/api',undefined],['/event',undefined],['/event','Bearer '+token]])
  assert.deepEqual(reports[0],{state:'waiting',mentions:0})
  assert.deepEqual(reports.at(-1),{state:'stopped',mentions:0})
  assert.equal(modelCalls,0)
  assert.equal(drafted.mentions,1)
  assert.deepEqual(drafted.preview.rows.map(row=>row.text.trimEnd()),['@他人','@她 拼图从哪里开始？'])
  assert.equal(drafted.preview.rows[0].draft,'')
  assert.equal(drafted.preview.rows[1].source,'rules')
  assert.match(drafted.preview.rows[1].draft,/角/)
  assert.deepEqual(cleared,{state:'ready',mentions:1,preview:{model:false,rows:[]}})
  assert.deepEqual(await closed,[false])
  assert.equal(received[0],0x88)
  assert.ok(received[1]===0x80||received[1]===0x82)
  assert.equal(received.length,6+(received[1]&0x7f))
  if(received.length===8)assert.equal(received.readUInt16BE(6)^received.readUInt16BE(2),1000)
})
