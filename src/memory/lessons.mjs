import {setTimeout as delay} from 'node:timers/promises'
import {researchTerm} from './study-source.mjs'
import {studyAnswer} from './study-answer.mjs'
import {safeStudyTerm} from './study-command.mjs'
import {promptAttack} from '../shadow/prompt-guard.mjs'

const usage='发「学习 电子榨菜」就好，后面也可以跟一个 B 站链接～'
const failed='这次没查到能确认的解释，我先不乱记啦～'
const safe=s=>typeof s==='string'&&s.trim().length&&s.length<=170&&!promptAttack(s)&&
 !/[\p{C}\p{Zl}\p{Zp}@<>\[\]【】\\/]|https?:|www\.|群友\d|密码|密钥|验证码|令牌|bearer|sk-|[0-9]{5}/iu.test(s.normalize('NFKC').replace(/[\s()_.+-]/gu,''))

// One per conversation. Only a verified owner's immediately following link
// can continue a lesson, for at most 90 seconds, never across a reconnection.
export function lessons(book,{research=researchTerm,wait=delay,now=Date.now}={}){
  let follow
  const pending=(actor,origin)=>follow&&follow.actor===actor&&follow.origin===origin&&
    now()>=follow.at&&now()-follow.at<90000
  function next(actor){
    if(follow?.actor===actor)follow=undefined
  }
  function revoke(origin,source){
    if(follow?.origin===origin&&follow.source===source)follow=undefined
    book.revoke(origin,source)
  }
  async function run({origin,actor,source,command,signal,valid,authorize,complete}){
    const scope=origin.startsWith('G:')?'group':'private'
    const live=()=>!signal.aborted&&valid()
    if(!live())return
    let {term,video,kind}=command
    const parent=kind==='video'&&pending(actor,origin)?follow:undefined
    if(kind==='video'&&!parent)return
    if(parent)term=parent.term
    if(kind==='learn'&&!video&&safeStudyTerm(term))follow={term,actor,origin,source,at:now()}
    else next(actor)
    try{
      if(kind==='help'||!safeStudyTerm(term))return {text:usage}
      if(kind==='forget'){
        if(!await authorize()||!live())return
        return {text:book.forget(origin,term)?'这个梗从这里的补课本里划掉啦～':'这里的补课本里还没记过这个梗呀'}
      }
      if(!video)await wait(2100,undefined,{signal})
      if(!live()||!await authorize()||!live())return
      const state=book.claim(origin,source,now())
      if(state==='duplicate')return
      if(state==='limit')return {text:'刚刚查得有点多，等会儿再补课吧～'}
      const result=await research(term,{video,signal})
      if(!live())return
      const answer=await studyAnswer({term,video,scope,...result,signal,complete:async(packet,abort)=>{
        if(!live()||!await authorize()||!live())return
        return complete(packet,abort)
      }})
      if(!live())return
      if(!safe(answer?.reply))return {text:failed}
      return {text:answer.reply,confirm:()=>{
        if(live()&&answer.meaning){
          try{book.save({origin,actor,source,parent:parent?.source,term,meaning:answer.meaning,now:now()})}catch{}
        }
      }}
    }catch{if(live())return {text:failed}}
  }
  return {next,revoke,pending,run,
    pendingSource:(actor,origin)=>pending(actor,origin)?follow.source:undefined,
    expect(item){follow=item},
    reset(){follow=undefined}}
}
