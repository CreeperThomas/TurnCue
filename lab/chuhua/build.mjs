import {MIN_REPLY_MS} from '../../src/core/turn.mjs'
import {readFileSync as read,writeFileSync as write} from 'node:fs'
const load=f=>read(new URL(f,import.meta.url),'utf8')
const sources={TYPE:'font.css',STYLE:'style.css',POLICY:'policy.mjs',APP:'app.mjs'}
let html=load('page.html')
for(const [tag,name] of Object.entries(sources)){
  let source=load(name)
  if(tag==='APP')source='const MIN_REPLY_MS='+MIN_REPLY_MS+'\n'+source
  if(tag==='POLICY'){
    // 离线单页不能通过 file:// 再 import 外部模块。
    const models=/^import \{\s*dailyModel,\s*privateModel\s*\} from ['"]\.\.\/\.\.\/src\/core\/models\.mjs['"];?$/m
    if(!models.test(source))throw Error('missing daily/private model import')
    source=source.replace(models,()=>load('../../src/core/models.mjs'))
  }
  html=html.replace('/*'+tag+'*/',()=>source)
}
html=html.replace('<!--OFL-->',()=>'<!--\n'+load('OFL.txt').replaceAll('--','—')+'\n-->')
write(process.argv[2]??'index.html',html)
