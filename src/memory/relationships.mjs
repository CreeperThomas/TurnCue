// A shared vocabulary, never shared state. These are deliberately unrelated
// to QQ display names, account ownership and the locally pinned family role.
const syllables={
  north:'北',grain:'禾',green:'青',wheat:'麦',deer:'鹿',cloud:'云',moon:'月',star:'星',
  fish:'鱼',wind:'风',tea:'茶',orange:'橘',dawn:'希',snow:'雪',paper:'纸',clear:'清',
  white:'白',black:'黑',bloom:'华',night:'夜',round:'圆',ball:'团',crisp:'酥',citrus:'橙',
  wood:'木',forest:'林',bamboo:'竹',spring:'春',summer:'夏',autumn:'秋',winter:'冬',
  bean:'豆',rice:'米',rain:'雨',mist:'雾',sugar:'糖',peach:'桃',plum:'梅',chestnut:'栗',
  fire:'火',stone:'石',river:'川',light:'光',feather:'羽',leaf:'叶',kite:'鸢',bear:'熊',
  cat:'猫',fox:'狐',wolf:'狼',duck:'鸭',rabbit:'兔',bell:'铃',spot:'点',song:'歌'
}
export const aliases={tangerine:'橘子'}
for(const [key,word] of Object.entries(syllables)){
  aliases['x_'+key]='小'+word
  aliases['a_'+key]='阿'+word
  aliases['twice_'+key]=word+word
}
Object.freeze(aliases)
export const aliasKey=name=>Object.keys(aliases).find(code=>aliases[code]===name)
export const aliasName=code=>typeof code==='string'&&Object.hasOwn(aliases,code)?aliases[code]:undefined

// The caller has already checked the addressee and authenticated the source.
// A question, quote, role name or arbitrary string is never a setting.
export function relationshipControl(text){
  const line=text.normalize('NFKC').trim().replace(/[!。~]+$/u,'').replace(/^(?:请)?你?/u,'')
  const name=/^(?:以后|下次)?(?:就)?叫我(.{1,4}?)吧?$/u.exec(line)
  if(name&&aliasKey(name[1]))return 'name '+name[1]
  if(/^(?:以后)?(?:别|不要|不许)(?:再)?(?:叫我外号|用这个称呼|叫我昵称|给我起外号)了?$/u.test(line)||
    /^(?:忘掉|忘记|清除)(?:我的)?称呼$/u.test(line)||
    /^我不喜欢(?:被叫外号|被起外号|这个称呼|这个昵称)$/u.test(line))return 'clear name'
  const remove=/^(?:以后)?(?:别|不要|不许)(?:再)?叫我(.{1,4}?)了?$/u.exec(line)
  if(remove&&aliasKey(remove[1]))return 'clear name '+remove[1]
  if(/^(?:以后)?(?:别|不要|不许)(?:再)?(?:调侃我|捉弄我|逗我|拿我开玩笑|跟我开玩笑|和我互损|跟我互损|互损)了?$/u.test(line)||
    /^(?:我不想|我不喜欢)(?:被调侃|被捉弄|被开玩笑|互损)$/u.test(line))return 'banter off'
  if(/^(?:以后)?可以(?:和我互损|跟我互损|调侃我|拿我开玩笑)了?$/u.test(line))return 'banter ok'
}

// Only the member's explicit recollection can establish a first or a finish.
// The first stored exchange alone says nothing about when they first met.
const milestones={
  first_detective:['第一次一起玩推理游戏','第一次一起玩了推理游戏','第一次一起玩剧本杀'],
  first_game:['第一次一起玩小游戏','第一次一起玩了小游戏'],
  first_puzzle:['第一次一起解谜','第一次一起解了谜题','第一次一起解谜题'],
  first_story:['第一次一起写故事','第一次一起写了故事','第一次一起编故事'],
  first_chess:['第一次一起下象棋','第一次一起下了象棋'],
  first_drawing:['第一次一起画画','第一次一起画了画'],
  finish_game:['一起通关了小游戏','一起打通了小游戏'],
  finish_detective:['一起通关了推理游戏','一起打通了推理游戏'],
  finish_puzzle:['一起拼完了拼图','一起完成了拼图'],
  finish_riddle:['一起解开了谜题','一起解出了谜题'],
  finish_story:['一起写完了故事','一起编完了故事'],
  finish_drawing:['一起画完了画','一起完成了画作']
}
export const milestoneNames=Object.freeze(Object.fromEntries(
  Object.entries(milestones).map(([code,phrases])=>[code,phrases[0]])))
export function milestone(line){
  const shared=/^(?:我们|咱们)(?:俩)?(.+)$/u.exec(line)
  return shared&&Object.keys(milestones).find(key=>milestones[key].includes(shared[1]))
}
export function deniedMilestone(line){
  const match=/^(?:我们|咱们)(?:俩)?(?:没|没有|从没|从来没有|从未)(一起.{2,10})$/u.exec(line)
  if(match)return Object.keys(milestones).find(key=>milestones[key].some(phrase=>
    phrase.replace('了','')===match[1].replace('了','')))
}
export const lookingBack=/重要(?:的)?(?:回忆|经历|事件|时刻)|共同(?:的)?(?:回忆|经历)|还记得(?:我们|咱们|那次|上次)|回顾|第一次|一起做过什么|最难忘/u
