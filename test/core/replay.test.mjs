import test from 'node:test'
import assert from 'node:assert/strict'
import {replay} from '../../src/core/replay.mjs'
test('故意保留一例误判，防止报告永远漂亮',()=>{
  const r=replay([
    {text:'稳稳地挂了',reason:'ordinary',state:{busy:true},want:['skip','wait']},
    {text:'还有谁跟我一起补考',reason:'ordinary',want:['speak']},
    {text:'真挺难受',reason:'kw',want:['skip']},
    {text:'你怎么看',reason:'ordinary',want:['speak']},
    {text:'转发求推荐',reason:'ordinary',want:['skip']}
  ])
  assert.deepEqual(r,{decisions:['wait','speak','skip','skip','speak'],
    interruptions:1,misses:1,ambiguous:1})
})
