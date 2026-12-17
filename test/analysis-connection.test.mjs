import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { randomUUID } from "node:crypto";
import { analysisContextMatches, currentAnalysisError, hasAnalysisOutput, pendingAnalysisForConnection } from "../lib/research-analysis-transport.mjs";

// Exercise the actual page callbacks, including late events from replaced sockets.
function client() {
  const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const block = source.slice(source.indexOf("  const connect = useCallback("), source.indexOf("  connectRef.current = connect;"));
  const intervals = new Map(), timeouts = new Map(), updates = [], sockets = [];
  let clock = 0;
  class Socket {
    static OPEN = 1; static CONNECTING = 0;
    readyState = 0; sent = []; closed = false;
    constructor(url) { this.url = url; sockets.push(this); }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    close() { this.readyState = 3; this.closed = true; }
  }
  const scope = {
    WebSocket: Socket, crypto: { randomUUID }, currentBrowserAccount:()=>"fixture",
    navigator: { onLine: true }, location: { protocol: "http:", host: "test" }, document: { visibilityState: "visible" },
    localStorage: { getItem: () => "shared-old-session" }, writeBrowserStorage() {},
    useCallback: fn => fn, cancelBatch() {}, synchronizeKifuHistory: async () => [], pendingAnalysisForConnection,
    setStatus: value => updates.push(value), setConnectionError: value => updates.push(value),
    clearInterval: id => intervals.delete(id), clearTimeout() {},
    window: { setInterval: fn => { const id = intervals.size + 1; intervals.set(id, fn); return id; },
      setTimeout: (fn, ms) => { const id = timeouts.size + 1; timeouts.set(id, {fn, ms}); return id; },
      clearTimeout: id => timeouts.delete(id) },
    Date: { now: () => clock },
  };
  for (const [key, value] of Object.entries({ disposed:false, socket:null, analysisSessionRef:null, reconnectAttempts:0,
    lastServerMessage:0, heartbeat:null, watchdog:null, heartbeatProbe:null, reconnect:null,
    pendingAnalysisRequestRef:null, analysisContextRef:{}, analysisSfenRef:"sfen", analysisEnabledRef:false,
    batchTimer:null, batchRequest:null, connectRef:null, analysisStartRetries:0 })) scope[key] = { current:value };
  const code = ts.transpileModule(`${block}\n globalThis.connect = connect;`, { compilerOptions: { target:ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, scope);
  return { scope, sockets, intervals, timeouts, updates, advance: ms => { clock += ms; }, open() {
    scope.connect(); const socket = sockets.at(-1); socket.readyState = 1; socket.onopen(); return socket;
  } };
}

test("an unresponsive handshake closes after 15 seconds, while an opened socket cancels the deadline", () => {
  const c = client();
  c.scope.connect();
  const deadline = [...c.timeouts.values()].find(timer => timer.ms === 15000);
  assert.ok(deadline);
  deadline.fn();
  assert.equal(c.sockets[0].closed, true);
  const opened = client(); opened.open();
  assert.equal([...opened.timeouts.values()].some(timer => timer.ms === 15000), false);
});

test("a replaced socket cannot clear the new heartbeat or report a connection failure", () => {
  const c = client(), old = c.open();
  c.scope.socket.current = null; old.close(); const current = c.open();
  const count = c.updates.length, timers = [...c.intervals.keys()];
  old.onclose({ code:1006 }); old.onerror();
  assert.equal(c.scope.socket.current, current);
  assert.deepEqual([...c.intervals.keys()], timers);
  assert.equal(c.updates.length, count);
});

test("tabs have separate sessions while a reconnect keeps its original session", () => {
  const first = client(), second = client();
  const a = first.open(), b = second.open();
  assert.notEqual(a.url, b.url);
  first.scope.socket.current = null; a.close();
  assert.equal(first.open().url, a.url);
});

test("returning after suspended timers checks a fresh heartbeat before disconnecting", () => {
  const c = client(), socket = c.open();
  c.advance(60000);
  [...c.intervals.values()].at(-1)();
  assert.equal(socket.closed, false);
  assert.equal(socket.sent.at(-1).type, "ping");
  socket.onmessage({ data:JSON.stringify({ type:"pong" }) });
  c.advance(5000); [...c.intervals.values()].at(-1)();
  assert.equal(socket.closed, false);
  c.advance(40000); [...c.intervals.values()].at(-1)();
  c.advance(11000); [...c.intervals.values()].at(-1)();
  assert.equal(socket.closed, true, "a truly unresponsive connection must still close");
});

// The real history fetch must retain cached data while a weak connection stalls.
test("history fetch deduplicates requests, accepts 304, and aborts after 8 seconds", async () => {
  const source = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const block = source.slice(source.indexOf("  const fetchKifuHistory = async"), source.indexOf("  const uploadHistoryItem = async"));
  const timers = new Map(), updates = [];
  const cached = [{id:"cached",text:"棋譜"}];
  let calls = 0, deliver;
  const scope = { AbortController, KIFU_HISTORY_API:"/history", HISTORY_OFFLINE_NOTICE:"offline", setError(){},
    historyFetchRef:{current:null}, historyCacheRef:{current:{etag:"test",items:cached}},
    readPendingHistory:()=>[], cacheKifuHistory(){}, setKifuHistory:items=>updates.push(items),
    window:{setTimeout:(fn,ms)=>{timers.set(1,{fn,ms});return 1;},clearTimeout:id=>timers.delete(id)},
    fetch:(_,options)=>{calls++; assert.equal(options.headers["If-None-Match"],"test");
      return new Promise((resolve,reject)=>{deliver=resolve;options.signal.addEventListener("abort",()=>reject(new Error("aborted")));});},
  };
  scope.accountFetch=scope.fetch;
  vm.runInNewContext(ts.transpileModule(`${block}\n globalThis.load = fetchKifuHistory;`, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText, scope);
  const first=scope.load(), second=scope.load();
  assert.equal(calls,1); deliver({status:304});
  assert.deepEqual(await first,cached); assert.deepEqual(await second,cached); assert.equal(timers.size,0);
  const stalled=scope.load();
  assert.equal(timers.get(1).ms,8000); timers.get(1).fn();
  await assert.rejects(stalled,/aborted/);
  assert.equal(scope.historyFetchRef.current,null); assert.deepEqual(scope.historyCacheRef.current.items,cached);
  assert.equal(updates.length,0,"failure must not clear the cached history");
});

test("history retries back off to at most once per minute", () => {
  const source=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
  const block=source.slice(source.indexOf("  const deferHistoryRetry ="),source.indexOf("  const synchronizeKifuHistory ="));
  const scope={historyRetryRef:{current:{failures:0,nextAttemptAt:0}},Date:{now:()=>1000}};
  vm.runInNewContext(ts.transpileModule(`${block}\n globalThis.defer = deferHistoryRetry;`, {compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
  for(const expected of [3000,6000,12000,24000,48000,60000,60000]){scope.defer();assert.equal(scope.historyRetryRef.current.nextAttemptAt-1000,expected);}
});

test("normal analysis keeps its recovery deadline after acknowledgement until matching PV arrives",()=>{
  for(const purpose of [undefined,"normal","research","next-move-question"]){
    const c=client(),ws=c.open(),context={analysisSessionId:"current",requestId:"current",positionKey:"sfen",purpose};
    Object.assign(c.scope,{analysisContextMatches,currentAnalysisError,hasAnalysisOutput,preferMateCandidate:(_s,analysis)=>analysis,setAnalysis(){},setAnalysisEnabled(){},analysisRef:{current:{}},analysisStartTimer:{current:null}});
    c.scope.analysisContextRef.current=context;c.scope.analysisEnabledRef.current=true;
    c.scope.pendingAnalysisRequestRef.current={type:"analyze",sfen:"sfen",context};
    const timer=c.scope.window.setTimeout(()=>{},8000);c.scope.analysisStartTimer.current=timer;
    ws.onmessage({data:JSON.stringify({type:"status",...context,analyzing:true,engineConnected:true})});
    const normal=!purpose||purpose==="normal";
    assert.equal(c.timeouts.has(timer),normal);assert.equal(Boolean(c.scope.pendingAnalysisRequestRef.current),normal);
    if(normal){
      ws.onmessage({data:JSON.stringify({type:"analysis",...context,sfen:"wrong",pv:["7g7f"]})});assert(c.timeouts.has(timer));
      ws.onmessage({data:JSON.stringify({type:"analysis",...context,sfen:"sfen",pv:["7g7f"]})});assert.equal(c.timeouts.has(timer),false);assert.equal(c.scope.pendingAnalysisRequestRef.current,null);
    }
  }
});

test("normal analysis reports a failure after two silent reconnects",()=>{
  const source=readFileSync(new URL("../app/page.tsx",import.meta.url),"utf8");
  const block=source.slice(source.indexOf("  const watchAnalysisStart ="),source.indexOf("  const connect = useCallback"));
  let callback,closed=0,enabled=true,status;
  const context={requestId:"current"},request={context};
  const scope={analysisStartTimer:{current:null},analysisStartRetries:{current:0},analysisEnabledRef:{current:true},analysisContextRef:{current:context},pendingAnalysisRequestRef:{current:request},
    window:{clearTimeout(){},setTimeout(fn){callback=fn;return 1;}},WebSocket:{OPEN:1},socket:{current:{readyState:1,close(){closed++;},send(){}}},
    setConnectionError(){},setError(){},setAnalysisEnabled(value){enabled=value;},setStatus(fn){status=fn({});}};
  vm.runInNewContext(ts.transpileModule(`${block}\n globalThis.watch = watchAnalysisStart;`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,scope);
  for(let i=0;i<3;i++){scope.watch(request);callback();}
  assert.equal(closed,2);assert.equal(enabled,false);assert.equal(status.phase,"error");assert.match(status.message,/検討を始め直して/);
  assert.equal(scope.pendingAnalysisRequestRef.current,null);
});

test("a connection status cannot acknowledge a queued analysis",()=>{
  for(const purpose of ["normal","research","next-move-question"]){
    const c=client(),ws=c.open(),context={analysisSessionId:"current",requestId:"current",positionKey:"sfen",purpose};
    Object.assign(c.scope,{analysisContextMatches,currentAnalysisError,hasAnalysisOutput,setAnalysisEnabled(){},analysisStartTimer:{current:null}});
    c.scope.analysisContextRef.current=context;
    c.scope.analysisEnabledRef.current=true;
    const request={type:"analyze",sfen:"sfen",context};
    c.scope.pendingAnalysisRequestRef.current=request;
    const timer=c.scope.window.setTimeout(()=>{},8000);
    c.scope.analysisStartTimer.current=timer;
    for(const status of [{engineConnected:false},{...context,engineConnected:true}]){
      ws.onmessage({data:JSON.stringify({type:"status",phase:"connecting",analyzing:false,...status})});
      assert(c.timeouts.has(timer));
      assert.equal(c.scope.pendingAnalysisRequestRef.current,request);
      assert.equal(c.scope.analysisEnabledRef.current,true);
    }
  }
});

test('intentional engine switch reconnects immediately without a connection error banner',()=>{
  const c=client(),ws=c.open();
  c.scope.analysisStartTimer={current:null};
  c.updates.length=0;ws.onclose({code:1012});
  assert([...c.timeouts.values()].some(timer=>timer.ms===0),'reconnection is scheduled immediately');
  assert(!c.updates.some(value=>typeof value==='function'),'no connection error is added');
});
