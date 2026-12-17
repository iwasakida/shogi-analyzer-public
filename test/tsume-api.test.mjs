import {temporaryTsumeStore} from './helpers/tsume-store.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { handleTsumeApi, solveTsumeWithRetry } from "../lib/tsume-api.mjs";
import { TsumeService } from "../lib/tsume-service.mjs";
import { importClassicTsume } from "../lib/tsume-classic.mjs";
import { rebuildTsumeSfen, tsumePracticeProblem } from "../lib/tsume-analysis-snapshot.mjs";
import { hiddenAttackerProblem, hiddenAttackerVariation } from "./fixtures/tsume-hidden-attacker.mjs";

const callSolve=async(body,overrides={})=>{
  const req=Readable.from([JSON.stringify(body)]);req.method="POST";
  let status=0,text="";const res={headersSent:false,writeHead(next){status=next;this.headersSent=true;},end(value){text=String(value||"");}};
  const store={getCache:()=>null,putCache:()=>{},verifyProblem:()=>{},...overrides.store};
  const service=overrides.service||{solve:async()=>({status:"mate",distance:0,pv:[],nodes:1,complete:true})};
  await handleTsumeApi(req,res,new URL("http://localhost/api/tsume/solve"),{store,service,extraction:{},publicImport:{},engineFallback:overrides.engineFallback,mateEngine:overrides.mateEngine??null});
  return {status,body:JSON.parse(text)};
};

test("a composed puzzle uses its visible position for hints, answers and practice defense", async (t) => {
  const store = temporaryTsumeStore(t);
  const saved = store.upsertProblem(hiddenAttackerProblem);
  const problem = tsumePracticeProblem(saved);
  assert.notEqual(problem.sfen, saved.sfen);
  assert.doesNotThrow(() => rebuildTsumeSfen(problem, hiddenAttackerVariation));
  assert.throws(() => rebuildTsumeSfen(saved, hiddenAttackerVariation), { code: "ILLEGAL_MOVE" });
  const root = { problemId: saved.id, sfen: problem.sfen, initialSfen: problem.sfen,
    attacker: "black", targetPly: 1, playedPly: 0, maxPly: 1 };
  for (const purpose of ["hint", "answer"]) {
    const result = await callSolve({ ...root, purpose }, { store });
    assert.equal(result.status, 200);
    assert.equal(result.body.currentSfen, problem.sfen);
    assert.deepEqual(result.body.pv, saved.solution);
  }
  const sfen = rebuildTsumeSfen(problem, hiddenAttackerVariation.slice(0, 1));
  const engineFallback = { solveTsumeFallback: async (request) => {
    assert.equal(request.sfen, sfen);
    return { status: "practice", pv: [hiddenAttackerVariation[1]], nodes: 1 };
  } };
  const defense = { ...root, sfen, purpose: "defense", playedPly: 1, training: true };
  const reply = await callSolve(defense, { store, engineFallback });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body.pv, [hiddenAttackerVariation[1]]);
  const mismatched = await callSolve({ ...defense, initialSfen: saved.sfen }, { store, engineFallback });
  assert.equal(mismatched.body.code, "INVALID_SFEN");
  const legacy = await callSolve({ ...root, sfen: saved.sfen, initialSfen: saved.sfen, purpose: "answer" }, { store });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.body.currentSfen, saved.sfen);
  assert.equal(store.get(saved.id).sfen, saved.sfen);
});

test("長手数の古典作品で片玉の応手を取得できる", async (t) => {
  const store = temporaryTsumeStore(t);
  importClassicTsume(store);
  const problem = store.list({ source: "classic", matePly: 611 }).find(item => item.sourceName === "将棋図巧");
  assert(problem);
  const sfen = rebuildTsumeSfen(problem, problem.solution.slice(0, 1));
  const input = { problemId: problem.id, sfen, attacker: problem.attacker, purpose: "defense",
    targetPly: problem.matePly, playedPly: 1, maxPly: problem.matePly - 1 };
  const result = await callSolve(input, { store });
  assert.equal(result.status, 200);
  assert.equal(result.body.status, "forced");
  assert.deepEqual(result.body.pv, [problem.solution[1]]);
  const unrecognized = await callSolve({ ...input, problemId: "missing" }, { store });
  assert.equal(unrecognized.body.code, "INVALID_SFEN");
});

test("解析ソフトが詰み手順を返しても余詰検証済みとは扱わない", async () => {
  const sfen = "8g/5+S1k1/7b1/7G1/9/9/9/9/K8 b 2G2rb3s4n4l18p 1";
  const req = Readable.from([JSON.stringify({ jobId: "job", index: 0 })]); req.method = "POST";
  let status, body; const res = { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } };
  const compose = { getState: () => ({ id: "job", ply: 3, candidates: [{ sfen, solution: ["G*1c", "2b2a", "G*3a"], pieces: 7, condition15Review: true }] }), recordCheck: () => true };
  const engineFallback = { solveTsumeFallback: async () => ({ pv: ["G*1c", "2b2a", "G*3a"], engineName: "test" }) };
  await handleTsumeApi(req, res, new URL("http://localhost/api/tsume/compose-check"), { compose, engineFallback });
  // 単調な手順（条件16）なので、解析ソフトが詰みを示しても合格にしない。
  assert.equal(status, 200); assert.equal(body.status, "failed"); assert.equal(body.eligible, false); assert.deepEqual(body.failures, ["plain-line"]);
});

// 2026-11-27: 詰将棋専用エンジンがあれば、通常の解析ソフトが無くても検証できる。ここはどちらも無い場合。
test("解析ソフトも詰将棋専用エンジンも無いときは候補の確認を開始しない", async () => {
  const req = Readable.from([JSON.stringify({ jobId: "job", index: 0 })]); req.method = "POST";
  let status, body, called = false; const res = { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } };
  const compose = { getState: () => ({ id: "job", ply: 3, candidates: [{ sfen: "example" }] }) };
  const engineFallback = { diagnostics: () => ({ available: false }), solveTsumeFallback: async () => { called = true; } };
  await handleTsumeApi(req, res, new URL("http://localhost/api/tsume/compose-check"), { compose, engineFallback, mateEngine: null });
  assert.notEqual(status, 200); assert.equal(body.code, "ENGINE_DISCONNECTED"); assert.equal(called, false);
});

test("要確認候補は本人の確認と内部判定の成功が必要", async () => {
  const state = { id: "job", ply: 3, candidates: [{ sfen: "example", pieces: 7 }], checks: { 0: { status: "incomplete", failures: [], pending: ["condition15-review"], review: { condition15: true }, internal: { pv: ["G*1c"] } } } };
  const compose = { getState: () => state, recordCheck: (_id, i, _sfen, check) => { state.checks[i] = check; return true; } };
  const call = async (confirmed) => { const req = Readable.from([JSON.stringify({ jobId: "job", index: 0, confirmed })]); req.method = "POST"; let status; const res = { writeHead(value) { status = value; }, end() {} }; await handleTsumeApi(req, res, new URL("http://localhost/api/tsume/compose-approve"), { compose }); return status; };
  assert.equal(await call(false), 409); assert.equal(await call(true), 200); assert.equal(state.checks[0].eligible, true);
  assert.deepEqual(state.checks[0].approvals.condition15.solution, ["G*1c"]);
  state.checks[0] = { status: "incomplete", failures: [], pending: ["condition15-review", "engine-timeout"] };
  assert.equal(await call(true), 409);
});

test("solve APIは不正SFENをINVALID_SFENとして返す",async()=>{
  const result=await callSolve({sfen:"broken",attacker:"black",maxPly:7,problemId:"tp_733f22",requestId:"bad-sfen"});
  assert.equal(result.status,400);assert.equal(result.body.code,"INVALID_SFEN");assert.equal(result.body.problemId,"tp_733f22");assert.equal(result.body.requestId,"bad-sfen");assert.doesNotMatch(result.body.userMessage,/SFENを解析できません/);
});

test("13手超の保存問題も要求手数を切り捨てずに解析する",async()=>{
  const sfen="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
  let requestedPly;
  await callSolve({sfen,attacker:"black",maxPly:15,purpose:"analysis",allowEngineFallback:false},{
    service:{solve:async({options})=>{requestedPly=options.maxPly;return {status:"nomate",pv:[],nodes:1,complete:true,distanceExact:true};}},
  });
  assert.equal(requestedPly,15);
});

test("玉方応手リクエストの手番・remainingTargetPly不整合を検出する",async()=>{
  const initial="l6k1/4+R+B1g1/p4pnp1/1GNp2p1p/2+r6/1P4P2/P1+pPSP3/Sp2G4/2GKL4 b B2S2N2L4Pp 1";
  const result=await callSolve({sfen:initial,attacker:"black",maxPly:6,targetPly:7,playedPly:1,purpose:"defense",problemId:"tp_733f22",requestId:"wrong-turn"});
  assert.equal(result.status,409);assert.equal(result.body.code,"TURN_MISMATCH");assert.equal(result.body.phase,"turn-check");
});

test("事前の玉方応手解析も手番を検証し低優先度で全応手を調べる",async()=>{
  const invalid="l6k1/4+R+B1g1/p4pnp1/1GNp2p1p/2+r6/1P4P2/P1+pPSP3/Sp2G4/2GKL4 b B2S2N2L4Pp 1";
  const bad=await callSolve({sfen:invalid,attacker:"black",maxPly:6,targetPly:7,playedPly:1,purpose:"background-defense"});
  assert.equal(bad.body.code,"TURN_MISMATCH");
  const current="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/LsG3GNL b B4P2p 1";
  let request;
  const response=await callSolve({sfen:current,attacker:"white",maxPly:8,targetPly:9,playedPly:1,purpose:"background-defense",totalBudgetMs:5000},
    {service:{solve:async input=>{request=input;return {status:"unknown",pv:[],nodes:0,complete:false,reason:"timeout"};}}});
  assert.equal(response.body.status,"unknown");
  assert.equal(request.background,true);
  assert.equal(request.options.defense,true);
});

test("#5fa697は登録5手到達後も手番不一致にせず現在SFENから玉方応手を解析する",async()=>{
  const current="B6gl/R6+N1/k2gp4/p1p1sN+S2/1R7/1PP1P1G1p/P1NP1P2P/2GS5/L2K4L w SN7Pbl 1";
  let calls=0;
  const result=await callSolve({sfen:current,attacker:"black",maxPly:1,targetPly:5,playedPly:5,purpose:"defense",problemId:"tp_5bfcb3c9df44e826115fa697",requestId:"5fa697-rebuilt"},{
    service:{solve:async()=>{calls+=1;return {status:"nomate",pv:["9c9b"],nodes:1,complete:true};}},
  });
  assert.equal(result.status,200);assert.equal(calls,0);assert.equal(result.body.status,"forced");assert.equal(result.body.nodes,0);
  assert.deepEqual(result.body.pv,["9c9b"]);assert.equal(result.body.problemId,"tp_5bfcb3c9df44e826115fa697");assert.equal(result.body.diagnostics.sideToMove,"white");
});

test("キャッシュ障害でも探索結果を返してプレイを継続できる",async()=>{
  const afterAttack="l6k1/4+R2g1/p4+Bnp1/1GNp2p1p/2+r6/1P4P2/P1+pPSP3/Sp2G4/2GKL4 w B2S2N2L5Pp 1";
  const result=await callSolve({sfen:afterAttack,attacker:"black",maxPly:6,targetPly:7,playedPly:1,purpose:"defense",problemId:"tp_733f22",requestId:"cache-failure"},{
    store:{getCache:()=>{throw new Error("SQLITE_BUSY: database is locked");},putCache:()=>{throw new Error("SQLITE_BUSY: database is locked");}},
    service:{solve:async()=>({status:"mate",distance:6,pv:["2a1a"],nodes:10,complete:true,distanceExact:true,allRepliesComplete:true,selection:"longest-resistance"})},
  });
  assert.equal(result.status,200);assert.equal(result.body.status,"mate");assert.equal(result.body.warning.code,"CACHE_ERROR");assert.equal(result.body.requestId,"cache-failure");
});

test("timeout・node-limit・shorter-timeoutは1回拡張して再試行し、USIへ継続する",async()=>{
  for(const reason of ["timeout","node-limit","shorter-timeout"]) {
    const calls=[],fallbackCalls=[];
    const solved=await solveTsumeWithRetry({
      service:{solve:async({options})=>{calls.push(options);return {status:"unknown",pv:[],nodes:10,reason,complete:false};}},
      generation:reason,sfen:"unused",options:{maxPly:11,timeoutMs:5000,nodeLimit:400000},autoRetry:true,
      fallback:async(payload)=>{fallbackCalls.push(payload);return {status:"mate",distance:11,pv:Array(11).fill("x"),nodes:99,source:"usi"};},
    });
    assert.equal(calls.length,2,reason);assert.equal(calls[1].timeoutMs,15000);assert.equal(calls[1].nodeLimit,2000000);
    assert.equal(fallbackCalls.length,1);assert.equal(solved.result.status,"mate");assert.equal(solved.result.source,"usi");
    assert.deepEqual(solved.attempts.map(item=>item.source),["internal","internal","usi"]);
  }
});

test("内部探索の時間切れはcancelledに化けず、玉方の候補取得へ進む",async()=>{
  let settleSearch,cancelled=0,fallbackCalls=0;
  const solved=await solveTsumeWithRetry({
    service:{
      solve:()=>new Promise((resolve)=>{settleSearch=resolve;}),
      cancel:()=>{cancelled+=1;settleSearch({status:"unknown",pv:[],nodes:0,reason:"cancelled",complete:false});},
    },
    generation:"timeout-race",sfen:"fixture",options:{maxPly:8,timeoutMs:20,nodeLimit:1000,defense:true},
    totalBudgetMs:500,fallbackReserveMs:200,
    fallback:async()=>{fallbackCalls+=1;return {status:"mate",pv:["6h7g"],nodes:1,complete:true,source:"usi"};},
  });
  assert.equal(cancelled,1);
  assert.equal(fallbackCalls,1);
  assert.equal(solved.attempts[0].reason,"timeout");
  assert.equal(solved.result.provisionalMove,"6h7g");
});

test("engineOnlyは保存解答・内部ソルバーを使わず実エンジンへ1回だけ送る",async()=>{
  let internalCalls=0, fallbackCalls=0;
  const solved=await solveTsumeWithRetry({engineOnly:true,service:{solve:async()=>{internalCalls+=1;return {status:"mate",pv:["stored"],nodes:1};}},generation:"engine-only",sfen:"fixture",options:{maxPly:5,timeoutMs:1000,nodeLimit:1000},fallback:async()=>{fallbackCalls+=1;return {status:"mate",distance:5,pv:["real"],nodes:9,source:"usi"};}});
  assert.equal(internalCalls,0);assert.equal(fallbackCalls,1);assert.equal(solved.result.source,"usi");assert.deepEqual(solved.result.pv,["real"]);
});

test("#c70ffdは初期SFENでTIMEOUTを1回だけ再試行して11手詰を返す",async()=>{
  const initial="l6nl/5+P1k1/4g1p1b/2ps1p2p/p2p2np1/2PnPSP2/1P6P/+n+r1G3R1/4KL2L w G2S2Pbg3p 1";
  const pv=["B*4h","5i4h","8h6h","B*5h","6h5h","4h3i","5h2h","3i2h","G*2g","2h2i","G*2h"];
  const calls=[];let prepared=0,verified;
  const result=await callSolve({sfen:"途中局面",initialSfen:initial,attacker:"white",maxPly:3,targetPly:11,playedPly:8,purpose:"answer",problemId:"tp_12c49409fb758868e7c70ffd",requestId:"c70ffd-answer",verify:true,force:true,autoRetry:true,totalBudgetMs:15000,fallbackReserveMs:8000},{
    store:{get:()=>({id:"tp_12c49409fb758868e7c70ffd",sfen:initial,solution:[],verifiedStatus:"provider-trusted",matePly:11}),verifyProblem:(_id,value)=>{verified=value;}},
    service:{solve:async(payload)=>{calls.push(payload);return calls.length===1?{status:"unknown",pv:[],nodes:5501,reason:"timeout",complete:false}:{status:"mate",distance:11,pv,nodes:6500,exact:true,complete:true,distanceExact:true,selection:"shortest-mate"};}},
    engineFallback:{diagnostics:()=>({available:true,connected:true,analyzing:true,commands:[],receivedPv:[]}),prepareTsume:async(context)=>{prepared+=1;assert.equal(context.purpose,"answer");return {waitedMs:1,restarted:false};}},
  });
  assert.equal(result.status,200);assert.equal(calls.length,2);assert.equal(prepared,1);assert.equal(calls[0].sfen,initial);assert.equal(calls[0].options.maxPly,11);
  assert.deepEqual(result.body.pv,pv);assert.deepEqual(verified.pv,pv);assert.equal(result.body.diagnostics.initialSfen,initial);assert.equal(result.body.diagnostics.currentSfen,initial);
  assert.equal(result.body.diagnostics.totalBudgetMs,30000);assert.equal(result.body.diagnostics.fallbackReserveMs,20000);
});

test("玉方再解析は完了済み応手を引き継ぎ、未確定候補だけを拡張探索する",async()=>{
  const calls=[];
  const completed={move:"4b4c",status:"mate",distance:2,pv:["4b4c","G*4a"],nodes:500,complete:true,timeout:false,nodeLimit:false};
  const unresolved={move:"5b4c",status:"unknown",pv:["5b4c"],nodes:500,reason:"timeout",complete:false,timeout:true,nodeLimit:false};
  const service={solve:async({options})=>{
    calls.push(options);
    if(calls.length===1)return {status:"unknown",pv:completed.pv,nodes:1000,reason:"timeout",complete:false,rootMoves:[completed,unresolved]};
    assert.deepEqual(options.knownRootMoves,[completed]);
    return {status:"nomate",pv:["5b4c"],nodes:1200,complete:true,rootMoves:[{...completed,reused:true},{...unresolved,status:"nomate",complete:true,timeout:false}]};
  }};
  const solved=await solveTsumeWithRetry({service,generation:"5ca975",sfen:"unused",options:{maxPly:6,timeoutMs:1000,nodeLimit:400000},autoRetry:true});
  assert.equal(calls.length,2);assert.equal(solved.result.status,"nomate");assert.equal(solved.result.pv[0],"5b4c");
});

test("出題直後の解析はreadyok相当の遅延を待ち、確定後の局面だけを探索する",async()=>{
  const sfen="lnk6/2g5+R/pG1b3p1/2p2p3/N6Pp/PpP3p1P/3PS4/2K3P2/LN1S5 b RBGS2L2Pgsn3p 1";
  let ready=false,searchedBeforeReady=false;
  let release;const gate=new Promise(resolve=>release=resolve);
  const pending=callSolve({sfen,initialSfen:sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp-immediate",requestId:"immediate-ready"},{
    service:{solve:async()=>{searchedBeforeReady=!ready;return {status:"mate",distance:5,pv:[],nodes:1,complete:true};}},
    engineFallback:{
      diagnostics:()=>({available:true,connected:ready,starting:!ready,commands:[],receivedPv:[]}),
      waitForReady:async()=>{await gate;ready=true;return {waitedMs:45,restarted:false};},
    },
  });
  await new Promise(resolve=>setImmediate(resolve));assert.equal(ready,false);assert.equal(searchedBeforeReady,false);release();
  const result=await pending;
  assert.equal(result.status,200);assert.equal(result.body.status,"mate");assert.equal(searchedBeforeReady,false);
  assert.equal(result.body.problemId,"tp-immediate");assert.equal(result.body.currentSfen,sfen);
  assert.equal(result.body.diagnostics.engineReadyWaitMs,45);
});

test("対話解析は全体予算を内部再試行で使い切らずUSI時間を予約する",async(t)=>{
  t.mock.method(Date,"now",()=>1000);
  const internal=[];let fallbackTimeout=0;
  const solved=await solveTsumeWithRetry({
    service:{solve:async({options})=>{internal.push(options);return {status:"unknown",pv:[],nodes:1,reason:"timeout"};}},
    generation:"budget",sfen:"unused",options:{maxPly:11,timeoutMs:1000,nodeLimit:400000},autoRetry:true,
    totalBudgetMs:10000,fallbackReserveMs:7000,
    fallback:async({options})=>{fallbackTimeout=options.timeoutMs;return {status:"mate",distance:11,pv:Array(11).fill("x"),nodes:10,source:"usi"};},
  });
  assert.equal(internal.length,2);
  assert.equal(internal[0].timeoutMs,1000);
  assert.equal(internal[1].timeoutMs,3000);
  assert.equal(fallbackTimeout,10000);
  assert.equal(solved.result.source,"usi");
});

test("USIタイムアウトでも受信済み候補の深さ・局面数を0で潰さない",async()=>{
  const lastSample={pv:["7g7f","3c3d"],nodes:4650272,depth:33};
  const solved=await solveTsumeWithRetry({engineOnly:true,generation:"sample-stats",sfen:"unused",options:{maxPly:11,timeoutMs:5000,nodeLimit:400000},fallback:async()=>{
    const error=new Error("probe timeout");error.code="TIMEOUT";error.lastSample=lastSample;throw error;
  }});
  assert.equal(solved.result.status,"unknown");
  assert.equal(solved.result.nodes,lastSample.nodes);
  assert.equal(solved.result.depth,lastSample.depth);
  assert.deepEqual(solved.attempts.at(-1).receivedPv,lastSample.pv);
  assert.equal(solved.attempts.at(-1).nodes,lastSample.nodes);
});

test("保存済みの検証PVは内部探索より先に現在局面の解答として返す",async()=>{
  const sfen="lnk6/2g5+R/pG1b3p1/2p2p3/N6Pp/PpP3p1P/3PS4/2K3P2/LN1S5 b RBGS2L2Pgsn3p 1";
  let searched=0,readyWaits=0;
  const result=await callSolve({sfen,initialSfen:sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp_3fbe8b",requestId:"stored-pv"},{
    store:{get:()=>({sfen,verifiedStatus:"verified",solution:["G*6a","7a6a","8c7b","6c7b","G*6b"],engineName:"fixture",engineVersion:"1"})},
    engineFallback:{diagnostics:()=>({available:true,connected:false,starting:true,commands:[],receivedPv:[]}),waitForReady:async()=>{readyWaits++;throw new Error("readyok timeout");}},
    service:{solve:async()=>{searched+=1;return {status:"unknown",pv:[],nodes:0,reason:"timeout"};}},
  });
  assert.equal(result.status,200);assert.equal(result.body.status,"mate");assert.equal(result.body.source,"problem-solution");assert.equal(searched,0);assert.equal(readyWaits,0);
  assert.equal(result.body.exact,false);assert.equal(result.body.distanceExact,false);
  assert.equal(result.body.diagnostics.currentSfen,sfen);assert.equal(result.body.diagnostics.remainingTargetPly,5);
});

test("engineOnlyでも明示した検証済み保存PVだけは即時再利用する",async()=>{
  const sfen="lnk6/2g5+R/pG1b3p1/2p2p3/N6Pp/PpP3p1P/3PS4/2K3P2/LN1S5 b RBGS2L2Pgsn3p 1";
  let searched=0;
  const result=await callSolve({sfen,initialSfen:sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp_3fbe8b",requestId:"stored-engine-only",engineOnly:true,useStoredSolution:true},{
    store:{get:()=>({sfen,verifiedStatus:"verified",solution:["G*6a","7a6a","8c7b","6c7b","G*6b"],engineName:"fixture",engineVersion:"1"})},
    service:{solve:async()=>{searched+=1;return {status:"unknown",pv:[],nodes:0,reason:"timeout"};}},
  });
  assert.equal(result.status,200);assert.equal(result.body.source,"problem-solution");assert.equal(searched,0);
});

test("玉方の合法応手が1つでも攻め手未確認ならconfirmAttackで追加解析する",async()=>{
  const current="lr6l/k2+B+P2P1/bSGsSp3/p1pppP1G1/4P1pp1/2PP1+r2p/PP7/3G5/LNK2+n2L w G2N2Ps 1";
  let searched=0;
  const result=await callSolve({sfen:current,attacker:"black",maxPly:10,targetPly:11,playedPly:1,purpose:"defense",problemId:"tp_8f06eb5ada43325999eaef9b",requestId:"one-reply-confirm",confirmAttack:true},{
    service:{solve:async()=>{searched+=1;return {status:"mate",distance:10,pv:["8a8c"],nodes:1,complete:true,distanceExact:true,allRepliesComplete:true,selection:"longest-resistance"};}},
  });
  assert.equal(result.status,200);assert.equal(searched,1);assert.notEqual(result.body.status,"forced");
});

test("実戦応手は攻め手の証明を待たず5秒の共有予算で暫定候補を返し、保存しない",async()=>{
  const current="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/LsG3GNL b B4P2p 1";
  let searchedOptions=null,stored=0;
  const result=await callSolve({sfen:current,attacker:"white",maxPly:8,targetPly:9,playedPly:1,purpose:"defense",problemId:"tp-response-budget",requestId:"response-budget",timeoutMs:5000,nodeLimit:400000,totalBudgetMs:5000,fallbackReserveMs:1000,autoRetry:true},
    {store:{getCache:()=>null,putCache:()=>{stored+=1;}},service:{solve:async({options})=>{searchedOptions=options;return {status:"unknown",pv:["7i8i"],provisional:true,provisionalMove:"7i8i",nodes:12,reason:"timeout",complete:false};}}});
  assert.equal(result.status,200);assert.equal(result.body.status,"unknown");assert.equal(result.body.provisional,true);assert.equal(result.body.provisionalMove,"7i8i");
  assert.equal(searchedOptions.confirmAttack,false);assert.equal(searchedOptions.defense,true);assert.ok(searchedOptions.timeoutMs<=4000);
  assert.equal(result.body.diagnostics.totalBudgetMs,5000);assert.equal(result.body.diagnostics.fallbackReserveMs,1000);assert.equal(result.body.attempts.length,2);assert.equal(stored,0);
});

test("#9e33a9の別王手は強制応手だけで確定せず、内部全応手探索で攻め手を確認する",async()=>{
  const current="l3k1s1l/9/3s1p1p1/p6P1/2Pp4p/P2PPP+b2/2+n1Kg2P/6Gs1/L3G1g1L b RB4Prs3n2p 1";
  const service=new TsumeService();
  const result=await service.solve({generation:"tsume-9e33a9-regression",sfen:current,options:{attacker:"white",maxPly:4,timeoutMs:1000,nodeLimit:400000,defense:true,confirmAttack:true}});
  assert.equal(result.status,"mate");
  assert.equal(result.pv[0],"3h4g");
  assert.equal(result.allRepliesComplete,true);
  assert.notEqual(result.status,"forced");
});

test("#9e33a9の複数応手もUSI待ちへ直行せず規定手数内の未詰みを確認する",async()=>{
  const current="l3k1s1l/9/3s1p1p1/p6P1/2Pp4p/P2PP+b3/2+n1KSg1P/6Gs1/L3G1g1L b RB4Pr3n3p 1";
  const result=await new TsumeService().solve({generation:"tsume-9e33a9-multi-reply",sfen:current,options:{attacker:"white",maxPly:4,timeoutMs:1000,nodeLimit:400000,defense:true,confirmAttack:true}});
  assert.equal(result.status,"nomate");
  assert.equal(result.rootMoves.length,3);
  assert.deepEqual(result.pv,["4g4f"]);
});

test("#4d7032は攻め方の別解列挙を待たず、唯一応手を全証明して返す",async()=>{
  const current="4k1+P1l/3rG4/2n1p+P1p1/P7p/1p3nR2/p1Sn3lP/1PN1PPsP1/2G1s1G2/L5K1L w BGS4Pbp 1";
  const result=await new TsumeService().solve({generation:"tsume-4d7032-first-proof",sfen:current,options:{attacker:"black",maxPly:10,timeoutMs:10_000,nodeLimit:2_000_000,defense:true,confirmAttack:true,stopAtFirstMate:true}});
  assert.equal(result.status,"mate");
  assert.equal(result.pv[0],"6b5b");
  assert.equal(result.allRepliesComplete,true);
  assert.equal(result.rootMoves.length,1);
  assert.equal(result.rootMoves[0].complete,true);
});

test("#46c724は全合法応手を証明するが、first-proofを最長抵抗の確定と表示しない",async()=>{
  const initial="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/L1G3GNL w B4Ps2p 1";
  const afterAttack="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/LsG3GNL b B4P2p 1";
  const result=await new TsumeService().solve({generation:"tsume-46c724-proof",sfen:afterAttack,options:{attacker:"white",maxPly:8,timeoutMs:3000,nodeLimit:1000000,defense:true,confirmAttack:true,stopAtFirstMate:true}});
  assert.equal(result.status,"mate");
  assert.equal(result.selection,"all-replies-proof");
  assert.equal(result.distanceExact,false);
  assert.equal(result.allRepliesComplete,true);
  assert.deepEqual(result.rootMoves.map((reply)=>reply.move),["7i8i","9h8g"]);
  assert.ok(result.rootMoves.every((reply)=>reply.status==="mate"&&reply.complete===true));
  assert.equal(initial.split(/\s+/)[1],"w");
});

test("応手探索のタイムアウト後も完了済みproof分岐を実SQLiteから再利用する",async(t)=>{
  const current="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/LsG3GNL b B4P2p 1";
  const store=temporaryTsumeStore(t);let searches=0,secondOptions;
  const completed={move:"7i8i",status:"mate",distance:8,pv:["7i8i","8h8i"],nodes:12,complete:true,allRepliesComplete:true,distanceExact:false,selection:"first-proof"};
  const unresolved={move:"9h8g",status:"unknown",pv:["9h8g"],nodes:8,complete:false,reason:"timeout"};
  const service={solve:async({options})=>{searches+=1;if(searches===1)return {status:"unknown",pv:completed.pv,nodes:20,reason:"timeout",complete:false,rootMoves:[completed,unresolved]};secondOptions=options;return {status:"mate",distance:8,pv:completed.pv,nodes:4,complete:true,allRepliesComplete:true,distanceExact:false,selection:"all-replies-proof",rootMoves:[completed,{...unresolved,status:"mate",complete:true,allRepliesComplete:true,distanceExact:false,selection:"first-proof"}]};}};
  const input={sfen:current,attacker:"white",maxPly:8,targetPly:9,playedPly:1,purpose:"defense",problemId:"tp-46c724-cache",requestId:"46c724-cache-1",confirmAttack:true,allowEngineFallback:false};
  const first=await callSolve({...input,autoRetry:false},{store,service});
  assert.equal(first.body.status,"unknown");
  const second=await callSolve({...input,requestId:"46c724-cache-2",autoRetry:false},{store,service});
  assert.equal(second.body.status,"unknown");
  assert.equal(second.body.provisional,true);
  assert.equal(searches,2);
  assert.equal(secondOptions.knownRootMoves.length,1);
  assert.equal(secondOptions.knownRootMoves[0].move,"7i8i");
});

test("未保存局面の確定結果は次回の同一局面で実SQLiteから再利用する",async(t)=>{
  const current="lr6l/k2+B+P2P1/bSGsSp3/p1pppP1G1/4P1pp1/2PP1+r2p/PP7/3G5/LNK2+n2L w G2N2Ps 1";
  const store=temporaryTsumeStore(t);let searched=0;
  const input={sfen:current,attacker:"black",maxPly:10,targetPly:11,playedPly:1,purpose:"defense",problemId:"tp-unsaved-cache",requestId:"unsaved-cache",confirmAttack:true};
  const service={solve:async()=>{searched+=1;return {status:"mate",distance:10,pv:["8a8c"],nodes:3,complete:true,distanceExact:true,allRepliesComplete:true,selection:"longest-resistance"};}};
  const first=await callSolve(input,{store,service});
  const second=await callSolve({...input,requestId:"unsaved-cache-reuse"},{store,service});
  assert.equal(first.body.status,"mate");assert.equal(second.body.status,"mate");assert.equal(searched,1);assert.equal(second.body.diagnostics.timings.cacheReadMs>=0,true);
});

test("事前解析は部分キャッシュを最終結果にせず、PVを手掛かりに追加探索する",async()=>{
  const partial={status:"mate",distance:1,pv:["R*5b"],nodes:12,complete:true,exact:true,distanceExact:false,selection:"first-proof",source:"cache"};
  let searched=0,verified=null;
  const result=await callSolve({sfen:"3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1",attacker:"black",maxPly:1,targetPly:1,playedPly:0,purpose:"answer",problemId:"tp-partial-cache",requestId:"partial-cache",verify:true,autoRetry:true},
    {store:{getCache:()=>partial,putCache:()=>{},verifyProblem:(_id,value)=>{verified=value;}},service:{solve:async({options})=>{searched+=1;assert.deepEqual(options.preferredPv,["R*5b"]);return {status:"mate",distance:1,pv:["R*5b"],nodes:24,exact:true,complete:true,allRepliesComplete:true,distanceExact:true,selection:"shortest-mate",source:"internal"};}}});
  assert.equal(result.status,200);assert.equal(searched,1);assert.equal(result.body.source,"internal");assert.deepEqual(result.body.attempts.map((item)=>item.source),["cache","internal"]);assert.equal(verified.selection,"shortest-mate");
});

test("完全キャッシュ再利用は探索なしをsourceとattemptsに反映する",async()=>{
  const cached={status:"mate",distance:1,pv:["R*5b"],nodes:24,exact:true,complete:true,allRepliesComplete:true,distanceExact:true,selection:"shortest-mate"};
  let searched=0;
  const result=await callSolve({sfen:"3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1",attacker:"black",maxPly:1,targetPly:1,playedPly:0,purpose:"answer",problemId:"tp-cache-only",requestId:"cache-only",verify:true},
    {store:{getCache:()=>cached,putCache:()=>{},verifyProblem:()=>{}},service:{solve:async()=>{searched+=1;return cached;}}});
  assert.equal(result.status,200);assert.equal(searched,0);assert.equal(result.body.source,"cache");assert.deepEqual(result.body.attempts.map((item)=>item.source),["cache"]);
});

test("未検証の保存解答は返さず、検証要求で内部探索の確定解を取得する",async()=>{
  const sfen="lnS4nl/kS1G5/1ppp+R2p1/p1r3p2/8p/3P1BP2/PPNKp1N1P/1S4S2/L2G4L b G3Pbg2p 1";
  const stale=["8b9a+","9b9a","4f7c","7d7c","G*8b"],exact=["8b9a+","9b9c","7a8b","9c8b","G*9b"];
  let searches=0,verified;
  const store={get:()=>({sfen,verifiedStatus:"provider-trusted",solution:stale,engineName:"provider",engineVersion:"1"}),getCache:()=>null,putCache:()=>{},verifyProblem:(_id,result)=>{verified=result;}};
  const provisional=await callSolve({sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp_58e8bcf419c7fd8e0019c085",requestId:"provisional"},{store,service:{solve:async()=>{searches+=1;return {status:"unknown",pv:[],nodes:0};}}});
  assert.deepEqual(provisional.body.pv,[]);assert.equal(provisional.body.status,"unknown");assert.equal(searches,1);
  const confirmed=await callSolve({sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp_58e8bcf419c7fd8e0019c085",requestId:"confirmed",verify:true},{store,service:{solve:async()=>{searches+=1;return {status:"mate",distance:5,pv:exact,nodes:461,exact:true,complete:true,distanceExact:true,selection:"shortest-mate"};}}});
  assert.deepEqual(confirmed.body.pv,exact);assert.deepEqual(verified.pv,exact);assert.equal(searches,2);
});

test("玉方応手は保存済みの1本のPVで代用せず、全合法応手の探索結果を使う",async()=>{
  const initial="l3k3l/1rsPgg+R2/2b1p4/p1Np4p/1ppS1p3/2P3P2/PPN2P2P/2G1K1S2/+b7L b GSNL3Pnp 1";
  const current="l3k3l/1rsPgg+R2/2bNp4/p1Np4p/1ppS1p3/2P3P2/PPN2P2P/2G1K1S2/+b7L w GSL3Pnp 1";
  let searched=0;
  const result=await callSolve({sfen:current,initialSfen:initial,attacker:"black",maxPly:6,targetPly:7,playedPly:1,purpose:"defense",problemId:"tp_ef209483da462460185ca975",requestId:"all-replies"},{
    store:{get:()=>({sfen:initial,solution:["N*6c","5b6c","P*5b","5a5b","S*4c","5b5a","3b4b"]})},
    service:{solve:async()=>{searched+=1;return {status:"mate",distance:6,pv:["5b6c","P*5b","5a5b","S*4c","5b5a","3b4b"],nodes:99,complete:true,allRepliesComplete:true,distanceExact:true,selection:"longest-resistance",rootMoves:[{move:"5b6c",status:"mate",distance:6,pv:[],nodes:90,complete:true},{move:"7b6c",status:"mate",distance:2,pv:[],nodes:9,complete:true}]};}},
  });
  assert.equal(result.status,200);assert.equal(searched,1);assert.equal(result.body.selection,"longest-resistance");assert.equal(result.body.allRepliesComplete,true);
});

test("内部探索が未確定でUSI未接続ならENGINE_DISCONNECTEDに分類する",async()=>{
  const sfen="lnk6/2g5+R/pG1b3p1/2p2p3/N6Pp/PpP3p1P/3PS4/2K3P2/LN1S5 b RBGS2L2Pgsn3p 1";
  const result=await callSolve({sfen,attacker:"black",maxPly:5,targetPly:5,playedPly:0,purpose:"answer",problemId:"tp_3fbe8b",autoRetry:true},{
    service:{solve:async()=>({status:"unknown",pv:[],nodes:400001,reason:"node-limit",complete:false})},
  });
  assert.equal(result.status,200);assert.equal(result.body.status,"unknown");assert.equal(result.body.failure.code,"ENGINE_DISCONNECTED");
  assert.deepEqual(result.body.attempts.map((item)=>item.source),["internal","internal","usi"]);
});

test("玉方の未確定探索はUSIの合法候補を暫定応手として返すが証明扱いしない",async()=>{
  let calls=0;
  const solved=await solveTsumeWithRetry({generation:"unproven",sfen:"unused",options:{defense:true,maxPly:6,timeoutMs:100,nodeLimit:1000},
    service:{solve:async()=>{calls+=1;return {status:"unknown",pv:[],nodes:1,reason:"timeout",complete:false};}},
    fallback:async()=>({status:"mate",pv:["5i6i"],distance:6,complete:true,distanceExact:false})});
  assert.equal(calls,1);assert.equal(solved.result.status,"unknown");assert.equal(solved.result.complete,false);
  assert.equal(solved.result.provisional,true);assert.equal(solved.result.provisionalMove,"5i6i");
  assert.deepEqual(solved.attempts.map(attempt=>attempt.source),["internal","usi"]);
});

test("玉方キャッシュは距離未確定の旧結果を採用しない",async()=>{
  const current="ln6l/2g4+R1/2pkNp3/p2pN3p/9/2s3P2/P2PPP2P/1S3S3/L+rSgKG2L b B2Pbgn5p 1";
  let calls=0;
  const result=await callSolve({sfen:current,attacker:"white",maxPly:6,targetPly:7,playedPly:1,purpose:"defense"},{
    store:{getCache:()=>({status:"mate",pv:["5i5h"],distance:4,complete:true,distanceExact:false})},
    service:{solve:async()=>{calls+=1;return {status:"mate",pv:["5i6i"],distance:6,nodes:1,complete:true,distanceExact:true};}},
  });
  assert.equal(calls,1);assert.deepEqual(result.body.pv,["5i6i"]);
});

test("規定手数を過ぎても玉方は2手詰より8手詰の最長応手を選ぶ",async()=>{
  const sfen="l7l/9/1r3p3/4+B1ppp/P3PN3/LP5kP/1G1SBP2G/1K7/1N2G3L w G3Pr3s2n6p 1";
  const result=await callSolve({sfen,attacker:"black",maxPly:1,targetPly:11,playedPly:13,purpose:"defense",problemId:"tp_f69eb003d105ff0bbdd17020",requestId:"d17020-longest",timeoutMs:5000,nodeLimit:400000,allowEngineFallback:false},{service:new TsumeService()});
  assert.equal(result.body.status,"mate");
  assert.equal(result.body.pv[0],"2f3g");
  assert.equal(result.body.distance,8);
  assert.equal(result.body.distanceExact,true);
  assert.equal(result.body.selection,"longest-resistance");
  assert.deepEqual(result.body.rootMoves.map(reply=>reply.distance),[2,4,8]);
});

test("応手Workerはサーバー強制停止前に探索結果と局面数を返す",async()=>{
 const result=await solveTsumeWithRetry({service:new TsumeService(),generation:"deadline-result",sfen:"3+P3+Rl/5s1B1/1s1gppk1p/2P3p2/1P+r3np1/p4P3/1G2P1P1P/3+p3K1/LN3+bSNL w GNL4Pgs 1",options:{attacker:"black",defense:true,maxPly:12,timeoutMs:1000,nodeLimit:400000},totalBudgetMs:1000});
 assert.ok(result.result.nodes>0);
 assert.equal(result.attempts.length,1);
 assert.ok(result.attempts[0].workerElapsedMs>0);
});

test("応手の時間切れは完了済み分岐を引き継いで再探索する",async()=>{
 let calls=0;
 const reply={move:"3c2c",status:"mate",distance:8,complete:true,distanceExact:true};
 const result=await solveTsumeWithRetry({service:{solve:async({options,deadlineAt})=>{
  assert.ok(deadlineAt>Date.now());calls++;
  if(calls===1)return {status:"unknown",reason:"timeout",provisionalMove:"3c2c",rootMoves:[reply],nodes:10};
  assert.deepEqual(options.knownRootMoves,[reply]);
  return {status:"mate",pv:["3c2d"],nodes:20};
 }},generation:"bounded-defense-retry",sfen:"fixture",options:{defense:true,timeoutMs:1000,nodeLimit:400000},autoRetry:true,totalBudgetMs:2000});
 assert.equal(calls,2);assert.equal(result.result.status,"mate");
});

test("時間切れ後の同局面再解析はWorkerの確認済み部分を再利用する",async()=>{
 const service=new TsumeService();
 const sfen="3+P3+Rl/5s1B1/1s1gppk1p/2P3p2/1P+r3np1/p4P3/1G2P1P1P/3+p3K1/LN3+bSNL w GNL4Pgs 1";
 const options={attacker:"black",defense:true,maxPly:12,timeoutMs:200,nodeLimit:400000};
 const first=await service.solve({generation:"resume-first",sfen,options});
 assert.equal(first.status,"unknown");
 const next=await service.solve({generation:"resume-next",sfen,options:{...options,timeoutMs:10000}});
 assert.ok(next.reusedSearchEntries>0);
 assert.equal(next.status,"mate");assert.equal(next.pv[0],"3c2d");
 const different=await service.solve({generation:"resume-other",sfen:"l7l/9/1r3p3/4+B1ppp/P3PN3/LP5kP/1G1SBP2G/1K7/1N2G3L w G3Pr3s2n6p 1",options:{...options,timeoutMs:200}});
 assert.equal(different.reusedSearchEntries,0);
});


test("玉方の再探索は60秒の全体上限内で残り時間を使う",async()=>{
 let calls=0;
 const result=await solveTsumeWithRetry({service:{solve:async({options})=>{
  calls++;
  if(calls===1)return {status:"unknown",reason:"timeout",nodes:10};
  assert.ok(options.timeoutMs>30_000&&options.timeoutMs<=60_000);
  return {status:"mate",pv:["3c2d"],nodes:20};
 }},generation:"defense-budget",sfen:"fixture",options:{defense:true,timeoutMs:5000,nodeLimit:400000},autoRetry:true,totalBudgetMs:60_000});
 assert.equal(calls,2);assert.equal(result.result.status,"mate");
});


test("玉方の自動継続は3回までで全体予算を超えない",async()=>{
 let calls=0;
 const result=await solveTsumeWithRetry({service:{solve:async()=>{calls++;return {status:"unknown",reason:"timeout",nodes:1};}},
 generation:"defense-attempt-cap",sfen:"fixture",options:{defense:true,timeoutMs:1000,nodeLimit:1000},autoRetry:true,totalBudgetMs:90_000});
 assert.equal(calls,3);assert.equal(result.attempts.length,3);
 assert.equal(result.result.status,"unknown");
});

test("#cfdaf7は実Workerの規定手数内逃れを返し、全応手の検証済みキャッシュへ保存しない",async()=>{
 const sfen="2b5l/P1pr5/Kl1sp1g1p/5p1s1/3G3kP/1P1PPP1p1/3S1N1P1/2G6/1N6+n b BGL2Prsnl4p 1";
 const service=new TsumeService();let writes=0;
 const result=await callSolve({sfen,attacker:"white",maxPly:8,targetPly:9,playedPly:1,purpose:"defense",problemId:"cfdaf7",timeoutMs:5000,nodeLimit:400000,allowEngineFallback:false},{
  service,store:{get:()=>({matePly:9}),putCache:()=>{writes++;}},
 });
 assert.equal(result.status,200);assert.equal(result.body.status,"nomate");
 assert.equal(result.body.selection,"bounded-escape");assert.equal(result.body.exactWithinLimit,true);
 assert.equal(result.body.survivesPly,8);assert.equal(result.body.failure,undefined);assert.equal(writes,0);
});

test("時間指定の練習応手は合法手だけを返し証明キャッシュへ保存しない",async()=>{
  const sfen="B6gl/R6+N1/k2gp4/p1p1sN+S2/1R7/1PP1P1G1p/P1NP1P2P/2GS5/L2K4L w SN7Pbl 1";
  const body={sfen,attacker:"black",maxPly:1,targetPly:5,playedPly:5,purpose:"defense",training:true,timeoutMs:3000,requestId:"practice",generation:"practice-generation"};
  let saved=0,options;
  const overrides={store:{getCache:()=>{throw Error("must not read proof cache");},putCache:()=>saved++,verifyProblem:()=>saved++},engineFallback:{solveTsumeFallback:async request=>{options=request.options;return {status:"practice",pv:["9c9b"],nodes:123};}}};
  const result=await callSolve(body,overrides);
  assert.equal(result.status,200);assert.equal(options.training,true);assert.equal(options.timeoutMs,3000);
  assert.equal(result.body.selection,"time-budget-play");assert.equal(result.body.complete,false);assert.equal(result.body.exact,false);assert.equal(saved,0);
  const invalid=await callSolve(body,{...overrides,engineFallback:{solveTsumeFallback:async()=>({status:"practice",pv:["1a1b"],nodes:1})}});
  assert.equal(invalid.body.code,"INVALID_RESPONSE");assert.equal(saved,0);
});

test("詰将棋の練習応手は無駄合だけの局面で詰みを返す",async()=>{
  const sfen="6pk1/6l1p/6B2/9/9/7L1/9/9/K8 w S2rb4g3s4n2l16p 1";
  let called=false;
  const result=await callSolve({sfen,attacker:"black",maxPly:1,targetPly:1,playedPly:1,purpose:"defense",training:true},{
    engineFallback:{solveTsumeFallback:async()=>{called=true;}},
  });
  assert.equal(result.status,200);assert.equal(result.body.status,"mate");
  assert.deepEqual(result.body.pv,[]);assert.equal(result.body.distance,0);assert.equal(called,false);
});


test("保存PVの全応手検証と解答が実SQLiteの証明を共有する",async(t)=>{
  const sfen="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
  const proof={status:"mate",distance:1,pv:["R*5b"],nodes:10,complete:true,exact:true,distanceExact:true,allRepliesComplete:true,selection:"shortest-mate"};
  const store=temporaryTsumeStore(t);let searches=0;
  const problem=store.upsertProblem({sfen,attacker:'black',matePly:1,sourceType:'public',solution:['R*5b'],verifiedStatus:'provider-trusted'});
  const service={solve:async(payload)=>{searches++;assert.equal(payload.background,true);assert.equal(payload.options.iterative,true);assert.equal(payload.options.stopAtFirstMate,false);assert.deepEqual(payload.options.preferredPv,["R*5b"]);return proof;}};
  const input={sfen,initialSfen:sfen,attacker:"black",maxPly:1,targetPly:1,playedPly:0,problemId:problem.id,verify:true,stopAtFirstMate:false};
  const prepared=await callSolve({...input,purpose:"background-answer"},{store,service});
  assert.equal(prepared.body.allRepliesComplete,true);assert.equal(searches,1);assert.deepEqual(store.get(problem.id).solution,proof.pv);assert.equal(store.get(problem.id).verifiedStatus,"verified");
  const answer=await callSolve({...input,purpose:"answer"},{store,service});
  assert.equal(answer.body.source,"cache");assert.equal(searches,1);assert.deepEqual(answer.body.pv,proof.pv);
});

test("解答は読み筋を即送信し、その後の更新も証明キャッシュには保存しない",async()=>{
  const sfen="l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1Pn/P2P2P1K/B2S3gP/4G4/L1R5L w S3N5Pp 108";
  const pv=["4e3f","1f1e","1c1d"],events=[];
  let savedAnswer={depth:1,pv:[]};
  const req=Readable.from([JSON.stringify({sfen,initialSfen:sfen,attacker:"white",maxPly:3,targetPly:3,playedPly:0,
    problemId:"stream-fixture",requestId:"stream-answer",generation:"stream-test",purpose:"background-answer",stream:true})]);req.method="POST";
  const res={writeHead(status,headers){assert.equal(status,200);assert.match(headers["Content-Type"],/ndjson/);},
    write(line){events.push(JSON.parse(line));},end(line){this.write(line);}};
  await handleTsumeApi(req,res,new URL("http://localhost/api/tsume/solve"),{
    store:{get:()=>({sfen,solution:[]}),putLiveAnalysis:(_sfen,_ply,_attacker,_engine,result)=>{savedAnswer=result;},putCache:()=>assert.fail("candidate must not be cached as proof"),verifyProblem:()=>assert.fail("candidate must not verify problem")},
    service:{solve:()=>assert.fail("answer must not wait for full minimax")},extraction:{},publicImport:{},
    engineFallback:{solveTsumeFallback:async({onUpdate,options})=>{
      assert.equal(options.liveAnswer,true);assert.equal(options.background,true);onUpdate({pv,depth:10,nodes:100});
      assert.deepEqual(events.map(event=>event.type),["update"]);
      onUpdate({pv,depth:20,nodes:200});
      assert.deepEqual(events.map(event=>event.type),["update","update"]);
      return {pv,depth:20,nodes:200};
    }},
  });
  assert.equal(events[0].type,"update");
  assert.equal(events[0].result.depth,10);assert.deepEqual(events[0].result.pv,pv);
  assert.equal(events[1].type,"update");assert.equal(events[1].result.depth,20);
  assert.deepEqual(events.map(event=>event.type),["update","update","result"]);assert.equal(events.at(-1).result.complete,false);
  assert.equal(events.at(-1).result.distanceExact,false);
  assert.equal(savedAnswer.depth,20);assert.deepEqual(savedAnswer.pv,pv);
});

test("読み筋の受信後にエンジンが失敗しても取得済みの手順を保持する",async()=>{
  const sfen="l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1Pn/P2P2P1K/B2S3gP/4G4/L1R5L w S3N5Pp 108";
  const pv=["4e3f","1f1e","1c1d"],events=[];
  const req=Readable.from([JSON.stringify({sfen,initialSfen:sfen,attacker:"white",maxPly:3,targetPly:3,playedPly:0,
    problemId:"stream-failure",requestId:"stream-failure",generation:"stream-failure",purpose:"answer",stream:true})]);req.method="POST";
  const res={writeHead(){},write(line){events.push(JSON.parse(line));},end(line){this.write(line);}};
  await handleTsumeApi(req,res,new URL("http://localhost/api/tsume/solve"),{
    store:{get:()=>null,putCache:()=>assert.fail("not a proof")},service:{solve:()=>assert.fail("must stream")},extraction:{},publicImport:{},
    engineFallback:{solveTsumeFallback:async({onUpdate})=>{onUpdate({pv,depth:12,nodes:300});throw new Error("engine stopped");}},
  });
  assert.deepEqual(events.at(-1).result.pv,pv);
  assert.equal(events.at(-1).result.complete,false);
});

test("廃止した一括事前解析は保存せず拒否する",async()=>{
  const result=await callSolve({requestId:"preanalysis-old",sfen:"broken"},{store:{putCache:()=>assert.fail("must not save")}});
  assert.equal(result.status,410);
});

test("ヒントの時間切れはヒント用メッセージになり、元の問題の検証状態を書き換えない",async()=>{
  const sfen="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
  let writes=0;
  const store={getCache:()=>null,putCache:()=>{},verifyProblem:()=>{writes++;}};
  const timeout=await callSolve({sfen,attacker:"black",maxPly:1,targetPly:3,playedPly:2,problemId:"hint-current",purpose:"hint",verify:true,allowEngineFallback:false},{
    store,service:{solve:async()=>({status:"unknown",pv:[],complete:false,reason:"timeout",nodes:0})},
  });
  assert.equal(timeout.status,200);assert.equal(timeout.body.failure.code,"TIMEOUT");
  assert.match(timeout.body.failure.userMessage,/ヒント/);assert.doesNotMatch(timeout.body.failure.userMessage,/応手/);
  const noMate=await callSolve({sfen,attacker:"black",maxPly:1,targetPly:3,playedPly:2,problemId:"hint-current",purpose:"hint",verify:true,allowEngineFallback:false},{
    store,service:{solve:async()=>({status:"nomate",pv:[],complete:true,exact:true,distanceExact:true,selection:"no-checking-mate",nodes:1})},
  });
  assert.equal(noMate.status,200);assert.equal(noMate.body.status,"nomate");assert.equal(writes,0);
});

test('必死の練習応手は非王手の片玉局面でもAIが合法手を選び、証明とは分離する',async()=>{
  const sfen='5+B1nl/6S1k/6pp1/8p/9/9/9/9/9 w G2rb3g3s3n3l15p 1';
  let calls=0;
  const engineFallback={solveTsumeFallback:async({sfen:actual,options})=>{
    assert.equal(actual,sfen);assert.equal(options.training,true);calls++;
    return {status:'practice',pv:['G*2b'],complete:false,selection:'time-budget-play',nodes:10};
  }};
  const result=await callSolve({sfen,attacker:'black',purpose:'hisshi-defense',training:true,playedPly:1,maxPly:11},{engineFallback});
  assert.equal(result.status,200);assert.equal(result.body.status,'practice');assert.deepEqual(result.body.pv,['G*2b']);assert.equal(result.body.complete,false);assert.equal(calls,1);
  for(const input of [
    {sfen:sfen.replace(' w ',' b '),attacker:'black',purpose:'hisshi-defense'},
    {sfen,attacker:'white',purpose:'hisshi-defense'},
    {sfen:sfen.replace('/9 w ','/K8 w '),attacker:'black',purpose:'hisshi-defense'},
  ]){const invalid=await callSolve(input,{engineFallback});assert.notEqual(invalid.status,200);}
  assert.equal(calls,1);
});
