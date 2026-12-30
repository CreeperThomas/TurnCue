import {createObserver} from './observer.mjs'
import {connectEvents} from './transport.mjs'

import {createShadow} from '../shadow/preview.mjs'
import {localModel} from '../shadow/model.mjs'

export async function runSession(config,external,report,connect=connectEvents,{now,infer=localModel}={}){
  const controller=new AbortController()
  const signal=AbortSignal.any([external,controller.signal])
  let error=false,timer,expiry,shadow
  try{
    const keys=Object.keys(config).sort().join(',')
    if(keys==='bot,consent,group,mode,model,token'){
      if(config.mode!=='shadow'||config.consent!==true||typeof config.model!=='boolean')throw Error()
      shadow=createShadow({now,model:config.model?infer:null})
      signal.addEventListener('abort',shadow.close,{once:true})
    }else if(keys!=='bot,group,token')throw Error()
    const observer=createObserver(config,Date.now,shadow?.accept)
    const update=()=>{
      if(signal.aborted)return
      try{
        const {ready,mentions}=observer.snapshot()
        const state={state:ready?'ready':'waiting',mentions}
        if(shadow&&ready)state.preview=shadow.preview()
        report(state)
      }catch{
        error=true
        controller.abort()
      }
    }
    update()
    timer=setInterval(update,1000)
    expiry=setTimeout(()=>controller.abort(),600000)
    await connect(config.token,signal,observer.accept)
    if(!signal.aborted)error=true
  }catch{error=true}
  finally{
    shadow?.close()
    clearInterval(timer)
    clearTimeout(expiry)
    controller.abort()
  }
  report({state:error?'error':'stopped',mentions:0})
}
