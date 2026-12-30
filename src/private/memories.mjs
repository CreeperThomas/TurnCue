import {aliases,aliasKey,milestone,deniedMilestone,milestoneNames,lookingBack} from '../memory/relationships.mjs'

// Private, per-contact slots. The only durable values are codes, provenance and
// event times. Neither messages nor model-generated prose become memory labels.
const lifetime=180*86_400_000
const capacity=24
const maximumLabels=8
const persistent=new Set(['favorite','boundary','promise','joke'])
const names={peer:'对方',self:'初华'}
const games={detective:'推理游戏',puzzle:'拼图',chess:'象棋',go:'围棋',cards:'斗地主',game:'小游戏',sudoku:'数独',riddle:'谜题'}
const snacks={custard:'布丁',caramel:'焦糖布丁',tea:'奶茶',milk:'牛奶',coffee:'咖啡',ice:'冰淇淋',
  cake:'蛋糕',soda:'可乐',sugar:'糖',chocolate:'巧克力',popsicle:'雪糕',latte:'拿铁',bubble:'珍珠奶茶',cookie:'饼干',blackTea:'红茶',sparkling:'汽水',water:'气泡水',cheesecake:'芝士蛋糕',cheese:'芝士',fruit:'水果',mango:'芒果'}
const topics={...games,...snacks,music:'音乐',drawing:'画画',movie:'电影',books:'小说',travel:'旅行',dessert:'甜点',
  coding:'编程',board:'桌游',jigsaw:'解谜游戏',gameplay:'游戏',video:'视频',emoji:'表情包',
  story:'故事',anime:'动漫',cat:'猫',dog:'狗',coriander:'香菜',panda:'熊猫',strawberry:'草莓',matcha:'抹茶',vanilla:'香草',rain:'下雨天',sunset:'日落',night:'夜晚',morning:'早晨',winter:'冬天',summer:'夏天',blue:'蓝色',pink:'粉色',mint:'薄荷',lake:'海边',math:'数学',rock:'摇滚',jazz:'爵士乐',folk:'民谣',mystery:'推理小说',scifi:'科幻小说'}
const jokes={...topics,last:'最后一局',five:'五分钟',more:'再来一局',late:'晚安',all:'全员凶手',
  tab:'布丁债',minute:'再等五分钟',round:'再来一盘',slow:'慢半拍',sleep:'睡过头',bluff:'嘴硬',win:'陪你输'}
const qualifiers={little:'小',big:'大',white:'白色',happy:'开心',lazy:'懒',brave:'勇敢',orange:'橙子',lemon:'柠檬',
  strawberry:'草莓',peach:'桃子',matcha:'抹茶',chocolate:'巧克力',vanilla:'香草',mango:'芒果',caramel:'焦糖',sweet:'甜',cold:'冰'}
const activities={detective:'玩推理游戏',chess:'下象棋',go:'下围棋',cards:'打斗地主',puzzle:'玩拼图',riddle:'解谜题',
  game:'玩小游戏',gameplay:'玩游戏',drawing:'画画',movie:'看电影',music:'听音乐',story:'讲故事',sudoku:'玩数独',board:'玩桌游'}
const accidents={culprit:'猜错凶手',sleep:'睡过头',lost:'迷路',name:'叫错名字',own:'给对手送分'}
const boundaries={tease:'被调侃',jokes:'被开玩笑',laugh:'被捉弄',remind:'被催',nickname:'被起外号'}
const slots={score:'输赢',shared:'共同经历',debt:'欠账',promise:'约定',topic:'话题',favorite:'偏好',joke:'梗',boundary:'边界',mishap:'糗事',
  name:'称呼',milestone:'重要回忆'}

const key=(dict,word)=>Object.keys(dict).find(code=>dict[code]===word)
const word=(dict,code)=>Object.hasOwn(dict,code)?dict[code]:undefined
const who=pronoun=>pronoun==='我'?'peer':'self'
function named(kind,text,dict,other={}){
  const value=key(dict,text)
  if(value)return {kind,value,...other}
  // Explicit names can combine a known adjective and a known noun. Keeping
  // both halves enumerable also rules out identifiers and embedded commands.
  if(kind==='joke'||kind==='favorite'){
    for(const [modifier,prefix] of Object.entries(qualifiers)){
      if(!text.startsWith(prefix))continue
      const noun=key(topics,text.slice(prefix.length))
      if(noun)return {kind,value:noun,modifier,...other}
    }
  }
}
function activity(text){
  const phrase=text.replace(/(?:过|了)/u,'').replace(/^再/u,'')
  const code=key(games,phrase)
  return key(activities,phrase)??(code&&word(activities,code)?code:undefined)??
    key(activities,text.replace(/^拼(?:过|了)?拼图$/u,'玩拼图'))??key(activities,text.replace(/^做(?:过|了)?小游戏$/u,'玩小游戏'))
}
function parsePart(text){
  const line=text.replace(/^(?:上次|上一局|上局|刚才|昨天|今天|那次|刚刚)/u,'').replace(/[呀啦哦啊~]+$/u,'')
  const event=milestone(line)
  if(event)return {kind:'milestone',value:event}
  const boundary=/^(?:以后)?(?:请)?(?:你)?(?:不要|别|不许)(?:再)?(调侃我|捉弄我|拿我开玩笑|跟我开玩笑)了?$/u.exec(line)
  if(boundary){
    const value=boundary[1]==='调侃我'?'tease':boundary[1]==='捉弄我'?'laugh':'jokes'
    return {kind:'boundary',value,avoid:true}
  }
  let m=/^(?:我们|咱们)?(?:下|玩)?(.{1,6}?)(?:[这那]?局)?(我|你|初华)(赢|输)了$/u.exec(line)
  if(m&&key(games,m[1]))return named('score',m[1],games,{who:who(m[2]),won:m[3]==='赢'})
  m=/^(我|你|初华)(?:下|玩)?(.{1,6})(赢|输)了$/u.exec(line)
  if(m&&key(games,m[2]))return named('score',m[2],games,{who:who(m[1]),won:m[3]==='赢'})
  m=/^(我|你|初华)还?欠(我|你|初华)(?:一个|一杯|一块|一份|一碗|一根|一颗|一盒|个)?(.{1,8})$/u.exec(line)
  if(m&&who(m[1])!==who(m[2]))return named('debt',m[3],snacks,{who:who(m[1])})
  m=/^(?:我们|咱们)(?:俩)?一起(.{1,10})$/u.exec(line)
  if(m){
    const value=activity(m[1])
    if(value&&/[过了]/u.test(m[1]))return {kind:'shared',value}
  }
  m=/^(?:(?:我们|咱们)(?:俩)?)?(?:约好|约定好?|说好)了?,?(?:我们|咱们)?(?:下次)?(?:一起)?(.{1,9})$/u.exec(line)
  if(m){
    const value=activity(m[1])
    if(value)return {kind:'promise',value}
  }
  m=/^(?:我们|咱们)?(?:晚点|一会儿?|等会儿?|稍后|晚上|今天晚点|待会儿?|回头)(?:我们|咱们)?再?(?:接着|继续)?(?:聊聊?|说说?|讨论)(.{1,8})$/u.exec(line)
  if(m)return named('topic',m[1],topics)
  m=/^我(?:很|最|特别)?(喜欢|不喜欢|讨厌|不想)(.{1,9})$/u.exec(line)
  if(m){
    const avoid=m[1]!=='喜欢'
    if(m[2].startsWith('被'))return named('boundary',m[2],boundaries,{avoid})
    if(m[1]!=='不想')return named('favorite',m[2].replace(/^[吃喝]/u,''),topics,{avoid})
  }
  m=/^(我|你|初华)(.{1,8})了$/u.exec(line)
  if(m)return named('mishap',m[2],accidents,{who:who(m[1])})
  m=/^(?:我们的梗是|咱们的梗是|梗[: ]?)(.{1,10})$/u.exec(line)
  if(m)return named('joke',m[1],jokes)
}

// Reject the whole utterance when any clause is ambiguous. Questions,
// quotations, role play, hypotheticals and unrecognized suffixes do not match.
function parse(text,manual){
  if(typeof text!=='string'||text.length>68)return []
  let line=text.normalize('NFKC').trim().replace(/[。!~]+$/u,'').replace(/^小?初[华華][, ]+/u,'')
    .replace(/^(?:记住|记一下|更正一下|更正|纠正一下|说错了)[,: ]*/u,'')
  if(manual&&line.startsWith('称呼 ')){
    const value=aliasKey(line.slice(3))
    return value?[{kind:'name',value}]:[]
  }
  if(manual)line=line.replace(/^偏好[: ]+/u,'我喜欢').replace(/^话题[: ]+/u,'等会继续聊').replace(/^约定[: ]+/u,'约好下次')
  line=line.replace(/(我|你|初华)输给了?(我|你|初华)了?/u,(all,a,b)=>who(a)===who(b)?all:a+'输了')
    .replace(/(推理游戏|象棋|围棋|拼图|小游戏|斗地主|谜题|数独),(我|你|初华)(赢|输)了/u,'$1$2$3了')
    .replace(/(我|你|初华)([输赢])了,欠/u,'$1$2了,$1欠')
    .replace(/(约好|说好|约定)了?,下次/u,'$1下次')
  const parts=line.split(/[,、]/u)
  if(parts.length>3)return []
  const items=parts.map(part=>parsePart(part.trim()))
  return items.every(Boolean)&&new Set(items.map(item=>item.kind)).size===items.length?items:[]
}

const vocabulary={score:games,shared:activities,promise:activities,debt:snacks,topic:topics,
  favorite:topics,joke:jokes,boundary:boundaries,mishap:accidents,name:aliases,milestone:milestoneNames}
function render(item){
  const {kind,value}=item
  const actor=word(names,item.who)
  const detail=word(vocabulary[kind]??{},value)
  if(!detail)return
  const subject=actor==='对方'?'初华':'对方'
  const modifier=item.modifier?word(qualifiers,item.modifier):''
  const verb=item.avoid?'不喜欢':'喜欢'
  switch(kind){
    case 'name':return '对方希望叫'+detail
    case 'milestone':return '两人'+detail
    case 'score':return actor&&'上次'+detail+actor+(item.won?'赢了':'输了')
    case 'debt':return actor&&actor+'欠'+subject+detail
    case 'shared':return '两人一起'+detail[0]+'过'+detail.slice(1)
    case 'promise':return '约好下次一起'+detail
    case 'topic':return '今天待续的话题是'+detail
    case 'favorite':return '对方'+verb+modifier+detail
    case 'boundary':return '对方'+verb+detail
    case 'mishap':return actor&&actor+'曾'+detail
    case 'joke':return '两人约定的梗「'+modifier+detail+'」'
  }
}
function live(item,now){
  if(!item||!Object.hasOwn(slots,item.kind)||!Number.isSafeInteger(item.at)||item.at<0||item.at>now)return false
  if(item.kind==='topic')return new Date(item.at).toDateString()===new Date(now).toDateString()
  return item.explicit||persistent.has(item.kind)||now-item.at<lifetime
}
export function pruneMemories(profile,now){
  if(!Array.isArray(profile.notes))return
  profile.notes=profile.notes.filter(item=>live(item,now))
  if(!profile.notes.length)delete profile.notes
}
const mentions={
  name:/称呼|叫我|名字/u,milestone:lookingBack,
  score:/谁赢|谁输|输赢|赢了|输了|战绩|比分/u,shared:/一起|做过|玩过|经历/u,
  debt:/欠|还给|赌注|欠账/u,promise:/约定|说好|约好|下次|答应/u,
  favorite:/喜欢|爱吃|偏好|口味|最爱|偏心我|偏爱我|偏向我|开个小灶/u,boundary:/不喜欢|介意|调侃|边界/u,
  mishap:/出糗|糗事|黑历史|丢脸/u,topic:/接着|继续|刚才|没说完|聊到哪/u,joke:/梗|暗号|老规矩/u
}
function priority(item){
  if(item.kind==='boundary')return 30
  if(item.kind==='name')return 20
  if(item.kind==='milestone'||item.kind==='promise'||item.explicit&&['shared','score'].includes(item.kind))return 2
  if(item.kind==='favorite')return 1
  return 0
}
// Opt-outs must still apply when the eight labels in the dialogue view
// are all occupied by more recent interests or high-priority notes.
export function avoidedTopics(person,now){
  if(person.state!=='approved'||person.stopped||!person.profile?.learning)return []
  return (person.profile.notes??[]).filter(n=>n.kind==='favorite'&&n.avoid&&live(n,now))
    .map(n=>word(topics,n.value)).filter(Boolean)
}
export function memoryLabels(person,now,query=''){
  if(person.state!=='approved'||person.stopped||!person.profile?.learning)return []
  const messages=[]
  for(const item of person.profile.notes??[]){
    if(!live(item,now))continue
    const label=render(item)
    if(!label)continue
    const name=word(vocabulary[item.kind],item.value)
    const detail=(word(qualifiers,item.modifier)??'')+name
    const related=item.kind==='milestone'&&/推理游戏|小游戏|谜题|拼图|故事|象棋|画画/u.exec(detail)?.[0]
    const review=lookingBack.test(query)&&['shared','score','milestone','promise'].includes(item.kind)
    const rank=priority(item)+(mentions[item.kind].test(query)?3:0)+
      (query.includes(detail)||related&&query.includes(related)?3:0)+(review?2:0)
    messages.push({label,rank,index:messages.length})
  }
  // The model sees only the selected labels in their original order.
  return messages.sort((a,b)=>b.rank-a.rank||b.index-a.index).slice(0,maximumLabels)
    .sort((a,b)=>a.index-b.index).map(e=>e.label)
}

function sameFact(a,b){
  if(a.kind!==b.kind)return false
  if(a.kind==='topic'||a.kind==='name')return true
  if(a.value!==b.value||a.modifier!==b.modifier)return false
  return !['debt','mishap'].includes(a.kind)||a.who===b.who
}
function dropLinkedInterest(profile,previous,ms){
  if(previous?.kind==='favorite'&&previous.source&&profile.interests)
    profile.interests=profile.interests.filter(e=>e.source!==previous.source||e.at>ms)
}
function saveNote(profile,note,now,explicit,correction){
  if(!live(note,now))return
  const entries=profile.notes??[]
  let index=entries.findLastIndex(e=>sameFact(e,note))
  if(correction&&index<0&&!['boundary','milestone','score'].includes(note.kind))
    index=entries.findLastIndex(e=>e.kind===note.kind)
  const previous=entries[index]
  if(previous?.at>note.at)return
  // An older client may have indexed the same statement as an interest.
  // A replacement must not leave that preference active under a second key.
  if(note.avoid||previous?.value!==note.value)dropLinkedInterest(profile,previous,note.at)
  if(explicit||previous?.explicit)note.explicit=true
  const next=entries.filter((_,i)=>i!==index)
  next.push(note)
  if(next.length>capacity){
    const min=Math.min(...next.map(priority))
    next.splice(next.findIndex(e=>priority(e)===min),1)
  }
  profile.notes=next
}

// Only this restrictive setting can be saved without a receipt while stopped.
export function declineBanter(person,text,source,ms,now){
  if(person.state!=='approved'||!person.profile?.learning||!source)return
  const value=/被开玩笑|拿我开玩笑|跟我开玩笑/u.test(text)?'jokes':/捉弄/u.test(text)?'laugh':'tease'
  saveNote(person.profile,{kind:'boundary',value,avoid:true,source,at:ms},now,true,false)
}

export function remember(person,text,source,receipt,ms,now,manual=false,fix=false){
  const p=person.profile
  if(person.state!=='approved'||person.stopped||!p?.learning||(!manual&&!receipt)||typeof text!=='string')return
  const line=text.normalize('NFKC').trim().replace(/^小?初[华華][, ]+/u,'')
  const explicit=manual||/^(?:记住|记一下)/u.test(line)
  const correction=fix||/^(?:更正|纠正一下|说错了)[,: ]*/u.test(line)
  for(const item of parse(text,manual))saveNote(p,{...item,source,receipt,at:ms},now,explicit,correction)
}

export function forget(profile,op,ms){
  if(!profile?.notes)return
  const kind=key(slots,op)??op
  profile.notes=profile.notes.filter(e=>{
    if(e.at>ms)return true
    if(e.kind==='name'&&op.startsWith('name ')&&aliasKey(op.slice(5))===e.value)return false
    if(kind==='events'&&['milestone','score','shared','promise'].includes(e.kind))return false
    if(kind==='memories'||e.kind===kind)return false
    return !(e.kind==='favorite'&&e.value===({games:'gameplay',music:'music',drawing:'drawing'})[kind])
  })
  if(!profile.notes.length)delete profile.notes
}

// An explicit withdrawal is honored even if the reply is never delivered.
// Source-time comparison prevents stale removals from deleting newer facts.
export function withdraw(profile,text,ms){
  if(!profile.notes)return false
  const line=text.normalize('NFKC').trim().replace(/[。!~]+$/u,'').replace(/^小?初[华華][, ]+/u,'')
  const denied=deniedMilestone(line)
  if(denied){
    profile.notes=profile.notes.filter(e=>e.at>ms||e.kind!=='milestone'||e.value!==denied)
    return true
  }
  const removal=/^(?:忘掉|忘记|删掉)(.{2,24})$/u.exec(line)
  if(removal){
    const specific=parsePart(removal[1])
    if(specific&&['milestone','score','shared','promise'].includes(specific.kind)){
      profile.notes=profile.notes.filter(e=>e.at>ms||!sameFact(e,specific))
      return true
    }
  }
  let m=/^(?:忘掉|忘记|删掉)(?:这次的|上次的|我们的|那个)?(.{1,6})$/u.exec(line)
  if(m&&key(slots,m[1])){forget(profile,m[1],ms);return true}
  m=/^(我|你|初华)(?:已经)?把(.{1,7})还给(你|我|初华)了$/u.exec(line)
  if(m&&who(m[1])!==who(m[3])){
    const match=named('debt',m[2],snacks,{who:who(m[1])})
    if(match&&profile.notes.some(e=>sameFact(e,match))){
      profile.notes=profile.notes.filter(e=>e.at>ms||!sameFact(e,match))
      return true
    }
  }
  m=/^我(?:不再喜欢|不喜欢|讨厌)(.{1,9}?)了?$/u.exec(line)
  if(m){
    const match=named('favorite',m[1].replace(/^[吃喝]/u,''),topics)
    const previous=match&&profile.notes.find(e=>!e.avoid&&e.at<=ms&&sameFact(e,match))
    if(previous){
      dropLinkedInterest(profile,previous,ms)
      profile.notes=profile.notes.filter(e=>e!==previous)
      return true
    }
  }
  if(/^(?:我们|咱们)?(?:已经)?聊完了$/u.test(line)){
    forget(profile,'topic',ms)
    return true
  }
  return false
}
