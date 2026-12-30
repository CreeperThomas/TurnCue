import {privateWriter,solModel} from '../core/models.mjs'
import {isRetryableModelFailure} from './gateway.mjs'

// Only a pending POST or a transient transport failure allows another
// attempt. Both providers of ordinary text share the original turn deadline.
// The caller rechecks the destination and authorization before retrying.
export const handoff=Symbol()
export async function firstTextAttempt(gateway,packet,abort,valid,timeout){
  const controller=new AbortController()
  const signal=AbortSignal.any([abort,controller.signal])
  const transport={pending:false}
  let timer
  const deadline=new Promise(resolve=>{
    timer=setTimeout(()=>{
      if(transport.pending&&!signal.aborted&&valid()){
        resolve(handoff)
        controller.abort()
      }
    },timeout)
  })
  try{
    return await Promise.race([gateway.complete(packet,signal,valid,transport),deadline])
  }catch(error){
    if(!isRetryableModelFailure(error))throw error
    return handoff
  }finally{clearTimeout(timer)}
}

// Both writers have a local decision. Preserve that contract on takeover.
export function solTakeover({body}){
  let instructions=body.instructions
  if(body.model===privateWriter.id)
    instructions=instructions.replace('直接输出聊天正文，不加引号、标签或 JSON。','只回 JSON，键为 draft。')
  return {format:'responses',body:{...body,model:solModel.id,reasoning:{effort:'low'},instructions}}
}
