import test from 'node:test'
import assert from 'node:assert/strict'
import {verifyStudyOwner} from '../../src/bridge/channel.mjs'

test('管理员验权只传当前说话人的 QQ，不带目标、文本或来源链接',async()=>{
  const seen=[]
  const valid=()=>true
  const rpc=async (data,check)=>{seen.push({data,check});return {ok:true}}
  for(const bad of [null,undefined,23456,false,{},'023456','23456\n','２３４５６','1234','1234567890123','+23456']){
    assert.equal(await verifyStudyOwner(rpc,bad,valid),false)
  }
  for(const flag of [false,1,{},'true']){
    assert.equal(await verifyStudyOwner(rpc,'23456',()=>flag),false)
  }
  assert.deepEqual(seen,[])
  assert.equal(await verifyStudyOwner(rpc,'23456',valid),true)
  assert.deepEqual(seen,[{data:{action:'studyOwner',actor:'23456'},check:valid}])
})

test('权限改变、主机离线或回执格式异常时均拒绝学习',async()=>{
  const actor='23456'
  let active=true
  assert.equal(await verifyStudyOwner(async()=>{active=false;return {ok:true}},actor,()=>active),false)
  assert.equal(await verifyStudyOwner(async()=>{throw Error('offline')},actor,()=>true),false)
  const getter=Object.defineProperty({},'ok',{get(){throw Error('untrusted')}})
  for(const result of [null,false,true,{ok:1},{ok:'true'},{ok:true,peer:actor},{ok:false},
    Object.create({ok:true}),getter,{ok:true,[Symbol()]:true},{cancelled:true}]){
    assert.equal(await verifyStudyOwner(async()=>result,actor,()=>true),false)
  }
})
