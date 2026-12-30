// Local labels, order aliases, receipt captions and exact conversational cues.
// The host alone resolves an approved ID to the verified original bytes.
const pack={
  qq01: ['坏主意探头','坏主意','小猫探头','open','敢不敢再来一局|再来一局|再战|接招吧|来斗图|敢不敢再比一次'],
  qq02: ['头顶比心','头顶比心','头顶比心','open','我终于过啦|我过关了|终于通关了|我过了|我考过了|我做到了|耶成功了|我拿下了|好耶'],
  qq03: ['群主限定摸下巴','群主摸摸','群主限定摸下巴的梗图','joke','群主限定摸摸|群主专属摸摸|群主限定摸下巴|群主限定摸头'],
  qq04: ['和我结婚吧','求婚','和我结婚吧的漫画梗图','joke','求婚那张梗图呢|求婚那张梗图|来张求婚梗图|和我结婚吧那张图|来个求婚梗'],
  qq05: ['戳戳脸颊','戳脸','戳戳脸','warm','戳戳你的脸|戳戳脸|戳脸|捏捏你的脸|捏捏脸|戳戳'],
  qq06: ['吃群友噎住','吃群友','吃群友噎住的梗图','joke','吃群友噎住了吧|你吃群友噎住了|吃群友噎住了|吃群友噎住|吃群友噎着了吧'],
  qq07: ['我很单纯','单纯','无辜猫猫','open','你是不是故意的|你又偷偷使坏|又装无辜|你还装单纯|你最单纯了|你果然是装的'],
  qq08: ['抱枕后偷笑','抱枕偷笑','抱着枕头偷笑','warm','我可以陪你输呀|我可以陪你输|我陪你输|我陪你一起输|输也陪你|我陪你输呀|你偷笑了|你在偷笑'],
  qq09: ['歪头问号','歪头问号','歪头问号','open','猜猜我是谁|你猜呀|你猜|你猜呢|猜猜看|你猜怎么着|猜猜什么意思'],
  qq10: ['计上心头','计上心头','十指合拢，计上心头','open','这次你来当侦探|轮到你了|看你这次怎么赢|轮到你出招了|出招吧|放马过来'],
  qq11: ['你看你骚的','你看你骚的','互损的梗图','joke','来个你看你骚的那个梗|你看你骚的那张图|来个你看你骚的梗|发你看你骚的梗图'],
  qq12: ['看穿了哦','看穿了','眯眼看穿','warm','刚才那局我让你的|刚才是我让你的|我是让你的|那局我放水了|我故意输的|刚才不算|这局不算'],
  qq13: ['这局我认','这局我认','认输的小表情','open','你又猜错啦|你猜错了|你又输了|这局你输了|你输了|你被我反杀了|被我反杀了吧|你翻车了'],
  qq14: ['推眼镜复盘','推眼镜','推眼镜','open','线索就在你眼前|发现盲点|再看一眼|再仔细看看|你再仔细看看|给你个线索|你漏了个线索'],
  qq15: ['藏不住的坏笑','藏不住的坏笑','藏不住的坏笑','warm','有本事你抓我呀|你抓不到我|这次你肯定猜不出|你绝对想不到|就你还想赢我|你能赢我吗'],
  qq16: ['悄悄比个心','紫发比心','悄悄比心','warm','爱你呀|爱你|我爱你呀|喜欢你呀|我好喜欢你|我爱你|好喜欢你呀|比个心|给你比心|你怎么这么可爱'],
  qq17: ['送你一朵花','送花','送花','open','送你一朵小花|送你一朵花|送花|给你小红花|给你一朵花|你真棒|你超棒|夸夸你|辛苦啦|比个心|给你比心|你怎么这么可爱|给你一朵小花'],
  qq18: ['我先喝一口','喝一口','喝一口，围观','open','前排吃瓜吗|来吃瓜|一起吃瓜吗|来喝茶|吃瓜吗|给你递茶|喝口水|来围观'],
  qq19: ['这边这边','招手','这边这边','open','给我留个位置|我来啦|我来喽|我来咯|我回来啦|我回来咯|我回来喽|我来报到|我来了|给我留个位置呀'],
  qq20: ['眼睛亮了','眼睛亮了','星星眼','warm','给你买了焦糖布丁|给你留了布丁|给你带了布丁|给你准备了惊喜|给你带了礼物|给你个惊喜|布丁给你'],
  qq21: ['哼，听见了','哼','哼，听见了','warm','你是不是吃醋了|你吃醋啦|你吃醋了|你吃醋了吗|你这是吃醋了|你又吃醋啦'],
  qq22: ['被摸到眯眼','摸摸头','被摸到眯眼','warm','摸摸头|摸摸你|摸摸|摸头|摸摸脑袋|揉揉头|给你摸摸|可以摸摸你吗|能摸摸头吗'],
  qq23: ['宣布宿敌','宣布宿敌','宣布宿敌的游戏截图','joke','又被我反杀了，宣布宿敌吧|你又被我反杀了|来宣布宿敌吧|这局起咱俩是宿敌了|宣布宿敌吧|你又被我反杀啦']
}
export const savedIds=Object.freeze(Object.keys(pack))
export const savedId=id=>typeof id==='string'&&Object.hasOwn(pack,id)
export const savedCaption=id=>savedId(id)?'（表情：'+pack[id][2]+'）':undefined
export const savedTitle=id=>savedId(id)?pack[id][0]:undefined
export function savedAttachment(file,id){
  if(!file||Object.getPrototypeOf(file)!==Object.prototype||Reflect.ownKeys(file).length!==2)return false
  const key=Object.getOwnPropertyDescriptor(file,'id')?.value
  return Object.getOwnPropertyDescriptor(file,'format')?.value==='saved'&&savedId(key)&&(id===undefined||key===id)
}
const normalizeSaved=s=>typeof s!=='string'||s.length>100||/[\p{C}@/\\<>［］[\]]/u.test(s)?'':
  s.normalize('NFKC').replace(/\s+/gu,'').replace(/^小?初[华華](?:酱|同学)?[,~!、]*/u,'')
    .replace(/[。!~?]+$/u,'')
const cues=new Map(),orders=new Map()
for(const [id,[title,alias,caption,level,examples]] of Object.entries(pack)){
  for(const key of [title,alias,id.slice(2)+'号',String(Number(id.slice(2)))+'号']){
    orders.set(normalizeSaved(key),id)
  }
  for(const key of examples.split('|')){
    const word=normalizeSaved(key)
    const ids=cues.get(word)??[]
    ids.push(id)
    cues.set(word,ids)
  }
}
// Only a whole, explicit order can override the usual context. Pasted paths,
// quotes, bare numbers and the image's own caption do not count as orders.
export function savedOrder(text){
  const line=normalizeSaved(text)
  const order=/^(?:请|帮我|请你|麻烦你|可以|能不能)?(?:给我)?(?:再来|来|发|整|换|送|回)(?:给我)?(?:一?[张个])?(.{1,18}?)(?:的)?(?:表情包?|梗图)(?:吧|呀|嘛|呗|吗)?$/u.exec(line)
  return order?orders.get(order[1])??null:null
}
export function savedPick(text,{familiar=false,banter=true,regular=false,recent=[]}={}){
  if(!Array.isArray(recent))return null
  const order=savedOrder(text)
  if(order)return recent.slice(-2).includes(order)?null:order
  if(banter!==true)return null
  const line=normalizeSaved(text).replace(/[(](?:坏笑|叉腰|小声|偷笑|眨眼)[)]?$/u,'').replace(/[。!~?]+$/u,'')
  for(const id of cues.get(line)??[]){
    if(recent.slice(-2).includes(id))continue
    const level=pack[id][3]
    if(level!=='open'&&familiar!==true)continue
    if((level==='joke'||id==='qq21')&&regular!==true)continue
    return id
  }
  return null
}
// Choose a picture only when a one-bubble reaction can stand on its own.
// Unfinished turns, serious disclosures and corrections take priority.
export function lightExchange(rows,now){
  const recent=rows.slice(-10).filter(r=>!r.self&&now-r.ms<120000)
  if(recent.length>1&&now-recent.at(-2).ms<4500&&
    !rows.slice(rows.indexOf(recent.at(-2))+1).some(r=>r.self))return false
  return !recent.some(r=>/认真|正经|说正事|先听我|有点累|真的累|心累|压力|受伤|难受|难过|失落|崩溃|伤心|生气|吵架|不舒服|去世|生病|医院|求助|救命|不开心|出事|别逗|别发|不要发|别调侃|别闹|开不起玩笑|不想|不要再|别再|开玩笑的|更正|纠正|骗你的|不喜欢|说错了|别笑/u.test(r.text))
}
