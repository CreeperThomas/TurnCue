// The local workshop has its own process and pipe. No socket, QQ host,
// credential provider, external deployment or general-purpose execution tool.
import {lstatSync,mkdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {workbench} from './src/harness/workbench.mjs'
import {runSandbox} from './src/sandbox/run.mjs'
import {check} from './src/studio/check.mjs'

function database(){
  const dir=join(homedir(),'Library','Application Support','PolyphonyExampleStudio')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const db=join(dir,'rehearsal.sqlite')
  for(const file of [dir,db,db+'-wal',db+'-shm',db+'-journal']){
    const item=lstatSync(file,{throwIfNoEntry:false})
    if(!item&&file!==dir)continue
    if(!item||item.uid!==process.getuid()||item.mode&0o077||
       !(file===dir?item.isDirectory():item.isFile()&&item.nlink===1))throw Error('state')
  }
  return db
}

process.umask(0o077)
const args=process.argv.slice(2)
if(!['--stdio','--stdio --saved'].includes(args.join(' '))||process.stdin.isTTY||
    process.execArgv.length||process.env.NODE_OPTIONS)process.exit(1)
let local
try{
  local=workbench({runSandbox,check,path:args.length===2?database():':memory:'})
}catch{process.exit(1)}
let last=0,pending=0,finished=false,buffer=''
function end(code=0){
  if(finished)return
  finished=true
  local.close()
  process.exitCode=code
  process.stdin.destroy()
}
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>end())
process.stdout.on('error',()=>end(1))
process.stdin.on('error',()=>end(1))
process.stdin.on('end',()=>end(buffer?1:0))
async function dispatch(id,command){
  let result
  try{result={id,ok:true,...await local.dispatch(command)}}
  catch(e){
    const error=['sandbox','verification','busy','denied','choice'].includes(e?.message)?e.message:'request'
    result={id,ok:false,error}
  }finally{pending--}
  if(!finished)process.stdout.write(JSON.stringify(result)+'\n')
}
process.stdin.setEncoding('utf8')
process.stdin.on('data',data=>{
  buffer+=data
  try{
    let i
    while((i=buffer.indexOf('\n'))!==-1){
      if(i>2048||pending>=12)throw Error()
      const {id,...command}=JSON.parse(buffer.slice(0,i))
      buffer=buffer.slice(i+1)
      if(!Number.isSafeInteger(id)||id!==last+1)throw Error()
      last=id;pending++
      void dispatch(id,command).catch(()=>end(1))
    }
    if(buffer.length>2048)throw Error()
  }catch{end(1)}
})
