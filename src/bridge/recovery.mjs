import {setTimeout as sleep} from 'node:timers/promises'

// One supervisor per running window. Reopen from the original authorized options,
// never from a frame, pending message, model answer, or saved UI setting.
const delays=[5000,15000,30000]
const slow=60000,stable=600000,limit=12*60*60*1000
export const unavailable=s=>!!s&&!s.error&&(s.host===false||s.websocket===false)

export async function supervise({run,report,signal,enabled=false,standby=false,inspect,
  now=performance.now.bind(performance),wallNow=Date.now,pause=sleep}){
  const continuous=enabled===true&&standby===true
  const cancelled=()=>report({state:'stopped',detail:'已取消重连，不会补发断线期间的消息'})
  const expired=()=>report({state:'error',detail:'等待或重连已满 12 小时或时钟有变，请核对小号后手动启动'})
  const invalid=()=>report({state:'error',detail:'无法核实专属服务或原绑定，已停止等待和重连'})
  const clock=()=>({tick:now(),wall:wallNow()})
  let start=clock(),previous=start
  // A Mac may sleep through the timer. Recheck both clocks on wake and
  // after each asynchronous inspection, before allowing another session.
  function remaining(){
    if(!continuous)return Infinity
    const point=clock()
    if(point.wall<previous.wall||point.tick<previous.tick)return 0
    previous=point
    return limit-Math.max(point.tick-start.tick,point.wall-start.wall)
  }

  let attempts=0,wasReady=false,standbyDelay=0
  while(!signal.aborted){
    if(continuous||attempts){
      if(!continuous&&attempts>delays.length)
        return report({state:'error',detail:'连接未恢复，已停止重连。请在「初华小号登录」核对在线状态。'})
      const left=remaining()
      if(left<=0)return expired()
      const wait=attempts?(delays[attempts-1]??slow):standbyDelay
      if(wait){
        if(attempts)report({state:'waiting',recovering:true,detail:wait===slow?
          '连接中断，每分钟重新核对小号和绑定，最长 12 小时。不补发旧消息。':
          '连接中断，'+wait/1000+' 秒后第 '+attempts+' 次核对小号和绑定。不补发旧消息。'})
        try{await pause(Math.min(left,wait),undefined,{signal})}
        catch(e){if(signal.aborted)return cancelled();throw e}
        if(signal.aborted)return cancelled()
        if(remaining()<=0)return expired()
      }

      let state
      try{state=await inspect(signal)}catch{return signal.aborted?cancelled():invalid()}
      if(signal.aborted)return cancelled()
      const budget=remaining()
      if(budget<=0)return expired()
      if(!state||state.error||(state.waitingForQQ===true&&state.websocket===true))return invalid()
      if(state.host!==true||state.websocket!==true||!state.owner){
        // Before the first heartbeat only an explicitly verified host can
        // request standby. A missing host alone never starts a new window.
        const waiting=state.host===true&&state.waitingForQQ===true&&!state.websocket
        if(!waiting&&!(wasReady&&unavailable(state)))return invalid()
        if(attempts){attempts++;continue}
        if(!standbyDelay)report({state:'waiting',standby:true,detail:'等待 SnowLuma 识别已绑定的小号，最长 12 小时。事件就绪后会重新核对绑定和心跳。'})
        standbyDelay=limit-budget<slow?10000:slow
        continue
      }
    }
    let end,readyAt,paused=false,sending=false
    await run(row=>{
      if(end)return
      if(row.inFlight!==undefined)sending=row.inFlight!==false
      if(row.stopped!==undefined)paused=row.stopped!==false
      if(row.state==='error'||row.state==='stopped'){end=row;return}
      if(row.state==='ready'){readyAt??=clock();wasReady=true}
      if(!signal.aborted)report(row)
    })
    if(!end)throw Error('missing session result')
    if(signal.aborted||enabled!==true||(!wasReady&&!continuous)||
       end.state!=='error'||end.retryable!==true||paused||sending)return report(end)

    // Brief flaps cannot renew the waiting window. After ten stable minutes
    // start a fresh budget, counting sleep missed by the monotonic clock.
    const ended=clock()
    if(continuous&&readyAt&&ended.wall<readyAt.wall)return expired()
    if(readyAt&&ended.tick-readyAt.tick>=stable){
      attempts=0
      const uptime=ended.tick-readyAt.tick
      start={tick:ended.tick,wall:Math.min(ended.wall,readyAt.wall+uptime)}
    }
    attempts++
  }
  return cancelled()
}
