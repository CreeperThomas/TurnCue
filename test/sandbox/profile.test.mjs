import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Exercise Seatbelt without Node's permission model masking a permissive profile.
// All paths and probes below refer to synthetic fixtures. No packets are sent.
test('系统沙箱只读指定文件，禁止相邻文件、写入、派生进程及监听端口', {skip: process.platform !== 'darwin'}, async t => {
  const {profile} = await import('../../src/sandbox/profile.mjs')
  const dir = realpathSync(mkdtempSync(join(tmpdir(),'polyphony-isolation-')))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const input = join(dir,'只读模板.mjs')
  const other = join(dir,'canary')
  writeFileSync(input,'allowed')
  writeFileSync(other,'canary')
  const probe = `
    import {readFileSync, writeFileSync} from 'node:fs'
    import {spawnSync} from 'node:child_process'
    import {createServer} from 'node:net'
    const attempt = fn => {try { fn(); return 'allowed' } catch (error) { return error.code }}
    const [input,other] = process.argv.slice(1)
    const result = {
      input:readFileSync(input,'utf8'),
      other:attempt(() => readFileSync(other)),
      write:attempt(() => writeFileSync(input,'changed')),
      fork:spawnSync(process.execPath,['--version']).error?.code
    }
    const server = createServer()
    server.on('error',error => console.log(JSON.stringify({...result, listen:error.code})))
    server.listen(0,'127.0.0.1',() => {
      server.close()
      console.log(JSON.stringify({...result, listen:'allowed'}))
    })
  `
  const result = spawnSync('/usr/bin/sandbox-exec',[
    '-D','NODE='+process.execPath,'-D','TEMPLATE='+input,'-p',profile,
    process.execPath,'--openssl-config=/dev/null','--input-type=module','-e',probe,input,other
  ],{cwd:'/',env:{},encoding:'utf8',timeout:5000,maxBuffer:65536})
  assert.equal(result.status,0, String(result.error || result.stderr || result.signal))
  const report = JSON.parse(result.stdout)
  assert.equal(report.input,'allowed')
  for (const op of ['other','write','fork','listen']) assert.match(report[op],/^(EPERM|EACCES)$/,op)
  assert.equal(readFileSync(input,'utf8'),'allowed')
})
