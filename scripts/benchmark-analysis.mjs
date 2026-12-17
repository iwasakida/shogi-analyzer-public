import assert from "node:assert/strict";
import WebSocket from "ws";
import {startServer} from "../test/helpers/server.mjs";

const cleanups=[],sockets=[];
try {
const server=await startServer({after:fn=>cleanups.push(fn)},{engine:true});
const base=server.origin,owner=await server.form("/login",{id:"owner",password:"Owner-secret"});
const authenticatedFetch=(url,init={})=>fetch(url,{...init,headers:{...init.headers,cookie:owner.cookie,origin:base,"x-shogi-user":owner.id}});
const wsBase = base.replace(/^http/, "ws");
const sfen = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) };
};

async function open(sessionId) {
  const ws = new WebSocket(`${wsBase}/ws?sessionId=${encodeURIComponent(sessionId)}`,{origin:base,headers:{cookie:owner.cookie}});
  const messages = [];
  // The server can send its ready status immediately on the HTTP upgrade.
  ws.on("message", (raw) => messages.push({ ...JSON.parse(raw.toString()), at: performance.now() }));
  sockets.push(ws);
  await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
  return { ws, messages };
}

async function search({ purpose, durationMs = 1_000, multiPv = 3, sessionId = `perf-${Date.now()}` }) {
  const { ws, messages } = await open(sessionId);
  const sentAt = performance.now();
  ws.send(JSON.stringify({ type: "analyze", sfen, durationMs, multiPv, context: purpose ? { purpose } : {} }));
  const deadline = Date.now() + durationMs + 10_000;
  const complete = () => purpose === "research"
    ? messages.some((message) => message.type === "status" && (message.limitReached || message.finished || message.timedOut))
    : messages.some((message) => message.type === "bestmove");
  while (!complete() && Date.now() < deadline) await wait(10);
  const bestmove = messages.find((message) => message.type === "bestmove");
  assert(complete(), `analysis did not finish: ${JSON.stringify(messages.map(({ type, phase, purpose, analyzing, limitReached, timedOut, finished, message }) => ({ type, phase, purpose, analyzing, limitReached, timedOut, finished, message })))}`);
  if (purpose !== "research") assert(bestmove, `analysis did not return bestmove: ${JSON.stringify(messages.map(({ type, phase, purpose, analyzing, message }) => ({ type, phase, purpose, analyzing, message })))}`);
  const analysis = [...messages].reverse().find((message) => message.type === "analysis");
  assert.equal(analysis?.multiPv, multiPv, `requested MultiPV=${multiPv}, got ${analysis?.multiPv}`);
  ws.close();
  const completion = purpose === "research" ? messages.find((message) => message.type === "status" && (message.limitReached || message.finished || message.timedOut)) : bestmove;
  return { purpose: purpose || "normal", wallMs: completion.at - sentAt, firstInfoMs: analysis ? analysis.at - sentAt : null,
    multiPv: analysis?.multiPv, candidates: analysis?.candidates?.length || 0, depth: analysis?.depth || null,
    nodes: analysis?.nodes || 0, nps: analysis?.nps || 0 };
}

async function cachedResume() {
  const sessionId = `cache-${Date.now()}`;
  const { ws: first, messages: firstMessages } = await open(sessionId);
  first.send(JSON.stringify({ type: "analyze", sfen, durationMs: 1_000, multiPv: 3, context: {} }));
  const deadline = Date.now() + 10_000;
  while (!firstMessages.some((message) => message.type === "bestmove") && Date.now() < deadline) await wait(10);
  assert(firstMessages.some((message) => message.type === "bestmove"), "cache seed analysis did not finish");
  first.close();
  await wait(50);
  const { ws: second } = await open(sessionId);
  const started = performance.now();
  const cached = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("cached analysis was not restored")), 2_000);
    second.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== "analysis" || message.sfen !== sfen) return;
      clearTimeout(timer); resolve({ elapsedMs: performance.now() - started, multiPv: message.multiPv, nodes: message.nodes || 0 });
    });
  });
  second.send(JSON.stringify({ type: "resume", sfen, analyzing: false, context: {} }));
  const value = await cached;
  second.close();
  assert.equal(value.multiPv, 3);
  return value;
}

async function priorityCheck() {
  const answer = {
    sfen: "3g4l/2s3r2/1pp2pgpp/k1n6/1N+B6/1PP3P2/1SKPPS2P/4G1+p2/3b2+r1L b NL5Pgsnlp 1",
    initialSfen: "3g4l/2s3r2/1pp2pgpp/k1n6/1N+B6/1PP3P2/1SKPPS2P/4G1+p2/3b2+r1L b NL5Pgsnlp 1",
    attacker: "black", maxPly: 3, targetPly: 3, playedPly: 0, purpose: "answer", engineOnly: true,
    timeoutMs: 5_000, nodeLimit: 400_000, allowEngineFallback: true, autoRetry: false, totalBudgetMs: 10_000,
    fallbackReserveMs: 3_000, force: false, requestId: `priority-${Date.now()}`, generation: `priority-${Date.now()}`,
  };
  const { ws, messages } = await open(`priority-${Date.now()}`);
  await wait(100);
  ws.send(JSON.stringify({ type: "analyze", sfen, durationMs: 30_000, context: { purpose: "research", requestId: "background-normal" } }));
  await wait(150);
  const solveStartedAt = performance.now();
  const solving = authenticatedFetch(`${base}/api/tsume/solve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(answer) })
    .then(async (response) => ({ status: response.status, value: await response.json() }));
  await wait(350);
  const sentAt = performance.now();
  ws.send(JSON.stringify({ type: "analyze", sfen, durationMs: 500, multiPv: 1, context: { purpose: "research", requestId: "live-priority" } }));
  const deadline = Date.now() + 5_000;
  while (!messages.some((message) => message.type === "status" && message.phase === "analyzing" && message.requestId === "live-priority") && Date.now() < deadline) await wait(10);
  const live = messages.find((message) => message.type === "status" && message.phase === "analyzing" && message.requestId === "live-priority");
  const liveElapsedMs = live ? performance.now() - solveStartedAt : null;
  const result = await solving;
  const solveElapsedMs = performance.now() - solveStartedAt;
  ws.close();
  assert(live, "live analysis did not start while background USI work was pending");
  assert(solveElapsedMs >= liveElapsedMs, "background result returned before the live analysis could take priority");
  assert(result.status === 200 && (result.value.failure?.code === "ABORTED" || result.value.status !== "unknown"), `background work neither cancelled nor completed validly: ${JSON.stringify(result.value)}`);
  return { liveStatusMs: live.at - sentAt, backgroundOutcome: result.value.failure?.code || result.value.status, solveElapsedMs };
}

const samples = [];
for (let run = 0; run < 3; run += 1) samples.push(await search({ purpose: "research", durationMs: 1_000, multiPv: 3 }));
for (let run = 0; run < 3; run += 1) samples.push(await search({ purpose: "next-move-generation", durationMs: 15_000, multiPv: 3 }));
const cache = await cachedResume();
const priority = await priorityCheck();
const engine = await (await authenticatedFetch(`${base}/api/engine-info`)).json();
console.log(JSON.stringify({ base, samples, wallTimeMs: {
  research: stats(samples.filter((item) => item.purpose === "research").map((item) => item.wallMs)),
  nextMove: stats(samples.filter((item) => item.purpose === "next-move-generation").map((item) => item.wallMs)),
}, cache, priority, engine }, null, 2));

}finally{sockets.forEach(ws=>ws.terminate());for(const close of cleanups.reverse())await close();}
