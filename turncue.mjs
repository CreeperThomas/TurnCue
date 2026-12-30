import {createInterface} from 'node:readline'
import {init,readConfig} from './src/starter/config.mjs'
import {writer} from './src/starter/model.mjs'
import {connect} from './src/starter/onebot.mjs'

async function main(command='chat') {
  if (command === 'init') {
    init()
    console.log('Created .env · edit BOT_NAME and BOT_PROMPT, then run node turncue.mjs chat')
    return
  }
  if (!['chat','qq','check'].includes(command)) throw Error('Usage: node turncue.mjs init|chat|check|qq')
  const config = readConfig(command !== 'chat')
  console.log('TurnCue · '+config.name+' · '+(config.endpoint?'model':'offline echo'))
  if (command === 'check') {
    console.log('QQ settings valid · '+config.mode+' · no connection attempted')
    return
  }
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGTERM',stop)
  process.once('SIGINT',stop)
  const {signal} = controller
  if (command === 'qq') return connect(config,{signal})
  const write = writer(config)
  let history = []
  const input = createInterface({input:process.stdin,output:process.stdout,signal})
  input.once('SIGINT',stop)
  console.log('Enter a message · /reset clears context · /exit quits')
  for await (const line of input) {
    const text = line.trim()
    if (signal.aborted || text === '/exit') break
    if (text === '/reset') { history = []; continue }
    if (!text || text.length > 1000) continue
    try {
      const answer = await write(text,history,signal)
      console.log(config.name+' › '+answer)
      history = [...history,{role:'user',content:text},{role:'assistant',content:answer}].slice(-8)
    } catch {
      if (!signal.aborted) console.error('No draft. Check the model endpoint, credentials and hourly limit.')
    }
  }
}

try { await main(...process.argv.slice(2)) }
catch (error) {
  const detail = error.code === 'EEXIST' ? '.env already exists. Left unchanged.' :
    /^(Check |Cannot read |Usage: |OneBot session ended)/.test(error.message) ? error.message : 'Startup failed.'
  console.error(detail)
  process.exitCode = 1
}
