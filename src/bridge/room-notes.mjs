// Owner-prepared, room-local background. No imported transcript, nickname,
// utterance ID or relationship state. No writes to the live memory profiles.
import {createHmac,randomBytes} from 'node:crypto'
import {openManualStyle} from './manual-style.mjs'
const day=86_400_000
const id=n=>typeof n==='string'&&/^[1-9]\d{4,11}$/.test(n)
const styles=new Set(['short','quote','reason','image'])
const topics=new Map([
  ['ai',/(?:\bai\b|大模型|机器人|deepseek|gpt|claude|grok|豆包|gemini|人工智能)/iu],
  ['code',/代码|编程|程序|开源|调试|报错|部署|服务器|脚本|插件|\bapi\b|接入/iu],
  ['devices',/电脑|笔记本|显卡|主板|处理器|内存|cpu|gpu|手机|硬盘|安卓|华为|高通|小米/iu],
  ['video',/视频|B站|剪辑|哔哩|投稿|弹幕/iu],
  ['game',/游戏|联机|开黑|打游|原神|明日方舟|绝区零|三角洲|鸣潮|星铁|王者荣耀|米哈游|崩铁|舟游|音游/u],
  ['art',/画画|绘画|约稿|画师|画图|立绘|同人|美术/u]
])
function schema(db){
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS room_orientation(
      singleton INTEGER PRIMARY KEY CHECK(singleton=1),salt BLOB NOT NULL,
      scope TEXT NOT NULL, expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS room_suggestions(
      member TEXT PRIMARY KEY, style TEXT, first TEXT, second TEXT
    ) STRICT;`)
}
const fingerprint=(salt,bot,group,actor='')=>createHmac('sha256',salt).update([bot,group,actor].join('/')).digest('hex')

// This is only used by the local preparation tool, never by a QQ command.
export function seedRoomNotes(db,{bot,group,rows,now=Date.now()}){
  if(!id(bot)||!id(group)||bot===group||!Number.isSafeInteger(now)||!Array.isArray(rows)||rows.length>2000)
    throw Error('room preparation')
  schema(db)
  db.exec('BEGIN IMMEDIATE')
  try{
    const salt=randomBytes(32)
    db.prepare('INSERT INTO room_orientation VALUES(1,?,?,?)')
      .run(salt,fingerprint(salt,bot,group),now+30*day)
    const add=db.prepare('INSERT INTO room_suggestions VALUES(?,?,?,?)')
    for(const row of rows){
      if(!id(row?.actor)||row.actor===bot||Object.keys(row).sort().join(',')!=='actor,style,topics'||
         !(row.style===null||styles.has(row.style))||!Array.isArray(row.topics)||row.topics.length>2||
         !row.topics.every(k=>topics.has(k))||new Set(row.topics).size!==row.topics.length||
         (!row.style&&!row.topics.length))throw Error('invalid room suggestion')
      add.run(fingerprint(salt,bot,group,row.actor),row.style,row.topics[0]??null,row.topics[1]??null)
    }
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
export function openRoomNotes(db,{bot,group,started,now=Date.now,readActivity}){
  if(!id(bot)||!id(group)||!Number.isSafeInteger(started)||started<=0)throw Error('scope')
  schema(db)
  const info=db.prepare('SELECT * FROM room_orientation WHERE singleton=1').get()
  if(!info||info.scope!==fingerprint(info.salt,bot,group))return
  const manual=openManualStyle(db,{salt:info.salt,now,readActivity})
  const key=actor=>fingerprint(info.salt,bot,group,actor)
  const find=db.prepare('SELECT style,first,second FROM room_suggestions WHERE member=?')
  const erase=db.prepare('DELETE FROM room_suggestions WHERE member=?')
  const expire=db.prepare('DELETE FROM room_suggestions')
  let expired=false
  const fresh=()=>{
    if(!expired&&now()>=info.expires){expire.run();expired=true}
    return !expired&&now()>=info.expires-30*day
  }
  fresh()
  return {
    manual,
    automatic(text){
      // A recurrent room welcome isn't an invitation to talk to another bot.
      return typeof text==='string'&&/^欢迎进入.{1,30}[,、!~\s]*请阅读公告[噢哦哟!~。\s]*$/u.test(text.normalize('NFKC').trim())
    },
    update(event,result){
      if(event?.origin==='G:'+group&&event.recall)manual?.recall(event.source)
      if(!event||event.origin!=='G:'+group||!id(event.actor)||event.recall||event.blocked||
         event.otherAt||!fresh()||typeof event.text!=='string')return
      const t=event.text
      if(result.stopped||/^\/memory (?:off|forget|pause|stop|clear\b|preference\b|banter off)/u.test(t)||
         /别猜我|别记我|我.{0,6}(?:不再|不太|不喜欢|不爱|不玩|讨厌|没兴趣|不想聊)|不要再提/u.test(t))
        erase.run(key(event.actor))
    },
    hints(actor,text,m,kind,manualQuote=false){
      const elapsed=now()-started
      if(!id(actor)||actor===bot||typeof text!=='string'||elapsed<0||!['direct','follow','join'].includes(kind))return
      const hint={newcomer:elapsed<3*day}
      if(manual&&manualQuote===true&&kind==='direct')hint.unseenQuote=true
      if(manual&&kind!=='join'&&!m?.control&&!m?.stopped&&m?.context?.banter!=='off'&&m?.context?.impression!=='cautious'){
        const cadence=manual.cadence()
        if(cadence)hint.cadence=cadence
      }
      if(/示例甲|示例乙/u.test(text))hint.otherName=true
      if(/(?:本群|群里|这个群|这群|大家).{0,10}(?:聊|喜欢|话题|干嘛|干什么|做什么)|群风|群氛围/u.test(text))
        hint.aboutRoom=true
      if(!fresh()||kind==='join'||m?.control||m?.stopped||m?.context?.banter==='off'||
         m?.context?.impression==='cautious'||!Array.isArray(m?.context?.interests)||m.current?.()!==true)return hint
      const row=find.get(key(actor))
      if(!row)return hint
      if(!m.context.preference&&styles.has(row.style))hint.style=row.style
      if([row.first,row.second].some(k=>topics.get(k)?.test(text)))hint.onTopic=true
      return hint
    }
  }
}
