import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {privateModel} from '../core/models.mjs'

// Neither endpoint is configurable by the Packy account or a chat request.
export const aiHubCatalog='https://aihubmix.com/api/v1/models'
export const aiHubChat='https://aihubmix.com/v1/chat/completions'
const exec=promisify(execFile)
const check=ok=>{if(!ok)throw Error('AIHubMix unavailable')}

export async function readGrokKey(signal){
  try{
    const {stdout}=await exec('/usr/bin/security',[
      'find-generic-password','-s','Polyphony.Example.AIHubMix','-a','api-key','-w'
    ],{timeout:5000,maxBuffer:4096,signal,env:{PATH:'/usr/bin:/bin'}})
    const token=stdout.trim()
    check(/^[!-~]{10,4096}$/.test(token))
    return token
  }catch{throw Error('AIHubMix keychain unavailable')}
}

// Take the highest input, cache-write and output rates across all tiers.
// USD per million tokens × 10 CNY/USD gives conservative micro-CNY per token.
export function aiHubRates(rows,model){
  check(model===privateModel.id&&Array.isArray(rows))
  const matches=rows.filter(r=>r?.model_id===model)
  check(matches.length===1)
  const pricing=matches[0].pricing
  check(pricing&&Array.isArray(pricing.tiers??[]))
  let input=0,output=0
  for(const tier of [pricing,...(pricing.tiers??[])]){
    check(tier&&[tier.input,tier.output,tier.cache_write??0].every(n=>Number.isFinite(n)&&n>=0))
    input=Math.max(input,tier.input,tier.cache_write??0)
    output=Math.max(output,tier.output)
  }
  check(input>0&&output>0)
  return (n,m)=>Math.ceil((n*input+m*output)*10)
}
