// The Mac client owns only its observer. Other projects’ default ports are never contacted.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
const exec=promisify(execFile)
const ws=13001,web=15099,api=13000
export function listeners(text) {
  const ids=new Map()
  let owner
  for(const item of text.split('\n')){
    if(item.startsWith('p'))owner=item.slice(1)
    if(!item.startsWith('n'))continue
    const port=Number(item.slice(item.lastIndexOf(':')+1))
    if(port===api)return {error:'请先在云雀环境关闭 OneBot HTTP 映射（13000）'}
    if(![web,ws].includes(port)||item!=='n127.0.0.1:'+port||!/^\d+$/.test(owner)||ids.has(port))
      return {error:'端口有冲突或未限定在 127.0.0.1，已取消连接'}
    ids.set(port,owner)
  }
  if(ids.size===2&&ids.get(ws)!==ids.get(web))return {error:'控制台和事件端口不属于同一转发进程'}
  return {host:ids.has(web),websocket:ids.has(ws),owner:ids.get(ws)}
}

// OrbStack can forward ports for several containers under a single PID.
// On this Mac validate the dedicated host as well before entrusting any token.
async function hostReport(action,signal){
  const base = new URL('../../',import.meta.url)
  const script = fileURLToPath(new URL(base.pathname.endsWith('/Contents/Resources/')?'host.py':'desktop/host/host.py',base))
  const {stdout,stderr}=await exec('/usr/bin/python3',['-I','-B',script,action],{
    signal,timeout:5500,maxBuffer:4096,env:{LANG:'en_US.UTF-8',PATH:'/usr/bin:/bin'}})
  if(stderr)throw Error('host unavailable')
  return JSON.parse(stdout)
}
async function dedicatedHost(signal){
  try{
    const report=await hostReport('channel',signal)
    if(report.running===true&&report.ready===true){
      if(report.events===true)return 'online'
      if(report.waitingForQQ===true)return 'waiting'
    }
  }catch{}
  return 'invalid'
}
export const sessionCredentials=signal=>hostReport('session',signal)

// OrbStack may create the console mapping before the event forwarding
// socket. Only a verified host with the original account may wait for QQ.
export async function checkForwarding(found,verify){
  if(found.error||!found.host)return found
  const state=await verify()
  if(state==='waiting')return {host:true,websocket:false,waitingForQQ:true}
  if(state!=='online')return {host:true,websocket:false,error:'专属环境或事件配置未通过检查，已暂停'}
  if(!found.websocket)return {host:true,websocket:false,waitingForQQ:true}
  return found
}

export async function inspect(signal) {
  const args=['-nP','-a','-iTCP:'+ [web,ws,api].join(','),'-sTCP:LISTEN','-Fpn']
  try{
    const {stdout,stderr}=await exec('/usr/sbin/lsof',args,{signal,timeout:3000,maxBuffer:16384,env:{LC_ALL:'C'}})
    if(stderr)throw Error()
    return await checkForwarding(listeners(stdout),()=>dedicatedHost(signal))
  }catch(e){
    if(e.code===1&&!e.stderr&&!e.stdout)return listeners('')
    return {error:'无法核实云雀的本机端口，未发送令牌'}
  }
}


// Keep the host-issued tickets pinned across standby and new sessions.
// This guard never returns ticket bytes to the UI.
import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
function ticket(dir,file){
  const root=lstatSync(dir)
  if(!root.isDirectory()||root.uid!==process.getuid()||root.mode&0o077)throw Error('scope')
  const fd=openSync(join(dir,file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const info=fstatSync(fd)
    if(!info.isFile()||info.uid!==process.getuid()||info.mode&0o077||info.nlink!==1||info.size!==64)throw Error('scope')
    const pin=readFileSync(fd,'utf8')
    if(!/^[a-f0-9]{64}$/.test(pin))throw Error('scope')
    return pin
  }finally{closeSync(fd)}
}
export function boundInventory(role,inventory=inspect,root=join(homedir(),'.turncue-example/assistant-qq')){
  if(!['direct','group'].includes(role))throw Error('scope')
  function read(){
    const extra=role==='direct'?'direct-admin':'test-members'
    // Keep monitoring the original scopes during an upgrade. Python requires
    // explicit migration before it will release credentials for either role.
    if(!lstatSync(join(root,extra),{throwIfNoEntry:false}))
      return 'legacy'+ticket(root,'test-scope')+(role==='direct'?ticket(root,'direct-scope'):'')
    return ticket(root,role==='direct'?'direct-scope':'test-scope')+ticket(root,extra)
  }
  const original=read()
  let changed=false
  function valid(){
    if(!changed)try{changed=read()!==original}catch{changed=true}
    return !changed
  }
  const refusal={error:role==='direct'?'小号或私聊管理员绑定已变更，请重新确认':'小号或原群名单绑定已变更，请重新确认'}
  return async signal=>{
    if(!valid())return refusal
    const info=await inventory(signal)
    return valid()?info:refusal
  }
}
