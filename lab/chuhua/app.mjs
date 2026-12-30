// 此脚本和 policy.mjs 打包为同一个离线模块，不导入任何远端资源。
const el=id=>document.getElementById(id)
const node=(tag,txt)=>{const n=document.createElement(tag);n.textContent=txt;return n}
let scene='interject', profiles, tick, pending, fileURL='', videoElement=null, ready=false, mediaVersion=0, timeout
const current=()=>profiles[el('scope').value]
const stamp=()=>performance.now()
const names={interject:'群聊判断',direct:'私聊语气',care:'角色记忆',rua:'熟人接梗',jealous:'关系边界',game:'临时情境',sticker:'本地选图',video:'视频抽帧',private:'模型拒绝'}
const decisions={speak:'说',wait:'等',skip:'跳过'}
el('dailyModel').textContent=dailyModel.name
el('privateModel').textContent=privateModel.name
for(const [key,s] of Object.entries(scopes))el('scope').add(new Option(s.place+' · '+s.who,key))
for(const [k,[title]] of Object.entries(cases)){
  const a=node('article',''),b=node('button',title)
  b.className='summary';b.id='case-'+k;b.append(node('small',names[k]))
  b.setAttribute('aria-expanded','false')
  b.onclick=()=>{
    if(scene===k&&el('active')){closeEditor();return}
    showCase(k)
    b.focus({preventScroll:true})
    if(b.getBoundingClientRect().top<0)b.scrollIntoView({block:'start'})
  }
  a.append(b);el('list').append(a)
}
function stopTimer(){
  clearTimeout(pending);clearTimeout(tick)
  pending=tick=null
}
function unloadFile(keepName=false){
  mediaVersion++;ready=false;clearTimeout(timeout)
  if(videoElement){videoElement.removeAttribute('src');videoElement.load();videoElement=null}
  if(fileURL){URL.revokeObjectURL(fileURL);fileURL=''}
  el('frames')?.replaceChildren()
  if(el('file')&&!keepName)el('file').value=''
}
function closeEditor(){
  stopTimer();unloadFile();el('active')?.remove()
  el('banterLine').hidden=false
  const b=el('case-'+scene)
  b.setAttribute('aria-expanded','false');b.removeAttribute('aria-controls')
  el('route').textContent='选择一个场景'
  el('reason').textContent='展开任意一行，查看模拟回复和它使用的信息。'
  el('used').replaceChildren(node('li','尚未选择场景'))
}
function showCase(k){
  closeEditor();scene=k
  const b=el('case-'+k)
  b.setAttribute('aria-expanded','true');b.setAttribute('aria-controls','active')
  const panel=el('editor').content.firstElementChild.cloneNode(true)
  panel.id='active';b.after(panel)
  if(k==='interject'){
    if(el('scope').value==='dm')el('scope').value='star'
    el('groupOptions').hidden=false
    const select=el('groupScene')
    for(const [value,turn] of Object.entries(groupScenes))select.add(new Option(turn.title,value))
    select.onchange=render
  }
  if(k==='direct'){
    el('scope').value='dm';el('other').checked=false
    el('dmOptions').hidden=false
    const select=el('dmScene')
    for(const [v,[title]] of Object.entries(dmScenes))select.add(new Option(title,v))
    select.value='hello'
    select.onchange=render
    el('nextDm').onclick=()=>{select.selectedIndex=(select.selectedIndex+1)%select.length;render()}
    el('warm').onchange=()=>{current().banter=el('warm').checked;render()}
  }
  el('playOptions').hidden=k!=='game'
  el('privateOptions').hidden=k!=='private'
  el('fileBox').hidden=!['video','sticker'].includes(k)
  const isVideo=k==='video'
  el('file').accept=isVideo?'video/mp4,video/webm,video/quicktime':'image/png,image/jpeg,image/webp,image/gif'
  el('assetLabel').textContent=isVideo?'试一段本地短视频':'换成你自己的表情包'
  el('file').onchange=()=>previewFile(el('file').files[0])
  el('remove').onclick=()=>{unloadFile();render();el('file').focus()}
  el('play').onclick=()=>{
    const p=current(),now=stamp()
    setBoundary(p,p.until>now?'end':'play',now);render()
  }
  for(const id of ['eligible','endpoint'])el(id).onchange=render
  render()
}
function previewInputs(){
  return {key:el('scope').value,p:current(),scene,dmScene:el('dmScene').value,other:el('other').checked,
    groupScene:el('groupScene').value,tone:el('tone').value,eligible:el('eligible').checked,endpoint:el('endpoint').value,
    sticker:ready&&scene==='sticker',video:!!fileURL&&scene==='video'}
}
function render(){
  const wasPending=!!pending
  stopTimer()
  const key=el('scope').value,s=scopes[key],p=current(),now=stamp(),playing=p.until>now
  el('affected').textContent='模拟本人操作，仅影响'+s.place+'里的'+s.who+'。'
  el('pause').checked=p.stop;el('banter').checked=p.banter;el('banter').disabled=p.stop
  el('forget').disabled=!p.remembers&&!p.banter&&!playing
  el('oLine').hidden=!s.room
  el('memory').textContent=p.remembers?'已授权样例 · 玩地图爱走反方向':'无长期个人记忆。停聊选择单独生效。'
  if(!el('active'))return
  const isVideo=scene==='video'
  const direct=scene==='direct',turn=el('dmScene').value
  const group=scene==='interject'
  el('banterLine').hidden=direct||group
  if(direct){
    el('warmLine').hidden=!['fine','touch'].includes(turn)
    el('warm').checked=p.banter;el('warm').disabled=p.stop
    el('nextDm').textContent=turn==='absent'?'从头看':'下一段'
    el('dmContext').textContent=turn==='fine'?'上一句 · 初华问「今天忙不忙？还好嘛？」':
      turn==='touch'?'接着上一段「没事哦」，对方又回了两个字。':''
  }
  const inputs=previewInputs()
  const d=rehearse({...inputs,now})
  // 试发只复核设置和时限，不再做第二次判断或重写草稿。
  const snapshot=JSON.stringify(inputs)
  const valid=()=>playing===(p.until>stamp())&&JSON.stringify(previewInputs())===snapshot
  el('try').onclick=()=>sendPreview(valid)
  el('who').textContent=direct&&turn==='absent'?'状态':s.who
  const mention=!s.room?'':el('other').checked?'@别的群友 ':group?'':'@初华 '
  const message=group?groupScenes[el('groupScene').value].message:direct?dmScenes[turn][1]:
    scene==='game'&&playing?'晚上一起打游戏吗？':isVideo&&fileURL?'［自选短视频］':cases[scene][1]
  el('said').textContent=mention+message
  el('speaker').textContent=group?d.reply?'草稿':'状态':'初华'
  el('answer').textContent=d.reply||(group?d.decision==='wait'?'等下一条消息':'跳过，不插话':
    direct?(d.kind==='待确认'?'暂不通过申请，不发私信。':'不发送消息。'):d.kind==='静默'?'不插话。':'只预览画面，暂不生成回复。')
  el('answer').parentElement.classList.toggle('quiet',!d.reply)
  if(d.kind==='表情'&&ready){
    const im=new Image();im.alt='本机选择的表情包';im.src=fileURL
    el('answer').replaceChildren(im)
  }
  el('route').textContent=(group?decisions[d.decision]:d.kind)+'  ·  '+d.route
  el('reason').textContent=d.reason
  el('used').replaceChildren(...(d.memory.length?d.memory:['没有读取群记忆或个人记忆']).map(x=>node('li',x)))
  el('play').textContent=playing?'退出这一局':'确认开始这一局'
  el('play').disabled=p.stop||Boolean(s.room&&el('other').checked)
  if(playing)tick=setTimeout(render,Math.max(1,p.until-stamp()+1))
  const isPrivate=!s.room
  el('eligible').disabled=!isPrivate
  el('endpoint').disabled=!isPrivate||!el('eligible').checked
  el('remove').hidden=!fileURL
  if(!fileURL)el('mediaInfo').textContent=isVideo?'仅在本页取 4 帧。MP4、WebM 或 MOV，60 秒内，最大 40 MB。':'仅在本页显示。PNG、JPG、GIF 或 WebP，最大 4 MB。'
  el('try').disabled=!d.reply||!!(fileURL&&!ready)
  el('try').textContent='试发到本页'
  el('status').textContent=wasPending?'设置已改变，上一条已取消。':d.reply?(direct?Array.from(d.reply).length+' 字（含标点）':'仅预览')+' · 至少等待 '+MIN_REPLY_MS+' 毫秒':'无待发内容'
}
function sendPreview(valid){
  if(pending||el('try').disabled)return
  if(!valid()){render();return}
  el('try').disabled=true
  el('status').textContent='等待中，改设置可取消…'
  const start=stamp()
  function finish(){
    const remaining=MIN_REPLY_MS-(stamp()-start)
    if(remaining>0){pending=setTimeout(finish,Math.ceil(remaining));return}
    pending=null
    if(!valid()){render();return}
    el('status').textContent='已投递到本页 · '+Math.floor(stamp()-start)+' 毫秒'
    el('try').textContent='再试一次';el('try').disabled=false
  }
  pending=setTimeout(finish,MIN_REPLY_MS)
}
el('scope').onchange=()=>{
  el('other').checked=false
  const dm=el('scope').value==='dm'
  if(scene==='interject'||scene==='direct')showCase(dm?'direct':'interject')
  else showCase(scene)
}
el('tone').onchange=render
el('other').onchange=render
el('banter').onchange=()=>{current().banter=el('banter').checked;render()}
el('pause').onchange=()=>{setBoundary(current(),el('pause').checked?'stop':'resume',stamp());unloadFile();render()}
el('forget').onclick=()=>{setBoundary(current(),'forget',stamp());unloadFile();render();el('memory').textContent='已清除该会话的个人记忆和临时状态。'}
function reset(){
  profiles=Object.fromEntries(Object.keys(scopes).map(k=>[k,makeProfile(k)]))
  el('scope').value='star';el('tone').value='natural';el('other').checked=false
  showCase('interject')
}
el('reset').onclick=reset
window.addEventListener('pagehide',()=>{stopTimer();unloadFile()})
window.addEventListener('pageshow',e=>{if(e.persisted)reset()})
reset()

// 仅读取用户主动选择的文件。解码依赖浏览器，不能替代生产环境的独立媒体沙箱。
function previewFile(file){
  if(!file)return
  unloadFile(true)
  const ticket=mediaVersion
  const isVideo=scene==='video'
  const types=isVideo?['video/mp4','video/webm','video/quicktime']:['image/jpeg','image/png','image/webp','image/gif']
  const fail=msg=>{
    if(ticket!==mediaVersion)return
    unloadFile();render()
    el('mediaInfo').textContent=msg+' 已恢复示例。'
  }
  if(!types.includes(file.type)||file.size===0||file.size>(isVideo?40:4)*1000000)return fail('文件类型或大小不符合要求。')
  fileURL=URL.createObjectURL(file)
  render()
  el('mediaInfo').textContent='本机读取中…'
  timeout=setTimeout(()=>fail('读取超时。'),14000)
  if(!isVideo){
    const im=new Image()
    im.onload=()=>{
      if(ticket!==mediaVersion)return
      if(im.naturalWidth*im.naturalHeight>12000000)return fail('图片像素过多。')
      clearTimeout(timeout);ready=true;render()
      el('mediaInfo').textContent='已选本机图片，仅这次表情预览可用。'
    }
    im.onerror=()=>fail('无法解码图片。');im.src=fileURL
    return
  }
  const v=document.createElement('video')
  videoElement=v;v.muted=true;v.preload='auto';v.playsInline=true
  v.onerror=()=>fail('浏览器不能解码这段视频。')
  let i=0
  const seek=()=>{v.currentTime=v.duration*[.10,.38,.67,.9][i]}
  v.onloadedmetadata=()=>{
    if(ticket!==mediaVersion)return
    if(!(v.duration>0&&v.duration<=60&&v.videoWidth*v.videoHeight<=9000000))return fail('视频应在 60 秒以内且不超过 900 万像素。')
    seek()
  }
  v.onseeked=()=>{
    if(ticket!==mediaVersion||i>=4)return
    try{
      const c=node('canvas','');c.width=360;c.height=225
      const ctx=c.getContext('2d')
      const scale=Math.min(c.width/v.videoWidth,c.height/v.videoHeight)
      const w=v.videoWidth*scale,h=v.videoHeight*scale
      ctx.drawImage(v,(c.width-w)/2,(c.height-h)/2,w,h)
      const f=node('figure','')
      f.append(c,node('figcaption',v.currentTime.toFixed(2)+' 秒'));el('frames').append(f)
      if(++i<4){seek();return}
      clearTimeout(timeout);ready=true;render()
      el('mediaInfo').textContent='已取 4 帧，共 '+v.duration.toFixed(2)+' 秒。没有分析声音或画面含义。'
    }catch{fail('未能提取画面。')}
  }
  v.src=fileURL
}
