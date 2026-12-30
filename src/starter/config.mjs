import {readFileSync,writeFileSync} from 'node:fs'
import {parseEnv} from 'node:util'

const sample = new URL('../../turncue.env.example', import.meta.url)

export function init() {
  writeFileSync('.env', readFileSync(sample), {flag:'wx', mode:0o600})
}

export function readConfig(qq) {
  let file = {}
  try { file = parseEnv(readFileSync('.env', 'utf8')) }
  catch (err) { if (err.code !== 'ENOENT') throw Error('Cannot read .env') }
  return configure({...parseEnv(readFileSync(sample, 'utf8')), ...file, ...process.env}, qq)
}

function check(ok, field) {
  if (!ok) throw Error('Check '+field+' in .env')
}
const account = id => /^[1-9]\d{4,11}$/.test(id)
function list(value, field) {
  const ids = value?.trim() ? value.split(',').map(x => x.trim()) : []
  check(ids.every(account), field)
  return ids
}

export function configure(env, qq=false) {
  const name = env.BOT_NAME?.trim()
  const prompt = env.BOT_PROMPT?.trim()
  check(name && name.length <= 48 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(name), 'BOT_NAME')
  check(prompt && prompt.length <= 4000, 'BOT_PROMPT')
  const model = env.MODEL_ID?.trim()
  const key = env.MODEL_API_KEY?.trim()
  const limit = Number(env.MAX_CALLS_PER_HOUR ?? 30)
  check(Number.isInteger(limit) && limit > 0 && limit <= 10000, 'MAX_CALLS_PER_HOUR')
  let endpoint
  if (model || key || env.MODEL_BASE_URL) {
    check(model && model.length <= 200, 'MODEL_ID')
    check(URL.canParse(env.MODEL_BASE_URL), 'MODEL_BASE_URL')
    const u = new URL(env.MODEL_BASE_URL)
    const local = ['127.0.0.1','[::1]','localhost'].includes(u.hostname)
    check((u.protocol === 'https:' || (u.protocol === 'http:' && local)) &&
      !u.username && !u.password && !u.search && !u.hash, 'MODEL_BASE_URL')
    check(local || key, 'MODEL_API_KEY')
    u.pathname = u.pathname.replace(/\/+$/, '') + '/chat/completions'
    endpoint = u.href
  }
  const config = {name,prompt,endpoint,model,key,limit}
  if (!qq) return config
  const mode = env.QQ_MODE ?? 'preview'
  const port = Number(env.QQ_PORT ?? 6700)
  const bot = env.QQ_SELF_ID
  const groups = list(env.QQ_GROUPS, 'QQ_GROUPS')
  const privateUsers = list(env.QQ_FRIENDS, 'QQ_FRIENDS')
  check(mode === 'preview' || mode === 'live', 'QQ_MODE')
  check(mode !== 'live' || endpoint, 'MODEL_ID and MODEL_BASE_URL')
  check(account(bot), 'QQ_SELF_ID')
  check(groups.length || privateUsers.length, 'QQ_GROUPS or QQ_FRIENDS')
  check(Number.isInteger(port) && port > 0 && port <= 65535, 'QQ_PORT')
  check(typeof env.QQ_TOKEN === 'string' && /^[!-~]{16,512}$/.test(env.QQ_TOKEN), 'QQ_TOKEN')
  return {...config, mode, port, bot, groups, privateUsers, token:env.QQ_TOKEN}
}
