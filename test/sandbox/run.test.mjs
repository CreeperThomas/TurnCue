import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const choice = {kind:'game', theme:'moon', color:'blue'}
const mac = {skip: process.platform !== 'darwin'}

// Install a miniature copy. No test hook or source-loading API in the runner.
async function fixture(t, body, {brokenPolicy=false} = {}) {
  const dir = mkdtempSync(join(tmpdir(),'polyphony 沙箱-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  mkdirSync(join(dir,'sandbox'))
  mkdirSync(join(dir,'studio'))
  for (const name of ['run.mjs','profile.mjs']) {
    copyFileSync(new URL('../../src/sandbox/'+name,import.meta.url),join(dir,'sandbox',name))
  }
  if (brokenPolicy) writeFileSync(join(dir,'sandbox','profile.mjs'),"export const profile = '(broken'")
  const file = join(dir,'studio','build.mjs')
  writeFileSync(file,'export function build(choice) { '+body+' }')
  const {runSandbox} = await import(pathToFileURL(join(dir,'sandbox','run.mjs')))
  return {runSandbox,file}
}

test('只接受三个枚举字段，不执行访问器，不转发命令、代码或路径', async () => {
  const {runSandbox} = await import('../../src/sandbox/run.mjs')
  let touched = false
  for (const candidate of [
    undefined, null, [], {}, Object.create(choice), {...choice, kind:'game\n'},
    Object.assign(Object.create({command:'echo'}),choice),
    Object.defineProperty({...choice},'kind',{enumerable:false}),
    new Proxy(choice,{ownKeys(){touched = true; return Reflect.ownKeys(choice)}}),
    {...choice, theme:'../page'}, {...choice, color:['blue']},
    {...choice, script:'alert(1)'}, {...choice, command:'echo'}, {...choice,[Symbol()]:1},
    {...choice, get kind(){touched = true; return 'game'}}
  ]) {
    await assert.rejects(runSandbox(candidate),{code:'SANDBOX_INPUT'})
  }
  assert.equal(touched,false)
})

test('已撤销的任务直接结束，不接受伪造的 signal',async () => {
  const {runSandbox} = await import('../../src/sandbox/run.mjs')
  await assert.rejects(runSandbox(choice,{signal:AbortSignal.abort()}),{name:'AbortError'})
  await assert.rejects(runSandbox(choice,{signal:{aborted:false}}),{code:'SANDBOX_INPUT'})
})

test('平台缺乏隔离时拒绝构建，不退回普通进程',async t => {
  const {runSandbox} = await fixture(t,"return {html:'ok',script:'ok'}")
  t.mock.property(process,'platform','unsupported')
  await assert.rejects(runSandbox(choice),{code:'SANDBOX_UNAVAILABLE'})
})

test('隔离子进程仅接收模板选项，具备 Node 权限限制且不继承父环境',mac,async t => {
  const {runSandbox} = await fixture(t,`
    return {html:JSON.stringify(choice),script:JSON.stringify({
      keys:Object.keys(process.env),child:process.pid,write:process.permission.has('fs.write'),
      fork:process.permission.has('child'),workers:process.permission.has('worker')
    })}
  `)
  const {html,script} = await runSandbox(choice)
  assert.deepEqual(JSON.parse(html),choice)
  const {child,...rest} = JSON.parse(script)
  assert.notEqual(child,process.pid)
  assert.deepEqual(rest,{keys:[],write:false,fork:false,workers:false})
})

test('模板被符号链接替换时停止',mac,async t => {
  const {runSandbox,file} = await fixture(t,"return {html:'ok',script:'ok'}")
  renameSync(file,file+'.other')
  symlinkSync(file+'.other',file)
  await assert.rejects(runSandbox(choice),{code:'SANDBOX_UNAVAILABLE'})
})

test('任务已启动时也能取消，任务不等待模板自然结束',mac,async t => {
  const {runSandbox} = await fixture(t,"setTimeout(()=>{},1500); return {html:'ok',script:'ok'}")
  const controller = new AbortController()
  const job = runSandbox(choice,{signal:controller.signal})
  setTimeout(() => controller.abort(),80)
  await assert.rejects(job,{name:'AbortError'})
})

test('进程即使已输出结果也必须按时结束',mac,async t => {
  const {runSandbox} = await fixture(t,"setTimeout(()=>{},3000); return {html:'ok',script:'ok'}")
  await assert.rejects(runSandbox(choice),{code:'SANDBOX_TIMEOUT'})
})

test('stdout 按字节限制为 64 KiB，stderr 同样有界',mac,async t => {
  const {runSandbox} = await fixture(t,`
    if(choice.theme === 'rain') process.stderr.write('z'.repeat(65537))
    return {html:'月'.repeat(choice.kind === 'game' ? 21846 : 21800),script:'ok'}
  `)
  assert.equal((await runSandbox({...choice,kind:'page'})).html.length,21800)
  await assert.rejects(runSandbox(choice),{code:'SANDBOX_LIMIT'})
  await assert.rejects(runSandbox({...choice,kind:'page',theme:'rain'}),{code:'SANDBOX_LIMIT'})
})

test('非零退出不暴露路径、诊断或输出内容',mac,async t => {
  const {runSandbox} = await fixture(t,"process.stdout.write('synthetic'); throw Error('synthetic')")
  await assert.rejects(runSandbox(choice),error => {
    assert.equal(error.code,'SANDBOX_FAILED')
    assert.equal(error.message,'SANDBOX_FAILED')
    assert.equal(error.cause,undefined)
    assert.equal(error.stderr,undefined)
    assert.equal(error.stdout,undefined)
    return true
  })
})

test('拒绝额外输出、非字符串和额外字段',mac,async t => {
  for (const body of [
    "console.log('noise'); return {html:'ok',script:'ok'}",
    "return {html:null,script:'ok'}",
    "return {html:'ok',script:'ok',other:'ok'}"
  ]) {
    const {runSandbox} = await fixture(t,body)
    await assert.rejects(runSandbox(choice),{code:'SANDBOX_OUTPUT'})
  }
})

test('调用方不能指定运行环境、脚本或限额',async () => {
  const {runSandbox} = await import('../../src/sandbox/run.mjs')
  for (const options of [null,{cwd:'/'},{script:'x'},{timeout:0},{env:{}},{get signal(){throw Error('accessor')}}])
    await assert.rejects(runSandbox(choice,options),{code:'SANDBOX_INPUT'})
})

test('系统拒绝加载策略时停止，不能直接运行模板',mac,async t => {
  const {runSandbox} = await fixture(t,"return {html:'ok',script:'ok'}",{brokenPolicy:true})
  await assert.rejects(runSandbox(choice),{code:'SANDBOX_FAILED'})
})

test('打包模板的 8 种选择均能在本机沙箱生成独立作品',mac,async () => {
  const {runSandbox} = await import('../../src/sandbox/run.mjs')
  const pages = new Set()
  for (const kind of ['game','page']) {
    for (const theme of ['moon','rain']) {
      for (const color of ['blue','plum']) {
        const {html,script} = await runSandbox({kind,theme,color})
        assert.ok(script && html.includes(script))
        pages.add(html)
      }
    }
  }
  assert.equal(pages.size,8)
})
