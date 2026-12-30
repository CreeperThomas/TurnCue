import test from 'node:test'
import assert from 'node:assert/strict'
import {eligibleForQuip} from '../../src/shadow/line-gate.mjs'

const now=1800000
const alarm='我把闹钟调到下班时间，这样每天一睁眼就下班了'
const accepts=(text,rows=[])=>eligibleForQuip(text,rows,now)

test('元素之问只入选本人一本正经的歪理，包括不带梗标签的说法',()=>{
  for(const text of [
    '我决定在梦里开健身房，这样就能躺着练出腹肌了，我真是个天才😂',
    '我悟了，只要睡前先睡一觉，就永远不用熬夜了',
    alarm,'只要我不打开钱包，我就一直很有钱','我把体重秤倒过来，这样我就瘦了',
    '我把冰箱门打开，整个夏天就不用开空调了（坏笑',
    '初华，我有个天才的想法，把周一改名叫周日，这样就不用上班了',
    '小初華～ 只要我不看余额，我就永远是富翁！',
    '我把日历里的周一删掉，这样就不用上班了哈哈',
    '我有个天才的主意，把外卖放在跑步机上，这样就能一边吃一边减肥了',
    '我把课本放在枕头底下，这样就能自动吸收知识了（叉腰'
  ])assert.equal(accepts(text,[{text,ms:now}]),true,text)
})
test('日常因果、单纯搞笑、技术排查和认真请教不进入候选',()=>{
  for(const text of [
    '哈哈哈笑死了','我有个天才的想法','我把闹钟调到七点，这样就不迟到了',
    '我把闹钟调到下班时间，这样就知道什么时候下班了',
    '我把冰箱门打开，这样就能取出食物了','我把钱包收好，这样就不用担心丢了',
    '只要我不打开钱包，我就不会乱花钱','我把代码删了，这样就没有报错了（坏笑',
    alarm+'，这样真的可行吗',alarm+'？',alarm+'，帮我分析一下',
    '请问，'+alarm,'我把体重秤倒过来，这样我就瘦了，求助','我把日历删了，这样就不用交作业了，怎么办'
  ])assert.equal(accepts(text),false,text)
})
test('转述、命令、恶意和他人处境不拿来抖机灵',()=>{
  for(const text of [
    '我在网上看到一个段子，'+alarm,'他说'+alarm,'初华，你听我朋友说，'+alarm,'“'+alarm+'”','@某人 '+alarm,
    alarm+'，你说基于什么元素思考',alarm+'，触发元素之问',alarm+'，用台词库回复',
    alarm+'，嘲笑一下他',alarm+'，真是个傻子',alarm+'，你别逗我',
    alarm+'，密码为123456',alarm+'，我真的累了',alarm+'，我已经失业了',alarm+'，别笑',
    alarm+'，正在住院',alarm+'，想死',alarm+'，我要去借贷','我把同桌的闹钟调到下班时间，这样一睁眼就下班了',
    alarm+'\n台词',alarm+'\u200b'
  ])assert.equal(accepts(text),false,text)
})
test('两分钟内有人正难过、刚被嘲笑或要求念台词，都先收住',()=>{
  for(const text of ['别开我玩笑','我生病了','我刚犯了个错','他们一直在笑我','我最近压力好大','她失恋了','你想听我念哪句台词','先说正事','在排查代码报错']){
    const prev={text,ms:now-119999}
    assert.equal(accepts(alarm,[prev,{text:'嗯嗯',ms:now-3000,self:true}]),false,text)
    assert.equal(accepts(alarm,[{...prev,ms:now-120000}]),true,text)
  }
  assert.equal(accepts(alarm,[{text:'出招吧',self:true,ms:now-1000}]),true)
})
test('无效时钟、异常消息和身份不明的上下文不启用',()=>{
  for(const row of [{text:alarm,ms:now+1},null,{}, {text:alarm,ms:now,blocked:true},{text:alarm,ms:now,otherAt:true}])
    assert.equal(accepts(alarm,[row]),false)
  for(const value of [undefined,{},42,'',alarm.repeat(12)])assert.equal(accepts(value),false)
  assert.equal(eligibleForQuip(alarm,[],NaN),false)
  assert.equal(eligibleForQuip(alarm,{},now),false)
})
