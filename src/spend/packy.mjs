// Only a deliberate local verification can pin a keychain entry to this
// binding. A new paste, endpoint change, or rebind invalidates it.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash,createHmac} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {closeSync,constants,fstatSync,lstatSync,openSync,readFileSync} from 'node:fs'
import {solModel,dailyModel} from '../core/models.mjs'

const exec=promisify(execFile)
const check=value=>{if(!value)throw Error('Packy unavailable')}
const hash=data=>createHash('sha256').update(data).digest('hex')
export const packyHome=join(homedir(),'.polyphony-example/chuhua-qq')
export const packyModels=Object.freeze([dailyModel.id,solModel.id])
export const packyCatalog='https://www.packyapi.ai/api/pricing'

export function local(root,file,max=512){
  const dir=lstatSync(root)
  check(dir.isDirectory()&&dir.uid===process.getuid()&&!(dir.mode&0o077))
  const fd=openSync(join(root,file),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const st=fstatSync(fd)
    check(st.isFile()&&st.nlink===1&&st.uid===process.getuid()&&(st.mode&0o777)===0o600&&st.size>0&&st.size<=max)
    return readFileSync(fd,'utf8')
  }finally{closeSync(fd)}
}
export function pinFor(value,root=packyHome){
  const binding=local(root,'direct-scope')
  check(/^[a-f0-9]{64}$/.test(binding))
  const scope=hash(binding)
  const {id,baseURL,token}=parseRecord(value)
  return {scope,proof:hash(JSON.stringify(['sol-v1',scope,id,baseURL,token]))}
}
export function checkPin(value,root=packyHome){
  const data=JSON.parse(local(root,'packy-sol.json'))
  const expected=pinFor(value,root)
  check(Object.keys(data).sort().join(',')==='proof,scope'&&data.scope===expected.scope&&data.proof===expected.proof)
}

export function parseRecord(value){
  check(value&&Object.keys(value).sort().join(',')==='baseURL,id,token')
  const {baseURL,id,token}=value
  check(typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
  check(typeof token==='string'&&/^[!-~]{10,2048}$/.test(token))
  check(typeof baseURL==='string'&&baseURL.length<340&&/^https?:\/\/[a-z0-9.-]+(?::[0-9]{1,5})?\/v1$/.test(baseURL))
  const u=new URL(baseURL)
  check(!u.hostname.includes('..')&&!u.hostname.startsWith('.')&&!u.hostname.endsWith('.')&&u.port!=='0')
  check(u.protocol==='https:'||(u.hostname==='127.0.0.1'&&!!u.port))
  return Object.freeze({baseURL,id,token})
}

export async function readPacky(signal){
  try{
    const {stdout}=await exec('/usr/bin/security',[
      'find-generic-password','-s','Polyphony.Example.Packy','-a','api-key','-w'
    ],{timeout:12_000,maxBuffer:8192,signal,env:{PATH:'/usr/bin:/bin'}})
    return parseRecord(JSON.parse(stdout))
  }catch{throw Error('Packy keychain unavailable')}
}

// v2 requires fresh verification of the two models for each binding.
// A group request never reads the owner's private binding or Sol pin.
function routeProof(value,scope,root){
  check(scope==='group'||scope==='private')
  const binding=local(root,scope==='group'?'test-scope':'direct-scope')
  check(/^[a-f0-9]{64}$/.test(binding))
  const {id,baseURL,token}=parseRecord(value)
  return createHmac('sha256',token).update(JSON.stringify(['packy-qq-v2',scope,binding,packyModels,id,baseURL])).digest('hex')
}
export function qqGrants(value,root=packyHome){
  return {group:routeProof(value,'group',root),private:routeProof(value,'private',root)}
}
export function checkRoute(value,scope,model,root=packyHome){
  check((scope==='private'||scope==='group')&&packyModels.includes(model))
  const data=JSON.parse(local(root,'packy-qq.json'))
  check(Object.keys(data).sort().join(',')==='group,private'&&data[scope]===routeProof(value,scope,root))
  if(scope==='private'&&model===solModel.id)checkPin(value,root)
}
export async function authorizedPacky(signal,scope,model){
  check((scope==='private'||scope==='group')&&packyModels.includes(model))
  const value=await readPacky(signal)
  checkRoute(value,scope,model)
  return value
}

// Prices use the most expensive listed group for each model, without
// assuming a cache discount. The input cap includes three decoded frames.
const prices=new Map([
  [dailyModel.id,{groups:['azure-officially','codex'],input:50,output:200}],
  [solModel.id,{groups:['azure-officially','codex'],input:12.5,output:50}]
])
export function packyRates(info,id){
  const profile=prices.get(id)
  check(profile&&info?.success===true&&Array.isArray(info.data)&&info.peak_active&&
    typeof info.peak_active==='object'&&!Array.isArray(info.peak_active)&&info.peak_active[id]==null)
  const rows=info.data.filter(x=>x?.model_name===id)
  check(rows.length===1)
  const m=rows[0]
  check(m.quota_type===0&&m.price_currency==='USD'&&Array.isArray(m.supported_endpoint_types)&&
    m.supported_endpoint_types.includes('openai-response')&&Array.isArray(m.enable_groups)&&m.enable_groups.length>0&&
    (m.tiers??[]).every(t=>Number.isFinite(t.threshold)&&t.threshold>36000))
  const ratios=m.enable_groups.map(g=>{
    check(profile.groups.includes(g)&&info.model_group_ratio?.[g]?.[id]==null)
    return info.group_ratio[g]
  })
  const caches=[1,...Object.entries(m).filter(([k])=>k.startsWith('cache_creation_ratio')).map(([,v])=>v)]
  check([m.model_ratio,m.completion_ratio,...caches,...ratios].every(v=>Number.isFinite(v)&&v>0))
  const unit=2*m.model_ratio*Math.max(...ratios)
  const input=Math.max(profile.input,unit*Math.max(...caches))
  const output=Math.max(profile.output,unit*m.completion_ratio)
  return (n,m)=>Math.ceil(n*input+m*output)
}
