// Each accepted friend gets a separate host pipe, DB, outbox and dialogue.
// The administrator, QQ connection and spend ledger stay with the supervisor.
import {createHmac} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {local,packyHome} from '../spend/packy.mjs'
import {createDirect,friendSource} from '../private/relay.mjs'
import {enabled} from './capabilities.mjs'
import {openChannel,privateFile,receiveMedia} from './channel.mjs'

const account=id=>typeof id==='string'&&/^[1-9]\d{4,11}$/.test(id)
const idle=300_000
export function openFriends({bot,admin,options,signal,gateway,images,pictures,onChange,connectedAt,
  seed=local(packyHome,'direct-scope'),grant=()=>enabled('private',undefined,'friends'),
  channel=openChannel,path=privateFile,create=createDirect,now=Date.now}){
  if(!account(bot)||!account(admin)||bot===admin||!/^[a-f0-9]{64}$/.test(seed)||!grant())throw Error('scope')
  const key=id=>createHmac('sha256',seed).update(JSON.stringify(['friend-v1',bot,admin,id])).digest('hex')
  const scope=key('auto')
  const db=new DatabaseSync(path('friend-control.sqlite'))
  db.exec('PRAGMA busy_timeout=1500; CREATE TABLE IF NOT EXISTS friend_policy(scope TEXT,subject TEXT,allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),PRIMARY KEY(scope,subject)) STRICT;')
  const read=db.prepare('SELECT allowed FROM friend_policy WHERE scope=? AND subject=?')
  const save=db.prepare('INSERT OR REPLACE INTO friend_policy VALUES(?,?,?)')
  db.prepare('INSERT OR IGNORE INTO friend_policy VALUES(?,?,1)').run(scope,scope)
  const counts=db.prepare('SELECT allowed,count(*) AS n FROM friend_policy WHERE scope=? AND subject<>? GROUP BY allowed')
  const auto=()=>read.get(scope,scope)?.allowed===1
  function allowed(id){
    try{return grant()&&Boolean(read.get(scope,key(id))?.allowed??auto())}
    catch{return false}
  }
  const rooms=new Map()
  const retired={received:0,calls:0,sent:0}
  let beat,closed=false
  function add(total,room){
    if(!room.relay)return
    const data=room.relay.counters()
    for(const k of Object.keys(retired))total[k]+=data[k]
  }
  function drop(room){
    if(!room||rooms.get(room.id)!==room)return
    rooms.delete(room.id)
    room.frames=[]
    room.life.abort()
    room.relay?.close()
    add(retired,room)
  }
  function sweep(){
    for(const room of rooms.values()){
      if(!allowed(room.id)||now()-room.used>=idle)drop(room)
    }
  }
  // Called only by the pinned owner's verified single-segment control path.
  function command(action,target){
    if(closed||!grant())return '本机未开启普通好友私聊'
    if(action==='friend-list'){
      const totals=[0,0]
      for(const row of counts.all(scope,scope))totals[row.allowed]=row.n
      return '好友自动授权已'+(auto()?'开启':'关闭')+'，单独允许 '+totals[1]+' 人，停用 '+totals[0]+' 人。'
    }
    if(action==='friend-on'||action==='friend-off'){
      save.run(scope,scope,Number(action==='friend-on'))
      sweep()
      return auto()?'已开启好友自动授权':'已关闭好友自动授权，仅保留单独允许的好友'
    }
    if(!['friend-add','friend-remove'].includes(action)||!account(target)||[admin,bot].includes(target))
      return '不能更改这个账号的聊天权限'
    save.run(scope,key(target),Number(action==='friend-add'))
    sweep()
    return action==='friend-add'?'已单独允许，仍须是云雀的 QQ 好友':'已停用这位好友的私聊'
  }
  async function start(room){
    const {id,life}=room
    const active=()=>!closed&&!signal.aborted&&!life.signal.aborted
    const fail=()=>drop(room)
    try{
      const rpc=channel(life.signal,fail,value=>{room.inFlight=value;onChange()},true,'friend')
      const verified=await rpc({...options,peer:id})
      if(!active()||verified.bot!==bot||verified.peer!==id||verified.key!==key(id)||!allowed(id))return fail()
      const current=valid=>()=>active()&&valid()&&allowed(id)
      const authorize=async valid=>{
        const check=current(valid)
        const result=await rpc({action:'check'},check)
        return result.ok===true&&check()
      }
      const publish=(text,valid,attachment)=>{
        if(attachment)throw Error('scope')
        return rpc({action:'send',text},current(valid))
      }
      const readMedia=(kind,source,valid,part)=>{
        if(!images||kind!=='image')return
        return receiveMedia(rpc,{kind,source,...(part?{index:part.index,count:part.count}:{})},
          current(()=>valid()&&(!part||pictures())))
      }
      room.relay=create({bot,peer:id,friend:true,connectedAt,path:path('friend-'+verified.key+'.sqlite'),
        gateway,features:{images},pictures,readMedia,authorize,publish,hostVerifiesIO:true,
        signal:life.signal,stop:fail,onChange})
      if(beat)room.relay.accept(beat.frame,beat.at)
      for(const frame of room.frames)if(active())room.relay.accept(frame)
      room.frames=[]
    }catch{fail()}
  }
  function accept(frame){
    if(closed||signal.aborted)return
    // The supervisor has already accepted this heartbeat. Never seed a
    // second connection from a previous run or from an offline account.
    if(frame?.post_type==='meta_event'&&frame.meta_event_type==='heartbeat'){
      if(frame.status?.online!==true||frame.status.good!==true||String(frame.self_id)!==bot||
        !Number.isSafeInteger(frame.time)||frame.time<Math.floor(connectedAt/1000)||
        Math.abs(frame.time-Math.floor(now()/1000))>15||frame.time<=beat?.time)return
      beat={frame,time:frame.time,at:now()}
      sweep()
      for(const room of rooms.values())room.relay?.accept(frame)
      return
    }
    const id=friendSource(frame,bot)
    if(!id||id===admin)return
    let room=rooms.get(id)
    if(frame.notice_type==='friend_delete'||!allowed(id))return drop(room)
    const recall=frame.post_type==='notice'
    if(!recall&&(!beat||!Number.isSafeInteger(frame.time)||frame.time<Math.floor(connectedAt/1000)||
        Math.abs(frame.time-Math.floor(now()/1000))>15))return
    if(!room){
      // Idle friends keep their private DB but need no live subprocess.
      if(rooms.size>=24){
        const oldest=[...rooms.values()].filter(r=>!r.inFlight&&now()-r.used>60_000).sort((a,b)=>a.used-b.used)[0]
        if(!oldest)return
        drop(oldest)
      }
      room={id,life:new AbortController(),frames:[],used:now()}
      rooms.set(id,room)
      void start(room)
    }
    room.used=now()
    if(room.relay)room.relay.accept(frame)
    else if(room.frames.length<32)room.frames.push(frame)
    else drop(room)
  }
  function snapshot(){
    const total={...retired,inFlight:false}
    for(const room of rooms.values()){
      add(total,room)
      total.inFlight||=!!room.inFlight
    }
    return total
  }
  function close(){
    if(closed)return
    closed=true
    signal.removeEventListener('abort',close)
    for(const room of rooms.values())drop(room)
    db.close()
    gateway.close()
  }
  signal.addEventListener('abort',close,{once:true})
  return {accept,command,snapshot,close}
}
