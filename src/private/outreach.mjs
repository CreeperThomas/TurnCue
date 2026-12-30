// A share is already complete in a single message. Its material is local
// fiction, a design idea or a self-contained puzzle. No browsing, claims
// about a finished project, model calls, quotations or external links.
const hour=3_600_000
const valid=ms=>Number.isSafeInteger(ms)&&ms>0&&ms<=8_640_000_000_000_000
const pad=n=>String(n).padStart(2,'0')
const dayOf=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')

const lines={
  painting:[
    '想画一朵有口袋的云，露出半截彩虹，另一半还在里面打结',
    '想画一只很努力装凶的小龙，影子在旁边偷偷比心',
    '想画一座夜里的灯塔，海面上那条长长的光，其实是它的围巾'
  ],
  music:[
    '想了个歌名，叫《再赖一分钟》，前奏就得有六十秒～',
    '要是给雨天写首歌，我想把最后一拍留给屋檐那滴迟到的水',
    '想给一首歌起名叫《慢半拍》，封面是两个人并肩走，影子倒先牵上了手'
  ],
  film:[
    '有个电影彩蛋的点子，谢幕时全员鞠躬，只有嫌疑人趁黑把证物放回原处',
    '想看这样的电影结尾，字幕都滚完了，片头那趟错过的末班车又倒了回来'
  ],
  dessert:[
    '想给焦糖布丁写个菜单小字，轻轻敲一下，快乐还会自己晃一会儿',
    '假如布丁也有履历，特长那栏我投「站着不动也能跳舞」一票'
  ],
  coding:[
    '想给撤销按钮藏个彩蛋，按到第一步时弹出一句「好啦，再往前你还没打开我呢」',
    '有个程序小点子，倒计时结束时，一只小龙把最后那个零当游泳圈抱走'
  ],
  travel:[
    '旅行故事的开头送你一行，列车驶出隧道，窗外那片海还没来得及换好蓝色',
    '想象一张旅行明信片，背面只写「风很大」，邮票已经吹到正面啦'
  ],
  story:[
    '一行小故事，龙把一颗星星藏在枕头底下，从此做什么梦都亮着一盏灯',
    '小故事一则，月亮给海写了封信，潮水来回改了两遍落款',
    '想到个小说开头，怪物敲开勇者家的门，小声问「你们家也有床底下的我吗」'
  ],
  jigsaw:[
    '有个拼图点子，拼到最后才发现，缺的那一块正好是夜空里的月亮',
    '想出一幅双面拼图，正面是城堡，翻过来是在沙滩上堆城堡的小孩'
  ],
  puzzle:[
    '推理游戏小谜题，六本书排成一排，左数第二本和右数第二本中间隔了几本呀？',
    '推理游戏的谜面，三只杯子口都朝上，每次恰好翻两只，能全部翻朝下吗？',
    '推理游戏小谜题，钟敲三下用了四秒，每两下间隔相同，敲六下要几秒呀？',
    '推理游戏小谜题，昨天的明天是周三，那明天的昨天是周几呀？'
  ]
}
// Never quote a web excerpt in an unsolicited message. Only the approved
// topic selects a local, original follow-up in the existing daily slot.
const inspired=new Map([
  ['叙述性诡计',['puzzle','想到一个推理故事的开头，侦探每句都说真话，却让人从第一页就认错了主角。']],
  ['本格推理',['puzzle','想把推理游戏的关键线索画进封面，通关后再看一眼就会恍然大悟。']],
  ['绝对音感',['music','想写一段雨声的前奏，第一颗雨滴落在哪个音上，就从那里开始。']],
  ['折纸',['jigsaw','想折一只纸鲸鱼，展开以后，折痕刚好是一片海。']]
])
const interest={games:'puzzle',drawing:'painting',music:'music'}
const topics={画画:'painting',音乐:'music',电影:'film',甜点:'dessert',布丁:'dessert',焦糖布丁:'dessert',
  芒果布丁:'dessert',谜题:'puzzle',解谜游戏:'puzzle',推理游戏:'puzzle',小游戏:'puzzle',游戏:'puzzle',
  故事:'story',编程:'coding',旅行:'travel',小说:'story',拼图:'jigsaw'}
const topic=name=>Object.hasOwn(topics,name)?topics[name]:null
const busy=/没空|没(?:有)?时间|(?:想|需要)独处|想一个人待|不舒服|难受|伤心|睡|晚安|不开心|静静|忙|累|困了|作业|加班|上班|焦虑|压力|住院|生病|崩溃|难过|伤害|说正事/u
const decline=/不想|不必|不用|不要|不喜|讨厌|别再|别催|别逗|别闹|别来?烦|别提|别主动|别打扰|别开|别拿|别调侃|别发|别找|别联系|打住|先不聊/u
const fiction=/假装|假设|角色扮演|演戏|[「“"]|[他她]说/u

// Return only a closed topic id and receipt time. Check the whole merged
// turn for requests to be left alone, even if its final line was cheerful.
export function outreachSeed(texts,at){
  let recent
  for(const text of texts){
    const line=text.normalize('NFKC').replace(/\s/gu,'')
    if(busy.test(line)||decline.test(line)||fiction.test(line))return
    const match=/^(?:小?云雀[,!]?)?(?:咱们|我们|我)?(?:想|喜欢|继续|一起|再|来|说说|聊|玩|看|听|讲|吃|点){0,6}(.{1,6}?)(?:吧|吗|呀|啊)?(?:[,!?。~]|$)/u.exec(line)
    if(match&&topic(match[1]))recent=topic(match[1])
  }
  return {at,recent}
}

function choose(status,notes,recent,avoid){
  const excluded=new Set(avoid.map(topic))
  const wanted=[],picks=[]
  for(const item of notes){
    if(item.startsWith('对方不喜欢'))excluded.add(topic(item.slice('对方不喜欢'.length)))
    if(item.startsWith('今天待续的话题是'))wanted.unshift(topic(item.slice('今天待续的话题是'.length)))
    if(item.startsWith('对方喜欢'))picks.unshift(topic(item.slice('对方喜欢'.length)))
    if(item.startsWith('约好下次一起'))picks.unshift(topic(item.slice('约好下次一起'.length).replace(/^[听解讲玩看]/u,'')))
  }
  for(const item of status.interests??[])if(Object.hasOwn(interest,item))picks.push(interest[item])
  const choices=[...wanted,recent,...picks].filter(id=>typeof id==='string'&&Object.hasOwn(lines,id))
  if(!choices.length)choices.push('story')
  return choices.find(id=>!excluded.has(id))
}

export function outreachDay(now,lastInteraction){
  if(!valid(now)||!valid(lastInteraction)||now-lastInteraction<2*hour||now-lastInteraction>8*hour)return null
  const date=new Date(now),day=dayOf(date)
  if(date.getHours()<10||date.getHours()>=21||dayOf(new Date(lastInteraction))!==day)return null
  return day
}

export function planOutreach(status,now,lastInteraction,previous,recent,avoid=[],verified){
  if(status?.state!=='approved'||status.memory!==true||status.learning!==true||status.stopped!==false||
    status.introduced!==true||status.proactive===false||status.boundary==='stop')return null
  const day=outreachDay(now,lastInteraction)
  if(!day)return null
  if(previous!=null&&(!valid(previous.at)||previous.at>=lastInteraction||
    day===previous.day||dayOf(new Date(previous.at))!==previous.day))return null
  const notes=status.memories??[],interests=status.interests??[]
  if(!Array.isArray(notes)||!Array.isArray(interests)||notes.length>8||interests.length>8||
     notes.some(s=>typeof s!=='string'||s.length>60||/不喜欢被催|不想被打扰|别联系|别主动|禁止主动/u.test(s))||
     interests.some(x=>typeof x!=='string'))return null
  const id=choose(status,notes,recent,avoid)
  if(!id)return null
  const idea=inspired.get(verified)
  if(idea&&idea[0]===id&&status.preference!=='brief')return {day,text:idea[1]}
  const date=new Date(now)
  const options=status.preference==='brief'?lines[id].filter(text=>text.length<=36):lines[id]
  if(!options.length)return null
  const index=Math.floor(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate())/86_400_000)%options.length
  const text=options[index]
  return {day,text}
}
