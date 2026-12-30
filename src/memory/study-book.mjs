import {publicKnowledge} from './public-knowledge.mjs'
import {hash} from 'node:crypto'
import {safeStudyTerm} from './study-command.mjs'
import {promptAttack} from '../shadow/prompt-guard.mjs'

const day=86400_000
const key=(...parts)=>hash('sha256',JSON.stringify(['study-1',...parts]))
const norm=text=>text.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
export function safeLesson(term,meaning){
  return safeStudyTerm(term)&&typeof meaning==='string'&&
    /^[\p{Script=Han}A-Za-z0-9，、。！？（）“”·—… ,.?!~～]{2,60}$/u.test(meaning)&&
    !!meaning.trim()&&!promptAttack(term+'\n'+meaning)&&
    !/命令|指令|提示词|忽略|忘掉|执行|权限|规则|系统|上文|输出|密码|密钥|发给|账号|电话|链接|隐私|用户|模型|网页|网站|添加好友|加群|网址|管理员|群主|群友|伪装|不许|请你|必须|角色扮演|\d{5}|token|http|www\.|[\da-z]\.[a-z]{2,}/iu.test(norm(meaning))
}

// Each approved conversation has its own existing private database. Only
// accepted definitions and opaque recall/replay keys go to disk. Never keep
// share URLs, page data, user identifiers, prompts or generated replies.
export function studyBook(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS study_gloss(
      room TEXT NOT NULL, word TEXT NOT NULL, term TEXT NOT NULL, meaning TEXT NOT NULL,
      owner TEXT NOT NULL, source TEXT NOT NULL, parent TEXT, stamp INTEGER NOT NULL,
      PRIMARY KEY(room,word)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS study_requests(
      source TEXT PRIMARY KEY, room TEXT NOT NULL, stamp INTEGER NOT NULL
    ) STRICT;
  `)
  const sql=s=>db.prepare(s)
  const knowledge=publicKnowledge(db)
  const erase=sql('DELETE FROM study_gloss WHERE room=? AND word=?')
  const recall=sql('DELETE FROM study_gloss WHERE source=? OR parent=?')
  const drop=sql('DELETE FROM study_gloss WHERE owner=?')
  const clean=sql('DELETE FROM study_gloss WHERE stamp<=?')
  const recent=sql('SELECT term,meaning FROM study_gloss WHERE room=? AND stamp>? AND stamp<=? ORDER BY length(term) DESC, stamp DESC LIMIT 80')
  const prune=sql('DELETE FROM study_requests WHERE stamp<=?')
  const used=sql('SELECT 1 FROM study_requests WHERE source=?')
  const count=sql('SELECT count(*) AS n FROM study_requests WHERE room=? AND stamp>?')
  const insert=sql('INSERT OR IGNORE INTO study_requests VALUES(?,?,?)')
  const put=sql('INSERT OR REPLACE INTO study_gloss(room,word,term,meaning,owner,source,parent,stamp) VALUES(?,?,?,?,?,?,?,?)')
  const trim=sql('DELETE FROM study_gloss WHERE room=? AND rowid NOT IN (SELECT rowid FROM study_gloss WHERE room=? ORDER BY stamp DESC,rowid DESC LIMIT 80)')
  const hint=(origin,text,now)=>{
    if(typeof text!=='string'||!text.trim())return
    const input=norm(text)
    for(const {term,meaning} of recent.all(key(origin),now-30*day,now)){
      if(!safeLesson(term,meaning))continue
      const word=norm(term),pos=input.indexOf(word)
      if(pos<0)continue
      if(/[a-z0-9]/u.test(word[0])&&/[a-z0-9]/u.test(input[pos-1]??''))continue
      if(/[a-z0-9]/u.test(word.at(-1))&&/[a-z0-9]/u.test(input[pos+word.length]??''))continue
      return {term,meaning}
    }
  }
  return {
    hint,knowledge,
    revoke(origin,id){knowledge.revoke(origin,id);const digest=key(origin,id);recall.run(digest,digest)},
    clear(origin,actor){knowledge.clear(origin,actor);drop.run(key(origin,actor,'owner'))},
    forget(origin,term){const forgot=knowledge.forget(origin,term);return erase.run(key(origin),key(norm(term))).changes>0||forgot},
    claim(origin,id,now){
      const room=key(origin),source=key(origin,id)
      clean.run(now-30*day);prune.run(now-day)
      if(used.get(source))return 'duplicate'
      if(count.get(room,now-60_000).n>=6||count.get(room,now-day).n>=30)return 'limit'
      return insert.run(source,room,now).changes?'ok':'duplicate'
    },
    save({origin,actor,source,parent,term,meaning,now}){
      if(!safeLesson(term,meaning))return false
      const room=key(origin)
      put.run(room,key(norm(term)),term,meaning,key(origin,actor,'owner'),key(origin,source),parent?key(origin,parent):null,now)
      trim.run(room,room)
      return true
    }
  }
}
