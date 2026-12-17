import test from 'node:test';
import assert from 'node:assert/strict';
import { analysisOutputTimeout } from '../lib/analysis-output-timeout.mjs';
test('次の一手の深い探索を20秒の無応答だけで打ち切らない',()=>{
 const input={startedAt:1000,durationMs:60000,silenceMs:20000,now:21000};
 for(const purpose of ['next-move-question','next-move-answer','next-move-generation','research','research-extended']) {
  assert.equal(analysisOutputTimeout({...input,purpose}),60000);
 }
 assert.equal(analysisOutputTimeout({...input,purpose:'next-move-answer',stopReason:'manual'}),20000);
 assert.equal(analysisOutputTimeout({...input,purpose:'next-move-answer',now:62000}),20000);
});

test('自由検討は読み筋の更新が途切れても指定時間まで探索を続ける',()=>{
 const input={startedAt:1000,durationMs:60000,silenceMs:20000,now:21000};
 assert.equal(analysisOutputTimeout({...input,purpose:'normal'}),60000);
 assert.equal(analysisOutputTimeout(input),60000);
 assert.equal(analysisOutputTimeout({...input,purpose:'normal',stopReason:'timeout'}),20000);
});
