import test from 'node:test';
import assert from 'node:assert/strict';
import {isNextClockRunning} from '../lib/next-clock';

test('次の一手の時計は回答や解答の表示後に停止する',()=>{
  const state={active:true,questionReady:true,hasProblem:true,hasAnswerPosition:false,result:null};
  assert.equal(isNextClockRunning(state),true);
  for(const result of ['判定中','不正解','正解','判定保留','解答'])assert.equal(isNextClockRunning({...state,result}),false);
  assert.equal(isNextClockRunning({...state,hasAnswerPosition:true}),false);
  assert.equal(isNextClockRunning({...state,active:false}),false);
});
