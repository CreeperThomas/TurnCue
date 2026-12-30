import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openLineLibrary} from '../../src/bridge/line-library.mjs'

const joke='我悟了，只要睡前先睡一觉，就永远不用熬夜了'
const now=1780000000000
const week=7*86400_000

test('私聊先选中，群聊等待。草稿取消后群聊得到回执，两边重启仍共用七天',t=>{
  const root=mkdtempSync(join(tmpdir(),'quip-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const open=()=>{
    const lib=openLineLibrary(name=>{assert.equal(name,'line-history.sqlite');return join(root,name)})
    assert.ok(lib)
    t.after(()=>lib.close())
    return lib
  }
  const dm=open(),group=open()
  assert.ok(dm.offer(joke,[],now))
  assert.ok(group.offer(joke,[],now))
  const draft=dm.claim(now)
  assert.ok(draft)
  assert.equal(group.claim(now+1),undefined)
  draft.cancel()
  const send=group.claim(now+2)
  assert.match(send.text,/你是基于哪种元素进行思考的？😅$/u)
  send.attempt()
  send.confirm(now+2500)
  send.cancel()
  dm.close()
  group.close()
  const restarted=open()
  assert.equal(restarted.offer(joke,[],now+2500+week-1),false)
  assert.equal(restarted.offer(joke,[],now+2500+week),true)
})
test('回执不明只保留短锁，库不可用时不提供选项',t=>{
  const lib=openLineLibrary()
  t.after(()=>lib.close())
  const draft=lib.claim(now)
  draft.attempt()
  draft.cancel()
  assert.equal(lib.offer(joke,[],now+119999),false)
  assert.equal(lib.offer(joke,[],now+120000),true)
  lib.close()
  assert.equal(lib.offer(joke,[],now+week),false)
  assert.equal(openLineLibrary(()=>{throw Error('state')}),undefined)
})
