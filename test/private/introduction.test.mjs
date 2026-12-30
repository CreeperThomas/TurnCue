import assert from 'node:assert/strict'
import test from 'node:test'
import {draftFor} from '../../src/private/dialogue.mjs'
test('首条消息合并自我介绍，已表明 AI 身份时保留原句',async()=>{
  for(const line of ['你好呀，我是初华，初次见面，请多关照～','你好，我叫初华！','我是初华，一个 AI，来一局吗','你好呀，我是初华，一个 AI，来一局吗','好呀，来一局']){
    const complete=async()=>({status:'completed',output:[{type:'message',role:'assistant',content:[
      {type:'output_text',text:JSON.stringify({decision:'speak',draft:line})}]}]})
    const {draft}=await draftFor([{text:'你好呀',self:false,ms:0}],{},complete,new AbortController().signal)
    assert.equal(draft.match(/初华/g)?.length,1)
    assert.equal(draft.match(/AI/g)?.length,1)
    if(line.includes('AI'))assert.equal(draft,line)
  }
})

test('老朋友的普通回复只去掉开头的固定介绍，保留引文、正文和身份问答',async()=>{
  for(const [text,line,expected] of [
    ['该你啦','你好呀，我是初华，一个 AI～ 下在正中间','下在正中间'],
    ['该你啦','我是初华，一个 AI',''],
    ['该你啦','你好呀，我叫初华！',''],
    ['该你啦','我是初华，来看看拼图','来看看拼图'],
    ['该你啦','我是初华，是一个 AI 助手，欢迎回来','欢迎回来'],
    ['该你啦','我是初华的同桌这句听起来怎么样','我是初华的同桌这句听起来怎么样'],
    ['说个台词','“我是初华，一个 AI。”这句好像有点生硬','“我是初华，一个 AI。”这句好像有点生硬'],
    ['猜猜看','我是初华，一个 AI 也会有猜错的时候','我是初华，一个 AI 也会有猜错的时候'],
    ['你是不是 AI','我是初华，一个 AI。没错呀','我是初华，一个 AI。没错呀']
  ]){
    const complete=async()=>({status:'completed',output:[{type:'message',role:'assistant',content:[
      {type:'output_text',text:JSON.stringify({decision:'speak',draft:line})}]}]})
    const result=await draftFor([{text,self:false,ms:0}],{introduced:true},complete,new AbortController().signal)
    assert.equal(result.decision,expected?'speak':'skip')
    assert.equal(result.draft??'',expected)
  }
})
