import test from "node:test";
import assert from "node:assert/strict";
import { classifyTsumeError, publicTsumeError, TsumeError } from "../lib/tsume-errors.mjs";
import { solveTsumeWithRetry } from "../lib/tsume-api.mjs";

test("内部例外を原因別の安全な日本語エラーへ分類する",()=>{
  const invalid=publicTsumeError(classifyTsumeError(new Error("SFENを解析できません"),{problemId:"tp_733f22",requestId:"req-1",phase:"position-parse"}));
  assert.equal(invalid.code,"INVALID_SFEN");assert.equal(invalid.retryable,false);assert.match(invalid.userMessage,/局面の再構築/);
  assert.equal(invalid.problemId,"tp_733f22");assert.equal(invalid.requestId,"req-1");
  const cache=publicTsumeError(classifyTsumeError(new Error("SQLITE_BUSY: database is locked"),{phase:"cache-write"}));
  assert.equal(cache.code,"CACHE_ERROR");assert.equal(cache.retryable,true);assert.doesNotMatch(cache.userMessage,/SQLITE|database/i);
});

test("応手タイムアウトは応手再解析の案内として返す",()=>{
  const error=publicTsumeError(classifyTsumeError(new Error("search timeout"),{phase:"search"}));
  assert.equal(error.code,"TIMEOUT");
  assert.match(error.userMessage,/応手の解析が時間内に終わりませんでした/);
  assert.match(error.userMessage,/再解析できます/);
});

test("キャンセルや内部例外を自動で無限再試行しない",async()=>{
  let calls=0;const service={solve:async()=>{calls+=1;return {status:"unknown",pv:[],nodes:0,reason:"cancelled",complete:false};}};
  const {result,attempts}=await solveTsumeWithRetry({service,generation:"g",sfen:"dummy",options:{maxPly:6,timeoutMs:20000,nodeLimit:400000},autoRetry:true});
  assert.equal(result.reason,"cancelled");assert.equal(attempts.length,1);assert.equal(calls,1);
  const error=new TsumeError("INTERNAL_ERROR","boom",{phase:"worker"});assert.equal(error.userMessage,"詰将棋の処理中に内部エラーが発生しました。局面を保持したまま再試行できます。");
});
