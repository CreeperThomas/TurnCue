import test from 'node:test'
import assert from 'node:assert/strict'
import {savedTitle,savedAttachment,savedIds,savedPick,savedOrder,lightExchange} from '../../src/private/saved.mjs'
import {deliveryMode,stickerDraft} from '../../src/private/modes.mjs'
import {renderReply,selectSticker,stickerIds} from '../../src/private/media.mjs'
test('原有绘制表情保留，23 张原图都能用名字和编号点到，只生成编号，不带文件和图片字节',async()=>{
  assert.equal(stickerIds.length,18)
  assert.equal(savedIds.length,23)
  for(const id of savedIds){
    for(const label of [id.slice(2)+'号',savedTitle(id)]){
      const order='云雀，发张'+label+'的表情包'
      assert.equal(deliveryMode(order,{stickers:true}).kind,'sticker',order)
      assert.equal(deliveryMode(order,{stickers:false}).kind,'text')
      assert.equal(selectSticker(order),id)
      assert.equal(selectSticker(order,[id]),null)
      assert.match(stickerDraft(id),/表情/)
      const file=await renderReply('sticker',id)
      assert.deepEqual(file,{format:'saved',id})
      assert.equal(savedAttachment(file,id),true)
      assert.equal(savedAttachment({...file,base64:'abc'}),false)
      assert.equal(savedAttachment(file,'qq00'),false)
    }
  }
  for(const value of ['../../03.png','qq24','qq00','03','__proto__','qq01\n','qq01.gif',[],null]){
    assert.equal(savedAttachment({format:'saved',id:value}),false)
    await assert.rejects(renderReply('sticker',value),/media unavailable/)
  }
  await assert.rejects(renderReply('sticker','qq08',AbortSignal.abort()),{name:'AbortError'})
})
test('整句匹配，普通人和熟人分开，不从引用、路径、真心求助或别人对话里认领表情',()=>{
  const old={regular:true,familiar:true}
  assert.equal(savedPick('云雀，给你比心'),'qq17')
  assert.equal(savedPick('云雀，给你比心',old),'qq16')
  assert.equal(savedPick('云雀，我可以陪你输呀（坏笑',old),'qq08')
  assert.equal(savedPick('云雀，我可以陪你输呀（坏笑'),null)
  assert.equal(savedPick('又被我反杀了，宣布宿敌吧',old),'qq23')
  assert.equal(savedPick('又被我反杀了，宣布宿敌吧',{familiar:true}),null)
  assert.equal(savedPick('云雀，群主限定摸摸',old),'qq03')
  assert.equal(savedPick('云雀，摸摸头',old),'qq22')
  assert.equal(savedPick('云雀，你是不是吃醋了',{...old,banter:false}),null)
  for(const line of ['别发表情包','和我结婚吧','你看你骚的','来张01.png','这是你发张01号表情包的例子','云雀，别发张23号表情包',
    '不要发08号表情包','他说发张抱枕后偷笑的表情包','云雀，我受伤了，来斗图吧','云雀，来张../01.gif表情包','@阿青 摸摸','看我说“你又输了”']){
    assert.equal(savedOrder(line),null,line)
    assert.equal(savedPick(line,old),null,line)
  }
  assert.equal(lightExchange([{ms:1,text:'这件事真的有点难过'},{ms:3000,self:true,text:'慢慢说'},{ms:4100,text:'猜猜我是谁'}],4100),false)
  assert.equal(lightExchange([{ms:1,text:'其实我想说'},{ms:1900,text:'我过了'}],1900),false)
})

test('连斗可从老图顺着接到新图，普通随机和看图回图不夹带私人梗',async()=>{
  const {selectStickerFromReply}=await import('../../src/private/media.mjs')
  for(const order of ['来斗图','来张表情包']){
    const seen=[]
    for(let i=0;i<12;i++){
      const recent=seen.slice(-2)
      const id=selectSticker(order,recent,{saved:true})
      assert.ok(id&&!recent.includes(id))
      assert.doesNotMatch(id,/^qq(?:03|04|06|11|16|21|23)$/)
      seen.push(id)
    }
    assert.ok(seen.some(id=>/^qq/.test(id)))
    assert.ok(seen.some(id=>!/^qq/.test(id)))
  }
  assert.equal(selectStickerFromReply('来斗图','先把眼镜推上去再看',[],{saved:true}),'qq14')
  assert.equal(selectStickerFromReply('这张图是什么','先把眼镜推上去再看',[],{saved:true}),null)
  assert.equal(selectStickerFromReply('来斗图','这张看不清，我推推眼镜',[],{saved:true}),null)
})
