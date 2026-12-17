#!/usr/bin/env node
// 逆算でN手詰を作る。入力は (N-2)手詰の問題（JSONL か data/tsume-composed-*.json）。
// 例: node scripts/generate-tsume-backward.mjs --input data/tsume-composed-3.json --plies 5 --seconds 600 --out raw5.jsonl
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { problemFromSfen } from "../lib/tsume-compose.mjs";
import { composeBackward } from "../lib/tsume-compose-long.mjs";

const argv = process.argv.slice(2), args = {};
for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") ? true : argv[++i];
const matePly = Number(args.plies), seconds = Number(args.seconds || 60), out = args.out || `tsume${matePly}-backward.jsonl`;
const text = readFileSync(args.input, "utf8");
let parsed;
try { parsed = JSON.parse(text); } catch {}
const items = Array.isArray(parsed?.problems) ? parsed.problems : text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
const from = Number(args.from || 0), to = Number(args.to || items.length);
const stats = {}, seen = new Set(), started = Date.now();
writeFileSync(out, "");
for (const item of items.slice(from, to)) {
  if (Date.now() - started > seconds * 1000 || (args.count && seen.size >= Number(args.count))) break;
  try {
    for (const problem of composeBackward(problemFromSfen(item.sfen), matePly, stats, { nodeLimit: Number(args["node-limit"] || 60_000), deadline: started + seconds * 1000 })) {
      if (seen.has(problem.key)) continue;
      seen.add(problem.key); appendFileSync(out, `${JSON.stringify(problem)}\n`);
      if (args.count && seen.size >= Number(args.count)) break;
    }
  } catch { stats.error = (stats.error || 0) + 1; }
}
writeFileSync(`${out}.stats.json`, JSON.stringify({ matePly, unique: seen.size, ...stats }, null, 2));
console.log(JSON.stringify({ matePly, unique: seen.size, ...stats }));
