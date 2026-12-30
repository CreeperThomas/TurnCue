import test from 'node:test'
import assert from 'node:assert/strict'
import {signals,decide} from '../../src/core/turn.mjs'
test('同一段对话有三个出口',()=>{
  const e={text:'稳稳地挂了'}
  assert.equal(decide(e,'累计2条',{}, {busy:true}),'wait')
  assert.equal(decide(e,'ordinary',{},signals('还有谁跟我一起补考？',[])),'speak')
  assert.equal(decide(e,'kw',{},signals('其实我真挺难受的',[])),'skip')
  assert.equal(decide(e,'@',{boundary:'stop'}),'skip')
  assert.equal(decide(e,'@',{}, {cooldown:true}),'speak')
  assert.equal(decide(e,'ordinary',{familiarity:.9},{interest:true}),'speak')
  assert.equal(decide(e,'ordinary',{impression:'cautious'},{interest:true}),'wait')
  assert.equal(decide(e,'ordinary'),'skip')
})
