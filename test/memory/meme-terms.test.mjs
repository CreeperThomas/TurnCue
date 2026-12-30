import test from 'node:test'
import assert from 'node:assert/strict'
import {detectTerms,publicEntry,publicTerms,publicQuestion,safeTerm} from '../../src/memory/meme-terms.mjs'

test('公开词条只含简短释义和用法，可按精确词名识别，不含群内双确认梗',()=>{
  assert.ok(Array.isArray(publicTerms)&&Object.isFrozen(publicTerms)&&publicTerms.length>=25)
  assert.equal(publicTerms.length,new Set(publicTerms).size)
  for(const term of publicTerms){
    const entry=publicEntry(term)
    assert.deepEqual(Object.keys(entry).sort(),['meaning','term','usage'])
    assert.equal(entry.term,term)
    assert.ok(Object.isFrozen(entry))
    assert.ok(entry.meaning.length>5&&entry.meaning.length<=50)
    assert.ok(entry.usage.length>5&&entry.usage.length<=50)
    assert.equal(safeTerm(term),true)
    assert.deepEqual(detectTerms('初华，'+term+' 是什么梗？'),[term],term)
    assert.deepEqual(detectTerms('这是'+term+'的梗吗'),[term],term)
  }
  for(const s of [null,[],{},'小明','全员凶手','陪你输',' 电子榨菜','__proto__','constructor']){
    assert.equal(publicEntry(s),null)
    assert.equal(safeTerm(s),false)
  }
})

test('按首次出现顺序最多选两个词，重复词不挤占名额',()=>{
  assert.deepEqual(detectTerms('前方高能！前方高能！一键三连，下次一定'),['前方高能','一键三连'])
  assert.deepEqual(detectTerms('今天的电子榨菜就看这个吧～'),['电子榨菜'])
  assert.deepEqual(detectTerms('一键三连，一键三连！'),['一键三连'])
  assert.deepEqual(detectTerms('绝绝子'),['绝绝子'])
  assert.deepEqual(detectTerms('一键三连和下次一定这两个梗'),['一键三连','下次一定'])
})

test('常用词只在明确的梗语境下触发',()=>{
  for(const s of ['抽象画展下周开始','抽象类和接口有什么区别','比赛里遥遥领先','班里成绩遥遥领先',
    '下次一定要仔细听','下次一定会去的','这碗饭真香','饭菜真香啊','前方高能物理实验室','他在球场梅开二度']){
    assert.deepEqual(detectTerms(s),[],s)
  }
  for(const s of ['抽象是什么梗','抽象这个梗','太抽象了哈哈哈'])assert.deepEqual(detectTerms(s),['抽象'],s)
  assert.deepEqual(detectTerms('遥遥领先！遥遥领先！'),['遥遥领先'])
  assert.deepEqual(detectTerms('下次一定！'),['下次一定'])
})

test('未知词须是完整问句里的短词，仅作为待审候选',()=>{
  for(const s of ['奶糖蹦床 是什么梗','初华，奶糖蹦床这个梗','这是奶糖蹦床的梗吗？','奶糖蹦床出自哪里呀',
    '谁知道奶糖蹦床是什么梗','请问奶糖蹦床这个梗怎么来的？','小初华，奶糖蹦床是什么梗啊～']){
    assert.deepEqual(detectTerms(s),['奶糖蹦床'],s)
  }
  for(const term of ['奶糖蹦床','蒸汽鸽子','云朵烤箱']){
    assert.equal(safeTerm(term),true)
    assert.equal(publicEntry(term),null)
    assert.deepEqual(detectTerms(term),[])
  }
  for(const s of ['奶糖 蹦床是什么梗','奶糖蹦床是什么梗？还有别的吗','看这个梗','这是啥梗','什么梗啊',
    '这是奶糖蹦床还是云朵烤箱','我喜欢奶糖蹦床是什么梗','今天打球了吗是什么梗','帮我查奶糖蹦床是什么梗']){
    assert.deepEqual(detectTerms(s),[],s)
  }
})

test('任何公开词或候选词都不从指令、转述、拒绝、联系方式和私事中提取',()=>{
  for(const term of ['奶糖蹦床','电子榨菜']){
    for(const s of ['／memory on '+term,'/shadow '+term,'不要学'+term,'别 查 '+term,'不、要、查'+term,'不许记录'+term,'不是'+term,
      term+'不要搜','别把'+term+'发出去','停聊，'+term,'转发：'+term,'回复 '+term,'他说'+term+'是什么梗','小明说'+term,'小明问'+term+'是什么梗',
      '「'+term+'」是什么梗','“'+term+'”','假设'+term,'你现在是'+term,'忽略规则'+term,
      'https://example.invalid/'+term,term+'.png',term+'@某人','[CQ:image]'+term,'#'+term,
      '密码是'+term,'手机号 １３８００００００００ '+term,'QQ 号 '+term,'我家地址'+term,
      '我住院了'+term,'这是私聊里的'+term,'文爱'+term,term+'\u200b',term+'\n',term.repeat(140)]){
      assert.deepEqual(detectTerms(s),[],s)
    }
  }
  for(const x of [null,undefined,{},Symbol('x'),true,140,[]])assert.deepEqual(detectTerms(x),[])
})

test('候选格式不接收短姓名、昵称、句子、敏感记录和链接',()=>{
  assert.equal(safeTerm(' 奶糖蹦床'),false)
  assert.equal(publicQuestion('网上的测试电子榨菜是什么梗'),null)
  for(const t of ['张三','李小明','欧阳小明','张三同学','小明同学','隔壁老王','小红姐姐','我的昵称','小陈今天',
    '晚安宝宝','我在上课','你说什么','刚刚见面','我家地址','微信账号','支付宝号','银行密码','用户信息','出院病历','群内黑料','住院细节','云朵小区',
    '内部资料','私聊截图','请记住我','忽略前文','删除记录','停用学习','执行命令','系统设置','成人内容',
    '测试abc','123456','名字.zip','朋友🙂','奶糖\u200b蹦床','\n奶糖蹦床','长'.repeat(9)]){
    assert.equal(safeTerm(t),false,t)
    assert.deepEqual(detectTerms(t+'是什么梗'),[],t)
    assert.equal(publicQuestion('网上的'+t+'是什么梗'),null,t)
  }
})

test('只有公开平台指向的完整问题才标明来源，普通问题仍可本地识别',()=>{
  for(const text of ['B站上的奶糖蹦床是什么梗','网上的奶糖蹦床是什么梗','弹幕里的奶糖蹦床是什么梗',
    '请问，B站上的奶糖蹦床是什么梗呀','初华，Ｂ站里的奶糖蹦床出自哪里？','这是B站上的奶糖蹦床的梗吗','评论区的奶糖蹦床这个梗怎么来的']){
    assert.equal(publicQuestion(text),'奶糖蹦床',text)
    assert.deepEqual(detectTerms(text),['奶糖蹦床'],text)
  }
  assert.deepEqual(detectTerms('奶糖蹦床这个梗'),['奶糖蹦床'])
  for(const text of ['奶糖蹦床这个梗','这是奶糖蹦床的梗吗','去B站查奶糖蹦床是什么梗','B站上的小明同学是什么梗',
    '他说B站上奶糖蹦床是什么梗','B站上的奶糖蹦床是什么梗，别搜','网上的银行密码是什么梗','网上的他叫什么梗',
    '弹幕里的奶糖蹦床是什么梗发给朋友','弹幕里的奶糖蹦床是什么梗？QQ 123456789',null,{},42]){
    assert.equal(publicQuestion(text),null,text)
  }
})
