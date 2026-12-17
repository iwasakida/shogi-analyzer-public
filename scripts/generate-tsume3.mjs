#!/usr/bin/env node
// 3手詰の自動作成。例: node scripts/generate-tsume3.mjs --seconds 600 --seed 1 --out data/tsume3-raw.jsonl
import { appendFileSync, writeFileSync } from "node:fs";
import { mixedCandidate } from "../lib/tsume-compose-motifs.mjs";
import { createRng, composeOnce } from "../lib/tsume-compose.mjs";

const argv = process.argv.slice(2), args = {};
for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i];
const seconds = Number(args.seconds || 60), seed = Number(args.seed || Date.now() % 1e9), out = args.out || "tsume3-raw.jsonl";
const rng = createRng(seed), stats = {}, seen = new Set(), started = Date.now();
writeFileSync(out, "");
while (Date.now() - started < seconds * 1000 && (!args.count || seen.size < Number(args.count))) {
  let problem = null;
  try { problem = composeOnce(rng, stats, { candidate: mixedCandidate }); } catch (error) { stats.error = (stats.error || 0) + 1; }
  if (!problem || seen.has(problem.key)) { if (problem) stats.duplicate = (stats.duplicate || 0) + 1; continue; }
  seen.add(problem.key);
  appendFileSync(out, `${JSON.stringify(problem)}\n`);
}
writeFileSync(`${out}.stats.json`, JSON.stringify({ seed, seconds, unique: seen.size, ...stats }, null, 2));
console.log(JSON.stringify({ seed, unique: seen.size, ...stats }));
