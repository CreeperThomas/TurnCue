import {runSession} from './src/bridge/session.mjs'

// Single-use panel child. No command-line secrets, disk settings or operational logs.
const controller=new AbortController()
const stop=()=>controller.abort()
let started=false,finished=false,buffer=''
function output(event){
  if(finished)return
  const terminal=event.state==='stopped'||event.state==='error'
  finished=terminal
  process.stdout.write(JSON.stringify(event)+'\n',()=>{
    if(terminal)process.exit(event.state==='error'?1:0)
  })
}
function fail(){
  output({state:'error',mentions:0})
  stop()
}
process.stdout.on('error',()=>process.exit(1))
process.on('uncaughtException',fail)
process.on('unhandledRejection',fail)
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
const [major,minor]=process.versions.node.split('.').map(Number)
if(process.platform!=='win32'||major<24||major===24&&minor<18||
   process.argv.length!==3||process.argv[2]!=='--stdio'||process.stdin.isTTY||
   process.execArgv.length||process.env.NODE_OPTIONS||process.env.NODE_USE_ENV_PROXY){
  fail()
}else{
  const deadline=setTimeout(fail,5000)
  process.stdin.setEncoding('utf8')
  process.stdin.on('error',fail)
  process.stdin.on('end',()=>started?stop():fail())
  process.stdin.on('data',chunk=>{
    if(started||buffer.length+chunk.length>1024)return fail()
    buffer+=chunk
    if(!buffer.includes('\n'))return
    if(buffer.indexOf('\n')!==buffer.length-1)return fail()
    started=true
    clearTimeout(deadline)
    try{
      const config=JSON.parse(buffer.replace(/^\uFEFF/,''))
      buffer=''
      runSession(config,controller.signal,output).catch(fail)
    }catch{fail()}
  })
}
