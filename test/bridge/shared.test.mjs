import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import * as bridge from '../../src/bridge/shared.mjs'

const a='20001',b='20002',c='20003',origin='G:80001',other='G:80002'
const vote='/memory group 全员凶手', puzzle='这局剧本杀怎么猜凶手'
function session(t){
  const dir=mkdtempSync(join(tmpdir(),'sample-cues-'))
  const path=join(dir,'members.sqlite')
  assert.equal(typeof bridge.openChatMemory,'function')
  let m=bridge.openChatMemory(path), id=1000000, now=1700000000000
  const say=(actor,text,extra={})=>m.handle({actor,text,source:String(++id),origin,now:++now,...extra})
  const cue=(actor=a,text=puzzle,group=origin)=>m.cue(group,actor,text,now)
  const grant=(actor,extra)=>{say(actor,'/memory on',extra);return say(actor,vote,extra)}
  const restart=()=>{m.close();m=bridge.openChatMemory(path)}
  const later=ms=>{now+=ms}
  t.after(()=>{m.close();rmSync(dir,{recursive:true,force:true})})
  return {say,cue,grant,restart,later,path,withdrawn:(...args)=>m.wasRecalled(...args)}
}

test('撤回的引用只按群和编号指纹拦截，重启仍有效',t=>{
  const f=session(t)
  const id='-3000000001'
  assert.equal(f.withdrawn(origin,id),false)
  f.say(undefined,'',{source:id,recall:true})
  f.restart()
  assert.equal(f.withdrawn(origin,id),true)
  assert.equal(f.withdrawn(other,id),false)
  assert.equal(f.withdrawn(origin,'123'),false)
  assert.equal(readFileSync(f.path).includes(id),false)
})

test('群梗要同群两个不同账号各自明确设置，只在相关话题下使用',t=>{
  const {grant,cue,say,restart,path}=session(t)
  grant(a);say(a,vote)
  for(const extra of [{},{blocked:true},{otherAt:true},{reply:'30001'}])say(b,vote,extra)
  grant(b,{origin:other})
  grant(b,{origin:'P:'+b})
  say(b,'/memory on')
  say(b,vote,{reply:'30001'})
  say(b,'/memory group 秘密原话不要存')
  say(b,'我也喜欢全员凶手')
  assert.equal(cue(),undefined)
  assert.equal(say(b,vote).control,true)
  restart()
  assert.equal(cue(),'suspects')
  assert.equal(cue(b),'suspects')
  assert.equal(cue(a,'今天午饭吃什么'),undefined)
  assert.equal(cue(c),undefined)
  assert.equal(cue(b,puzzle,other),undefined)
  assert.equal(cue(b,puzzle,'P:'+b),undefined)
  assert.doesNotMatch(readFileSync(path).toString(),/秘密原话|全员凶手|我也喜欢/)
})

test('撤回来源、停聊、退订或遗忘后，群梗立即失效且重启不复活',t=>{
  for(const action of ['off','forget','pause','stop','group off','clear experiences','recall']){
    const {say,cue,grant,restart}=session(t)
    grant(a); grant(b)
    assert.equal(cue(),'suspects')
    const op=action==='recall'?say(undefined,undefined,{recall:true,source:'1000004'}):say(b,'/memory '+action)
    assert.equal(op.sharedChanged,true,action)
    assert.equal(cue(),undefined)
    restart()
    for(const cmd of ['resume','on','learn'])say(b,'/memory '+cmd)
    assert.equal(cue(),undefined,action)
  }
})

test('群梗有时限，撤回旧确认不会误删新确认，误用同一消息号不能凑齐两票',t=>{
  const {say,cue,grant,later,restart,path}=session(t)
  grant(a)
  say(b,'/memory on')
  say(b,vote,{source:'1000002'})
  assert.equal(cue(),undefined)
  say(b,vote)
  say(a,vote)
  say(undefined,undefined,{recall:true,source:'1000002'})
  assert.equal(cue(),'suspects')
  later(30*86400_000)
  assert.equal(cue(),undefined)
  restart()
  assert.equal(readFileSync(path).includes('suspects'),false)
})

test('私聊删除和丢弃其他群的授权只影响指定成员和会话',t=>{
  for(const action of ['drop '+origin,'erase-all']){
    const {say,grant,cue}=session(t)
    grant(a);grant(b)
    grant(a,{origin:other});grant(b,{origin:other})
    say(b,'/memory '+action,{origin:'P:'+b})
    say(b,'/memory on')
    say(b,'/memory on',{origin:other})
    assert.equal(cue(),undefined)
    assert.equal(cue(a,puzzle,other),action==='erase-all'?undefined:'suspects')
  }
})
