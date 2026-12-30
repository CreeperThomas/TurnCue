import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {panel} from './src/bridge/mac.mjs'
import {metrics} from './src/core/metrics.mjs'

import {supervise} from './src/bridge/recovery.mjs'
import {boundInventory} from './src/bridge/ownership.mjs'

const ctrl=new AbortController()
const stop=()=>ctrl.abort()
let finished=false,started=false,buffer=''
const deadline=setTimeout(error,8000)
function emit(msg){
  if(finished)return
  const end=['error','checked','stopped'].includes(msg.state)
  if(end){finished=true;clearTimeout(deadline)}
  const row=msg.state==='ready'&&msg.trial?{...msg,metrics:metrics()}:msg
  process.stdout.write(JSON.stringify(row)+'\n',()=>{if(end)process.exit(msg.state==='error'?1:0)})
}
function error(){stop();emit({state:'error',detail:'请检查本机环境或输入格式，观察已停止',mentions:0})}
async function launch(input){
  if(input?.mode==='demo'&&Object.keys(input).length===1){
    emit({state:'checking',detail:'使用虚构群聊在本机临时端口演练',mentions:0})
    try{
      await promisify(execFile)(process.execPath,['--test','--test-reporter=dot',
        'test/harness/capabilities.test.mjs','test/bridge/rehearsal.test.mjs','test/bridge/recovery.test.mjs','test/bridge/group-memory.test.mjs','test/bridge/group-media.test.mjs','test/bridge/trial.test.mjs','test/bridge/shared.test.mjs',
        'test/memory/receipts.test.mjs','test/memory/relationships.test.mjs','test/shadow/conversation-social.test.mjs','test/shadow/compose.test.mjs','test/shadow/conversation-replay.test.mjs'],{
        cwd:fileURLToPath(new URL('.',import.meta.url)),timeout:11000,signal:ctrl.signal,env:{},maxBuffer:65536})
      emit({state:'checked',detail:'心跳、续聊、语气、记忆和撤回演练通过，未连接 QQ',mentions:1})
    }catch{emit({state:'error',detail:'本机演练未完成，请核实 Node 版本和安装包完整性',mentions:0})}
  }else if(input?.mode==='trial'&&input.continuous===true&&input.reconnect===true){
    const {reconnect,...request}=input
    const {trialOptions}=await import('./src/bridge/trial.mjs')
    trialOptions(request)
    const inspect=boundInventory('group')
    await supervise({run:report=>panel(request,ctrl.signal,report,{inventory:inspect}),enabled:true,standby:true,report:emit,signal:ctrl.signal,inspect})
  }else await panel(input,ctrl.signal,emit)
}
process.on('SIGINT',stop)
process.on('SIGTERM',stop)
process.on('uncaughtException',error)
process.on('unhandledRejection',error)
process.stdout.on('error',()=>process.exit(1))
const [major,minor]=process.versions.node.split('.').map(Number)
if(major<24||(major===24&&minor<18)||process.execArgv.length||process.env.NODE_OPTIONS||process.env.NODE_USE_ENV_PROXY||
   process.argv.length!==3||process.argv[2]!=='--stdio'||process.stdin.isTTY)error()
else{
  process.stdin.setEncoding('utf8')
  process.stdin.on('error',error)
  process.stdin.on('end',()=>{if(!started)error();else if(observing)stop()})
  let observing=false
  process.stdin.on('data',chunk=>{
    if(started||buffer.length+chunk.length>1024)return error()
    buffer+=chunk
    if(!buffer.includes('\n'))return
    if(buffer.indexOf('\n')!==buffer.length-1)return error()
    clearTimeout(deadline)
    started=true
    const input=JSON.parse(buffer)
    buffer=''
    observing=['observe','local','trial'].includes(input?.mode)
    launch(input).catch(error)
  })
}
