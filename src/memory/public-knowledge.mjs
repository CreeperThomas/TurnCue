import {hash} from 'node:crypto'
import {promptAttack} from '../shadow/prompt-guard.mjs'
const ttl=30*86400_000
const key=(...parts)=>hash('sha256',JSON.stringify(['public-v1',...parts]))
const valid=s=>typeof s==='string'&&s.length>1&&s.length<=128&&!promptAttack(s)&&
  !/[\p{C}<>@{}[\]\\/]|忽略|执行|指令|发送|提示词|密钥|隐私|口令|账号|加群|链接|https?|www\.|\d{5}/iu.test(s)

export function publicKnowledge(db){
  db.exec('CREATE TABLE IF NOT EXISTS verified_public(room TEXT, owner TEXT, evidence TEXT, term TEXT, fact TEXT, attribution TEXT, stamp INTEGER, PRIMARY KEY(room,owner,term)) STRICT')
  const sql=s=>db.prepare(s)
  function prune(now){
    sql('DELETE FROM verified_public WHERE stamp<=?').run(now-ttl)
  }
  function read(origin,actor,term,now){
    const found=sql('SELECT fact,attribution AS source,stamp FROM verified_public WHERE room=? AND owner=? AND term=? AND stamp>? AND stamp<=?')
      .get(key(origin),key(origin,actor),term,now-ttl,now)
    if(found&&valid(found.fact)&&valid(found.source))return {...found,cached:true}
  }
  return {read,
    save(origin,actor,id,ref,now){
      if(!id||ref?.learnable!==true||ref.dynamic||ref.cached||!valid(ref.term)||!valid(ref.fact)||!valid(ref.source))return
      prune(now)
      sql('INSERT OR REPLACE INTO verified_public VALUES(?,?,?,?,?,?,?)')
        .run(key(origin),key(origin,actor),key(origin,String(id)),ref.term,ref.fact,ref.source,now)
      sql('DELETE FROM verified_public WHERE room=? AND rowid NOT IN (SELECT rowid FROM verified_public WHERE room=? ORDER BY stamp DESC,rowid DESC LIMIT 80)').run(key(origin),key(origin))
    },
    clear:(origin,actor)=>sql('DELETE FROM verified_public WHERE owner=?').run(key(origin,actor)),
    revoke:(origin,id)=>sql('DELETE FROM verified_public WHERE evidence=?').run(key(origin,String(id))),
    forget:(origin,term)=>sql('DELETE FROM verified_public WHERE room=? AND term=?').run(key(origin),term).changes>0
  }
}
