// Only a local operator can opt a binding into new data flows. Pins expire
// on rebinding, room reactivation or a change to the set of public services.
import {createHmac} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {packyHome,local} from '../spend/packy.mjs'
const features=['context','pictures','search','learn','explore','share','progress','friends']
function pin(scope,group,feature,root){
  if(!features.includes(feature)||feature==='friends'&&scope!=='private'||!(scope==='private'&&group===undefined||
    scope==='group'&&typeof group==='string'&&/^[1-9]\d{4,11}$/.test(group)))throw Error('scope')
  const seed=local(root,group?'test-scope':'direct-scope')
  if(!/^[0-9a-f]{64}$/.test(seed))throw Error('binding')
  let epoch=0
  if(group){
    const db=new DatabaseSync(join(root,'group-control.sqlite'),{readOnly:true})
    try{
      const rows=db.prepare('SELECT home,epoch FROM chat_groups WHERE room=? AND active=1 AND (home=1 OR epoch=natural_epoch)').all(group)
      if(rows.length!==1)throw Error('inactive')
      if(!rows[0].home)epoch=rows[0].epoch
    }finally{db.close()}
  }
  const digest=value=>createHmac('sha256',seed).update(JSON.stringify(value)).digest('hex')
  const name='grant-'+digest([scope,group,feature])
  const proof=digest(['qq-50',scope,group,feature,epoch,feature==='search'?'wiki+bing-rss+open-meteo/v1':'v1'])
  return {name,proof}
}
export function enabled(scope,group,feature,root=packyHome){
  try{
    const {name,proof}=pin(scope,group,feature,root)
    return local(root,name)===proof
  }catch{return false}
}
export {pin as capabilityPin}
