// 固定入力で作成用探索を測る。stdoutを保存し、変更前後の結果を比較する。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { buildPosition, createRng, problemFromSfen } from "../lib/tsume-compose.mjs";
const { analyzeLong, randomLongCandidate } = await import(process.env.TSUME_COMPOSE_BENCH_MODULE || "../lib/tsume-compose-long.mjs");

const cases = [];
for (const ply of [5, 7, 9]) {
  const data = JSON.parse(readFileSync(new URL(`../data/tsume-composed-${ply}.json`, import.meta.url)));
  for (const item of data.problems.slice(0, 3)) cases.push({ id: `stored-${ply}-${item.id}`, ply, problem: problemFromSfen(item.sfen) });
  const rng = createRng(4120 + ply);
  for (let i = 0; i < 20; i += 1) cases.push({ id: `random-${ply}-${i}`, ply, problem: randomLongCandidate(rng, ply) });
}
const runs = [];
for (let run = 0; run < 3; run += 1) {
  const results = [], started = performance.now();
  for (const item of cases) {
    const position = buildPosition(item.problem);
    if (!position) { results.push({ id: item.id, reason: "illegal" }); continue; }
    const result = analyzeLong(position, item.ply, { nodeLimit: 15_000 });
    results.push({ id: item.id, ok: result.ok, reason: result.reason, pv: result.pv, nodes: result.nodes });
  }
  runs.push({ ms: performance.now() - started, results });
  assert.deepEqual(results, runs[0].results);
}
console.log(JSON.stringify({ node: process.version, cases: cases.length, medianMs: runs.map(r => r.ms).sort((a, b) => a - b)[1], runs }, null, 2));
