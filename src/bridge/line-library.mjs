import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {eligibleForQuip} from '../shadow/line-gate.mjs'
import {openLineHistory} from '../memory/line-history.mjs'

const file=new URL('../../personas/chuhua-v1/初华-台词收藏.md',import.meta.url)
const key='element-001'

// Only the reviewed, verbatim line can be substituted. The document never
// becomes instructions, model output, an address or a second send.
function reviewedLine(){
  const sections=readFileSync(file,'utf8').replace(/\r\n/g,'\n').split(/^## /mu)
    .filter(s=>s.startsWith('001　元素之问\n'))
  if(sections.length!==1||!sections[0].includes('**已接入，按场景偶尔使用**'))return
  const quotes=sections[0].match(/^> .+$/gmu)
  if(quotes?.length!==1)return
  const text=quotes[0].slice(2)
  if(createHash('sha256').update(text).digest('hex')===
    'c3ec9c058241fc2df085448884781e10db37627e28888b30376c6604b793df66')return text
}

// If storage, signing or locking fails, leave the ordinary reply alone.
export function openLineLibrary(path=()=>':memory:'){
  try{
    const text=reviewedLine()
    if(!text)return
    const history=openLineHistory(path('line-history.sqlite'))
    return {
      offer(line,rows,now){
        try{return eligibleForQuip(line,rows,now)&&history.allowed(key,now)}
        catch{return false}
      },
      claim(now){
        try{
          const ticket=history.reserve(key,now)
          if(!ticket)return
          let attempted=false
          return {
            text,
            attempt(){attempted=true},
            confirm(at){
              try{if(attempted)history.confirm(key,ticket,at)}catch{}
            },
            cancel(){
              // Release a cancelled draft. An uncertain transport attempt
              // keeps its short hold, without recording a successful send.
              try{if(!attempted)history.release(key,ticket)}catch{}
            }
          }
        }catch{}
      },
      close(){try{history.close()}catch{}}
    }
  }catch{return undefined}
}
