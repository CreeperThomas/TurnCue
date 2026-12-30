import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {studyBook} from '../../src/memory/study-book.mjs'
import {nightBook} from '../../src/memory/night.mjs'
const day=86400_000,origin='G:10001',actor='10002'
test('证据按人、群和有效期隔离，撤回和忘记清除，动态状态不进入长期知识',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const book=studyBook(db)
  const term='叙述性诡计'
  const ref={term,learnable:true,source:'维基百科',fact:'推理小说中的一种写作手法'}
  const read=()=>book.knowledge.read(origin,actor,term,2)
  book.knowledge.save(origin,actor,'1',{...ref,dynamic:true},1)
  assert.equal(read(),undefined)
  for(const erase of [()=>book.revoke(origin,'1'),()=>book.clear(origin,actor),()=>book.forget(origin,term)]){
    book.knowledge.save(origin,actor,'1',ref,1)
    assert.equal(read().fact,ref.fact)
    for(const params of [['G:10003',actor,term,2],[origin,'10003',term,2],[origin,actor,term,1+30*day]])
      assert.equal(book.knowledge.read(...params),undefined)
    erase()
    assert.equal(read(),undefined)
  }
})
test('夜读先查候选，只多探索一次，跟随原证据撤回，忙碌或预警时不探索',async t=>{
  for(const condition of ['enabled','busy','warning','paused']){
    let at=Date.UTC(2026,11,28,18,58),calls=[]
    const db=new DatabaseSync(':memory:')
    const b=nightBook(db,{origin,now:()=>at,explore:()=>condition!=='warning',
      idle:()=>condition!=='busy',canCollect:()=>condition!=='paused',
      search:async term=>{
        calls.push(term)
        const excerpt=term+'是一种公开的艺术表现手法。'
        return [{source:'wiki',url:'https://zh.wikipedia.org/wiki/'+term,title:term,excerpt},
          {source:'moegirl',url:'https://zh.moegirl.org.cn/'+term,title:term,excerpt}]
      }})
    t.after(()=>{b.close();db.close()})
    const e={actor,origin,source:'1',text:'电子榨菜是什么梗',now:at}
    b.observe(e,{},true)
    at+=121000
    await b.review({automatic:true})
    await b.review({automatic:true})
    assert.equal(calls.length,condition==='enabled'?2:condition==='warning'?1:0)
    if(condition==='enabled'){
      assert.equal(db.prepare('SELECT used FROM night_state').get().used,2)
      assert.equal(db.prepare('SELECT count(*) n FROM night_cards').get().n,2)
      b.observe({...e,recall:true,now:at},{},true)
      assert.equal(db.prepare('SELECT count(*) n FROM night_cards').get().n,0)
    }
  }
})
