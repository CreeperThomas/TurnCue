import {inspect,listeners,sessionCredentials} from './ownership.mjs'
export {listeners}
import {checkEventPath,connectEvents} from './transport.mjs'
import {runSession} from './session.mjs'
import {heartbeat} from './heartbeat.mjs'

const ws=13001
const tokenPattern=/^[A-Za-z0-9_./+=~-]{32,256}$/
const account=n=>typeof n==='string'&&/^[1-9][0-9]{4,11}$/.test(n)

export async function panel(input,signal,report,drivers={}) {
  const {inventory=inspect,probe=checkEventPath,connect=connectEvents,credentials=sessionCredentials}=drivers
  const mode=input?.mode
  if(mode==='trial'){
    const {live}=await import('./live.mjs')
    return live(input,signal,report,inventory)
  }
  const automatic=mode==='local'||mode==='heartbeat'
  function emit(state,detail,host=false,events=false,mentions=0){
    report({state,detail,host,events,mentions})
  }
  const fail=message=>emit('error',message)
  if(!input||typeof input!=='object'||Array.isArray(input))return fail('无效设置')
  const keys=Object.keys(input).sort().join(',')
  if(mode==='local'){
    if(keys!=='confirmed,group,mode'||input.confirmed!==true||!account(input.group))
      return fail('请先指定一个测试群并确认只读设置')
  }else if(mode==='observe'){
    if(keys!=='bot,confirmed,group,mode,token'||input.confirmed!==true||
      !account(input.bot)||!account(input.group)||typeof input.token!=='string'||!tokenPattern.test(input.token))
      return fail('请核实专用小号、测试群、事件令牌和确认项')
  }else if(!['check','heartbeat'].includes(mode)||keys!=='mode')return fail('无效设置')
  if(signal.aborted)return emit('stopped','已停止')
  emit('checking','检查初华专用端口，不发送令牌')
  const info=await inventory(signal)
  if(signal.aborted)return emit('stopped','已停止')
  if(info.error)return fail(info.error)
  const incomplete=mode==='check'?'checked':'error'
  if(!info.host)return emit(incomplete,'初华控制台 15099 未启动，未尝试其他环境')
  if(!info.websocket)return emit(incomplete,'控制台端口已开，等待专属容器与 13001 只读事件验证',true)
  const pin=info.owner
  let changed=false,busy=false
  async function verifyOwner(sig){
    if(sig.aborted||changed)return false
    try{
      const status=await inventory(sig)
      if(!status.error&&status.host&&status.websocket&&pin&&status.owner===pin)
        return !sig.aborted&&!changed
    }catch{} // Unavailable inventory must fail closed.
    if(!sig.aborted)changed=true
    return false
  }
  try{await probe(ws,signal)}catch{
    if(signal.aborted)return emit('stopped','已停止')
    return emit(incomplete,'请核实事件专用路径 /event 和令牌鉴权，未提交令牌',true)
  }
  if(!await verifyOwner(signal)){
    if(signal.aborted)return emit('stopped','已停止')
    return fail('端口归属变化或无法核实，未提交令牌')
  }
  if(mode==='check')return emit('checked','端口及匿名拒绝检查通过，请点「验证在线」核对心跳',true,true)
  let accountData=input
  if(automatic){
    try{
      accountData=await credentials(signal)
      if(!account(accountData?.bot)||typeof accountData.token!=='string'||!tokenPattern.test(accountData.token))
        throw Error()
    }catch{return fail('无法确认初华专用账号，请检查是否只有一个已登录的小号')}
  }
  if(signal.aborted)return emit('stopped','已停止')
  const {bot,token}=accountData
  if(mode==='heartbeat'){
    emit('waiting','正在核对小号实时心跳，最长 45 秒',true,true)
    const ok=await heartbeat({bot,token},signal,verifyOwner,connect)
    if(signal.aborted)return emit('stopped','已停止')
    if(!ok)return fail('没有通过本次在线验证，请检查小号、心跳及专属环境')
    return emit('checked','账号与新鲜的在线心跳匹配，验证已结束。未启动群观察',true,true)
  }
  const ctrl=new AbortController()
  const combined=AbortSignal.any([signal,ctrl.signal])
  const poll=setInterval(async()=>{
    if(busy||combined.aborted)return
    busy=true
    try{
      if(!await verifyOwner(combined))ctrl.abort()
    }finally{busy=false}
  },3000)
  const {group}=input
  try{
    await runSession({bot,group,token},combined,({state,mentions})=>{
      if(changed)return fail('端口或宿主发生变化，已停止观察')
      if(state==='ready')return emit(state,'已确认小号在线，仅计指定群的有效 @',true,true,mentions)
      if(state==='waiting')return emit(state,'等候小号的健康心跳，最长 45 秒',true,true)
      if(state==='stopped')return emit(state,'已断开观察，QQ 和宿主保持原状')
      fail('连接未通过或已中断，请核对小号、事件令牌和心跳')
    },(key,sig,accept)=>connect(key,sig,accept,ws,verifyOwner))
  }finally{clearInterval(poll)}
}
