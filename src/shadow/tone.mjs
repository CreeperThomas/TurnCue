// Pick one cue for this turn. Do not persist inferred emotions or copy any
// incoming text to privileged instructions. The speaker can always decline.
import {lostTurn,restored,turnText} from './voice.mjs'
const serious=/(?:不|没|没有|别|不再|从没).{0,3}(?:爱你|喜欢你|想你|当真|叫我|这样说)|我们不熟|认真|说正事|正经|难受|不舒服|压力|焦虑|生气|失眠|失落|分手|崩溃|伤心|难过|害怕|担心|失望|道歉|不开心|不想玩|别闹|别逗|先听|别笑|不想被|别吃醋|不要吃醋|不许吃醋|不要偏心|别偏心|别偏爱|别拿我|(?:别|不许|不要|不准)再?(?:调侃|捉弄|逗|开玩笑)|别开玩笑|出事|住院|生病/u
const affection=/喜欢你|想你|爱你|想见你|你好可爱|你真可爱|我陪你|陪你输|想抱抱/u
const loss=/你.{0,6}(?:输了|输啦|猜错|答错|又错了|翻车|没赢)|我赢了|你服不服/u
const tease=/嘴硬|菜鸡|不敢了|就这|谁怂|来战|再来一局|放水|输了请|敢不敢|叉腰|坏笑/u
const play=/推理游戏|剧本杀|解谜|焦糖布丁|香菜|彩蛋/u
const playfulJealousy=/^(?:小?[云雲]雀[,~!。\s]*)?(?:哈哈+[,~!。\s]*)?(?:你(?:该不会|是不是|会不会|也|又|不会|真的|要|会)?)?(?:有点|偷偷|真)?吃醋(?:了|啦|了吗|了没|了嘛|没|了吧|吗|嘛|了呀|了啊|了哦|了呢|了么)?[~!。?\s]*$/u
const invitation=/偏心我|偏爱我|给我留|给我选|给我挑|选给我|你来挑/u
const groupCues=new Map([
  ['suspects','本群确认过「全员凶手」这个梗，合适才借用，不指认真人。'],
  ['rematch','本群确认过「陪你输」这个梗，聊游戏时可用它自嘲。']
])

export function tone(lines,context,engagement,cue,regular=false){
  const text=turnText(lines)
  // Keep recent cues through our own replies, never across speakers.
  const start=lines.findLastIndex(r=>!r.self&&r.who!==lines.at(-1).who)+1
  const same=lines.slice(start).filter(r=>!r.self).slice(-4)
  const back=same.findLastIndex(r=>restored(r.text))
  const reserved=context.banter==='off'||context.impression==='cautious'||same.slice(back+1).some(r=>serious.test(r.text))
  const known=context.impression==='warming'||context.familiarity>=.5
  const join=engagement==='join'
  const previous=lines.findLast(r=>r.self)?.text
  const familiar=regular&&known&&!join&&!reserved
  const favor=familiar&&(invitation.test(text)||affection.test(text))
  const jealous=familiar&&playfulJealousy.test(text.normalize('NFKC'))&&
    !/(?:吃醋|醋意|醋坛|我酸了)/u.test(previous??'')
  const hints=[]
  if(reserved)hints.push('先听清具体的事，平实回应。放下输赢和玩笑，不用动作或波浪号。')
  else if(join)hints.push('只接公开话题，不预设谁在等你，也不用私人称呼。若有人想找话题或在等建议，可以主动分享一个具体发现、一句自己的看法，或出个短小的谜面。别编新闻、亲历或见闻，别点名催人。')
  else if(jealous)hints.push('熟人主动逗你吃醋。可以轻轻酸半句，拿自己的好胜心打趣，随即收住。别要求对方哄你、选边、解释或疏远任何人。')
  else if(favor)hints.push('几次聊下来已经熟了，可以偏心一点点。把心思放在当下一个小选择或细节里，别承诺关系，不用和别人比。')
  else if(lostTurn(text)||loss.test(text))hints.push('如果确实是你失手，就坦率认输。别为了找补反过来考人，也别编造比赛细节。')
  else if(affection.test(text)){
    hints.push('这句若是认真的直球，接不住也可以停半拍，开心就大方认。别把一句话当成关系承诺。')
  }else if(known&&tease.test(text))hints.push('熟人这次主动抛了梗，可以轻轻互损半句。只调侃当下这件小事，给对方留赢的机会。')
  else if(play.test(text))hints.push('说一个你自己的选择或偏好，允许和对方意见不同。别背爱好清单。')
  else hints.push(known?'沿着刚才的细节接，自然一点，不必重打招呼。':'先听对方的意思，语气友好，别假装很熟。')

  if(familiar&&!jealous&&!favor)hints.push('聊到对方自己提起的兴趣时，接住这个细节，顺便分享你自己的不同看法。避免反复打招呼或追问。')
  if(!join&&context.alias)hints.push('context.alias 是这个人在本群指定的称呼。需要叫人时照用，不每句喊，不借此推断身份。')
  if(!join&&context.memories?.length)hints.push('context.memories 是对方自己在本群说过的片段。只挑跟问题有关的一处。没记下的比分、日期或细节不要补。')
  if(familiar&&context.banter==='ok'&&tease.test(text))hints.push('本人说过可以互损，也只接这句当下的玩笑，吐槽事不吐槽人。')
  if(context.preference==='brief')hints.push('对方喜欢简短，直接说重点。')
  if(context.preference==='detail')hints.push('有实质问题时给一个具体理由或例子。')
  if(previous&&/[？?]$/u.test(previous))hints.push('上次已经问过了，这次先接对方的答案。')
  if(!reserved&&!join&&groupCues.has(cue))hints.push(groupCues.get(cue)+'不要编造时间、参与者或输赢。')
  return {hint:hints.join(''),reserved,previous,jealous,favor}
}
