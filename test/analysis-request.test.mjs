import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { Position } from "tsshogi";
import { UsiReadyGate } from "../lib/usi-ready-gate.mjs";
import { concurrentEngineProfile } from "../lib/user-engines.mjs";
import { analysisContextMatches } from "../lib/research-analysis-transport.mjs";
import { TsumeError } from "../lib/tsume-errors.mjs";

const source = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const deadlines=[];
const Engine = vm.runInNewContext(`${source.slice(source.indexOf("class UsiEngine"), source.indexOf("await app.prepare();"))}\nUsiEngine`, {
  process, performance, Position, UsiReadyGate, TsumeError, concurrentEngineProfile, seatProfile: (profile) => concurrentEngineProfile(profile), initialEngineProfile:{id:"current",path:"",args:[],options:{}}, analysisLimitMs: 60000, configuredEvaluationModel: () => null,
  pauseIdleAnalysis() {}, sessionFor: () => ({}), setTimeout: (fn,ms) => {deadlines.push({fn,ms});return deadlines.length;}, clearTimeout() {}, console,
});
const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const context = id => ({ requestId: id, analysisSessionId: id, positionKey: sfen });
function running() {
  const messages = [], commands = [], engine = new Engine((sessionId, message) => messages.push({ sessionId, ...message }));
  Object.assign(engine, { child: {}, ready: true, commandReady: true, analyzing: true,
    activeSessionId: "tab", activeContext: context("old"), activeSFEN: sfen, activeGoCommand: "go infinite" });
  engine.startProcess = () => {};
  engine.write = command => commands.push(command);
  engine.armOutputTimeout = () => {};
  engine.flush = () => engine.emit("analysis", { sfen, candidates: [{ multipv: 1, score: { type: "cp", value: 10 }, pv: ["7g7f"] }] });
  engine.requestStop = reason => { engine.stopReason = reason; engine.analyzing = false; engine.commandReady = false; commands.push("stop"); };
  return { engine, messages, commands };
}

test("a new request for the same board returns candidates with the new request identity", () => {
  for (const sessionId of ["tab", "other-tab"]) {
    const { engine, messages, commands } = running();
    const next = context("new");
    engine.analyze(sfen, sessionId, next);
    assert.equal(engine.pendingRequest?.context.requestId, "new");
    assert.deepEqual(commands, ["stop"]);
    engine.onLine("readyok");
    engine.flush();
    const result = messages.at(-1);
    assert.equal(result.sessionId, sessionId);
    assert.equal(analysisContextMatches(result, next), true);
    assert.equal(analysisContextMatches(result, context("old")), false);
    assert.ok(commands.includes("go infinite"));
  }
});

test("resuming the same request reuses its search and publishes candidates immediately", () => {
  const { engine, commands, messages } = running();
  engine.analyze(sfen, "tab", context("old"));
  assert.deepEqual(commands, []);
  assert.equal(engine.pendingRequest, null);
  assert.equal(analysisContextMatches(messages.at(-1), context("old")), true);
});

test("a stalled normal search restarts after reconnect, but one with candidates is retained", () => {
  for (const hasCandidates of [false,true]) {
    const {engine,commands}=running();
    engine.activeStartedAt=Date.now()-9000;
    engine.latest=hasCandidates ? {pv:["7g7f"]} : {};
    engine.analyze(sfen,"tab",context("old"));
    assert.equal(commands.includes("stop"),!hasCandidates);
    assert.equal(Boolean(engine.pendingRequest),!hasCandidates);
  }
});

test("the latest same-board request wins while the engine is stopping", () => {
  const { engine, messages } = running();
  engine.analyze(sfen, "tab", context("new"));
  engine.analyze(sfen, "tab", context("latest"));
  engine.onLine("readyok");
  engine.flush();
  assert.equal(analysisContextMatches(messages.at(-1), context("latest")), true);
});

test('stopping the active tab must not discard another tab waiting for the engine',()=>{
  const {engine}=running();
  engine.analyze(sfen,'other-tab',context('waiting'));
  engine.stop('tab');
  assert.equal(engine.pendingRequest?.context.requestId,'waiting');
  engine.onLine('readyok');engine.flush();assert.equal(engine.activeContext.requestId,'waiting');
});
test('stopping a queued tab cancels its own request without stopping the active tab',()=>{
  const {engine}=running();engine.pendingRequest={sfen,sessionId:'other-tab',context:context('cancelled')};
  engine.stop('other-tab');assert.equal(engine.pendingRequest,null);assert.equal(engine.analyzing,true);
});
test("late results and status cannot overwrite the originating tab’s newer request",()=>{
  const current=context('new'),previous=context('old');const session={id:'tab',userId:'user',sfen,context:current};const messages=[];
  const route=vm.runInNewContext(`${source.slice(source.indexOf('const routeEngineMessage ='),source.indexOf('let engine = new UsiEngine(routeEngineMessage);'))}\nrouteEngineMessage`,{idleWaiter:null,sessions:new Map([['tab',session]]),sessionFor:()=>session,sendToSession:(_id,message)=>messages.push(message)});
  for(const type of ['analysis','status','bestmove'])route('tab',{type,...previous,sfen});
  assert.equal(messages.length,0);assert.equal(session.latestAnalysis,undefined);assert.equal(session.status,undefined);
  route('tab',{type:'analysis',...current,sfen});assert.equal(messages.length,1);assert.equal(messages[0].requestId,'new');
});

test("未操作時の自動解析は、待機中の利用者の解析要求を上書きしない", () => {
  const { engine } = running();
  const user = { sfen, sessionId: "phone", context: context("user") };
  engine.analyzing = true; engine.commandReady = false; engine.activeContext = { ...context("idle"), idleAnalysis: true };
  engine.pendingRequest = user;
  engine.analyze(sfen, "owner:idle-analysis", { ...context("idle-next"), idleAnalysis: true }, -1, 3000, false, "go movetime 3000", 1, true);
  assert.equal(engine.pendingRequest, user, "利用者の要求が残る");
  // 利用者の探索が実行中のときも、自動解析で止めない
  engine.pendingRequest = null; engine.activeContext = context("user"); engine.stopReason = null;
  engine.analyze(sfen, "owner:idle-analysis", { ...context("idle-next"), idleAnalysis: true }, -1, 3000, false, "go movetime 3000", 1, true);
  assert.equal(engine.pendingRequest, null);
  assert.equal(engine.stopReason, null);
});

test("background mate preparation leaves a queued board analysis intact", async () => {
  const {engine}=running();
  engine.analyzing=false;
  const pending={sfen,sessionId:"tab",context:context("board")};
  engine.pendingRequest=pending;
  await assert.rejects(engine.solveTsumeFallback({
    generation:"background",context:{requestId:"hint",purpose:"background-answer"},
  }),{code:"ABORTED"});
  assert.equal(engine.pendingRequest,pending);
  engine.tsumeOwner={sessionId:"tsume",requestId:"hint"};
  await engine.prepareTsume({requestId:"hint"});
  assert.equal(engine.pendingRequest,pending,"cleanup only discards requests owned by the mate job");
});

test('normal analysis honors a 120-second setting without a 60-second truncation',()=>{
  const {engine}=running();engine.analyzing=false;
  engine.analyze(sfen,'tab',context('long'),-1,120000);
  assert.equal(engine.activeDurationMs,120000);
  const deadline=deadlines.at(-1);assert.equal(deadline.ms,120000);
  deadline.fn();assert.equal(engine.stopReason,'timeout');
});
