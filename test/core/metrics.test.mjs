import test from 'node:test'
import assert from 'node:assert/strict'
import {recordOutcome,measure,metrics} from '../../src/core/metrics.mjs'

test('本地统计只保留白名单阶段和有界样本，分开成功和失败',()=>{
  recordOutcome('timeout')
  recordOutcome('mock chat')
  recordOutcome('__proto__')
  measure('private text',10)
  measure('queue',-1)
  measure('queue',NaN)
  for(let ms=1;ms<=200;ms++)measure('queue',ms)
  const result=metrics()
  assert.deepEqual(result,{timeout:1,queue:[128,137,194]})
  result.queue[0]=0
  assert.equal(metrics().queue[0],128)
})
