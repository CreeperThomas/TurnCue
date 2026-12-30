import assert from 'node:assert/strict'
import test from 'node:test'
import {privateOptions,runDirect} from '../../src/bridge/direct.mjs'
import {dailyModel} from '../../src/core/models.mjs'
import {attachFrames,combinePictures} from '../../src/private/modes.mjs'

const options={confirmed:true,cloud:true,publish:true,tail:'0123'}
const legacy={voice:false,media:false,stickers:true,proactive:false,grok:false}
const pictures={...legacy,images:true}

test('私聊看图选项向后兼容，拒绝伪造的开关和缺项',()=>{
  assert.deepEqual(privateOptions(options),options)
  for(const features of [legacy,pictures,{...pictures,adult:false},{...legacy,media:true},{...legacy,images:false}]){
    const approved=privateOptions({...options,features})
    assert.deepEqual(approved.features,features)
    assert.ok(Object.isFrozen(approved.features))
    assert.ok(Buffer.byteLength(JSON.stringify({...approved,reconnect:false})+'\n')<=256)
  }
  const {media,...incomplete}=pictures
  for(const features of [incomplete,{...pictures,images:1},{...pictures,images:'true'},{...pictures,adult:true},
    {...pictures,video:true},{...pictures,peer:'12345'}]){
    assert.throws(()=>privateOptions({...options,features}),/scope/)
  }
})

// Only synthetic RPC and model transport. Assert outside runDirect, which
// intentionally turns driver exceptions into a stopped service report.
async function probe(features,album=false){
  const reads=[],uploads=[],reports=[]
  const controller=new AbortController()
  let allowVision
  await runDirect({...options,features},controller.signal,row=>reports.push(row),{
    path:()=>':memory:',pictures:()=>album,
    inspect:()=>({host:true,websocket:true,owner:'test'}),
    openChannel:()=>async data=>{
      if(data.tail)return {bot:'41234',peer:'100123',token:'synthetic'.repeat(5)}
      if(data.action==='media')reads.push(data.index===undefined?data.kind:[data.kind,data.index,data.count])
      return {ok:true,base64:'YQ=='}
    },
    gateway:opts=>{
      allowVision=opts.allowVision
      return {complete(packet){uploads.push(packet.body.input[0].content.length-1)},close(){}}
    },
    createDirect({signal,readMedia,gateway,stop}){
      return {snapshot:()=>({ready:true}),close(){},async accept(){
        for(const kind of ['image','video','audio'])await readMedia(kind,'8123',()=>true)
        if(album)for(const part of [{index:1,count:3},{index:2,count:2},{index:0,count:4}]){
          await readMedia('image','8123',()=>true,part)
          await readMedia('video','8123',()=>true,part)
        }
        for(const n of [1,3]){
          const content=[{type:'input_text',text:JSON.stringify({scope:'private'})},
            ...Array.from({length:n},()=>({type:'input_image'}))]
          const body={model:dailyModel.id,input:[{role:'user',content}]}
          try{await gateway.complete({format:'responses',body},signal,()=>true)}
          catch(error){assert.match(error.message,/scope/)}
        }
        if(album){
          for(const kind of ['image','video']){
            const packet={format:'responses',body:{model:dailyModel.id,instructions:'样例',input:JSON.stringify({scope:'private'})}}
            attachFrames(packet,kind,kind==='image'?combinePictures(['a','b','c'].map(x=>({seconds:[0],frames:[x]}))):
              {frames:['a','b','c'],seconds:[0,1,2]})
            try{await gateway.complete(packet,signal,()=>true)}
            catch(error){assert.match(error.message,/scope/)}
          }
        }
        stop(false)
      }}
    },
    connect:async(_token,_signal,accept)=>accept()
  })
  assert.equal(reports.at(-1).state,'stopped')
  return {allowVision,reads,uploads}
}

test('只开照片时只读取单图，拦截视频及多帧上传',async()=>{
  assert.deepEqual(await probe(pictures),{allowVision:true,reads:['image'],uploads:[1]})
})

test('组图开关只追加有效图片序号，视频帧和无来源的多帧仍被拦截',async()=>{
  assert.deepEqual(await probe(pictures,true),{allowVision:true,reads:['image',['image',1,3]],uploads:[1,3]})
  assert.deepEqual(await probe(legacy,true),{allowVision:false,reads:[],uploads:[]})
})

test('媒体全关不读取或上传，原看图与视频选项保持有效',async()=>{
  for(const features of [legacy,{...legacy,images:false}]){
    assert.deepEqual(await probe(features),{allowVision:false,reads:[],uploads:[]})
  }
  for(const features of [{...legacy,media:true},{...legacy,media:true,images:false}]){
    assert.deepEqual(await probe(features),{allowVision:true,reads:['image','video'],uploads:[1,3]})
  }
})
