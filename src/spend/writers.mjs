// Enrolled separately from the legacy Sol/Astra pair. Each worker checks
// its own binding and credential on every POST, including after rotation.
import {createHmac} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {existsSync} from 'node:fs'
import {parseEnv} from 'node:util'
import {dailyModel,groupWriter,privateWriter} from '../core/models.mjs'
import {local,packyHome,authorizedPacky} from './packy.mjs'

const check=ok=>{if(!ok)throw Error('Writer unavailable')}
export const qwenURL='https://maas.qianwenaiapi.com/compatible-mode/v1'
export const qwenChat=qwenURL+'/chat/completions'
const profiles={
  private:{model:privateWriter.id,binding:'direct-scope',file:'writer-direct.json'},
  group:{model:groupWriter.id,binding:'test-scope',file:'writer-group.json'}
}
export function installedWriter(scope,root=packyHome){
  const profile=profiles[scope]
  return existsSync(join(root,profile.file))?profile.model:undefined
}
export function qwenKey(dir=join(homedir(),'.polyphony-example/writer')){
  const fields=local(dir,'secrets.env',65536).split(/\r?\n/).filter(line=>
    /^\s*(?:export\s+)?AIO_QWEN_(?:BASE_URL|API_KEY)\s*=/.test(line))
  check(fields.length===2)
  const config=parseEnv(fields.join('\n'))
  check(config.AIO_QWEN_BASE_URL?.replace(/\/$/,'')===qwenURL&&/^[!-~]{10,2048}$/.test(config.AIO_QWEN_API_KEY))
  return config.AIO_QWEN_API_KEY
}
export function writerPin(scope,record,root=packyHome){
  const {model,binding}=profiles[scope]
  const value=local(root,binding)
  check(/^[a-f0-9]{64}$/.test(value))
  const proof=createHmac('sha256',record.token)
    .update(JSON.stringify(['qq-writer-v1',scope,value,model,record.baseURL,record.id])).digest('hex')
  return {model,proof}
}
export function verifyWriter(scope,record,root=packyHome){
  const saved=JSON.parse(local(root,profiles[scope].file))
  const expected=writerPin(scope,record,root)
  check(saved.model===expected.model&&saved.proof===expected.proof)
}
export async function authorizedWriter(signal,scope,model){
  check(profiles[scope]?.model===model)
  signal.throwIfAborted()
  const record=scope==='group'?await authorizedPacky(signal,'group',dailyModel.id):
    {baseURL:qwenURL,token:qwenKey()}
  verifyWriter(scope,record)
  return record
}

// CNY per million tokens. No cache or free-tier assumption.
export const qwenRates=(input,output)=>Math.ceil(input*.8+output*2)
export function deepseekRates(info){
  const id=groupWriter.id
  check(info?.success===true&&Array.isArray(info.data)&&info.peak_active)
  const rows=info.data.filter(m=>m.model_name===id)
  const [m]=rows
  check(rows.length===1&&m.quota_type===0&&m.price_currency==='CNY'&&
    m.supported_endpoint_types?.includes('openai-response')&&
    (m.tiers??[]).every(t=>Number.isFinite(t.threshold)&&t.threshold>32000)&&
    Array.isArray(m.enable_groups)&&m.enable_groups.length)
  const ratios=m.enable_groups.map(g=>{
    check(['deepseek-officially','deepseek-sale'].includes(g))
    return info.model_group_ratio?.[g]?.[id]??info.group_ratio[g]
  })
  const peak=info.peak_active[id]??1
  const cache=Object.entries(m).filter(([k])=>k.startsWith('cache_creation_ratio')).map(([,v])=>v)
  check([m.model_ratio,m.completion_ratio,peak,...ratios,...cache].every(v=>Number.isFinite(v)&&v>0))
  const unit=2*m.model_ratio*Math.max(...ratios)*Math.max(1,peak)
  return (input,output)=>Math.ceil(unit*(input*Math.max(1,...cache)+output*m.completion_ratio))
}

// Only the filtered, confirmed private history is assigned chat roles. Never
// promote memories, user claims, or the contents of a quote to system text.
export function characterRequest(body,input){
  const messages=[{role:'system',content:body.instructions}]
  if(Object.keys(input.context).length)
    messages.push({role:'user',content:JSON.stringify({context:input.context})})
  for(const row of input.lines){
    const role=row.self?'assistant':'user'
    if(messages.at(-1).role===role)messages.at(-1).content+='\n'+row.text
    else messages.push({role,content:row.text})
  }
  const quip=!!body.text.format.schema.properties.useQuip
  return JSON.stringify({model:privateWriter.id,messages,stream:false,store:false,max_tokens:body.max_output_tokens,
    ...(quip?{response_format:{type:'json_object'}}:{})})
}

export function characterResponse(result,quip){
  const [choice]=Array.isArray(result.choices)?result.choices:[]
  const message=choice?.message
  check(result.choices?.length===1&&choice.finish_reason==='stop'&&message?.role==='assistant'&&
    !result.refusal&&!result.incomplete_details&&!message.refusal&&!message.tool_calls&&!message.function_call&&
    typeof message.content==='string'&&message.content.trim()&&message.content.length<=2048)
  const text=quip?message.content:JSON.stringify({draft:message.content})
  return {model:result.model,status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
}
