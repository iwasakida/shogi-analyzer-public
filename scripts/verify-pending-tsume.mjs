#!/usr/bin/env node
import Database from "better-sqlite3";
import { resolve } from "node:path";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { solveTsumeIterative } from "../lib/tsume-solver.mjs";

const argv = process.argv.slice(2), args = {};
for (let index = 0; index < argv.length; index += 1) {
  if (!argv[index].startsWith("--")) continue;
  const key = argv[index].slice(2), value = argv[index + 1];
  args[key] = value && !value.startsWith("--") ? (index += 1, value) : true;
}
const dbFile = resolve(String(args.db || ".data/tsume.sqlite"));
const matePlies = String(args.plies || 5).split(",").map(Number);
const limit = Math.min(100, Math.max(1, Number(args.limit || 25)));
if (!matePlies.length || matePlies.some((matePly) => !Number.isInteger(matePly) || matePly < 1 || matePly % 2 === 0)) throw new Error("--plies は正の奇数をカンマ区切りで指定してください");
const limitsFor = (matePly) => ({
  timeoutMs: Math.max(100, Number(args.timeout || ({ 7: 8000, 9: 12000, 11: 18000 }[matePly] || 5000))),
  nodeLimit: Math.max(1000, Number(args["node-limit"] || ({ 7: 800000, 9: 1200000, 11: 1800000 }[matePly] || 400000))),
});

const reader = new Database(dbFile, { readonly: true });
const requestedIds=String(args.ids||"").split(",").filter((id)=>/^tp_[a-f0-9]{24}$/.test(id));
const statuses = args["retry-unknown"] ? "('pending','unknown')" : "('pending')";
const placeholders = matePlies.map(() => "?").join(",");
const problems = requestedIds.length
  ? reader.prepare(`SELECT id,sfen,mate_ply matePly FROM tsume_problems WHERE mate_ply IN (${placeholders}) AND id IN (${requestedIds.map(()=>"?").join(",")})`).all(...matePlies,...requestedIds)
  : matePlies.flatMap((matePly, index) => {
      const quota = Math.floor(limit / matePlies.length) + (index < limit % matePlies.length ? 1 : 0);
      return reader.prepare(`SELECT id,sfen,mate_ply matePly FROM tsume_problems WHERE source_type='public' AND mate_ply=? AND verified_status IN ${statuses} ORDER BY created_at,id LIMIT ?`).all(matePly, quota);
    });
reader.close();
const store = createTsumeStore(dbFile), summary = { checked: 0, verified: 0, rejected: 0, unknown: 0, byPly: {} };
try {
  for (const problem of problems) {
    const { timeoutMs, nodeLimit } = limitsFor(problem.matePly);
    const result = solveTsumeIterative(problem.sfen, { maxPly: problem.matePly, timeoutMs, nodeLimit });
    store.verifyProblem(problem.id, result);
    const plySummary = summary.byPly[problem.matePly] ||= { checked:0, verified:0, rejected:0, unknown:0 };
    summary.checked += 1;
    plySummary.checked += 1;
    if (result.status === "mate" && result.exact !== false) { summary.verified += 1; plySummary.verified += 1; }
    else if (result.status === "nomate") { summary.rejected += 1; plySummary.rejected += 1; }
    else { summary.unknown += 1; plySummary.unknown += 1; }
    console.log(JSON.stringify({ id: problem.id, matePly:problem.matePly, status: result.status, distance: result.distance ?? null, timeoutMs, nodeLimit, ...summary }));
  }
} finally { store.close(); }
console.log(JSON.stringify({ done: true, matePlies, ...summary }));
