import test from "node:test";
import assert from "node:assert/strict";
import { parseTsumeResponse, requestTsume, requestTsumeWithTimeout, TsumeRequestError, validateTsumeSolveResponse } from "../lib/tsume-response.mjs";

test("正常なsolve JSONはrequest ID・generation・局面を照合して受理する",()=>{
  const value={status:"mate",pv:["S*6c"],nodes:10,generation:"7",requestId:"req-64d0d2",playedPly:0,diagnostics:{currentSfen:"9/9/9/9/4k4/9/9/9/4K4 b - 1"}};
  assert.equal(validateTsumeSolveResponse(value,{generation:"7",requestId:"req-64d0d2",playedPly:0,sfen:"9/9/9/9/4k4/9/9/9/4K4 b - 9"}),value);
});

test("成功HTTPでもスキーマ不一致や別request IDの応答を拒否する",()=>{
  assert.throws(()=>validateTsumeSolveResponse({status:"mate",pv:"S*6c",nodes:1,generation:"1",requestId:"a"},{generation:"1",requestId:"a"}),(error)=>error.code==="INVALID_RESPONSE"&&error.phase==="response-schema");
  assert.throws(()=>validateTsumeSolveResponse({status:"mate",pv:[],nodes:1,generation:"1",requestId:"old",playedPly:0},{generation:"1",requestId:"new",playedPly:0}),(error)=>error.code==="STALE_RESULT"&&error.phase==="response-match");
  assert.throws(()=>validateTsumeSolveResponse({status:"mate",pv:[],nodes:1,generation:"1",requestId:"same",playedPly:0,problemId:"old",currentSfen:"9/9/9/9/4k4/9/9/9/4K4 b - 1"},{generation:"1",requestId:"same",playedPly:0,problemId:"new",sfen:"9/9/9/9/4k4/9/9/9/4K4 b - 1"}),(error)=>error.code==="STALE_RESULT");
  assert.throws(()=>validateTsumeSolveResponse({status:"mate",pv:[],nodes:1,generation:"1",requestId:"same",playedPly:1},{generation:"1",requestId:"same",playedPly:3}),(error)=>error.code==="STALE_RESULT");
});

test("HTML 404をAPI再起動の日本語案内へ変換", async()=>{await assert.rejects(()=>parseTsumeResponse(new Response("<!doctype html><title>404</title>",{status:404,headers:{"content-type":"text/html"}})),/詰将棋APIが利用できません/);});
test("非JSON、空JSON、壊れたJSONを英語例外なしで案内",async()=>{
  for(const response of [new Response("plain",{status:500,headers:{"content-type":"text/plain"}}),new Response("",{status:200,headers:{"content-type":"application\/json"}}),new Response("{bad",{status:200,headers:{"content-type":"application\/json"}})]){
    await assert.rejects(()=>parseTsumeResponse(response),(error)=>{assert.ok(error instanceof TsumeRequestError);assert.equal(error.code,"INVALID_RESPONSE");return true;});
  }
});
test("公開問題0件を利用者向け案内へ変換",async()=>{await assert.rejects(()=>parseTsumeResponse(new Response(JSON.stringify({code:"NO_PUBLIC_PROBLEMS",error:"none"}),{status:404,headers:{"content-type":"application/json"}})),/公開問題はまだ取り込まれていません/);});
test("ネットワーク例外やSafari由来の英語例外を直接表示しない",async()=>{const original=globalThis.fetch;globalThis.fetch=async()=>{throw new TypeError("The string did not match the expected pattern.");};try{await assert.rejects(()=>requestTsume("http://invalid"),/サーバーへ接続できません/);}finally{globalThis.fetch=original;}});
test("問題取得の通信待ちは有限でTIMEOUTへ遷移する",async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async(_input,init)=>new Promise((_,reject)=>init.signal.addEventListener("abort",()=>reject(Object.assign(new Error("aborted"),{name:"AbortError"})),{once:true}));
  try{
    await assert.rejects(()=>requestTsumeWithTimeout("/api/tsume/random",{},10),(error)=>{assert.equal(error.code,"TIMEOUT");assert.equal(error.phase,"request");return true;});
  }finally{globalThis.fetch=original;}
});
test("タイムアウト・4xx・5xx・エンジン停止も構造化JSONの分類を保持する",async()=>{
  for(const [status,body] of [
    [503,{code:"TIMEOUT",userMessage:"時間切れ",retryable:true,phase:"search",requestId:"timeout"}],
    [400,{code:"INVALID_SFEN",userMessage:"局面不正",retryable:false,phase:"position-parse",requestId:"4xx"}],
    [500,{code:"INTERNAL_ERROR",userMessage:"内部エラー",retryable:true,phase:"search",requestId:"5xx"}],
    [503,{code:"ENGINE_DISCONNECTED",userMessage:"エンジン停止",retryable:true,phase:"engine-ready",requestId:"engine"}],
  ]){
    await assert.rejects(()=>parseTsumeResponse(new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json; charset=utf-8"}})),(error)=>{
    assert.ok(error instanceof TsumeRequestError);assert.equal(error.code,body.code);assert.equal(error.requestId,body.requestId);assert.equal(error.retryable,body.retryable);assert.equal(error.phase,body.phase);return true;
    });
  }
});

test("streamは分割されたJSONと日本語を読み、更新と最終結果を区別する",async()=>{
  const {requestTsumeStream}=await import("../lib/tsume-response.mjs");
  const originalFetch=globalThis.fetch,updates=[];
  const result={status:"mate",pv:["N*2g"],generation:"stream",requestId:"answer",problemId:"p",playedPly:0,currentSfen:"sfen",nodes:1};
  const bytes=new TextEncoder().encode(JSON.stringify({type:"update",result:{...result,engineName:"将棋"}})+"\n"+JSON.stringify({type:"result",result}));
  globalThis.fetch=async()=>new Response(new ReadableStream({start(controller){for(let i=0;i<bytes.length;i+=7)controller.enqueue(bytes.slice(i,i+7));controller.close();}}),{headers:{"Content-Type":"application/x-ndjson"}});
  try {
    const final=await requestTsumeStream("/test",{}, {generation:"stream",requestId:"answer",problemId:"p",sfen:"sfen",playedPly:0},value=>updates.push(value));
    assert.equal(updates.length,1);assert.equal(updates[0].engineName,"将棋");assert.deepEqual(final,result);
  }finally{globalThis.fetch=originalFetch;}
});
