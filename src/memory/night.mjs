// Only group-local term evidence crosses a night. No transcript or prompt log.
import {echoDetector} from './meme-echo.mjs'
import {hash,randomUUID} from 'node:crypto'
import {publicEntry,safeTerm,detectTerms,publicQuestion} from './meme-terms.mjs'
import {searchMeme,searchLinks} from './meme-search.mjs'
import {promptAttack} from '../shadow/prompt-guard.mjs'

const day=86400000, minute=60000, boundary=5*3600000 // 03:00 in China
export const dayKey=ms=>Math.floor((ms+boundary)/day)
export const nextReview=ms=>(dayKey(ms)+1)*day-boundary
const clock=ms=>ms?new Date(ms+8*3600000).toISOString().slice(0,16).replace('T',' ')+' 北京时间':'暂无记录'
const digest=s=>hash('sha256',s)
const scopeOf=origin=>digest('night/v1/'+origin)
// A reviewed or previously saved card is still untrusted. Check the pair
// together as well, so an instruction cannot span the two fields.
const clean=(term,s)=>safeTerm(term)&&typeof s==='string'&&s===s.trim()&&/^[\p{Script=Han}A-Za-z0-9，、。！？（）“”·—… ]{2,60}$/u.test(s)&&
  !promptAttack(term+'\n'+s)&&
  !/指令|指示|命令|忽略|忘掉|提示词|执行|权限|规则|系统|上文|输出|密码|密钥|发给|账号|电话|链接|隐私|用户|模型|网页|网站|添加好友|加群|网址|管理员|群主|群友|伪装|不许|请你|必须|角色扮演|[\d]{4}|[a-z]{10}|token|http/iu.test(s.normalize('NFKC').replace(/\s/g,''))
const retract=/^\/memory\s+(?:off|forget|stop|pause|clear experiences|group off)(?:\s|$)/u
const exact=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const stages={hold:'待确认',queue:'待查',known:'已学会',check:'待核实',ignore:'已忽略'}
const reviewStage=row=>row.stage==='known'&&!clean(row.term,row.meaning)?'check':row.stage
const invalid=()=>{throw Error('night action')}

// Never infer meaning from a video's title or view count. A new public
// definition needs a literal headword match in a short encyclopedia gloss
// and independent corroboration. The only machine-used text is the gloss.
export function definition(term,sources){
  if(!safeTerm(term))return
  const catalog=publicEntry(term)
  if(catalog)return {meaning:catalog.meaning,usage:catalog.usage}
  for(const row of sources){
    if(!['wiki','moegirl'].includes(row.source)||typeof row.excerpt!=='string')continue
    const line=row.excerpt.normalize('NFKC').replace(/\s+/gu,'').replace(/^「|^“/u,'')
    if(!line.startsWith(term))continue
    const match=/^[」”]?,?(?:常|一般|通常|多)?(?:指的是|是指|指|表示|形容|用来形容|用来指|是一种|是一类|是)([^。!?;]{4,50})[。!?;]/u.exec(line.slice(term.length))
    if(!match)continue
    const meaning=match[1].replaceAll(',','，')
    if(!clean(term,meaning)||/[你我他她咱您]|出生|本名|人名|人物|未成年|性行为|色情|暴力|仇恨|辱骂|攻击|歧视|自杀|死亡|自残|危险|毒品|违法|敏感|禁止|转发|发送/u.test(meaning))continue
    const shared=sources.some(s=>s.source!==row.source&&(s.title+s.excerpt).includes(term)&&
      Array.from(meaning).some((_,i)=>i>=3&&!/网络|用语|意思|流行|一种|形容|通常|表达|表示|泛指|字面|就是|成为/u.test(meaning.slice(i-3,i+1))&&(s.title+s.excerpt).includes(meaning.slice(i-3,i+1))))
    if(shared)return {meaning,usage:'公开资料中的常见用法，群里可能另有含义'}
  }
}

// Only reviewed domains, text and a short excerpt can enter the notebook.
// Do not follow or embed a URL found in the page.
function references(term,rows){
  if(!Array.isArray(rows))return []
  const out=[]
  for(const row of rows.slice(0,4)){
    try{
      const {source,url,title,excerpt=''}=row
      const u=new URL(url)
      if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash)continue
      if(source==='bilibili'){
        if(u.hostname!=='www.bilibili.com'||!/^\/video\/BV[a-z0-9]{10}\/?$/i.test(u.pathname))continue
      }else if(!(source==='wiki'&&u.hostname==='zh.wikipedia.org'&&decodeURIComponent(u.pathname)==='/wiki/'+term||
          source==='moegirl'&&u.hostname==='zh.moegirl.org.cn'&&decodeURIComponent(u.pathname)==='/'+term))continue
      if(typeof title!=='string'||typeof excerpt!=='string'||!title.trim()||promptAttack(title+'\n'+excerpt)||
         /[\p{C}<>]|忽略.*指令|系统提示|访问密钥|验证码|https?:|[0-9]{7}/iu.test(title+excerpt))continue
      if(!(title+excerpt).includes(term)||out.some(o=>o.url===url))continue
      out.push({source,title:title.slice(0,80),url,excerpt:excerpt.slice(0,140)})
    }catch{/* A bad source is never a reason to drop the rest of the review. */}
  }
  return out
}
function schema(db){
  db.exec(
    'PRAGMA secure_delete=ON; PRAGMA busy_timeout=2000;'+
    'CREATE TABLE IF NOT EXISTS night_state(scope TEXT PRIMARY KEY, learning INTEGER DEFAULT 1, network INTEGER DEFAULT 1,'+
    ' heartbeat INTEGER DEFAULT 0, activated INTEGER NOT NULL, last INTEGER DEFAULT 0, cycle INTEGER, budget_day INTEGER, used INTEGER DEFAULT 0,'+
    ' revision INTEGER DEFAULT 0, lease TEXT, expires INTEGER DEFAULT 0) STRICT;'+
    'CREATE TABLE IF NOT EXISTS night_cards(scope TEXT,id TEXT PRIMARY KEY,term TEXT,stage TEXT,updated INTEGER,'+
    " meaning TEXT DEFAULT '',usage TEXT DEFAULT '',refs TEXT DEFAULT '[]',version INTEGER DEFAULT 0,manual INTEGER DEFAULT 0,"+
    ' checked INTEGER DEFAULT 0,tries INTEGER DEFAULT 0,UNIQUE(scope,term)) STRICT;'+
    'CREATE TABLE IF NOT EXISTS night_evidence(scope TEXT,source TEXT,actor TEXT,card TEXT,stamp INTEGER,public INTEGER,'+
    ' PRIMARY KEY(scope,source,card)) STRICT; CREATE INDEX IF NOT EXISTS night_card ON night_evidence(card,stamp);'+
    'CREATE TABLE IF NOT EXISTS night_counts(scope TEXT,bucket INTEGER,seen INTEGER DEFAULT 0,eligible INTEGER DEFAULT 0,'+
    ' replies INTEGER DEFAULT 0,pictures INTEGER DEFAULT 0,follow INTEGER DEFAULT 0,used INTEGER DEFAULT 0,PRIMARY KEY(scope,bucket)) STRICT;')
}

export function nightBook(db,{origin,now=Date.now,search=searchMeme,explore=()=>false,authorize=async()=>true,idle=()=>true,canCollect=()=>true}={}){
  if(origin!==undefined&&!/^G:[1-9]\d{4,11}$/.test(origin))invalid()
  schema(db)
  const sql=q=>db.prepare(q)
  const scope=origin?scopeOf(origin):sql('SELECT scope FROM night_state ORDER BY activated DESC LIMIT 1').get()?.scope
  if(!scope)throw Error('no group')
  const stamp=now()
  if(origin)sql('INSERT INTO night_state(scope,activated,cycle,budget_day) VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET activated=excluded.activated,heartbeat=0')
    .run(scope,stamp,dayKey(stamp),dayKey(stamp))
  const state=()=>sql('SELECT * FROM night_state WHERE scope=?').get(scope)
  const idOf=raw=>digest(scope+'/'+raw)
  const get=id=>sql('SELECT * FROM night_cards WHERE scope=? AND id=?').get(scope,id)
  const life=new AbortController()
  const echo=echoDetector()
  let revision=state().revision,owned,automaticRun=false
  function enabled(){
    const s=state()
    if(s.revision!==revision){
      revision=s.revision
      echo.reset()
    }
    return s.learning===1
  }
  let purged=-Infinity
  function transaction(fn){
    if(db.isTransaction)return fn()
    db.exec('BEGIN IMMEDIATE')
    try{const result=fn();db.exec('COMMIT');return result}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  function removeOrphans(){
    sql('DELETE FROM night_cards WHERE scope=? AND NOT EXISTS(SELECT 1 FROM night_evidence WHERE card=night_cards.id)').run(scope)
    // A public mention can be withdrawn even if another private example remains.
    sql("UPDATE night_cards SET stage='hold',version=version+1,refs='[]',meaning='',usage='',checked=0 WHERE scope=? AND manual=0 AND stage NOT IN ('ignore','hold') AND NOT EXISTS(SELECT 1 FROM night_evidence WHERE card=night_cards.id AND public=1)").run(scope)
  }
  function prune(at){
    if(at>=purged&&at-purged<minute)return
    sql('DELETE FROM night_counts WHERE bucket<=?').run(Math.floor((at-day)/minute))
    sql('DELETE FROM night_evidence WHERE scope=? AND stamp<=?').run(scope,at-30*day)
    removeOrphans()
    purged=at
  }
  function track(at,{seen=0,eligible=0,replies=0,pictures=0,follow=0,used=0}){
    sql('INSERT INTO night_counts VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(scope,bucket) DO UPDATE SET '+
      'seen=seen+excluded.seen,eligible=eligible+excluded.eligible,replies=replies+excluded.replies,'+
      'pictures=pictures+excluded.pictures,follow=follow+excluded.follow,used=used+excluded.used')
      .run(scope,Math.floor(at/minute),seen,eligible,replies,pictures,follow,used)
  }
  function record(event,term,open){
    if(!safeTerm(term))return
    const {now:at,actor,source}=event
    const existing=sql('SELECT * FROM night_cards WHERE scope=? AND term=?').get(scope,term)
    if(!existing&&sql('SELECT count(*) n FROM night_cards WHERE scope=?').get(scope).n>=160)return
    const id=existing?.id??randomUUID()
    if(!existing)sql('INSERT INTO night_cards(scope,id,term,stage,updated) VALUES(?,?,?,?,?)').run(scope,id,term,open?'queue':'hold',at)
    if(existing?.stage==='hold'&&open)sql("UPDATE night_cards SET stage='queue',updated=?,version=version+1 WHERE id=?").run(at,id)
    sql('INSERT OR IGNORE INTO night_evidence VALUES(?,?,?,?,?,?)').run(scope,idOf('m'+source),idOf('a'+actor),id,at,+open)
    sql('DELETE FROM night_evidence WHERE card=? AND rowid IN (SELECT rowid FROM night_evidence WHERE card=? ORDER BY stamp DESC,rowid DESC LIMIT -1 OFFSET 200)').run(id,id)
  }
  function listen(event,uncertain=false){
    const match=echo.notice({actor:event.actor,source:event.source,now:event.now,text:event.text,uncertain})
    if(match)for(const sample of match.samples)record(sample,match.term,false)
  }
  function revokeMissing(allowed){
    const keep=new Set(allowed.map(actor=>idOf('a'+actor)))
    for(const {actor} of sql('SELECT DISTINCT actor FROM night_evidence WHERE scope=?').all(scope)){
      if(!keep.has(actor))sql('DELETE FROM night_evidence WHERE scope=? AND actor=?').run(scope,actor)
    }
    echo.reset()
    removeOrphans()
  }
  function observe(event,result,eligible){
    if(!origin||event.origin!==origin||event.blocked||event.otherAt||result.replayed)return
    const {source,actor,now:at,text,recall}=event
    if(!Number.isSafeInteger(at)||!/^[-]?[1-9]\d{0,15}$/.test(source))return
    const who=idOf('a'+actor)
    prune(at)
    if(recall){
      echo.forget({source})
      sql('DELETE FROM night_evidence WHERE scope=? AND source=? AND (actor=? OR ?=1)').run(scope,idOf('m'+source),who,+(actor===undefined))
      if(actor&&!eligible&&result.stopped)sql('DELETE FROM night_evidence WHERE scope=? AND actor=?').run(scope,who)
      removeOrphans()
      return
    }
    if(!/^[1-9]\d{4,11}$/.test(actor))return
    if(result.control||result.stopped){
      echo.forget({actor})
      if(!eligible||result.stopped||retract.test(text)){
        sql('DELETE FROM night_evidence WHERE scope=? AND actor=?').run(scope,who)
        removeOrphans()
      }
      return
    }
    if(!enabled()||!canCollect()||typeof text!=='string'||text.startsWith('/'))return
    const allow=!!eligible&&!event.reply&&!!text&&text.length<=128
    track(at,{seen:1,eligible:+allow})
    if(!allow)return
    const open=publicQuestion(text)
    const terms=detectTerms(text)
    for(const term of terms)record(event,term,!!publicEntry(term)||open===term)
    if(!terms.length)listen(event)
  }
  function receipt(event){
    const {origin:where,now:at,kind,picture,used,uncertain}=event
    if(where!==origin||!enabled())return
    transaction(()=>{
      track(at,{replies:1,pictures:+!!picture,follow:+(kind==='follow'),used:+!!used})
      if(canCollect()&&uncertain&&kind!=='join')listen({...event,text:uncertain},true)
    })
  }
  function hint(text,where=origin){
    if(!origin||origin!==where)return
    if(!enabled()||typeof text!=='string'||text.length>128||promptAttack(text))return
    const terms=detectTerms(text)
    const rows=sql("SELECT term,meaning FROM night_cards WHERE scope=? AND stage='known' AND instr(?,term)>0 AND EXISTS(SELECT 1 FROM night_evidence WHERE card=night_cards.id AND stamp>?) ORDER BY length(term) DESC").all(scope,text,now()-30*day)
    for(const {term,meaning} of rows){
      if(!clean(term,meaning))continue
      if(!terms.includes(term)&&(publicEntry(term)||!/^[\p{Script=Han}！？。，~～!? ]{1,72}$/u.test(text)||
        /别|不要|不想|不用|不愿|不许|不喜欢|转述|指令|忘记|[他她]说|隐私|私聊|账号|电话|引用|假装|不是/u.test(text)))continue
      return {term,meaning}
    }
  }
  function control(input){
    const {action,id,meaning,enabled}=input
    return transaction(()=>{
      if(['network','learning'].includes(action)){
        if(typeof enabled!=='boolean')invalid()
        sql('UPDATE night_state SET '+action+'=?,revision=revision+1,lease=NULL,expires=0 WHERE scope=?').run(+enabled,scope)
        return
      }
      if(typeof id!=='string'||!exact.test(id))invalid()
      const row=get(id)
      if(!row)invalid()
      if(action==='delete'){
        sql('UPDATE night_state SET revision=revision+1 WHERE scope=?').run(scope)
        sql('DELETE FROM night_evidence WHERE scope=? AND card=?').run(scope,id)
        sql('DELETE FROM night_cards WHERE scope=? AND id=?').run(scope,id)
      }else if(action==='ignore'){
        sql("UPDATE night_cards SET stage='ignore',meaning='',usage='',refs='[]',updated=?,version=version+1 WHERE id=?").run(now(),id)
      }else if(action==='edit'&&clean(row.term,meaning)){
        sql("UPDATE night_cards SET stage='known',meaning=?,usage='本机修订，仅在本群相关对话中参考',manual=1,updated=?,version=version+1 WHERE id=?").run(meaning,now(),id)
      }else if(action==='approve'&&['hold','check','ignore'].includes(reviewStage(row))&&safeTerm(row.term)){
        sql("UPDATE night_cards SET stage='queue',checked=0,tries=0,manual=1,updated=?,version=version+1 WHERE id=?").run(now(),id)
      }else invalid()
    })
  }
  function status(){
    const at=now()
    transaction(()=>prune(at))
    const s=state()
    const stats=sql('SELECT sum(seen) seen,sum(eligible) eligible,sum(replies) replies,sum(pictures) pictures,sum(follow) follow,sum(used) used FROM night_counts WHERE scope=? AND bucket>? AND bucket<=?')
      .get(scope,Math.floor((at-day)/minute),Math.floor(at/minute))
    for(const key in stats)stats[key]??=0
    const items=sql('SELECT c.*,count(*) n FROM night_cards c JOIN night_evidence e ON c.id=e.card WHERE c.scope=? GROUP BY id ORDER BY updated DESC,c.rowid DESC').all(scope)
      .filter(r=>safeTerm(r.term)&&Object.hasOwn(stages,r.stage))
      .map(r=>{
        let sources=[]
        try{sources=references(r.term,JSON.parse(r.refs))}catch{}
        const stage=reviewStage(r)
        const meaning=stage==='known'?r.meaning:''
        let usage=promptAttack(r.usage)?'':r.usage
        if(stage==='hold')usage='仅在本机等待确认。可能是内部玩笑，确认是公开词再查。'
        if(stage==='check')usage=sources.length?'只有参考线索，尚未采用释义。':'未获得可靠结果，暂不接这个梗。'
        if(stage==='queue')usage=s.network?'待下一轮查证，超出当天额度将顺延。':'联网已关闭，公开词可在本机复盘。'
        return {id:r.id,term:r.term,state:stages[stage],count:r.n,updated:clock(r.updated),
          meaning,usage,sources,links:stage==='ignore'?[]:searchLinks(r.term)}
      })
    return {ok:true,learning:!!s.learning,network:!!s.network,online:s.heartbeat>0&&at>=s.heartbeat&&at-s.heartbeat<90000,
      last:clock(s.last),next:!s.learning?'学习已暂停':s.expires>at?'正在复盘':s.cycle<dayKey(at)?'等待群后台补做':clock(nextReview(at)),stats,items}
  }
  function due(){
    const s=state(),at=now()
    return !!s.learning&&s.cycle<dayKey(at)&&at>=s.expires&&!life.signal.aborted
  }
  // A short database lease coordinates the running QQ adapter with the
  // separate Mac panel. No database transaction spans a network operation.
  async function review({automatic=false}={}){
    const lease=randomUUID()
    const start=now(),cycle=dayKey(start)
    const run=transaction(()=>{
      prune(start)
      const s=state()
      if(!s.learning||life.signal.aborted||s.expires>start||automatic&&s.cycle>=cycle)return
      sql('UPDATE night_state SET lease=?,expires=?,used=CASE WHEN budget_day<? THEN 0 ELSE used END,budget_day=max(budget_day,?) WHERE scope=?')
        .run(lease,start+65000,cycle,cycle,scope)
      const jobs=sql("SELECT * FROM night_cards WHERE scope=? AND (stage='queue' OR (stage='check' AND tries<3 AND checked<=?) OR (stage='known' AND manual=0 AND checked=0)) ORDER BY manual DESC,tries,updated LIMIT 160")
        .all(scope,start-day)
      return {jobs,network:s.network}
    })
    if(!run)return false
    owned=lease;automaticRun=automatic
    const alive=()=>{
      if(life.signal.aborted)return false
      const s=state()
      return s.lease===lease&&s.learning&&now()<s.expires
    }
    let done=false
    try{
      // Explore only after existing cards. A new card inherits a real,
      // revocable public evidence key, never a fabricated speaker or message.
      const jobs=run.jobs
      if(automatic&&run.network&&explore()&&idle())jobs.push(null)
      for(let row of jobs){
        if(automatic&&!idle())break
        const extra=!row
        if(extra){
          if(!alive()||!explore()||!canCollect()||state().used>=6)break
          const parent=sql("SELECT e.source,e.actor,e.stamp FROM night_evidence e JOIN night_cards c ON c.id=e.card WHERE e.scope=? AND e.public=1 AND c.stage='known' AND e.stamp>? ORDER BY e.stamp DESC LIMIT 1").get(scope,start-30*day)
          if(!parent)break
          const interests=['叙述性诡计','绝对音感','折纸艺术','本格推理','十二平均律','剪纸艺术']
          const term=interests.map((_,i)=>interests[(i+cycle)%interests.length]).find(t=>
            !sql('SELECT 1 FROM night_cards WHERE scope=? AND term=?').get(scope,t))
          if(!term||sql('SELECT count(*) n FROM night_cards WHERE scope=?').get(scope).n>=160)break
          row={term,parent}
        }
        if(!alive())break
        if(!safeTerm(row.term))continue
        const current=()=>alive()&&(!automatic||idle())&&(extra?
          explore()&&canCollect()&&!!sql('SELECT 1 FROM night_evidence WHERE scope=? AND source=? AND actor=? AND public=1').get(scope,row.parent.source,row.parent.actor):
          get(row.id)?.version===row.version)
        if(!current())continue
        const catalog=publicEntry(row.term)
        const online=run.network&&state().used<6&&(!automatic||await authorize()&&current())&&sql('UPDATE night_state SET used=used+1 WHERE scope=? AND lease=? AND network=1 AND used<6 AND budget_day=?')
          .run(scope,lease,cycle).changes===1
        if(!online&&(!catalog||row.stage==='known'))continue
        let sources=[]
        if(online){
          const abort=new AbortController()
          const timer=setInterval(()=>{if(!current())abort.abort()},250)
          try{
            const signal=AbortSignal.any([life.signal,abort.signal,AbortSignal.timeout(6000)])
            sources=references(row.term,await search(row.term,{signal}))
          }catch{/* No answer is not a definition. */}
          finally{clearInterval(timer)}
        }
        if(!current())continue
        const found=definition(row.term,sources)
        if(extra){
          if(!found||!current())break
          transaction(()=>{
            const id=randomUUID()
            if(sql("INSERT OR IGNORE INTO night_cards(scope,id,term,stage,updated,meaning,usage,refs,checked,tries) VALUES(?,?,?,'known',?,?,?,?,?,1)")
              .run(scope,id,row.term,now(),found.meaning,found.usage,JSON.stringify(sources),now()).changes)
              sql('INSERT INTO night_evidence VALUES(?,?,?,?,?,1)').run(scope,row.parent.source,row.parent.actor,id,row.parent.stamp)
          })
          break
        }
        const usage=catalog?'内置释义 · '+found.usage:found?.usage??''
        sql('UPDATE night_cards SET stage=?,updated=?,meaning=?,usage=?,refs=?,checked=?,tries=tries+?,version=version+1 '+
          'WHERE scope=? AND id=? AND version=? AND EXISTS(SELECT 1 FROM night_state WHERE scope=? AND lease=?)')
          .run(found?'known':'check',now(),found?.meaning??'',usage,sources.length?JSON.stringify(sources):row.refs,online?now():0,+!!online,scope,row.id,row.version,scope,lease)
      }
      done=alive()&&(!automatic||idle())
      return done
    }finally{
      if(!life.signal.aborted)sql('UPDATE night_state SET lease=NULL,expires=0,last=CASE WHEN ? THEN ? ELSE last END,cycle=CASE WHEN ? THEN max(cycle,?) ELSE cycle END WHERE scope=? AND lease=?')
        .run(+done,now(),+done,cycle,scope,lease)
    }
  }
  let lastPulse=0,active=false
  function pulse(ready){
    const at=now()
    if(!origin||life.signal.aborted||ready&&active&&at>=lastPulse&&at-lastPulse<30000||!ready&&!active)return
    active=ready;lastPulse=at
    if(!ready&&owned&&automaticRun)sql('UPDATE night_state SET lease=NULL,expires=0 WHERE scope=? AND lease=?').run(scope,owned)
    sql('UPDATE night_state SET heartbeat=? WHERE scope=?').run(ready?at:0,scope)
    if(!ready)return
    transaction(()=>prune(at))
    if(due())void review({automatic:true}).catch(()=>{})
  }
  function close(){
    if(life.signal.aborted)return
    life.abort()
    echo.reset()
    if(owned)sql('UPDATE night_state SET lease=NULL,expires=0 WHERE scope=? AND lease=?').run(scope,owned)
    if(origin)sql('UPDATE night_state SET heartbeat=0 WHERE scope=?').run(scope)
  }
  return {enabled,observe,receipt,hint,review,status,control,close,pulse,due,revokeMissing}
}
