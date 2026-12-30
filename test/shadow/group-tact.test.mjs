import test from 'node:test'
import assert from 'node:assert/strict'
import {compose} from '../../src/shadow/compose.mjs'

async function tryDraft(draft,options={}){
  let instructions
  const result=await compose({
    scope:'group',engagement:'direct',style:'open',context:{regular:true,familiarity:.8},
    lines:[{who:'群友1',text:'这回你怎么说？',at:true,ms:1}],...options,
    complete:async({body})=>{
      instructions=body.instructions
      const text=JSON.stringify({decision:'speak',draft,...(options.quip?{useQuip:true}:{})})
      return {status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]}
    }
  })
  assert.ok(instructions)
  return {instructions,result}
}

test('群聊两种入口都提醒自嘲说清主语，私聊不套群聊规则',async()=>{
  for(const engagement of [undefined,'direct','follow','join']){
    const {instructions}=await tryDraft('我这回说慢一点',{engagement})
    assert.match(instructions,/自嘲.*我.*参数量/u)
    assert.match(instructions,/道歉.*笑脸/u)
  }
  const {instructions,result}=await tryDraft('抱歉，我看错了w',{scope:'private',engagement:undefined})
  assert.doesNotMatch(instructions,/自嘲.*参数量/u)
  assert.equal(result.draft,'抱歉，我看错了w')
})

test('群聊不拿歧义参数名骂人，不替对方下结论，熟人也一样',async()=>{
  for(const draft of ['你才是个２Ｂ吧','你这个 2 b','好一个2B','2B？','看起来嘴硬这块你赢了',
    '看来嘴硬这块也就2B','你还嘴硬呢','你怎么急了','这就破防了？','急了急了','开不起玩笑啊',
    '对不起，是你太敏感了','抱歉，但你也有错','我错了，你可真小气','你这人真开不起玩笑','抱歉，你这性格也太拧巴了',
    '对不起，谁让你先惹我的','看起来急了呀','你果然破防了']){
    assert.deepEqual((await tryDraft(draft)).result,{decision:'skip',draft:''},draft)
  }
})

test('保留明确的自嘲、朋友间接梗和模型、量化等正常回答',async()=>{
  for(const draft of ['我这点参数全拿来嘴硬了','我在嘴硬这块倒是挺有天赋','嘴硬这块还得是我',
    '我刚才确实急了','这一局算你赢，下局你可得带我呀','你用 2B 就够了','2B 和 32B 都能量化',
    '你这个 2B 模型可以试试四位量化','我说的是模型参数量，2B 表示二十亿','先试 32B','抱歉，电源是 65W',
    '你这 2B 和 32B 比的是参数量','抱歉，你先打开设置','我这 2B 小模型可装不下这么多谜面',
    '抱歉，电源是 65 W','我这 2B 的参数都拿来嘴硬了']){
    assert.deepEqual((await tryDraft(draft)).result,{decision:'speak',draft},draft)
  }
  const lines=[{who:'群友1',text:'这个模型的参数量是多少？',at:true,ms:1}]
  assert.equal((await tryDraft('2B',{lines})).result.draft,'2B')
})

test('保留道歉正文，去掉笑声、笑脸和动作，不允许可选吐槽覆盖道歉',async()=>{
  const plain='抱歉，是我没说清楚'
  for(const suffix of ['w','www',' ｗｗｗ','🙂','（捂脸）','（小声','～ 哈哈','（苦笑）',' 哈哈哈','w（捂脸）',' :)']){
    assert.deepEqual((await tryDraft(plain+suffix,{quip:true})).result,{decision:'speak',draft:plain},suffix)
  }
  assert.equal((await tryDraft('抱歉w，是我没说清楚🙂')).result.draft,plain)
})

test('线路编号、模型运行和比较不算给人贴标签',async()=>{
  for(const [text,draft,expected=draft] of [
    ['应该坐哪路公交车？','2B'],['你那趟车呢？','我这 2B 路还没到'],
    ['这台能跑哪个模型？','你这个 2B 跑四位量化就行'],['两个模型有啥区别？','我这 2B，和 7B 比显存占用更低'],
    ['大模型有什么用？','你才是个 2B','']
  ]){
    const lines=[{who:'群友1',text,at:true,ms:1}]
    assert.equal((await tryDraft(draft,{lines})).result.draft,expected,draft)
  }
})

test('碳基模型玩笑说清参数量，普通型号、私聊和铅笔名称保持原样',async()=>{
  for(const [draft,expected] of [
    ['２Ｂ 碳基小模型可以吗','二十亿参数的碳基小模型可以吗'],
    ['我这 2B 的碳基模型还得再练练','我这二十亿参数的碳基模型还得再练练'],
    ['32B 碳基模型能玩吗','32B 碳基模型能玩吗'],
    ['这支 2B 铅笔是谁的','这支 2B 铅笔是谁的']
  ])assert.equal((await tryDraft(draft)).result.draft,expected)
  const draft='2B 碳基模型吗'
  assert.equal((await tryDraft(draft,{scope:'private',engagement:undefined})).result.draft,draft)
})

test('保留词义、游戏术语和有点害羞的语气，也保留道歉里的单词、单位和快捷键',async()=>{
  for(const draft of ['小气泡会浮上来','破防后再打输出','嘴硬是指不肯认输','夸得我都不好意思了w',
    '不用说对不起啦w','抱歉，是 window','抱歉，单位是 W','抱歉，向前走按 W','抱歉，不过你先试试重启',
    '抱歉，但你也可以在设置里改','对不起，不是你的错','抱歉，是我讲得太快，让你没听懂',
    '抱歉，不是你没听懂，是我讲错了']){
    assert.equal((await tryDraft(draft)).result.draft,draft,draft)
  }
})

test('不给省略主语的指责和推卸责任的道歉放行',async()=>{
  for(const draft of ['这么快就急了？','一点玩笑都开不起','抱歉，是你没听懂','对不起，明明是你先骂我的',
    '抱歉，都是你的错','抱歉，怪你没说清楚','对不起，别这么敏感','你都急了还不承认',
    '你开不起玩笑就直说','对不起，你自己先说的']){
    assert.equal((await tryDraft(draft)).result.decision,'skip',draft)
  }
})
