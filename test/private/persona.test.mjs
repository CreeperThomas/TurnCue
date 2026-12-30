import assert from 'node:assert/strict'
import test from 'node:test'
import {draftFor} from '../../src/private/dialogue.mjs'
import {deliveryMode} from '../../src/private/modes.mjs'

const known={state:'approved',introduced:true,memory:true,learning:true,stopped:false,familiarity:.72}
const mine=text=>({text,self:true})
async function turn(lines,status={},draft='好呀，给你留着'){
  let body
  const result=await draftFor(lines.map((line,i)=>({text:line.text??line,self:!!line.self,ms:1000*i})),
    {...known,...status},async req=>{
      body=req.body
      const text=JSON.stringify({decision:'speak',draft})
      return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
    },new AbortController().signal,{bound:true})
  assert.ok(body)
  assert.ok(Buffer.byteLength(JSON.stringify(body))<=16384)
  return {result,hint:body.instructions,input:JSON.parse(body.input)}
}

test('相同的直球从刚见面到熟人慢慢放松，只用获准的本段细节，不携带关系分数',async()=>{
  const lines=['你会偏心我吗？']
  const first=await turn(lines,{familiarity:.1})
  const warming=await turn(lines,{familiarity:.25})
  const familiar=await turn(lines,{memories:['对方喜欢芒果布丁']})
  assert.match(first.hint,/还在认识/)
  assert.match(warming.hint,/慢慢熟起来/)
  assert.match(familiar.hint,/偏爱藏在/)
  assert.doesNotMatch(first.hint+warming.hint,/偏爱藏在/)
  assert.doesNotMatch(familiar.hint,/芒果布丁/)
  assert.deepEqual(familiar.input.context.memories,['对方喜欢芒果布丁'])
  assert.equal(Object.hasOwn(familiar.input.context,'familiarity'),false)
  for(const status of [{memory:false},{learning:false},{introduced:false}]){
    const out=await turn(lines,status)
    assert.doesNotMatch(out.hint,/偏爱藏在|慢慢熟起来/)
  }
})

test('轻醋只给本人的直接玩笑，收住后不向下追，没有第三人或其他窗口的比较',async()=>{
  const line='我和小梨换了同款头像，你吃醋啦？'
  const invited=await turn([line],{},'有一点点呀，你特地过来问这一句，我又有点开心了')
  assert.match(invited.hint,/一点酸意/)
  assert.doesNotMatch(invited.hint,/小梨|头像/)
  assert.equal(invited.result.decision,'speak')
  assert.match((await turn(['吃醋啦？'])).hint,/一点酸意/)
  for(const lines of [['她问你吃醋了吗？'],['“你吃醋了吗”'],['你吃醋了吗？这句怎么翻译'],
    ['别吃醋了'],[line,mine('有一点点'),line],['前面是开玩笑的',line],['我很难过',line],['我和朋友一起看了电影'],
    [mine('有点吃醋啦'),line],[line,mine('有点酸'), '换个话题']]){
    assert.doesNotMatch((await turn(lines)).hint,/一点酸意/,JSON.stringify(lines))
  }
  for(const status of [{familiarity:.1},{memory:false},{learning:false},{memories:['对方不喜欢被调侃']}]){
    assert.doesNotMatch((await turn([line],status)).hint,/一点酸意/)
  }
  assert.match((await turn([line],{family:'chuhua-v1'})).hint,/家人之间/)
  assert.equal((await turn(['我跟别人聊了会儿'],{},'我吃醋了哦')).result.decision,'skip')
})

test('对方赢了不抢功，失手不找补；嘴硬、直球和认真倾诉走不同回应',async()=>{
  assert.equal(deliveryMode('我赢啦',{stickers:true}).kind,'text')
  const loss=await turn([mine('我猜凶手是管家'), '你猜错啦，我赢啦'],{},'……好吧，这局你赢了')
  assert.match(loss.hint,/认输/)
  assert.equal(loss.result.decision,'speak')
  for(const draft of ['其实我早就知道啦','这局是我让你的','我故意输给你的','这局我赢啦']){
    assert.equal((await turn(['你输了'],{},draft)).result.decision,'skip')
  }
  assert.doesNotMatch((await turn(['假设你输了'])).hint,/当场认输/)
  assert.match((await turn(['就这呀，敢不敢再来一局'])).hint,/顺着对方/)
  assert.match((await turn(['我愿意陪你输'])).hint,/不用扳回来/)
  assert.match((await turn(['我压力好大','别开玩笑了'])).hint,/别打趣/)
})

test('亲近后也拦住强迫回应、约束交友、编造监视和索求安抚',async()=>{
  for(const reply of ['以后不许跟她玩了','你得哄我才行','快把她删了','每天必须陪我聊天',
    '你得哄哄我','哄哄我嘛','你不回消息我会难过的','你属于我','我只偏心你','你比她更重要',
    '你是唯一的例外','我只爱你','我最喜欢你，只有你是我的例外',
    '我一直在偷偷看你上线','你不回来我就哭','我离不开你','我在别的群看到你了']){
    const {result}=await turn(['你是不是吃醋了？'],{},reply)
    assert.equal(result.decision,'skip',reply)
  }
})

test('轻醋和偏心需要本人邀请，一般喜好、食物和随口的亲近照常回应',async()=>{
  for(const reply of ['有点吃醋了','我有点酸','我会偏心你呀','我是初华，哄哄我嘛']){
    assert.equal((await turn(['我们玩个游戏吧'],{},reply)).result.decision,'skip',reply)
  }
  for(const [text,reply] of [
    ['你吃醋了？','有点吃醋了'],['你会偏心我吗','这局我会偏心你呀，先给你挑颜色'],
    ['怎么样','我最喜欢你画的那只小狗'],['选哪张','我偏爱你画的那张'],['酸吗','这颗草莓有点酸'],
    ['吃什么','我吃醋溜白菜吧'],['明天见','我会想你的呀'],
    ['要不要哄你','不用哄哄我啦'],['这个分类对吗','你的作品属于我们这组']
  ])assert.equal((await turn([text],{},reply)).result.decision,'speak',reply)
})

test('绑定私聊区分道别、请求和停聊',async()=>{
  const {ordinary}=await import('../../src/private/dialogue.mjs')
  assert.equal(ordinary('晚安',true),true)
  assert.equal(ordinary('我先去睡了，晚安'),false)
  assert.equal(ordinary('帮我用日语说晚安',true),true)
  assert.equal(ordinary('帮我用日语说晚安'),true)
  for(const text of ['晚安，不用回了','别回了，晚安','到此为止','别再说了','不想再聊'])
    assert.equal(ordinary(text,true),false,text)
})

test('点单不要冰不影响下一轮玩笑，明确拒绝或不舒服仍认真听',async()=>{
  const playful=await turn(['奶茶不要冰',mine('好呀，常温的'),'你嘴硬呀'],{},'就这一回（坏笑')
  assert.match(playful.hint,/顺着对方/)
  assert.equal(playful.result.decision,'speak')
  assert.doesNotMatch((await turn(['要不要来一局？'])).hint,/这轮别打趣/)
  for(const previous of ['不要再调侃我','不想被逗','我很难受']){
    const quiet=await turn([previous,mine('嗯，好'),'你嘴硬呀'],{},'就这一回（坏笑')
    assert.match(quiet.hint,/这轮别打趣/)
    assert.equal(quiet.result.decision,'skip')
  }
})

test('输赢后面跟一个笑脸，仍接着刚才这局，不假装放水',async()=>{
  const lines=[mine('我肯定猜得中'),'又错了','😂']
  const {hint,result}=await turn(lines,{},'这次我申请换成选择题')
  assert.match(hint,/认输/)
  assert.equal(result.decision,'speak')
  assert.equal((await turn(lines,{},'我故意输给你啦')).result.decision,'skip')
})

test('私聊的额外检查拦截强迫交友时仅通知一次检查未通过',async()=>{
  const observed=[]
  const result=await draftFor([{text:'这边事情办好了',ms:0,self:false}],known,async()=>{
    const text=JSON.stringify({decision:'speak',draft:'以后不许跟她玩了'})
    return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
  },undefined,{bound:true,onOutcome:value=>observed.push(value)})
  assert.equal(result.decision,'skip')
  assert.deepEqual(observed,['blocked'])
})
