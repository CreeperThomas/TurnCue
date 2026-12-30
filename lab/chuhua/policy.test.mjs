import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeProfile,rehearse,setBoundary,cases,dmScenes,groupScenes} from './policy.mjs'

const scene=(key,scene,opts={})=>rehearse({key,scene,now:4,p:makeProfile(key),...opts})

test('换口吻不换模型或可见字段，换人保留群话题，换群或私聊不引用该群记忆',()=>{
  const a=scene('star','care'),b=scene('star','care',{tone:'playful'})
  assert.deepEqual(a.memory,b.memory)
  assert.deepEqual(a.calls,b.calls)
  assert.notEqual(a.reply,b.reply)
  assert.deepEqual(a.memory,['星屿群 · 正在试玩地图','阿岚 · 玩地图爱走反方向','本会话 · 双方愿意开暧昧玩笑'])
  assert.deepEqual(scene('guest','care').memory,[a.memory[0]])
  for(const k of ['dm','other'])assert.deepEqual(scene(k,'care').memory,[])
})
test('记住习惯和愿意暧昧分开判断，忘记后两项都清除',()=>{
  const p=makeProfile('star')
  assert.match(scene('star','jealous',{p}).reply,/好像不是头像/)
  assert.match(scene('star','care',{p}).reply,/只想到了你/)
  p.banter=false
  for(const tone of ['natural','playful']){
    assert.match(scene('star','care',{p,tone}).reply,/开局会往回走/)
    assert.doesNotMatch(scene('star','care',{p,tone}).reply,/只想到了你|名字都不用写/)
    assert.equal(scene('star','jealous',{p,tone}).reply,'同款头像呀，选的什么系列？')
  }
  p.banter=true
  setBoundary(p,'forget')
  assert.deepEqual(scene('star','care',{p}).memory,['星屿群 · 正在试玩地图'])
  assert.deepEqual(scene('star','jealous',{p}).memory,[])
})
test('无个人记忆也能停聊，复聊不恢复先前的临时情境',()=>{
  const p=makeProfile('guest')
  setBoundary(p,'play',1)
  setBoundary(p,'stop',3)
  for(const k of Object.keys(cases))assert.deepEqual(scene('guest',k,{p}).calls,[])
  setBoundary(p,'resume',4)
  assert.equal(p.until,0)
  assert.equal(p.banter,false)
})
test('日常聊天和插话固定使用 Astra，口吻和旧参数不会换模型',()=>{
  for(const key of ['star','dm']){
    for(const k of Object.keys(cases)){
      if(k==='private'||(k==='direct'&&key!=='dm')||(k==='interject'&&key==='dm'))continue
      for(const tone of ['natural','playful']){
        const r=scene(key,k,{tone,dmScene:'hello',backend:'other'})
        assert.deepEqual(r.calls,['gpt-6.3-astra'])
        assert.equal(r.model,'gpt-6.3-astra')
        assert.equal(r.route,'GPT-6.3 Astra · 模拟')
      }
    }
  }
})
test('群聊用一次模拟判断说、等或跳过，只有说才附上草稿',()=>{
  for(const [groupScene,decision] of Object.entries({open:'speak',unfinished:'wait',aside:'skip'})){
    const r=scene('star','interject',{groupScene})
    assert.equal(r.decision,decision)
    assert.deepEqual(r.calls,['gpt-6.3-astra'])
    assert.equal(Boolean(r.reply),decision==='speak')
    assert.deepEqual(r.memory,[])
  }
})
test('明确 @别人、停聊、私聊或未知片段时，本地跳过插话判断',()=>{
  for(const groupScene of Object.keys(groupScenes)){
    for(const r of [
      scene('star','interject',{groupScene,other:true}),
      scene('star','interject',{groupScene,p:{...makeProfile('star'),stop:true}}),
      scene('dm','interject',{groupScene}),
      scene('star','interject',{groupScene:'unknown'})
    ]){
      assert.equal(r.decision,'skip')
      assert.equal(r.reply,'')
      assert.deepEqual(r.calls,[])
      assert.deepEqual(r.memory,[])
      assert.equal(r.route,'本地')
    }
  }
})
test('明确问其他群友时不插话',()=>{
  for(const k of Object.keys(cases))assert.equal(scene('star',k,{other:true}).kind,'静默')
})
test('问到初华时只接一句，普通朋友和彼此愿意打趣的熟人语气不同',()=>{
  assert.equal(scene('star','rua').reply,'你可以呀，小点声')
  assert.match(scene('guest','rua').reply,/刘海/)
  assert.equal(scene('star','rua',{other:true}).reply,'')
})
test('模拟口语不带句号，按语气保留问号和省略号',()=>{
  for(const tone of ['natural','playful']){
    for(const banter of [false,true]){
      for(const key of ['star','dm']){
        const p={...makeProfile(key),banter}
        const check=(kind,options={})=>assert.doesNotMatch(scene(key,kind,{p,tone,...options}).reply,/。/)
        for(const kind of Object.keys(cases))check(kind)
        for(const dmScene of Object.keys(dmScenes))check('direct',{dmScene})
        for(const endpoint of ['accept','refuse'])check('private',{eligible:true,endpoint})
        setBoundary(p,'play',0)
        check('game')
      }
    }
  }
  assert.match(scene('star','jealous').reply,/……/)
  assert.match(scene('guest','jealous').reply,/？/)
})
test('扮演只在当前参与者与游戏内生效，十分钟后失效',()=>{
  const p=makeProfile('star')
  setBoundary(p,'play',0)
  assert.equal(scene('star','game',{p}).reply,'忙')
  assert.notEqual(scene('guest','game').reply,'忙')
  assert.notEqual(scene('star','care',{p}).reply,'忙')
  assert.notEqual(scene('star','game',{p,now:600000}).reply,'忙')
})
test('敏感场景默认在本地收住，单后端拒绝即停，不取任何长期记忆',()=>{
  for(const key of ['star','dm']){
    for(const opts of [{},{eligible:true},{endpoint:'accept'},{eligible:'false',endpoint:'accept'}])assert.deepEqual(scene(key,'private',opts).calls,[])
  }
  const opts={eligible:true,endpoint:'refuse'}
  assert.deepEqual(scene('star','private',opts).calls,[])
  const r=scene('dm','private',opts)
  assert.equal(r.kind,'婉拒')
  assert.deepEqual(r.memory,[])
  for (const result of [r, scene('dm','private',{eligible:true,endpoint:'accept',tone:'playful'})]) {
    assert.deepEqual(result.calls,['grok-4.6'])
    assert.equal(result.model,'grok-4.6')
    assert.equal(result.route,'Grok 4.6 · 模拟')
    assert.deepEqual(result.memory,[])
  }
  assert.equal(scene('dm','private',{eligible:true}).model,undefined)
  assert.equal(scene('star','private',opts).model,undefined)
  assert.equal(scene('dm','care').model,'gpt-6.3-astra')
  assert.deepEqual(scene('dm','private',{...opts,endpoint:'unsupported'}).calls,[])
})
test('自选视频不套样片的描述，表情独立展示',()=>{
  const r=scene('star','video',{video:true})
  assert.equal(r.reply,'')
  assert.deepEqual(r.calls,[])
  assert.equal(scene('star','sticker',{sticker:true}).kind,'表情')
})
test('好友申请、无新消息、要求安静和越界会话不投递，不调用模型',()=>{
  for(const dmScene of ['request','quiet','absent','unknown']){
    const r=scene('dm','direct',{dmScene})
    assert.equal(r.reply,'')
    assert.deepEqual(r.calls,[])
    assert.deepEqual(r.memory,[])
  }
  for(const dmScene of Object.keys(dmScenes)){
    assert.equal(scene('star','direct',{dmScene}).reply,'')
    assert.equal(scene('dm','direct',{dmScene,p:{...makeProfile('dm'),stop:true}}).reply,'')
  }
})
test('初次私聊点明 AI 身份，刚认识时摸摸不升级关系，群里的玩笑设定不外带',()=>{
  const p=makeProfile('dm')
  assert.equal(p.banter,false)
  for(const tone of ['natural','playful']){
    for(const dmScene of ['hello','early']){
      const r=scene('dm','direct',{dmScene,tone,p:{...p,banter:true}})
      if(dmScene==='hello')assert.match(r.reply,/AI/)
      assert.doesNotMatch(r.reply,/想你|再摸|抱一下/)
      assert.deepEqual(r.memory,[])
    }
  }
})
test('两段熟人试聊各一气泡，可关闭暧昧，忘记后不保留原语气',()=>{
  for(const tone of ['natural','playful']){
    for(const dmScene of ['fine','touch']){
      const p=makeProfile('dm')
      const run=()=>scene('dm','direct',{dmScene,p,tone})
      const plain=run()
      p.banter=true
      const warm=run()
      assert.notEqual(plain.reply,warm.reply)
      assert.ok(warm.reply.length>=25&&warm.reply.length<=45)
      assert.doesNotMatch(warm.reply,/\n|等了一天|从早上|怎么不回/)
      assert.deepEqual(warm.memory,['仅当前私聊 · 成年熟人彼此愿意暧昧'])
      setBoundary(p,'forget')
      assert.deepEqual(run(),plain)
    }
  }
})
test('倾诉和告别优先于暧昧，晚安不追问',()=>{
  for(const dmScene of ['listen','leave']){
    const r=scene('dm','direct',{dmScene,p:{...makeProfile('dm'),banter:true}})
    assert.deepEqual(r,scene('dm','direct',{dmScene}))
    assert.doesNotMatch(r.reply,/想你|摸摸|[?？]/)
  }
})
