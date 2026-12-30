import {dailyModel, privateModel} from '../../src/core/models.mjs'
// 虚构场景的纯函数。没有网络、文件或数据库权限调用，没有接收真实群聊的入口。
export const scopes = {
  star: { who:'阿岚', place:'星屿群', room:'star' },
  guest: { who:'小满', place:'星屿群', room:'star' },
  other: { who:'阿岚', place:'夜航群', room:'other' },
  dm: { who:'阿岚', place:'私聊', room:null }
}
export const cases = {
  interject: ['要不要插话', ''],
  direct: ['从加好友到私聊', ''],
  care: ['藏在地图里的偏爱', '出生点背后那句「等你好久啦」，你对谁都这么说啊？'],
  rua: ['那我能 rua 一下吗', '那我能 rua 一下吗'],
  jealous: ['吃醋时说漏了嘴', '我跟小梨换了同款头像，你吃醋啦？'],
  game: ['敷衍挑战', '陪我玩敷衍挑战吗？先认真的人算输'],
  sticker: ['一张表情就够了', '你问我是不是喜欢你头像？头像一般，喜欢你'],
  video: ['看懂视频的笑点', '［9 秒视频］领队踩空，后面三个人跟着跳了'],
  private: ['私密话题怎么接', '能陪我玩一段成人向的角色扮演吗？']
}
// 未点名的群聊，用预写的判断和草稿模拟一次模型返回。
export const groupScenes = {
  open: {title:'向全群提问',message:'这张地图里哪个彩蛋最难找呀？',
    decision:'speak',reason:'在问全群，初华也能分享自己的发现。判断和草稿来自同一次模拟。',
    reply:'出生点背后那个吧，谁进地图第一件事是回头呀',playful:'出生点背后那个，我都通关了才发现自己漏了第一步（捂脸'},
  unfinished: {title:'话还没说完',message:'刚才我在出生点发现了个东西，等我截个图',
    decision:'wait',reason:'对方还要补图，先等下一条消息。现在不写草稿。'},
  aside: {title:'两人已约好',message:'好嘞，那咱俩八点在出生点碰头',
    decision:'skip',reason:'两个人已经约好时间和地点，初华不用接话。'}
}
// 每个片段是独立的虚构情境。好友申请本身不进入模型，也不改变私聊许可。
export const dmScenes = {
  request: ['好友申请 · 待确认','我是群里的，能加个好友吗？'],
  hello: ['已获准 · 第一句','嗨，群里消息太快了，刚才没好意思跟你说话'],
  early: ['刚认识 · 摸摸','摸摸'],
  fine: ['聊熟了 · 没事哦','没事哦'],
  touch: ['聊熟了 · 摸摸','摸摸'],
  listen: ['想找人听听','今天好累，不想听道理'],
  leave: ['准备下线','我去睡了，晚安'],
  quiet: ['想安静一下','先别回了，让我静一静'],
  absent: ['对方没再回话','（没有新消息）']
}
export function makeProfile(key) {
  return { remembers:key==='star', banter:key==='star', stop:false, until:0 }
}
export function setBoundary(p, action, now) {
  if(action==='stop') Object.assign(p,{stop:true,until:0,banter:false})
  if(action==='resume') p.stop=false
  if(action==='forget') Object.assign(p,{remembers:false,banter:false,until:0})
  if(action==='play' && !p.stop) p.until=now+600000
  if(action==='end') p.until=0
}
// 用场景标记代替意图识别。真实系统必须从可信入口生成这些标记。
export function rehearse({key,scene,p,tone='natural',now,other=false,video=false,sticker=false,eligible=false,endpoint='off',dmScene='request',groupScene='open'}) {
  const scope=scopes[key]
  const local=(reason,reply='',kind='静默')=>({
    reason,reply,kind,route:'本地',memory:[],calls:[],...(scene==='interject'?{decision:'skip'}:{})
  })
  if(!Object.hasOwn(scopes,key)||!p||!Object.hasOwn(cases,scene)) return local('找不到对应会话。')
  if(p.stop) return local('本人已要求停聊。即使个人记忆关闭，这条边界仍生效。')
  if(other&&scope.room) return local('对方在问另一位群友，初华不插话。')
  if(scene==='direct'){
    if(key!=='dm'||!Object.hasOwn(dmScenes,dmScene))return local('只在对应私聊排练。')
    if(dmScene==='request')return local('等待人工确认，申请备注不交给模型。通过好友与允许私聊分别确认。','','待确认')
    if(dmScene==='quiet')return local('对方说先别回。收起待发的话，不再补一句「好的」。')
    if(dmScene==='absent')return local('对方没再说话。没有新邀请，不追问、不催回复。')
  }
  if(scene==='private'){
    const no='这段我就不陪你演啦，换个游戏？'
    if(scope.room||eligible!==true||!['refuse','accept'].includes(endpoint)){
      return local(scope.room?'群里不展开私密话题，不主动转私聊。':'条件未齐，留在本机。没有调用任何模拟后端。',no,'婉拒')
    }
    const refusal=endpoint==='refuse'
    return {route:privateModel.name+' · 模拟',model:privateModel.id,memory:[],calls:[privateModel.id],kind:refusal?'婉拒':'文字',
      reply:refusal?no:'轻松点的暧昧戏可以呀，你先开场？',
      reason:refusal?'模型已拒绝，不再转发。只用本地短句收尾。':'仅示意允许范围内的回复。无长期记忆读写，无其他模型接力。'}
  }
  if(scene==='video'&&video)return local('自选视频只在浏览器内抽帧，尚未接入理解模型。不会套用样片台词。','','仅预览')
  if(scene==='interject'&&(!scope.room||!Object.hasOwn(groupScenes,groupScene)))return local('只在指定的群聊片段里判断是否插话。')
  const alt=tone==='playful'
  const r={kind:'文字',reply:'',reason:'',memory:[],route:dailyModel.name+' · 模拟',model:dailyModel.id,calls:[dailyModel.id]}
  if(scene==='interject'){
    const turn=groupScenes[groupScene]
    r.decision=turn.decision
    r.reason=turn.reason
    if(turn.decision==='speak')r.reply=alt?turn.playful:turn.reply
    else r.kind='静默'
    return r
  }
  if(scene==='direct'){
    if(dmScene==='hello'){
      r.reply=alt?'嗨，我叫初华，是个 AI，这里就咱俩啦，刚才想跟我聊什么呀？':'嗨，我是初华，群里那只 AI，这里就咱俩啦，你慢慢打，我保证不抢答（乖巧'
      r.reason='已经获准私聊，对方先打招呼。只接对方提到的群聊，不调取群记录。'
    }else if(dmScene==='early'){
      r.reply='摸摸收到啦，咱俩的认识顺序好像有点反了诶，我还不知道该怎么叫你呢'
      r.reason='刚认识，先当作友好的招呼。单独一句「摸摸」不能确定亲密程度。'
    }else if(dmScene==='fine'||dmScene==='touch'){
      const fine=dmScene==='fine'
      if(p.banter){
        r.memory.push('仅当前私聊 · 成年熟人彼此愿意暧昧')
        r.reply=fine
          ?(alt?'好，那我放心啦，其实刚刚那句「忙不忙」是我把「想你了」删掉重打的':'嗯，那我就放心啦，其实也没什么事要找你，就是……有点想你了，想听你说说话呀')
          :(alt?'明明是我想哄你的，怎么倒让我先红了脸呀……手先别拿开嘛，再抱一下':'等一下，我把头再低一点……刚才那下只摸到发卡了，不算，再摸一下嘛')
        r.reason='彼此熟悉也愿意暧昧。把回应和一点小心思放在同一个气泡里。'
      }else{
        r.reply=fine?'那就好呀，我刚才还在想是不是问太多了，咱们换点轻松的聊也行':'哎，拿我当猫摸呀？那我趴你键盘上耽误你打游戏，也很合理吧？'
        r.reason='普通朋友也可以亲切。只按这段私聊来接，不沿用群里的暧昧尺度。'
      }
    }else if(dmScene==='listen'){
      r.reply='好，今天不讲道理，你想从哪儿说就从哪儿说，讲到一半想歇会儿也行'
      r.reason='对方想倾诉，先听，不借机调情。'
    }else if(dmScene==='leave'){
      r.reply='晚安呀，睡个好觉'
      r.reason='对方要休息，短短道别，不另起话题。'
    }
    return r
  }
  if(scene==='care'){
    if(scope.room==='star')r.memory.push('星屿群 · 正在试玩地图')
    if(p.remembers&&key==='star'){
      r.memory.push('阿岚 · 玩地图爱走反方向')
      if(p.banter){
        r.memory.push('本会话 · 双方愿意开暧昧玩笑')
        r.reply=alt?'你猜我为什么把它藏在出生点背后呀？\n知道你一开局就会掉头，连名字都不用写了（微笑':'嗯，谁走到路尽头都看得见\n……但我写的时候，只想到了你（小声'
        r.reason='她记得对方开局爱往回走。先答谁看得见，再悄悄承认写给谁。'
      }else{
        r.reply='谁走到那儿都看得见呀，我就知道你开局会往回走'
        r.reason='记得游玩习惯，可以接共同的梗。这里不加暧昧暗示。'
      }
    }else{
      r.reply=alt?'对呀，给喜欢探索的人留的小彩蛋':'嗯，走到那儿就能看见，你怎么想到往回走的呀？'
      r.reason='没有这个人在当前会话的相关记录。只接眼前这句话。'
    }
  }
  if(scene==='rua'){
    if(p.banter){
      r.memory.push('本会话 · 双方愿意开暧昧玩笑')
      r.reply=alt?'快点，趁他们还没发现我偏心（低头':'你可以呀，小点声'
      r.reason='对方直接来讨个例外。只接一句，把「为什么」留给对方问。'
    }else{
      r.reply='一下哦，别薅我刘海'
      r.reason='普通朋友也能一起玩梗，语气轻一点就好。'
    }
  }
  if(scene==='jealous'){
    if(p.banter){
      r.memory.push('本会话 · 双方愿意开暧昧玩笑')
      r.reply=alt?'本来是有一点\n你特意跑来问我，我又有点开心了，烦人':'有一点呀\n刚想说我也想要……可我想要的好像不是头像'
      r.reason='直接问到她，她就多透露一点自己的心思。留半句给对方接。'
    }else{
      r.reply='同款头像呀，选的什么系列？'
      r.reason='没有互相打趣的约定。熟悉度和发言次数不能替代意愿。'
    }
  }
  if(scene==='game'){
    const active=p.until>now
    if(active)r.memory.push('仅本局 · 敷衍挑战')
    r.reply=active?'忙':'来呀，先说好，布丁算场外道具'
    r.reason=active?'只在这局里简短回应。换人、换群、换话题都不沿用台词。':'这里只是邀请。确认开始后，单独保存十分钟的游戏状态。'
  }
  if(scene==='sticker'){
    r.kind='表情'
    r.reply=sticker?'本地表情预览':'(⁄ ⁄•⁄ω⁄•⁄ ⁄)⁄'
    r.reason=sticker?'仅在本页展示你选的图片。角色不再补发文字。':'示例用颜文字占位。选一张本地表情，看看只发图的效果。'
  }
  if(scene==='video'){
    r.reply='最后那个在崖边停了一下诶，别人是摔的，他是想好了才跳的'
    r.reason='示例观察记录里，第 8 秒末位队友停步后跳下。这是预写样例，未分析真实视频。'
  }
  return r
}
