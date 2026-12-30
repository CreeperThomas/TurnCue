import test from 'node:test'
import assert from 'node:assert/strict'
import {mediaFields,afterReceipt,stickerPlan,renderSticker} from '../../src/private/chat-stickers.mjs'
import {deliveryMode} from '../../src/private/modes.mjs'
import {selectSticker} from '../../src/private/stickers.mjs'

const image=id=>({format:'saved',id})
const request=(text,opts={})=>stickerPlan({text,mode:deliveryMode(text,{stickers:true}).kind,
  ms:100000,at:100000,actor:'a',rows:[{self:true,ms:99000},{ms:100000,text}],allowed:true,regular:true,
  familiar:true,pick:selectSticker,...opts})
test('整句点单理解昵称、招呼、数量和后缀，连点四次不重图',()=>{
  let last
  const ids=new Set()
  for(const text of ['小宝，你能给我发两张表情包吗','云雀来俩表情包','发几个表情包给我看看呀','想看看你有哪些表情包']){
    const {id,next,caption}=request(text,{last}).order
    assert.ok(id&&next&&id!==next&&caption,text)
    ids.add(id);ids.add(next)
    last=afterReceipt(last,{sticker:id,second:image(next),explicit:true},100000,'a')
  }
  assert.equal(ids.size,8)
  for(const text of ['给我发个表情包试试','你能发一下表情包吗','让我看看你最喜欢的表情包呗']){
    assert.equal(request(text).order.id,'qq10',text)
    assert.equal(request(text).order.next,undefined,text)
  }
  assert.equal(request('只发图').order.caption,undefined)
  assert.deepEqual(request('发张08号表情包').order,{id:'qq08'})
  assert.deepEqual(request('来斗图').order,{id:'challenge'})
})
test('转述、拒绝、第三人、聊天设置、网址和不明确的数量均不点图',()=>{
  for(const text of ['朋友说发几张表情包给我看看呀','小宝别发图啦','能不能不要发图了','不要发表情包',
     '请给别人发几张表情包','怎么发表情包','那是你发的表情包吗','再来一张','还有吗','表情包呢','来几张',
     '我不想再收表情包','给她发几个表情包','给我发几个表情包到群里','请用表情包这个词造句','“发张表情包”',
     '发几个表情包https://example.invalid/','/memory off','把表情包发给群主','[图]','发张我相册里的图']){
    const plan=request(text)
    assert.ok(!plan.order&&!plan.reaction&&!plan.pair?.('嗯哼'),text)
  }
})
test('再来一张只接同一人、刚确认的点图，答了别的话即结束',()=>{
  const last=afterReceipt(undefined,{sticker:'qq10',second:image('qq08'),explicit:true},80000,'a')
  for(const line of ['再来一张','还有吗','换一张','再来两张']){
    assert.ok(request(line,{last}).order)
    for(const diff of [{actor:'b'},{at:110000},{rows:[]},{last:afterReceipt(last,{},99000,'a')},{last:{...last,explicit:false}}])
      assert.equal(request(line,{last,...diff}).order,undefined)
  }
})
test('配图间隔和中间的文字回复按私聊、群聊区分。长暂停后恢复，点单可跳过冷却',()=>{
  for(const group of [false,true]){
    const gap=group?90000:45000
    const last=afterReceipt(undefined,{sticker:'qq14'},0,'a')
    const spoken=afterReceipt(last,{},1000,'a')
    const art=(at,previous=last)=>request('结果怎么样',{last:previous,group,at}).pair?.('这局我认')
    assert.equal(art(gap),undefined)
    assert.equal(art(gap-1,spoken),undefined)
    assert.equal(art(gap,spoken).id,'qq13')
    assert.equal(art(180000).id,'qq13')
    assert.equal(request('说句话，顺便配个表情包',{last,group,at:3000}).pair('这局我认').id,'qq13')
    assert.ok(request('发两个表情包看看',{last,group,at:3000}).order.next)
  }
  for(const mode of [null,'image','voice','video','grok','skip'])assert.deepEqual(request('发几张表情包',{mode}),{})
  for(const earlier of ['我不舒服','只回文字','以后不用配图','不要发表情包了','别再逗我了']){
    assert.deepEqual(request('我可以陪你输呀',{rows:[{ms:95000,text:earlier},{ms:99000,text:'在听',self:true},{ms:100000,text:'我可以陪你输呀'}]}),{})
  }
})
test('随文发布参数不可用于语音、图名冒充、重复第二张或空文本附件',async()=>{
  const saved=image('qq10'),second=image('qq08'),wav={format:'wav',base64:'WAVE'}
  assert.deepEqual(mediaFields(saved),{attachment:saved})
  assert.deepEqual(mediaFields(saved,true,second),{attachment:saved,alongside:true,second})
  for(const args of [[undefined,true],[wav,true],[saved,false],[saved,1],[saved,undefined,second],
    [saved,true,saved],[saved,true,wav],[saved,true,{...second,path:'fake'}],[{format:'png'},true,second]]){
    assert.throws(()=>mediaFields(...args))
  }
  const abort=new AbortController()
  let calls=0
  const f=request('发几张表情包看看').order
  const file=await renderSticker(f,async(_kind,id)=>{calls++;abort.abort();return image(id)},abort.signal)
  assert.equal(file,undefined)
  assert.equal(calls,1)
})

test('点名可以取回刚才自动配的图，防连点只短时生效，不能永久拉黑一张图',()=>{
  const last=afterReceipt(undefined,{sticker:'shy'},98000,'a')
  const take=(previous,at=100000)=>request('来张害羞表情包',{last:previous,at}).order.id
  assert.equal(take(last),'shy')
  const ordered=afterReceipt(last,{sticker:'shy',explicit:true},99000,'a')
  assert.equal(take(ordered),null)
  assert.equal(take(ordered,109000),'shy')
  assert.equal(take(ordered,109001),'shy')
  assert.equal(take({...ordered,actor:'b'}),'shy')
})
