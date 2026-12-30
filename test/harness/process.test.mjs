import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function fixture(t){
  const home=mkdtempSync(join(tmpdir(),'chuhua-studio-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  return {home,start(){
    const child=spawn(process.execPath,['workshop.mjs','--stdio','--saved'],{env:{HOME:home}})
    const finished=once(child,'exit')
    const reader=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const errors=[]
    child.stderr.on('data',x=>errors.push(x))
    t.after(()=>{if(child.exitCode===null)child.kill()})
    let id=0
    return {
      async send(data){
        child.stdin.write(JSON.stringify({id:++id,...data})+'\n')
        const next=await reader.next()
        assert.ok(!next.done,'worker exited')
        const result=JSON.parse(next.value)
        assert.equal(result.id,id)
        return result
      },
      async end(){child.stdin.end();assert.equal((await finished)[0],0);assert.equal(errors.length,0)}
    }
  }}
}

test('工作室管道仅传操作、虚构角色和结果，本地档案可重开，原文不落盘',{timeout:12000},async t=>{
  const f=fixture(t)
  let ui=f.start()
  const send=(action,options)=>ui.send({action,peer:'a',...options})
  assert.equal((await send('approve')).profile.state,'approved')
  assert.equal((await send('say',{text:'/memory on'})).profile.memory,true)
  assert.equal((await send('say',{text:'我喜欢画画'})).ok,true)
  const secret='不要输出这条聊天原文'
  const no=await send('say',{text:secret,peer:'999',owner:true})
  assert.equal(no.ok,false)
  assert.ok(!JSON.stringify(no).includes(secret))
  await ui.end()
  ui=f.start()
  const info=await send('status')
  assert.equal(info.profile.state,'approved')
  assert.deepEqual(info.profile.interests,['drawing'])
  assert.equal((await send('revoke')).profile.memory,false)
  await ui.end()
  const db=readFileSync(join(f.home,'Library','Application Support','PolyphonyExampleStudio','rehearsal.sqlite'))
  assert.doesNotMatch(db.toString(),/聊天原文|我喜欢画画/)
})

test('经真正的工作室进程隔离生成可导出的整页，不能注入路径、脚本或私聊数据',
    {skip:process.platform!=='darwin',timeout:15000},async t=>{
  const ui=fixture(t).start()
  const pick={action:'build',kind:'game',theme:'moon',color:'blue'}
  assert.equal((await ui.send({...pick,script:'untrusted'})).ok,false)
  const result=await ui.send(pick)
  assert.equal(result.ok,true,result.error)
  assert.match(result.html,/月夜熄灯/)
  assert.doesNotMatch(result.html,/rehearsal.sqlite|P:101|Packy|untrusted/)
  await ui.end()
})
