import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// Exercise the real pipe and FIFO against a standalone stub. It has no
// QQ bindings, receives no credentials and can only echo synthetic data.
test('接管不会给主机发提交信号，下一轮仍能正常提交和核对回执',{skip:process.platform!=='darwin'},async t=>{
  const root=mkdtempSync(join(tmpdir(),'chuhua-rpc-'))
  const controller=new AbortController()
  t.after(()=>{controller.abort();rmSync(root,{recursive:true,force:true})})
  const file=join(root,'src/bridge/channel.mjs')
  mkdirSync(join(root,'src/bridge'),{recursive:true})
  mkdirSync(join(root,'src/core'),{recursive:true})
  copyFileSync(new URL('../../src/core/metrics.mjs',import.meta.url),join(root,'src/core/metrics.mjs'))
  mkdirSync(join(root,'desktop/host'),{recursive:true})
  copyFileSync(new URL('../../src/bridge/channel.mjs',import.meta.url),file)
  writeFileSync(join(root,'desktop/host/trial.py'),`
import json
def read():
    return json.loads(input())
assert read()=={'action':'send','text':'first'}
print('{"handoff":true}',flush=True)
assert read()=={'action':'activity'}
print('{"ok":true,"self":[]}',flush=True)
assert read()=={'action':'send','text':'next'}
print('{"phase":"ready"}',flush=True)
assert read()=={'phase':'commit'}
print('{"ok":true,"messageId":"-722"}',flush=True)
input()
`)
  const {openChannel}=await import(pathToFileURL(file))
  const events=[]
  const rpc=openChannel(controller.signal,()=>events.push('error'),x=>events.push(x),true)
  const send=text=>rpc({action:'send',text},()=>true,()=>events.push(text))
  const first=send('first')
  const activity=rpc({action:'activity'})
  assert.deepEqual(await first,{handoff:true})
  assert.deepEqual(await activity,{ok:true,self:[]})
  assert.deepEqual(events,[])
  assert.deepEqual(await send('next'),{ok:true,messageId:'-722'})
  assert.deepEqual(events,['next',true,false])
})
