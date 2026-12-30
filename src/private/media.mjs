import {savedId} from './saved.mjs'
import {stickerIds} from './stickers.mjs'
export {stickerIds,stickerMode,stickerDraft,selectSticker,selectStickerFromReply} from './stickers.mjs'
import {execFileSync,spawn} from 'node:child_process'
import {lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {homedir,tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {types} from 'node:util'

const binary=fileURLToPath(new URL('../../../MacOS/ChuhuaMedia',import.meta.url))
const say='/usr/bin/say'
const mib=1024*1024, frameMax=96*1024, pcmMax=29*32000
const png=Buffer.from('89504e470d0a1a0a','hex')
const jpeg=Buffer.from('ffd8ff','hex')
const error=()=>new Error('media unavailable')
function check(ok){if(!ok)throw error()}
function cancelled(){return new DOMException('已取消','AbortError')}
function ready(signal){
  check(signal===undefined||(!types.isProxy(signal)&&signal instanceof AbortSignal))
  if(signal?.aborted)throw cancelled()
}
function starts(b,prefix){return b.subarray(0,prefix.length).equals(prefix)}
function signature(kind,b){
  const ascii=(a,n)=>b.toString('latin1',a,a+n)
  if(kind==='image')return starts(b,png)||starts(b,jpeg)||/^GIF8[79]a$/.test(ascii(0,6))||
    (ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP')
  return ascii(4,4)==='ftyp'&&b.readUInt32BE(0)>=16&&b.readUInt32BE(0)<=b.length&&
    /^(?:isom|iso[2-9]|mp4[12]|M4V |avc1|qt  |hevc|hvc1|dash)$/.test(ascii(8,4))
}

// The decoder cannot read user data, write files, create processes or access
// sockets. CoreMedia and the Metal compiler are scoped to separate modes.
// The separate speech process never receives images, videos or arbitrary paths.
const base=`
(version 1)
(deny default (with no-log))
(allow process-exec (literal (param "EXE")))
(allow file-map-executable (literal (param "EXE")) (subpath "/System") (subpath "/usr/lib"))
(allow file-read* (literal (param "EXE")) (literal "/") (literal "/dev/null")
 (subpath "/System") (subpath "/usr/lib") (subpath "/private/etc") (subpath "/private/var/run")
 (subpath (param "WORK")))
(allow file-read-metadata (path-ancestors (param "WORK")) (path-ancestors (param "EXE")))
(allow sysctl-read)
(allow ipc-posix-shm-read*)
`
const video=base+`
(allow mach-lookup (global-name-regex #"^com[.]apple[.]coremedia[.]"))
(allow iokit-open (iokit-user-client-class "IOSurfaceRootUserClient"))
`
// Vision uses Metal when converting surfaces even with CPU inference.
const vision=base+`
(allow mach-lookup (global-name "com.apple.MTLCompilerService"))
(allow iokit-open (iokit-user-client-class "IOSurfaceRootUserClient") (iokit-user-client-class "AGXDeviceUserClient"))
`
const speech=base+`
(allow file-read-metadata)
(allow file-read* (subpath "/Library/Audio") (subpath "/Library/Preferences")
 (subpath "/Library/Speech") (subpath "/usr/share/langid"))
(allow file-write* (subpath (param "WORK")))
(allow mach-lookup)
`

// The model can read its private profile, the local Python runtime and this
// helper. It has no network, child processes, QQ database or relay credentials.
const localSpeech=`
(version 1)
(deny default (with no-log))
(allow process-exec (literal (param "EXE")))
(allow file-read-metadata)
(allow file-read* file-map-executable
 (subpath "/System") (subpath "/usr/lib") (subpath "/Library/Apple")
 (subpath (param "ROOT")) (subpath (param "RUNTIME")))
(allow file-read* (subpath "/private/etc") (subpath "/usr/share")
 (subpath "/private/var/db/timezone") (subpath "/private/var/run")
 (literal "/dev/null") (literal "/dev/random") (literal "/dev/urandom")
 (literal (param "HELPER")) (subpath (param "WORK")))
(allow file-write* (subpath (param "WORK")) (literal "/dev/null"))
(allow sysctl-read mach-lookup ipc-posix-shm-read* iokit-open)
(allow file-read-data (literal "/"))
(allow file-read* file-write* (subpath (param "METAL")) (subpath (param "METALFE")))
`
const helper=fileURLToPath(new URL('../../voice.py',import.meta.url))
function trusted(file){
  const info=lstatSync(file)
  check(info.isFile()&&!(info.mode&0o022)&&[0,process.getuid()].includes(info.uid))
}
function voiceProfile(){
  // Only the signed desktop distribution contains the helper. Leave an
  // unconfigured installation on the system voice. Broken profiles fail closed.
  if(!lstatSync(helper,{throwIfNoEntry:false}))return
  const root=join(homedir(),'.polyphony-example/chuhua-voice')
  const active=join(root,'active.json')
  if(!lstatSync(active,{throwIfNoEntry:false}))return
  trusted(helper)
  check(realpathSync(root)===root)
  for(const name of ['','venv','model','active.json','reference.wav']){
    const item=lstatSync(join(root,name))
    check(item.uid===process.getuid()&&!(item.mode&0o077))
    check(name.includes('.')?item.isFile()&&item.nlink===1:item.isDirectory())
  }
  const python=join(root,'venv/bin/python'),exe=realpathSync(python)
  const runtime=dirname(dirname(exe))
  check(dirname(runtime)===join(homedir(),'.local/share/uv/python')&&
    /^cpython-3[.]12[.]\d+-macos-aarch64-none$/.test(basename(runtime))&&
    exe===join(runtime,'bin/python3.12'))
  trusted(exe)
  // Apple's Metal compiler needs these two shader caches, even in offline mode.
  const cache=realpathSync(execFileSync('/usr/bin/getconf',['DARWIN_USER_CACHE_DIR'],
    {encoding:'utf8',env:{},timeout:1500}).trim())
  check(cache.startsWith('/private/var/folders/')&&basename(cache)==='C')
  return {python,exe,params:{ROOT:root,RUNTIME:runtime,HELPER:helper,
    METAL:join(cache,'com.apple.metal'),METALFE:join(cache,'com.apple.metalfe')}}
}

function run(work,mode,words,signal){
  const voice=mode==='voice'
  const profile=voice?voiceProfile():undefined
  const exe=profile?.exe??(voice?say:binary)
  trusted(exe)
  const args=profile?['-I','-B','-u',helper]:voice?['-v','Tingting','-r','208','-o',join(work,'reply.wav'),
    '--file-format=WAVE','--data-format=LEI16@16000','-f','-']:[mode]
  const policy=profile?localSpeech:voice?speech:mode==='video'?video:
    mode==='image'||stickerIds.includes(mode)?base:vision
  const cap=voice?1024:mode==='video'?400*1024:270*1024
  const params=Object.entries({EXE:exe,WORK:work,...profile?.params}).flatMap(([k,v])=>['-D',k+'='+v])
  const env={LANG:'zh_CN.UTF-8',PATH:'/usr/bin:/bin',HOME:work,TMPDIR:work}
  if(profile)Object.assign(env,{HF_HUB_DISABLE_TELEMETRY:'1',HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',
    TOKENIZERS_PARALLELISM:'false',DO_NOT_TRACK:'1',HF_HUB_DISABLE_IMPLICIT_TOKEN:'1'})
  return new Promise((resolve,reject)=>{
    const proc=spawn('/usr/bin/sandbox-exec',[...params,'-p',policy,profile?.python??exe,...args],
      {cwd:work,env,stdio:['pipe',profile?'ignore':'pipe','ignore'],shell:false})
    const chunks=[]
    let size=0,failed=false
    const abort=()=>{if(!failed){failed=true;proc.kill('SIGKILL')}}
    signal?.addEventListener('abort',abort,{once:true})
    const timeout=setTimeout(abort,profile?28_000:mode==='video'?9500:6500)
    proc.once('error',abort)
    proc.stdin.once('error',abort)
    proc.stdout?.once('error',abort)
    proc.stdout?.on('data',chunk=>{
      size+=chunk.length
      if(size>cap||failed)return abort()
      chunks.push(chunk)
    })
    proc.once('close',code=>{
      signal?.removeEventListener('abort',abort)
      clearTimeout(timeout)
      if(failed||code!==0||signal?.aborted)reject(error())
      else resolve(Buffer.concat(chunks))
    })
    if(signal?.aborted)return abort()
    proc.stdin.end(words)
  })
}

async function isolated(signal,task){
  ready(signal)
  check(process.platform==='darwin')
  try{
    const work=mkdtempSync(join(realpathSync(tmpdir()),'chuhua-media-'))
    try{
      const result=await task(work)
      ready(signal)
      return result
    }finally{rmSync(work,{recursive:true,force:true})}
  }catch{
    if(signal?.aborted)throw cancelled()
    throw error()
  }
}

const regions=/左上|右上|左下|右下|中间|上方|下方|左边|右边/gu
function focusMode(caption=''){
  const position=caption.match(regions)?.at(-1)
  return position??(/截图|表格|读字|文字|小字|写的|写着|写了|识别|字幕|菜单|价格|明细/u.test(caption)?'scan':'auto')
}

export async function prepareMedia(kind,bytes,signal,options){
  ready(signal)
  check(kind==='image'||kind==='video')
  check(!types.isProxy(bytes)&&Buffer.isBuffer(bytes)&&bytes.length>=16&&
    bytes.length<=(kind==='image'?6:16)*mib&&signature(kind,bytes))
  return isolated(signal,async work=>{
    writeFileSync(join(work,kind==='image'?'source.img':'source.mp4'),bytes,{flag:'wx',mode:0o600})
    const enhanced=kind==='image'&&options?.count===1
    const mode=enhanced?focusMode(options.caption):kind
    const raw=await run(work,mode,undefined,signal)
    const {frames,seconds,crop,recognized}=JSON.parse(raw.toString('utf8'))
    check(Array.isArray(frames)&&frames.length>0&&frames.length<=(kind==='image'?(enhanced?2:1):3)&&
      Array.isArray(seconds)&&seconds.length===frames.length)
    for(const [i,data] of frames.entries()){
      check(typeof data==='string'&&data.length>0&&data.length<=Math.ceil(frameMax/3)*4)
      const b=Buffer.from(data,'base64')
      check(starts(b,jpeg)&&b.readUInt16BE(b.length-2)===0xffd9&&b.toString('base64')===data)
      check(kind==='image'?seconds[i]===0:
        Number.isFinite(seconds[i])&&seconds[i]>=0&&seconds[i]<=60&&(!i||seconds[i]>seconds[i-1]))
    }
    if(enhanced&&frames.length===2){
      check((crop===mode||crop==='小字')&&Number.isSafeInteger(recognized)&&recognized>=0&&recognized<=256)
      return {frames,seconds,crop,recognized}
    }
    return {frames,seconds}
  })
}

// macOS pads .wav with a FLLR chunk. Rebuild a canonical 44-byte PCM header
// for OneBot, never trim the utterance or forward any ancillary metadata.
function wav(path){
  const info=lstatSync(path)
  check(info.isFile()&&info.nlink===1&&info.size<=pcmMax+8192)
  const source=readFileSync(path)
  const name=offset=>source.toString('ascii',offset,offset+4)
  check(name(0)==='RIFF'&&name(8)==='WAVE'&&name(12)==='fmt '&&source.readUInt32LE(16)===16&&
    source.readUInt16LE(20)===1&&source.readUInt16LE(22)===1&&source.readUInt32LE(24)===16000&&
    source.readUInt32LE(28)===32000&&source.readUInt16LE(32)===2&&source.readUInt16LE(34)===16)
  let offset=36
  if(name(offset)==='FLLR')offset+=8+source.readUInt32LE(offset+4)
  check(name(offset)==='data')
  const n=source.readUInt32LE(offset+4)
  check(n>1600&&n<=pcmMax&&n%2===0&&offset+8+n===source.length)
  const pcm=Buffer.concat([source.subarray(0,36),source.subarray(offset)])
  pcm.writeUInt32LE(pcm.length-8,4)
  return pcm
}

export async function renderReply(kind,value,signal){
  ready(signal)
  check(kind==='sticker'||kind==='voice')
  if(kind==='sticker'&&savedId(value))return Object.freeze({format:'saved',id:value})
  if(kind==='sticker')check(stickerIds.includes(value))
  else {
    check(typeof value==='string'&&value.trim()&&value.length<=100)
    const visible=value.normalize('NFKC')
    check(/\p{Script=Han}/u.test(visible)&&!/[\p{C}\p{Zl}\p{Zp}\[\]<>@/\\]/u.test(visible)&&
      !/\d{5}|bearer|token|密码|密钥|验证码|口令|(?:https?|file):|www\./iu.test(visible.replace(/\s/gu,'')))
  }
  return isolated(signal,async work=>{
    if(kind==='voice'){
      await run(work,'voice',value,signal)
      return {format:'wav',base64:wav(join(work,'reply.wav')).toString('base64')}
    }
    const data=await run(work,value,undefined,signal)
    check(starts(data,png)&&data.readUInt32BE(16)===384&&data.readUInt32BE(20)===384)
    return {format:'png',base64:data.toString('base64')}
  })
}
