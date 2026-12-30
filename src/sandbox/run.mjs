import {execFile} from 'node:child_process'
import {lstatSync} from 'node:fs'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify, types} from 'node:util'
import {profile} from './profile.mjs'

const execute = promisify(execFile)
const template = fileURLToPath(new URL('../studio/build.mjs',import.meta.url))
const worker = `
  import {pathToFileURL} from 'node:url'
  const [file,kind,theme,color] = process.argv.slice(1)
  const {build} = await import(pathToFileURL(file).href)
  process.stdout.write(JSON.stringify(build({kind,theme,color})))
`

function failure(code) {
  return Object.assign(new Error(code),{code})
}

function dataFields(input,allowed) {
  if (!input || typeof input !== 'object' || types.isProxy(input)
    || Object.getPrototypeOf(input) !== Object.prototype) throw failure('SANDBOX_INPUT')
  const fields = Object.create(null)
  for (const key of Reflect.ownKeys(input)) {
    const entry = Object.getOwnPropertyDescriptor(input,key)
    if (!allowed.includes(key) || !entry.enumerable || !Object.hasOwn(entry,'value')) throw failure('SANDBOX_INPUT')
    fields[key] = entry.value
  }
  return fields
}

function parameters(choice) {
  const {kind,theme,color} = dataFields(choice,['kind','theme','color'])
  if (!['page','game'].includes(kind) || !['moon','rain'].includes(theme)
    || !['blue','plum'].includes(color)) throw failure('SANDBOX_INPUT')
  return [kind,theme,color]
}

function bundledTemplate() {
  try {
    if (!lstatSync(dirname(template)).isDirectory()) return false
    const file = lstatSync(template)
    return file.isFile() && file.nlink === 1
  } catch {
    return false
  }
}

function decode(stdout) {
  let output
  try {
    output = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(stdout))
  } catch {
    throw failure('SANDBOX_OUTPUT')
  }
  if (typeof output?.html !== 'string' || typeof output?.script !== 'string'
    || Object.keys(output).length !== 2) throw failure('SANDBOX_OUTPUT')
  return output
}

export async function runSandbox(choice,options = {}) {
  const {signal} = dataFields(options,['signal'])
  const values = parameters(choice)
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw failure('SANDBOX_INPUT')
  if (signal?.aborted) throw new DOMException('任务已取消','AbortError')
  if (process.platform !== 'darwin' || !bundledTemplate()) throw failure('SANDBOX_UNAVAILABLE')

  // Preserve the literal template path so Node doesn't need access to ancestors.
  // User data is never part of the policy, the source or the execution flags.
  let stdout
  try {
    const result = await execute('/usr/bin/sandbox-exec',[
      '-D','NODE='+process.execPath,'-D','TEMPLATE='+template,'-p',profile,
      process.execPath,'--permission','--allow-fs-read='+template,
      '--preserve-symlinks','--no-addons','--disallow-code-generation-from-strings',
      '--jitless','--max-old-space-size=32','--max-semi-space-size=1','--v8-pool-size=1',
      '--openssl-config=/dev/null','--input-type=module','-e',worker,template,...values
    ],{
      cwd:'/', env:{__proto__:null,NODE_V8_COVERAGE:undefined},
      signal, timeout:2000, killSignal:'SIGKILL', maxBuffer:64*1024, encoding:'buffer'
    })
    stdout = result.stdout
  } catch (error) {
    // execFile errors include command lines, paths and captured output. Never forward them.
    if (signal?.aborted) throw new DOMException('任务已取消','AbortError')
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw failure('SANDBOX_LIMIT')
    if (error.killed) throw failure('SANDBOX_TIMEOUT')
    if (['ENOENT','EACCES','EPERM',71].includes(error.code)) throw failure('SANDBOX_UNAVAILABLE')
    throw failure('SANDBOX_FAILED')
  }
  return decode(stdout)
}
