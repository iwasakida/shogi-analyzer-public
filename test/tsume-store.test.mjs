import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTsumeStore, hasReusableTsumeSolution, selectWeightedTsumeProblem } from "../lib/tsume-store.mjs";
import { TSUME_SOLVER_VERSION } from "../lib/tsume-solver.mjs";
import { TsumeExtractionManager } from "../lib/tsume-extraction.mjs";

const one = "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";

test("文字化けした旧棋譜の出典は一覧と問題画面で安全な表示にする", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-source-"));
  const store = createTsumeStore(join(dir, "db.sqlite"));
  const broken = store.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", sourceName: "貼り付���", blackName: "だい�", whiteName: "相手", verifiedStatus: "verified" });
  store.upsertProblem({ sfen: one.replace(" b R ", " b 2R "), matePly: 1, sourceType: "history", sourceName: "貼り付け", verifiedStatus: "verified" });
  assert.equal(store.get(broken.id).sourceName, "実戦の局面");
  assert.equal(store.get(broken.id).blackName, "");
  assert.equal(store.get(broken.id).whiteName, "相手");
  assert.deepEqual(new Set(store.index({}).items.map(item => item.sourceName)), new Set(["実戦の局面", "貼り付け"]));
  store.close();
});

test("作品の検証履歴は局面と解答の当時の状態を保持する", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-compose-history-"));
  const store = createTsumeStore(join(dir, "db.sqlite"));
  const problem = store.upsertProblem({ sfen: one, matePly: 1, sourceType: "composed", solution: ["R*5b"] });
  store.recordComposeVerification(problem.id, { status: "unknown", engine: "test", ruleVersion: "1" });
  store.recordComposeVerification(problem.id, { status: "complete", engine: "test", ruleVersion: "2" });
  const history = store.listComposeVerifications(problem.id);
  assert.equal(history.length, 2);
  assert.equal(history[0].verification.ruleVersion, "2");
  assert.equal(history[1].verification.status, "unknown");
  assert.deepEqual(history[1].snapshot.solution, ["R*5b"]);
  assert.equal(store.exportData().composeVerifications.length, 2);
  assert.throws(() => store.recordComposeVerification("missing", {}));
  store.close();
});

test("個人用バックアップから検証履歴を重複せず統合する", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-compose-backup-"));
  const source = createTsumeStore(join(dir, "source.sqlite"), { progressFile: join(dir, "source-progress.sqlite") });
  const problem = source.upsertProblem({ sfen: one, matePly: 1, sourceType: "composed", solution: ["R*5b"] });
  source.recordComposeVerification(problem.id, { status: "unknown" });
  const backup = source.exportData();
  const target = createTsumeStore(join(dir, "target.sqlite"), { progressFile: join(dir, "target-progress.sqlite") });
  target.importData(backup); target.importData(backup);
  assert.equal(target.listComposeVerifications(problem.id).length, 1);
  const guest = createTsumeStore(join(dir, "guest.sqlite"), { progressFile:join(dir, "guest-progress.sqlite"), restoreSharedProblems:false });
  guest.importData(backup);
  assert.equal(guest.get(problem.id), undefined);
  assert.deepEqual(guest.exportData().progress, backup.progress);
  assert.equal(guest.listComposeVerifications(problem.id).length, 0);
  guest.close(); target.close(); source.close();
});

test("有効な保存手順だけを解析済みとして3倍重みで選ぶ", () => {
  const unsaved = { id: "unsaved", sfen: one, attacker: "black", matePly: 1, solution: [], verifiedStatus: "provider-trusted" };
  const saved = { id: "saved", sfen: one, attacker: "black", matePly: 1, solution: ["R*5b"], verifiedStatus: "verified" };
  const invalid = { ...saved, id: "invalid", solution: ["R*5c"] };
  assert.equal(hasReusableTsumeSolution(unsaved), false);
  assert.equal(hasReusableTsumeSolution(saved), true);
  assert.equal(hasReusableTsumeSolution(invalid), false);
  assert.equal(selectWeightedTsumeProblem([unsaved, saved], () => 0.249).id, "unsaved");
  assert.equal(selectWeightedTsumeProblem([unsaved, saved], () => 0.25).id, "saved");
  assert.equal(selectWeightedTsumeProblem([unsaved], () => 0.99).id, "unsaved");
  assert.equal(selectWeightedTsumeProblem([saved], () => 0.99).id, "saved");
  assert.equal(selectWeightedTsumeProblem([], () => 0), null);
  assert.equal(selectWeightedTsumeProblem([invalid, unsaved], () => 0.5).id, "unsaved");
});

test("同一SFENは手数番号に関係なく重複登録されない", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-store-")), store = createTsumeStore(join(dir, "db.sqlite"));
  store.upsertProblem({ sfen: one, matePly: 1, sourceType: "history" }); store.upsertProblem({ sfen: one.replace(/ 1$/, " 42"), matePly: 1, sourceType: "public" });
  assert.equal(store.counts().total, 1); store.close();
});

test("問題一覧はoffsetでページングして対象を循環できる",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-page-")),store=createTsumeStore(join(dir,"db.sqlite"));
  for(const hand of ["R","2R","3R"])store.upsertProblem({sfen:`3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b ${hand} 1`,matePly:1,sourceType:"public",verifiedStatus:"provider-trusted"});
  assert.equal(store.list({limit:2,offset:0}).length,2); assert.equal(store.list({limit:2,offset:2}).length,1); store.close();
});

test("13手詰以上は履歴と公開をまとめて出題し、状態別の件数も一致する",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-long-")),store=createTsumeStore(join(dir,"db.sqlite"));
  const base="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b ";
  store.upsertProblem({sfen:`${base}R 1`,matePly:11,sourceType:"public",verifiedStatus:"verified"});
  store.upsertProblem({sfen:`${base}2R 1`,matePly:13,sourceType:"history",verifiedStatus:"verified"});
  store.upsertProblem({sfen:`${base}3R 1`,matePly:15,sourceType:"public",verifiedStatus:"verified"});
  store.upsertProblem({sfen:`${base}4R 1`,matePly:17,sourceType:"history",verifiedStatus:"pending"});
  store.upsertProblem({sfen:`${base}5R 1`,matePly:19,sourceType:"public",verifiedStatus:"provider-trusted"});
  const long=store.list({minMatePly:13});
  assert.deepEqual(long.map(problem=>problem.matePly).sort((a,b)=>a-b),[13,15]);
  assert.equal(store.stats().availability["13+"].all.all,2);
  assert.equal(store.stats().availability["13+"].history.unattempted,1);
  assert.ok(store.random({minMatePly:13}).matePly>=13);
  store.close();
});

test("棋譜読込履歴からバックグラウンド抽出して出題・進捗保存", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-extract-")), history = join(dir, "history.json"), db = join(dir, "db.sqlite");
  writeFileSync(history, JSON.stringify([{ id: "game-1", source: "fixture.kif", positions: [{ sfen: one }] }]), "utf8");
  const manager = new TsumeExtractionManager({ historyFile: history, dbFile: db }); manager.start({ maxPly: 1, timeoutMs: 3000, problemLimit: 10 });
  for (let i = 0; i < 100 && manager.getState().status === "running"; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(manager.getState().status, "done"); assert.equal(manager.getState().found, 1);
  const store = createTsumeStore(db), problem = store.random({ source: "history", matePly: 1 }); assert.ok(problem); store.updateProgress(problem.id, { status: "correct", attempt: true, elapsedMs: 1234, hintUsed: true });
  assert.equal(store.get(problem.id).status, "correct"); assert.equal(store.get(problem.id).attempts, 1); store.close();
});

test("抽出は不完全な詰みキャッシュを再探索してから検証済み問題にする", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-extract-partial-")), history = join(dir, "history.json"), db = join(dir, "db.sqlite");
  writeFileSync(history, JSON.stringify([{ id: "game-partial", positions: [{ sfen: one }] }]), "utf8");
  const store = createTsumeStore(db);
  store.putCache(one, 1, { status: "mate", distance: 1, pv: ["R*5b"], nodes: 1, complete: false, exact: false }, "black", true);
  store.close();
  const manager = new TsumeExtractionManager({ historyFile: history, dbFile: db });
  manager.start({ maxPly: 1, timeoutMs: 3000, problemLimit: 1 });
  for (let i = 0; i < 100 && manager.getState().status === "running"; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(manager.getState().status, "done");
  assert.equal(manager.getState().found, 1);
  const saved = createTsumeStore(db);
  assert.equal(saved.list({ source: "history" })[0].verifiedStatus, "verified");
  saved.close();
});

test("抽出を中断した後の古い通知は状態を上書きしない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-extract-cancel-")), history = join(dir, "history.json"), db = join(dir, "db.sqlite");
  writeFileSync(history, "[]", "utf8");
  const manager = new TsumeExtractionManager({ historyFile: history, dbFile: db });
  manager.start();
  const worker = manager.worker;
  manager.cancel();
  worker.emit("message", { type: "done", processed: 1, found: 1 });
  assert.equal(manager.getState().status, "cancelled");
  assert.equal(manager.getState().found, 0);
  await worker.terminate();
});

test("公開問題は状態・手数別に集計しverifiedだけを通常出題",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-status-")),store=createTsumeStore(join(dir,"db.sqlite"));
  const base="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b ";
  for(const [hand,verifiedStatus] of [["R","verified"],["2R","pending"],["3R","unknown"],["4R","rejected"]]) store.upsertProblem({sfen:`${base}${hand} 1`,matePly:3,sourceType:"public",verifiedStatus});
  const stats=store.stats();
  assert.deepEqual({total:stats.total,public:stats.public,verified:stats.verified,pending:stats.pending,unknown:stats.unknown,rejected:stats.rejected},{total:4,public:4,verified:1,pending:1,unknown:1,rejected:1});
  for(const matePly of [3,7]) {
    if(matePly===7)for(const [hand,verifiedStatus] of [["R","verified"],["2R","pending"],["3R","unknown"],["4R","rejected"]])store.upsertProblem({sfen:base.replace('4K4','3K5')+hand+' 1',matePly,sourceType:'public',verifiedStatus,sourceId:'mate7.sfen',sourcePly:1});
    // Different hand counts keep the second bucket distinct from the first one.
    const bucket=store.stats().byMatePly[String(matePly)];
    assert.equal(bucket.available,1);assert.equal(bucket.public,4);
    const problem=store.random({source:'public',matePly});
    assert.equal(problem.matePly,matePly);assert.equal(problem.verifiedStatus,'verified');
    assert.equal(store.list({source:'public',matePly}).length,1);
  }
  store.close();
});

test("provider-trusted公開問題は出題可能だが独自検証済みと区別する",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-trusted-")),store=createTsumeStore(join(dir,"db.sqlite"));
  store.upsertProblem({sfen:one,matePly:7,sourceType:"public",verifiedStatus:"provider-trusted",sourceId:"mate7.sfen"});
  const problem=store.random({source:"public",matePly:7}),stats=store.stats();
  assert.equal(problem.verifiedStatus,"provider-trusted"); assert.equal(stats.providerTrusted,1); assert.equal(stats.verified,0);
  assert.equal(stats.availability["7"].all.all,1);assert.equal(stats.availability["7"].public.unattempted,1);assert.equal(stats.availability["7"].history,undefined);
  store.updateProgress(problem.id,{status:"wrong",attempt:true});const retried=store.stats();assert.equal(retried.availability["7"].all.unattempted,0);assert.equal(retried.availability["7"].public.wrong,1);
  store.verifyProblem(problem.id,{status:"unknown",pv:[],nodes:10,reason:"timeout",exact:false});
  assert.equal(store.get(problem.id).verifiedStatus,"provider-trusted");
  store.verifyProblem(problem.id,{status:"mate",pv:["G*5b"],nodes:10,exact:false,distanceExact:false,selection:"first-proof"});
  assert.equal(store.get(problem.id).verifiedStatus,"provider-trusted");assert.deepEqual(store.get(problem.id).solution,[]);
  store.putCache(problem.sfen,problem.matePly,{status:"unknown",pv:[],nodes:10,reason:"timeout"},problem.attacker,true);
  assert.equal(store.getCache(problem.sfen,problem.matePly,problem.attacker,true),null);
  store.close();
});

test("USIのfirst-proofと未確認PVはverifiedへ進めず、verified結果も降格しない",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-proof-guard-")),store=createTsumeStore(join(dir,"db.sqlite"));
  const problem=store.upsertProblem({sfen:one,matePly:1,sourceType:"public",verifiedStatus:"provider-trusted"});
  store.verifyProblem(problem.id,{status:"mate",distance:1,pv:["R*5b"],nodes:10,complete:true,allRepliesComplete:false,distanceExact:false,selection:"first-proof",source:"usi"});
  assert.equal(store.get(problem.id).verifiedStatus,"provider-trusted");assert.deepEqual(store.get(problem.id).solution,[]);
  const incomplete={status:"mate",distance:1,pv:["R*5b"],nodes:10,exact:true,complete:true,allRepliesComplete:false,distanceExact:true,selection:"shortest-mate"};
  store.verifyProblem(problem.id,incomplete); assert.equal(store.get(problem.id).verifiedStatus,"provider-trusted");
  const complete={...incomplete,allRepliesComplete:true}; store.verifyProblem(problem.id,complete); assert.equal(store.get(problem.id).verifiedStatus,"verified");
  store.verifyProblem(problem.id,{status:"nomate",pv:[],nodes:1,exact:true,complete:true,distanceExact:true,selection:"no-checking-mate"});
  assert.equal(store.get(problem.id).verifiedStatus,"verified"); assert.deepEqual(store.get(problem.id).solution,["R*5b"]);
  store.close();
});

test("各探索方針の完全キャッシュは部分結果で上書きしない",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-cache-guard-")),store=createTsumeStore(join(dir,"db.sqlite"));
  try {
    for(const [iterative,policy,selection] of [[true,"iterative-shortest","shortest-mate"],[false,"full-minimax-distance","longest-resistance"]]) {
      const complete={status:"mate",distance:1,pv:["R*5b"],nodes:10,exact:iterative,complete:true,allRepliesComplete:true,distanceExact:true,selection};
      store.putCache(one,1,complete,"black",iterative,policy);
      store.putCache(one,1,{...complete,allRepliesComplete:false,distanceExact:false,selection:"first-proof",nodes:99},"black",iterative,policy);
      const cached=store.getCache(one,1,"black",iterative,policy);
      assert.equal(cached.allRepliesComplete,true);assert.equal(cached.distanceExact,true);assert.equal(cached.nodes,10);
    }
  } finally {store.close();}
});

test("最長抵抗キャッシュは探索方針で分離し、完全性と全応手を保存する",()=>{
  const dir=mkdtempSync(join(tmpdir(),"tsume-cache-policy-")),store=createTsumeStore(join(dir,"db.sqlite"));
  const result={status:"mate",distance:4,remainingHandPieces:0,pv:["4c5d","N*6f","5d4c","S*4d"],nodes:594,complete:true,allRepliesComplete:true,distanceExact:true,
    selection:"longest-resistance",bestMoveCount:1,rootMoves:[
      {move:"4c5c",status:"mate",distance:2,remainingHandPieces:1,pv:["4c5c","6a6c"],nodes:145,complete:true},
      {move:"4c5d",status:"mate",distance:4,remainingHandPieces:0,pv:["4c5d","N*6f","5d4c","S*4d"],nodes:449,complete:true},
    ]};
  store.putCache(one,4,result,"black",false,"full-minimax-distance");
  const cached=store.getCache(one,4,"black",false,"full-minimax-distance");
  assert.equal(cached.version,TSUME_SOLVER_VERSION);assert.equal(cached.complete,true);assert.equal(cached.distanceExact,true);
  assert.equal(cached.remainingHandPieces,0);
  assert.equal(cached.selection,"longest-resistance");assert.deepEqual(cached.rootMoves,result.rootMoves);
  assert.equal(store.getCache(one,4,"black",false,"first-proof"),null);
  assert.equal(store.getCache(one,5,"black",false,"full-minimax-distance"),null);
  assert.equal(store.getCache(one,4,"white",false,"full-minimax-distance"),null);
  store.putCache(one,4,result,"black",false,"full-minimax-distance",{timeoutMs:20000,nodeLimit:400000});
  assert.ok(store.getCache(one,4,"black",false,"full-minimax-distance",{timeoutMs:20000,nodeLimit:400000}));
  assert.ok(store.getCache(one,4,"black",false,"full-minimax-distance",{timeoutMs:60000,nodeLimit:2000000}));
  store.close();
});

test("自動作成の作品は出題元『作品』で選べ、起動時の登録は重複しない", async () => {
  const { importComposedTsume, loadComposedTsume } = await import("../lib/tsume-composed.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tsume-composed-"));
  const store = createTsumeStore(join(dir, "tsume.sqlite"));
  const problems = loadComposedTsume().slice(0, 2);
  assert.equal(problems.length, 2);
  const first=importComposedTsume(store,{problems:[...problems,{...problems[0],solution:['invalid']}]});
  assert.equal(first.imported,2);assert.equal(first.skipped,1);
  assert.equal(importComposedTsume(store, { problems }).upToDate, true);
  store.upsertProblem({ sfen: one, matePly: 1, sourceType: "public", providerId: "yaneuraou-tsume-5m", verifiedStatus: "verified", solution: ["R*5b"] });
  const composed = store.list({ source: "composed" });
  assert.equal(composed.length, 2);
  assert.ok(composed.every((item) => item.sourceType === "composed" && item.conditions.hideAttackerKing && item.solution.length === 3 && item.sourceNumber >= 1));
  assert.equal(store.list({ source: "practical" }).length, 1);
  const renumbered=importComposedTsume(store,{problems:problems.map((item,i)=>({...item,number:7+i}))});
  assert.equal(renumbered.removed,0);assert.equal(store.list({source:'composed'}).length,2);
  assert.equal(store.list({source:'composed'}).find(item=>item.sfen===problems[0].sfen).sourceNumber,7);
  const stats = store.stats();
  assert.equal(stats.composed ?? store.counts().composed, 2);
  assert.equal(stats.availability["3"].composed.all, 2);
  assert.equal(stats.availability["3"].practical, undefined);
  assert.equal(stats.availability["1"].practical.all, 1);
  assert.equal(store.random({ source: "composed", matePly: 3 }).sourceType, "composed");
  store.close();
});

test("作品を出題から外しても挑戦記録は残り、残った作品の番号を更新する", async () => {
  const { importComposedTsume, loadComposedTsume } = await import("../lib/tsume-composed.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tsume-composed-progress-"));
  const store = createTsumeStore(join(dir, "tsume.sqlite"));
  const problems = loadComposedTsume().slice(0, 2);
  importComposedTsume(store, { problems });
  const [removed, retained] = problems.map((p) => store.list({ source: "composed" }).find((r) => r.sfen === p.sfen));
  store.updateProgress(removed.id, { status: "correct", attempt: true });
  store.updateProgress(retained.id, { status: "wrong", attempt: true });
  assert.equal(importComposedTsume(store, { problems: [{ ...problems[1], number: 1 }] }).removed, 1);
  assert.equal(store.get(removed.id).status, "correct");
  assert.equal(store.get(removed.id).verifiedStatus, "rejected");
  assert.equal(store.get(retained.id).status, "wrong");
  assert.equal(store.get(retained.id).sourceNumber, 1);
  assert.deepEqual(store.list({ source: "composed" }).map((r) => r.id), [retained.id]);
  assert.equal(importComposedTsume(store, { problems: [{ ...problems[1], number: 1 }] }).upToDate, true);
  store.close();
});

test("作品の出題停止は再取込後も維持され挑戦記録も残る", async () => {
  const { importComposedTsume, loadComposedTsume } = await import("../lib/tsume-composed.mjs");
  const dir = mkdtempSync(join(tmpdir(), "tsume-compose-excluded-"));
  const store = createTsumeStore(join(dir, "db.sqlite"));
  const problems = loadComposedTsume().slice(0, 2);
  importComposedTsume(store, { problems });
  const target = store.list({ source: "composed" }).find(p => p.sfen === problems[0].sfen);
  store.updateProgress(target.id, { status: "correct", attempt: true });
  store.excludeComposeProblem(target.id, "review-replaced");
  store.importData(store.exportData());
  assert.equal(store.get(target.id).verificationReason,"review-replaced");
  importComposedTsume(store, { problems });
  assert.equal(store.get(target.id).verifiedStatus, "rejected");
  assert.equal(store.get(target.id).status, "correct");
  assert.equal(store.list({ source: "composed" }).length, 1);
  assert.equal(store.restoreComposeProblem(target.id), null);
  store.recordComposeVerification(target.id, { status: "checked", ruleVersion: "test" });
  assert.equal(store.restoreComposeProblem(target.id).verifiedStatus, "verified");
  assert.equal(store.get(target.id).status, "correct");
  store.close();
});

test("次の問題は直前に出した問題を除く（候補が1問だけならそのまま出す）", () => {
  const store = createTsumeStore(join(mkdtempSync(join(tmpdir(), "tsume-exclude-")), "db.sqlite"));
  const a = store.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", verifiedStatus: "verified", solution: ["R*5b"] });
  assert.equal(store.random({ matePly: 1, exclude: a.id }).id, a.id);
  const b = store.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b B 1", matePly: 1, sourceType: "history", verifiedStatus: "verified", solution: ["B*5b"] });
  for (let i = 0; i < 30; i += 1) assert.equal(store.random({ matePly: 1, exclude: a.id }).id, b.id);
  store.close();
});

test("問題一覧は挑戦状況・手数・タグ（すべて含む）で絞り、状況ごとの件数とタグの件数を返す", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-index-"));
  const store = createTsumeStore(join(dir, "db.sqlite"));
  const add = (sfen, matePly, tags, score) => store.upsertProblem({ sfen, matePly, sourceType: "composed", verifiedStatus: "verified", solution: ["R*5b"], conditions: { tags, score } });
  const a = add(one, 1, ["簡素な詰め上がり", "捨て駒"], 12);
  const b = add("3lkl3/3p1p3/4G4/9/9/9/9/9/3K5 b R 1", 9, ["簡素な詰め上がり"], 4);
  add("3lkl3/3p1p3/4G4/9/9/9/9/9/2K6 b B 1", 13, ["一色詰"]);
  store.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/1K7 b G 1", matePly: 3, sourceType: "composed", verifiedStatus: "unverified", conditions: { tags: ["一色詰"] } });
  store.updateProgress(a.id, { status: "wrong", attempt: true });
  store.updateProgress(b.id, { status: "correct", attempt: true });
  const all = store.index({});
  assert.deepEqual(store.index({ sort: "score", limit: 2 }).items.map(item => item.score), [12, 4]);
  assert.deepEqual(store.index({ sort: "score", offset: 2 }).items.map(item => item.score), [null]);
  assert.equal(all.total, 3); // 出題できない問題は含めない
  assert.deepEqual(all.statusCounts, { all: 3, unattempted: 1, wrong: 1, correct: 1 });
  assert.equal(all.tagCounts["簡素な詰め上がり"], 2);
  const tagged = store.index({ tags: "簡素な詰め上がり,捨て駒" });
  assert.deepEqual(tagged.items.map((item) => item.id), [a.id]);
  assert.deepEqual(tagged.items[0].tags, ["簡素な詰め上がり", "捨て駒"]);
  const wrong = store.index({ status: "wrong" });
  assert.deepEqual(wrong.items.map((item) => item.id), [a.id]); assert.equal(wrong.total, 1); assert.equal(wrong.statusCounts.correct, 1);
  assert.deepEqual(store.index({ matePlies: "13" }).items.map((item) => item.matePly), [13]);
  assert.deepEqual(store.index({ matePlies: "1,9", sort: "ply" }).items.map((item) => item.matePly), [1, 9]);
  store.close();
});
