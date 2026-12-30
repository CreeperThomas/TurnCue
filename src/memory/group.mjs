import {aliasName,relationshipControl,milestone,deniedMilestone,milestoneNames,lookingBack} from './relationships.mjs'
export {relationshipControl}

// One explicit request addressed to 初华. Quotes, questions and examples do
// not change permissions. The bridge applies its usual source/replay checks.
const commands=new Map([
  ['开启记忆','on'],['打开记忆','on'],['关闭记忆','off'],['忘记我','forget'],
  ['忘掉我','forget'],['清空我的记忆','forget'],['删除我的记忆','forget'],
  ['暂停记忆','pause'],['暂停学习','pause'],['先别记了','pause'],['别记了','pause'],
  ['恢复学习','learn'],['恢复记忆','learn'],['查看我的记忆','status'],['看看我的记忆','status'],
  ['停聊','stop'],['恢复聊天','resume'],['以后回复简短一点','preference brief'],
  ['以后回复详细一点','preference detail']
])
export function groupMemoryControl(text,at){
  const line=text.normalize('NFKC').trim()
  const named=/^小?初[华華][,、:!。?~\s]*/u
  if(!named.test(line)&&at!==true)return text
  const body=line.replace(named,'').replace(/^(?:请你?|麻烦你?)\s*/u,'').replace(/[!。~]+$/u,'')
  const op=commands.get(body)??relationshipControl(body)??eventRemoval(body)
  return op?'/memory '+op:text
}

// A group keeps only short, revocable topic codes. Match the entire sentence,
// never save a fragment of an uncertain statement, a name, or a chat excerpt.
const interests={
  games:['游戏','玩游戏','打游戏'],music:['音乐','听音乐','听歌'],drawing:['画画','绘画'],
  puzzles:['推理游戏','玩推理游戏','解谜','解谜游戏','玩解谜游戏','剧本杀','玩剧本杀'],
  films:['电影','看电影'],reading:['看书','读书','阅读','小说','看小说'],
  anime:['动漫','看动漫','追番'],photography:['摄影','拍照'],coding:['编程','写代码'],
  hiking:['徒步','爬山','登山'],travel:['旅行','旅游'],cooking:['做饭','烘焙'],
  cats:['猫','猫咪','小猫'],dogs:['狗','狗狗','小狗'],
  pudding:['布丁','吃布丁','焦糖布丁','吃焦糖布丁'],coffee:['咖啡','喝咖啡'],
  milk_tea:['奶茶','喝奶茶'],chocolate:['巧克力','吃巧克力']
}
const moments={
  played_game:['做过小游戏','玩过小游戏'],solved_puzzle:['解过谜题','猜过谜语','解过谜'],
  discussed_film:['聊过电影','讨论过电影'],discussed_music:['聊过音乐','聊过歌'],
  told_story:['讲过故事','编过故事'],played_detective:['玩过推理游戏','玩过剧本杀']
}
export const groupInterests=Object.freeze(Object.keys(interests))
export const groupMoments=Object.freeze(Object.keys(moments))

// A result replaces the last result for that game, never the first time or
// another activity. Only codes enter a pending ticket or the SQLite profile.
const games={detective:'推理游戏',game:'小游戏',chess:'象棋',go:'围棋',sudoku:'数独',puzzle:'拼图'}
const activities={detective:'玩推理游戏',game:'玩小游戏',chess:'下象棋',go:'下围棋',
  puzzle:'玩拼图',story:'写故事',riddle:'解谜',drawing:'画画'}
const outcomes={peer_won:'对方赢了',peer_lost:'对方输了',self_won:'初华赢了',self_lost:'初华输了'}
const labels=new Map(Object.entries(milestoneNames).map(([key,name])=>[key,'两人'+name]))
for(const [code,name] of Object.entries(games)){
  for(const [outcome,result] of Object.entries(outcomes))labels.set('score_'+code+'_'+outcome,'上次'+name+result)
}
for(const [code,name] of Object.entries(activities))labels.set('promise_'+code,'两人约好下次一起'+name)
const keyOf=(dict,value)=>Object.keys(dict).find(code=>dict[code]===value)
function eventRemoval(line){
  const denied=deniedMilestone(line)
  if(denied)return 'remove '+denied
  const match=/^(?:忘掉|忘记|删除|删掉)(.{2,30})$/u.exec(line)
  if(!match)return
  if(['共同经历','我们的共同经历','共同回忆'].includes(match[1]))return 'clear events'
  const event=groupEvent(match[1],true)
  if(event)return 'remove '+event.kind
  const result=/^(?:上次)?(.{1,6}?)的?输赢$/u.exec(match[1])
  const game=result&&keyOf(games,result[1])
  if(game)return 'remove score_'+game
}
export function eventKind(kind){
  return typeof kind==='string'&&(Object.hasOwn(milestoneNames,kind)||
    kind.startsWith('score_')&&Object.hasOwn(games,kind.slice(6))||
    kind.startsWith('promise_')&&Object.hasOwn(activities,kind.slice(8)))
}

export function groupEvent(text,at){
  if(typeof text!=='string'||text.length>48)return
  const named=/^小?初[华華][,、:!。~\s]*/u
  const normalized=text.normalize('NFKC').trim()
  if(!at&&!named.test(normalized))return
  const clean=normalized.replace(named,'').replace(/[!。~]+$/u,'')
  const line=clean.replace(/^(?:更正一下|纠正一下|更正|说错了)[,: ]*/u,'')
    .replace(/^(?:上次|那次|刚才|今天|刚刚|昨天)/u,'')
  const fix=/^(?:更正一下|纠正一下|更正|说错了)/u.test(clean)
  const first=milestone(line)
  if(first)return {kind:first,fix}
  const score=/^(?:我们|咱们)?(?:玩|下)?(.{1,6}?)(?:[这那]?局)?,?(我|你|初华)(赢|输)了$/u.exec(line)
  const game=score&&keyOf(games,score[1])
  if(game)return {kind:'score_'+game,fix,outcome:(score[2]==='我'?'peer':'self')+(score[3]==='赢'?'_won':'_lost')}
  const plan=/^(?:我们|咱们)(?:约好|说好|约定)了?,?下次一起(.{1,8})$/u.exec(line)
  const activity=plan&&keyOf(activities,plan[1])
  if(activity)return {kind:'promise_'+activity,fix}
}

export function addEvent(row,event,now){
  if(!row?.learning||row.boundary==='stop'||now<row.updated||!eventKind(event.kind))return row
  const {kind,outcome}=event
  const keep=row.moments.filter(e=>e.kind!==kind)
  const events=keep.filter(e=>eventKind(e.kind))
  if(events.length>=8){
    const oldest=events.find(e=>e.kind.startsWith('score_'))??events[0]
    keep.splice(keep.indexOf(oldest),1)
  }
  keep.push({kind,at:now,...(outcome?{outcome}:{})})
  return {...row,moments:keep,updated:now}
}

// Select using the current speaker's question only. Topic shifts, objections
// and questions about someone else have no reason to surface an old event.
export function groupHighlights(entries,text){
  if(!text||/别提|别说|忘掉|忘记|没有|不想|不喜欢|别逗|别闹|调侃|难过|认真|正经|他|她|别人|别的群|私聊|假设|假装|如果|扮演|[“「"]/u.test(text))return []
  const review=lookingBack.test(text)
  const asks=/谁赢|谁输|输赢|战绩/u.test(text)?'score_':
    /约定|约好|说好|下次一起/u.test(text)?'promise_':/第一次/u.test(text)?'first_':null
  const subjects=['推理游戏','小游戏','象棋','围棋','数独','拼图','故事','解谜','画画'].filter(s=>text.includes(s))
  const selected=[]
  for(const {kind,outcome} of entries){
    if(!eventKind(kind)||asks&&!kind.startsWith(asks))continue
    const key=outcome?kind+'_'+outcome:kind
    const label=labels.get(key)
    if(!label)continue
    const match=subjects.some(s=>label.includes(s))
    if(subjects.length?!match:!review&&!asks)continue
    const priority=kind.startsWith('first_')?3:kind.startsWith('finish_')?2:kind.startsWith('promise_')?1:0
    selected.push({key,rank:review?priority:0})
  }
  return selected.reverse().sort((a,b)=>b.rank-a.rank).slice(0,2).map(v=>v.key)
}

// Reconstruct labels from a closed vocabulary at the model boundary.
export function groupRecall(context){
  const result={}
  if(!Array.isArray(context?.interests)||context.stopped||context.boundary==='stop')return result
  const alias=aliasName(context.aliasKey)
  if(alias)result.alias=alias
  if(['off','ok'].includes(context.banter))result.banter=context.banter
  if(Array.isArray(context.highlights)){
    const memories=context.highlights.slice(0,2).map(key=>labels.get(key)).filter(Boolean)
    if(memories.length)result.memories=memories
  }
  return result
}

export function groupFact(text){
  if(typeof text!=='string'||text.length>40)return
  const line=text.normalize('NFKC').trim().replace(/^小?初[华華][,、:!。?~\s]*/u,'')
    .replace(/[!。~]+$/u,'')
  const first=/^我(?:最近|平时)?(不再|不|很|最|特别|比较)?喜欢(.{1,10}?)了?$/u.exec(line)
  const shared=/^我们(没有|没|从没)?一起(.{1,10})$/u.exec(line)
  if(!first&&!shared)return
  const [,modifier,detail]=first??shared
  const kind=Object.entries(first?interests:moments).find(([,words])=>words.includes(detail))?.[0]
  if(kind)return {kind,remove:/^(?:不|没|从没)/u.test(modifier)}
}

// The same operation is used for natural corrections, explicit controls and
// revoking a source. One live tag carries exactly one source reference.
export function editGroupFact(row,kind,remove,now){
  if(!row||(!remove&&(!row.learning||row.boundary==='stop'||now<row.updated)))return row
  const field=groupInterests.includes(kind)?'interests':groupMoments.includes(kind)||remove&&eventKind(kind)?'moments':null
  if(!field)return row
  const values=(row[field]??[]).filter(e=>e.kind!==kind)
  if(!remove)values.push({kind,at:now})
  return {...row,[field]:values,updated:Math.max(row.updated,now)}
}

// A self-declared welcome, a single long session, or activity in a linked
// group cannot create this level. The underlying evidence ages and retracts.
export function regular(view){
  if(view.impression!=='warming'||view.familiarity<.5)return false
  const days=new Set(),follow=new Set()
  for(const {kind,at} of view.experiences??[]){
    if(kind!=='direct'&&kind!=='follow')continue
    const day=Math.floor(at/86_400_000)
    days.add(day)
    if(kind==='follow')follow.add(day)
  }
  return days.size>=3&&follow.size>=2
}

// Local admission hint only. A volunteered message never uploads the profile.
export function sharedTopic(tags,text){
  return Array.isArray(tags)&&groupInterests.some(kind=>tags.includes(kind)&&
    interests[kind].some(word=>word.length>=2&&text.includes(word)))
}
