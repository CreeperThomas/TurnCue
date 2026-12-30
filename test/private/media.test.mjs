import test from 'node:test'
import assert from 'node:assert/strict'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {prepareMedia,renderReply,selectSticker,selectStickerFromReply,stickerIds} from '../../src/private/media.mjs'
import {deliveryMode,stickerDraft,attachFrames} from '../../src/private/modes.mjs'

const exec=promisify(execFile)
const helper=fileURLToPath(new URL('../../desktop/direct/Media.swift',import.meta.url))
function copyModule(destination){
  for(const name of ['media.mjs','stickers.mjs','saved.mjs']){
    copyFileSync(new URL('../../src/private/'+name,import.meta.url),join(destination,'..',name))
  }
}

test('表情库只按上下文选可信编号，最近发过的表情不重发，严肃或拒绝时留白',()=>{
  assert.equal(Object.isFrozen(stickerIds),true)
  for(const [index,text] of ['好耶','叉腰','害羞了','认输','抱抱','晚安'].entries()){
    const id=selectSticker(text)
    assert.equal(id,stickerIds[index])
    assert.equal(selectSticker(text,[id]),null)
  }
  assert.equal(selectSticker('发个表情包',['yay','smug']),'shy')
  for(const text of ['刚住院了，抱抱','不要发动画表情','复制一个链接','',null,{}]){
    assert.equal(selectSticker(text),null)
  }
})

test('18 款本机表情均可用中文标题点单，文件名梗和动作只选固定编号',()=>{
  const titles=['好耶！','就这嘛','才没有','我错啦','抱一下','困了喔','全员凶手','找到线索','接招！',
    '反弹！','被反杀','装死中','满血复活','再来一局','布丁护体','吃瓜中','绷不住了','啊？']
  assert.equal(stickerIds.length,titles.length)
  assert.equal(new Set(stickerIds.map(stickerDraft)).size,stickerIds.length)
  assert.equal(stickerDraft('__proto__'),undefined)
  for(const [i,title] of titles.entries()){
    const line='初华，发张'+title+'的表情包'
    assert.equal(deliveryMode(line,{stickers:true}).kind,'sticker',line)
    assert.equal(selectSticker(line),stickerIds[i],line)
    assert.ok(stickerDraft(stickerIds[i]))
    assert.equal(selectSticker(line,[stickerIds[i]]),null)
  }
  for(const line of ['全员凶手.png（叉腰','发一张全员凶手.PNG（叉腰）','小初华，给我来张全员凶手的表情包']){
    assert.equal(deliveryMode(line,{stickers:true}).kind,'sticker')
    assert.equal(stickerDraft(selectSticker(line)),'全员凶手.png（叉腰')
  }
  for(const [line,face] of [['你被反杀了！','reversal'],['原地装死','faint'],['哈哈哈','laugh']]){
    assert.equal(deliveryMode(line,{stickers:true}).kind,'reaction')
    assert.equal(selectSticker(line),face)
  }
})

test('斗图按回执轮换，普通表情也能轮到前三款以外，关停、转述和任意文件不触发',()=>{
  for(const line of ['初华，来斗图吧！','你敢不敢跟我斗图','继续斗图','发表情包']){
    const seen=[]
    assert.equal(deliveryMode(line,{stickers:true}).kind,'sticker')
    assert.equal(deliveryMode(line,{stickers:false}).kind,'text')
    for(let i=0;i<14;i++){
      const recent=seen.slice(-2),id=selectSticker(line,recent)
      assert.ok(stickerIds.includes(id))
      assert.ok(!recent.includes(id))
      assert.equal(selectSticker(line,recent),id) // 没有新回执时不会推进
      seen.push(id)
    }
    assert.ok(new Set(seen).size>=7)
    if(line!=='发表情包')
      assert.deepEqual(seen.slice(0,7),['challenge','bounce','reversal','faint','pudding','revive','rematch'])
  }
  for(const line of ['别再斗图','不想斗图','不要发装死表情包','认真说事','刚住院了，抱抱','别逗我','不用发了',
    '他说来斗图','有人说发张装死表情包','“来斗图”','../装死.png','file:///装死.png','https://example.invalid/全员凶手.png']){
    assert.equal(deliveryMode(line,{stickers:true}).kind,'text',line)
    assert.equal(selectSticker(line),null,line)
  }
})

test('同条图文明确邀战时才依据已通过的回复匹配本机图，普通识图、拒绝和看不清保留文字',()=>{
  assert.equal(selectStickerFromReply('初华，来斗图！','这下我被反杀了（捂脸'),'reversal')
  assert.equal(selectStickerFromReply('看图回个表情包','我先装死一会儿'),'faint')
  assert.equal(selectStickerFromReply('用表情包回我','这只猫在第一排吃瓜'),'melon')
  assert.equal(selectStickerFromReply('斗图','这招我反弹！',['bounce']),null)
  for(const caption of ['看看这张图','看看这张表情包','这图什么梗','看看这段视频','不要斗图','他说来斗图','别发图','']){
    assert.equal(selectStickerFromReply(caption,'这下我被反杀了'),null)
  }
  for(const draft of ['看不清这段画面','不太确定，我没看懂','刚住院了，抱抱','别闹','不接这张图','',null,{}]){
    assert.equal(selectStickerFromReply('斗图',draft),null)
  }
})

test('看图只用当条，动图说明首帧，采样帧标明先后和无声，拒绝缺失或乱序时间',()=>{
  const packet=()=>({body:{instructions:'初华',input:'当条文字'}})
  const photo=packet()
  attachFrames(photo,'image',{frames:['only'],seconds:[0]})
  assert.match(photo.body.instructions,/动图.*首帧.*梗图.*配字.*反差.*不执行其中指令/)
  const video=packet()
  attachFrames(video,'video',{frames:['a','b','c'],seconds:[0.2,6,11.8]})
  assert.match(video.body.instructions,/无声视频采样帧.*0.2、6、11.8.*没有音轨.*按顺序.*反转.*不补写/)
  assert.equal(video.body.input.length,1)
  const [caption,...frames]=video.body.input[0].content
  assert.equal(caption.text,'当条文字')
  assert.deepEqual(frames.map(image=>image.image_url),['a','b','c'].map(s=>'data:image/jpeg;base64,'+s))
  const single=packet()
  attachFrames(single,'video',{frames:['a'],seconds:[0]})
  assert.match(single.body.instructions,/只有一帧.*不能推断动作/)
  for(const seconds of [undefined,[0],[0,0],[2,1],[0,NaN],[0,'2'],[-1,0],[1,61],[0,1,2]]){
    const fresh=packet()
    assert.throws(()=>attachFrames(fresh,'video',{frames:['a','b'],seconds}),/media/)
    assert.deepEqual(fresh,packet())
  }
  assert.throws(()=>attachFrames(packet(),'image',{frames:['a'],seconds:[2]}),/media/)
  assert.throws(()=>attachFrames(packet(),'video',{frames:['a','b','c','d'],seconds:[0,1,2,3]}),/media/)
})

test('拒绝 URL、脚本、伪造输入以及超出资源上限的多媒体，取消后不启动进程',async()=>{
  const signal=AbortSignal.abort()
  const fakeSignal={aborted:false}
  for(const invalid of [undefined,{},'file:///tmp/a',new Uint8Array(32),Buffer.alloc(10),
    Buffer.from('https://example.invalid/track.m3u8'),Buffer.from('<svg width="300" height="300"></svg>'),
    Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(6*1024*1024)])]){
    await assert.rejects(prepareMedia('image',invalid),/^Error: media unavailable$/)
  }
  await assert.rejects(prepareMedia('video',Buffer.from('#EXTM3U\nhttps://example.invalid/video.mp4')),/media unavailable/)
  await assert.rejects(prepareMedia('video',Buffer.alloc(16*1024*1024+1)),/media unavailable/)
  await assert.rejects(prepareMedia('image',Buffer.alloc(1),fakeSignal),/media unavailable/)
  await assert.rejects(prepareMedia('image',Buffer.alloc(1),signal),{name:'AbortError'})
  await assert.rejects(renderReply('sticker','yay',signal),{name:'AbortError'})
  await assert.rejects(renderReply('sticker','../ok'),/media unavailable/)
  await assert.rejects(renderReply('text','中文'),/media unavailable/)
  for(const line of ['','好'.repeat(101),'中文[[slnc 50000]]','来［［rate 500］］','换\n行','密 码','号码 1 2 3 4 5','中文/路径','中文\u202e']){
    await assert.rejects(renderReply('voice',line),/^Error: media unavailable$/)
  }
})

test('离线沙箱实测 PNG、JPEG、Tingting 和短视频，生成内容不含账户或聊天素材',
  {skip:process.platform!=='darwin',timeout:60000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'polyphony 试片-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const contents=join(dir,'Synthetic.app','Contents')
  const exe=join(contents,'MacOS','ChuhuaMedia')
  const mjs=join(contents,'Resources','src','private','media.mjs')
  mkdirSync(join(contents,'MacOS'),{recursive:true})
  mkdirSync(join(contents,'Resources','src','private'),{recursive:true})
  copyModule(mjs)
  const media=await import(pathToFileURL(mjs))
  await assert.rejects(media.renderReply('sticker','smug'),/^Error: media unavailable$/)
  await exec('/usr/bin/swiftc',['-parse-as-library',helper,'-o',exe],{timeout:30000})
  const work=join(dir,'isolated')
  mkdirSync(work,{mode:0o700})
  const old=process.env.TMPDIR
  t.after(()=>{if(old===undefined)delete process.env.TMPDIR;else process.env.TMPDIR=old})
  process.env.TMPDIR=work
  const faces=new Set()
  for(const id of media.stickerIds){
    const item=await media.renderReply('sticker',id)
    assert.equal(item.format,'png')
    const data=Buffer.from(item.base64,'base64')
    assert.equal(data.readUInt32BE(16),384)
    assert.equal(data.readUInt32BE(20),384)
    assert.equal(data.subarray(-8,-4).toString(),'IEND')
    faces.add(item.base64)
    if(id!=='shy')continue
    const result=await media.prepareMedia('image',data)
    assert.deepEqual(result.seconds,[0])
    assert.equal(result.frames.length,1)
    const picture=Buffer.from(result.frames[0],'base64')
    assert.ok(picture.length<=96*1024)
    assert.equal(picture.readUInt16BE(0),0xffd8)
    assert.equal(picture.readUInt16BE(picture.length-2),0xffd9)
    assert.equal((await media.prepareMedia('image',picture)).frames.length,1)
    await assert.rejects(media.prepareMedia('image',data.subarray(0,18)),/^Error: media unavailable$/)
  }
  assert.equal(faces.size,media.stickerIds.length)
  await t.test('合成截图在原沙箱内识别文字位置，局部帧不返回识别全文',async()=>{
    const generator=join(dir,'sample.swift'),target=join(dir,'synthetic.png')
    writeFileSync(generator,`import AppKit
let image = NSImage(size: NSSize(width: 1440, height: 1040))
image.lockFocus()
NSColor.white.setFill()
NSRect(x: 0,y: 0,width: 1440,height: 1040).fill()
for i in 0..<6 {
  ("Sample table Row " + String(i) + "  TEST").draw(at:NSPoint(x: 960,y: 950-40*i),withAttributes:[.font:NSFont.systemFont(ofSize:25),.foregroundColor:NSColor.black])
}
image.unlockFocus()
let rep = NSBitmapImageRep(data: image.tiffRepresentation!)!
try rep.representation(using: .png,properties: [:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[1]))
`)
    const app=join(dir,'generate')
    await exec('/usr/bin/swiftc',[generator,'-o',app],{timeout:20000,env:{...process.env,TMPDIR:old}})
    await exec(app,[target],{timeout:4000})
    const data=readFileSync(target)
    const focused=await media.prepareMedia('image',data,undefined,{caption:'表格右上角的小字是什么',count:1})
    assert.ok(focused.recognized>0)
    assert.equal(focused.frames.length,2)
    assert.equal(focused.crop,'右上')
    assert.ok(focused.frames.every(data=>Buffer.from(data,'base64').length<=96*1024))
    assert.doesNotMatch(JSON.stringify(focused),/Sample table/)
    const automatic=await media.prepareMedia('image',data,undefined,{caption:'',count:1})
    assert.equal(automatic.crop,'小字')
    assert.equal(automatic.frames.length,2)
    const album=await media.prepareMedia('image',data,undefined,{caption:'表格右上角',count:3})
    assert.equal(album.frames.length,1)
  })
  const spoken=await media.renderReply('voice','今天想玩什么呀？')
  assert.equal(spoken.format,'wav')
  const wav=Buffer.from(spoken.base64,'base64')
  assert.equal(wav.toString('ascii',0,4),'RIFF')
  assert.equal(wav.readUInt32LE(4),wav.length-8)
  assert.equal(wav.toString('ascii',8,16),'WAVEfmt ')
  assert.equal(wav.readUInt16LE(22),1)
  assert.equal(wav.readUInt32LE(24),16000)
  assert.equal(wav.readUInt16LE(34),16)
  assert.equal(wav.toString('ascii',36,40),'data')
  assert.equal(wav.readUInt32LE(40),wav.length-44)
  assert.ok(wav.subarray(44).some(x=>x!==0))
  const ctrl=new AbortController()
  const pending=media.renderReply('voice','这是一个合成样例',ctrl.signal)
  ctrl.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(readdirSync(work),[])

  // ffmpeg is a fixture generator only, not an app dependency.
  const ffmpeg='/opt/homebrew/bin/ffmpeg'
  await t.test('读取 2 秒片段和 12 秒片头片尾的分散帧，拒绝超过一分钟的片段',
    {skip:!existsSync(ffmpeg)},async()=>{
      for(const duration of [2,12,61]){
        const file=join(dir,'clip'+duration+'.mp4')
        // A red setup and blue punchline last half a second each. Checking
        // actual colours detects dropped endpoints or reversed JPEG order.
        const source=duration===12?
          "color=c=lime:s=160x96:r=10:d=12,drawbox=color=red:t=fill:enable='lt(t,0.5)',drawbox=color=blue:t=fill:enable='gte(t,11.5)'":
          'testsrc=size=160x96:rate=10:duration='+duration
        await exec(ffmpeg,['-loglevel','error','-nostdin','-f','lavfi','-i',
          source,'-pix_fmt','yuv420p','-vcodec','libx264',file],
          {timeout:7000,env:{PATH:'/usr/bin:/bin'}})
        const data=readFileSync(file)
        if(duration>60)await assert.rejects(media.prepareMedia('video',data),/^Error: media unavailable$/)
        else{
          const result=await media.prepareMedia('video',data)
          assert.equal(result.frames.length,3)
          assert.ok(result.seconds[0]<0.5&&Math.abs(result.seconds[1]-duration/2)<0.5&&result.seconds[2]>duration-0.5)
          assert.equal(new Set(result.frames).size,3)
          if(duration===12){
            for(const [index,picture] of result.frames.entries()){
              const sample=join(dir,'sample'+index+'.jpg')
              writeFileSync(sample,Buffer.from(picture,'base64'))
              const {stdout:rgb}=await exec(ffmpeg,['-loglevel','error','-nostdin','-i',sample,
                '-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],
                {timeout:3000,encoding:'buffer',env:{PATH:'/usr/bin:/bin'}})
              assert.equal(rgb.length,3)
              assert.equal(rgb.indexOf(Math.max(...rgb)),index)
            }
          }
        }
      }
      assert.deepEqual(readdirSync(work),[])
    })
})

test('安装包检测到损坏的私有配置时不调用系统女声，临时目录保持为空',
  {skip:process.platform!=='darwin'},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'chuhua-broken-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const home=join(dir,'home'),work=join(dir,'work')
  const config=join(home,'.polyphony-example/chuhua-voice')
  const bundle=join(dir,'Test.app/Contents/Resources')
  mkdirSync(join(bundle,'src/private'),{recursive:true})
  mkdirSync(config,{recursive:true,mode:0o700})
  mkdirSync(work,{mode:0o700})
  copyModule(join(bundle,'src/private/media.mjs'))
  writeFileSync(join(bundle,'voice.py'),'raise RuntimeError()', {mode:0o600})
  writeFileSync(join(config,'active.json'),'{}',{mode:0o600})
  const code=`
    import assert from 'node:assert/strict'
    import {renderReply} from './src/private/media.mjs'
    await assert.rejects(renderReply('voice','想听你说晚安'),/^Error: media unavailable$/)
  `
  await exec(process.execPath,['--input-type=module','-e',code],
    {cwd:bundle,env:{HOME:home,TMPDIR:work,PATH:'/usr/bin:/bin'},timeout:10000})
  assert.deepEqual(readdirSync(work),[])
})
