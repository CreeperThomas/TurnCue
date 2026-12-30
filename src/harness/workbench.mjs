import {AsyncLocalStorage} from 'node:async_hooks'
import {randomInt} from 'node:crypto'
import {openPrivate} from '../private/session.mjs'
import {createWorkshop} from './runtime.mjs'

// Deliberately fictional. The offline app does not accept QQ IDs, routes,
// keys, provider selection, filesystem destinations or approval by chat.
const actors=new Map([['a','101'],['b','102']])
const decisions=new Set(['approve','reject','revoke'])
const topics=new Map([['drawing','画画'],['music','音乐'],['games','游戏']])
const unique=()=>String(randomInt(1,2**46))
const exact=(r,fields)=>r&&Object.getPrototypeOf(r)===Object.prototype&&
  Reflect.ownKeys(r).length===fields.length&&fields.every(f=>typeof Object.getOwnPropertyDescriptor(r,f)?.value==='string')

function localSample(request){
  if(request?.format!=='responses')throw Error('disabled')
  const {lines,context,scope}=JSON.parse(request.body.input)
  if(scope!=='private'||!lines?.length)throw Error('disabled')
  const text=lines.at(-1).text
  const known=(context.interests??[]).map(x=>topics.get(x)).filter(Boolean).join('、')
  let draft='嗯，我在听呢'
  if(/记得|我喜欢什么|我的爱好|还记不记得/u.test(text))
    draft=known?'我记得你喜欢'+known+'，这次没记错吧~':'我这边还没记下你的爱好，先不乱猜'
  else if(/喜欢画画/u.test(text))draft='那我想看你画一只正在嘴硬的小龙（小声'
  else if(/喜欢音乐|听音乐/u.test(text))draft='那你今天有没有哪一首，听完还想再来一遍的'
  else if(/喜欢玩游戏|喜欢游戏/u.test(text))draft='你喜欢合作的，还是那种玩着玩着就要绝交的'
  else if(/小游戏|推理游戏|陪你输/u.test(text))draft='这局要是我赢了，你可不许说是让我的'
  else if(/爱你呀|想你了/u.test(text))draft='等下，刚才想好的那句坏话说不出口了'
  else if(/晚安/u.test(text))draft='好梦呀~'
  else if(/你好|在吗|在嘛/u.test(text))draft='嗯？叫我呀~'
  else if(/说说|介绍|推荐/u.test(text))draft=context.preference==='brief'?'推理游戏，我投一票':'我投推理游戏一票，最喜欢看大家最后一起猜错的样子'
  const answer=JSON.stringify({decision:'speak',draft})
  return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:answer}]}]}
}

export function workbench({path=':memory:',runSandbox,check,clock}={}){
  const creator=createWorkshop({runSandbox,check})
  const turns=new AsyncLocalStorage()
  const last=new Map()
  let closed=false,building
  const room=openPrivate({path,clock,complete:localSample,send:(route,packet,valid)=>{
    const current=turns.getStore()
    if(closed||!current||route!==current.origin||current.draft||!valid()||
        typeof packet.text!=='string'||!packet.text.trim())throw Error('scope')
    current.draft=packet.text
    return {ok:true,id:unique()}
  }})
  async function dispatch(r){
    if(closed)throw Error('closed')
    if(r?.action==='build'){
      if(!exact(r,['action','theme','color','kind']))throw Error('request')
      const {kind,theme,color}=r
      const token=creator.issue({kind,theme,color})
      building=token
      try{return await creator.build(token)}
      finally{if(building===token)building=undefined}
    }
    if(r?.action==='cancelBuild'&&exact(r,['action'])){
      creator.revoke(building)
      return {}
    }
    const actor=actors.get(r?.peer)
    if(!actor||!exact(r,r.action==='say'?['action','peer','text']:['action','peer']))throw Error('request')
    const origin='P:'+actor
    const {action}=r
    if(decisions.has(action)){
      last.delete(actor)
      return {profile:room[action](actor)}
    }
    if(action==='cancel')room.cancel(actor)
    if(action==='status'||action==='cancel')return {profile:room.status(actor)}
    const event={actor,origin,source:unique()}
    if(action==='request')event.request=true
    else if(action==='say'){
      if(!r.text.trim()||r.text.length>180)throw Error('request')
      event.text=r.text
      last.set(actor,event.source)
    }else if(action==='recall'){
      if(!last.has(actor))throw Error('request')
      event.source=last.get(actor)
      last.delete(actor)
      event.recall=true
    }else throw Error('request')
    const current={origin}
    const result=await turns.run(current,()=>room.handle(event))
    if(closed)throw Error('closed')
    return {profile:room.status(actor),reason:result.reason,...(result.sent&&current.draft?{draft:current.draft}:{})}
  }
  function close(){
    if(closed)return
    closed=true;creator.close();last.clear();room.close()
  }
  return Object.freeze({dispatch,close})
}
