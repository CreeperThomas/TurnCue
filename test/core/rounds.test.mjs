import {test} from 'node:test'
import assert from 'node:assert/strict'
import {roundDelay,lightReply,faceText,relatesToPending} from '../../src/core/rounds.mjs'

test('完整提问尽早开始，短句和明确半句话分别等补充',()=>{
  for(const text of ['你选哪个？','明天有空吗','为什么','帮我想个标题','云雀，晚安啦','你觉得哪个颜色好'])assert.equal(roundDelay(text),400,text)
  assert.equal(roundDelay('蓝色的'),1200)
  for(const text of ['等下，我还没说完','因为…','但是，'])assert.equal(roundDelay(text),3200)
})
test('两问独立，改口替换，指代不明时把上下句一起交给模型',()=>{
  for(const next of ['你知道今晚吃什么吗','还有个问题，怎么设置闹钟','另外，明天带什么','再问一个，你喜欢哪种颜色？'])
    assert.equal(relatesToPending('你想去哪里？',next),false,next)
  for(const next of ['算了，看右边','不对，周日可以吗？','你选哪个？','为什么呀','那左边呢？','换成红色','再短一点','我是说哪一张？'])
    assert.equal(relatesToPending('左边怎么样？',next),true,next)
  assert.equal(relatesToPending('蓝还是红','你会选哪个？'),true)
})
test('轻回应只处理完整招呼、道别和已知表情，避开复读和正事',()=>{
  for(const text of ['在吗','云雀，晚安啦','算啦，不聊吃的了。晚安～','谢谢','拜拜','😂','👍','早上好']){
    const first=lightReply(text)
    assert.ok(first,text)
    assert.notEqual(lightReply(text,first),first)
  }
  for(const text of ['','你在吗？我有点事','帮我用日语说晚安','别回了','不用回','他说晚安','/memory on','晚安，顺便问个事','🛠'])
    assert.equal(lightReply(text),undefined,text)
  assert.equal(lightReply('好呀','你要听解释吗？'),undefined)
  assert.equal(lightReply('😂','我又猜错了'),undefined)
})
test('QQ 原生表情只读白名单编号，不转换任意数据',()=>{
  assert.equal(faceText('76'),'👍')
  assert.equal(faceText(76),'👍')
  for(const id of ['076','76x','99999',null,{},['76'],{toString(){throw Error()}}])assert.equal(faceText(id),undefined)
})
