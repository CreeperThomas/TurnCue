import test from 'node:test'
import assert from 'node:assert/strict'
import {echoDetector} from '../../src/memory/meme-echo.mjs'
import {publicTerms} from '../../src/memory/meme-terms.mjs'

const day=86400000
const a='51001',b='51002',c='51003'
const word='奶糖蹦床',other='月球弹簧'
const event=(actor,source,now,text=word,uncertain=false)=>({actor,source,now,text,uncertain})
const sample=(actor,source,now)=>({actor,source,now})

test('同一个人重复不算，另一位群友复读才给出两条不含正文的来源',()=>{
  const d=echoDetector()
  assert.equal(d.notice(event(a,'1',100)),null)
  assert.equal(d.notice(event(a,'2',110)),null)
  assert.equal(d.notice(event(b,'2',120)),null)
  assert.equal(d.notice(event(b,'-4',125,other)),null)
  const hit=d.notice(event(b,'3',130,'　奶糖蹦床！！ '))
  assert.deepEqual(hit,{term:word,samples:[sample(a,'2',110),sample(b,'3',130)]})
  assert.equal(d.notice(event(b,'3',131,word,true)),null)
  hit.samples[1].actor=c
  assert.equal(d.notice(event(c,'3',132,word,true)),null)
  assert.deepEqual(d.notice(event(c,'4',133,other)),{term:other,samples:[sample(b,'-4',125),sample(c,'4',133)]})
})

test('云雀回执后明确没听懂可升级一次，来源、发言人和原词必须一致',()=>{
  const d=echoDetector()
  assert.equal(d.notice(event(a,'1',0)),null)
  assert.equal(d.notice(event(a,'1',4,other,true)),null)
  assert.equal(d.notice(event(b,'1',5,word,true)),null)
  assert.deepEqual(d.notice(event(a,'1',7,word,true)),{term:word,samples:[sample(a,'1',0)]})
  assert.equal(d.notice(event(a,'1',8,word,true)),null)
  assert.deepEqual(d.notice(event(b,'2',9,other,true)),{term:other,samples:[sample(b,'2',9)]})
  assert.equal(d.notice(event(b,'2',10,other,true)),null)
})

test('24 小时正好过期，绝不跨群或重置恢复，不让时间倒退复活旧来源',()=>{
  const d=echoDetector(),otherGroup=echoDetector()
  d.notice(event(a,'1',0))
  assert.equal(otherGroup.notice(event(b,'2',1)),null)
  assert.equal(d.notice(event(b,'2',day)),null)
  assert.equal(d.notice(event(a,'1',0,word,true)),null)
  assert.deepEqual(d.notice(event(c,'3',2*day-1)),{term:word,samples:[sample(b,'2',day),sample(c,'3',2*day-1)]})
  d.reset()
  assert.equal(d.notice(event(a,'4',2*day)),null)
})

test('删除一条、按发言人清空、只知撤回来源均生效，错误身份和空参数不能误删',()=>{
  for(const op of [{actor:a,source:'1'},{source:'1'},{actor:a}]){
    const d=echoDetector()
    d.notice(event(a,'1',0))
    d.notice(event(a,'2',1,other))
    d.forget(op)
    assert.equal(d.notice(event(b,'3',2)),null)
    assert.equal(!!d.notice(event(b,'4',3,other)),!!op.source)
  }
  const d=echoDetector()
  d.notice(event(a,'1',0))
  for(const op of [undefined,{},null,{actor:b,source:'1'},{actor:'',source:'1'},{actor:a,source:'0'}])d.forget(op)
  assert.equal(d.notice(event(b,'2',2))?.term,word)
})

test('常用对话、已知词、身份、命令、攻击、拼接或引用都不生成未知词',()=>{
  const d=echoDetector()
  let id=0
  for(const text of [...publicTerms,'收到收到','感谢分享','辛苦辛苦','谢谢谢谢','恭喜发财','新年快乐','周末愉快','看不懂啦','真的假的',
    '乐乐乐乐','哈哈哈哈','睡觉睡觉','开饭开饭','不太清楚','吃饭去喽','等一会儿','没毛病啊','感觉不错','请稍等下',
    '陈晨同学','张某某某','西门吹雪','司徒明亮','欧阳明明','王一同学','隔壁老王','名字真棒','某某小姐','李雷住址',
    '云朵小区','朝阳路口','宿舍楼号','住院病历','家庭变故','明确拒绝','网络口令','游戏暗号','请求权限','关机重启',
    '滚出群聊','去死去死','脑子进水','蠢货东西','都是垃圾','人身攻击','人肉搜索','群聊记录','照片位置','医疗证明',
    '奶糖 蹦床','奶糖，蹦床','奶糖蹦床？','奶糖蹦床333','奶糖蹦床是什么梗','“奶糖蹦床”','奶糖蹦床\n','来个奶糖蹦床',
    '奶糖蹦床\u200d','奶糖蹦床~不要','/memory on','长'.repeat(9),'春风','下次一定～',null,false,{},42]){
    assert.equal(d.notice(event(a,String(++id),id,text,true)),null,String(text))
  }
})

test('无效采样输入直接丢弃，缓存最多保留 256 个来源',()=>{
  const d=echoDetector()
  for(const data of [undefined,null,{},false,42])assert.equal(d.notice(data),null)
  for(const diff of [{actor:'0'},{source:'0'},{source:'-0'},{actor:61000},{actor:'x'},{source:'123x'},
    {source:'9999999999999999'},{now:null},{now:-1},{now:0.5},{uncertain:1}]){
    assert.equal(d.notice({...event(a,'1',10,word,true),...diff}),null)
  }
  d.notice(event(a,'1',0))
  for(let i=2;i<=257;i++)assert.equal(d.notice(event(b,String(i),i,other)),null)
  assert.equal(d.notice(event(c,'258',258)),null)
  assert.ok(d.notice(event(c,'259',259,other)))
})
