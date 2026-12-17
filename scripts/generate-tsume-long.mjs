#!/usr/bin/env node
// 5・7・9手詰の自動作成。
//   ランダム配置: node scripts/generate-tsume-long.mjs --plies 5 --seconds 600 --seed 1 --out raw5.jsonl
//   実戦局面の切り出し: ... --source .data/tsume-sources/mate7.sfen --skip 12345
import { appendFileSync, createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { onePlyCandidate } from "../lib/tsume-compose-motifs.mjs";
import { createRng } from "../lib/tsume-compose.mjs";
import { composeFromSource, composeLongOnce } from "../lib/tsume-compose-long.mjs";

const argv = process.argv.slice(2), args = {};
for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i];
const matePly = Number(args.plies || 5), seconds = Number(args.seconds || 60), out = args.out || `tsume${matePly}-raw.jsonl`;
const options = { nodeLimit: Number(args["node-limit"] || 200_000), radius: Number(args.radius || 3) };
const stats = {}, seen = new Set(), started = Date.now(), timeUp = () => Date.now() - started > seconds * 1000;
writeFileSync(out, "");
const keep = (problem) => {
  if (!problem) return;
  if (seen.has(problem.key)) { stats.duplicate = (stats.duplicate || 0) + 1; return; }
  seen.add(problem.key); appendFileSync(out, `${JSON.stringify(problem)}\n`);
};
if (args.source) {
  const skip = Number(args.skip || 0), step = Number(args.step || 1);
  let line = 0;
  for await (const text of createInterface({ input: createReadStream(args.source), crlfDelay: Infinity })) {
    line += 1;
    if (line <= skip || (line - skip) % step) continue;
    if (timeUp()) break;
    try { keep(composeFromSource(text, matePly, stats, options)); } catch { stats.error = (stats.error || 0) + 1; }
  }
} else {
  const rng = createRng(Number(args.seed || Date.now() % 1e9));
  const search = { ...options, deadline:started + seconds * 1000, ...(matePly === 1 ? { candidate:onePlyCandidate } : {}) };
  while (!timeUp() && (!args.count || seen.size < Number(args.count))) { try { keep(composeLongOnce(rng, matePly, stats, search)); } catch { stats.error = (stats.error || 0) + 1; } }
}
writeFileSync(`${out}.stats.json`, JSON.stringify({ matePly, unique: seen.size, ...stats }, null, 2));
console.log(JSON.stringify({ matePly, unique: seen.size, ...stats }));
