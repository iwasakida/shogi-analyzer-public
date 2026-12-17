#!/usr/bin/env node
// 自動作成の3〜13手詰の整理（2026-11-24、ユーザー方針。11・13手は 2026-11-25 から）。質の低い作品を出題から外す（不採択にするだけで、元に戻せる）。
//   a. 初手で王手できる升が4か所以下で、盤上の駒（玉を除く）も5枚以下（有効な王手が限られ、易しい）
//   f. 採点（multiPlyQuality）が EASY_BELOW 未満の易しい作品
//   b. 兄弟作（5手以上で3手目以降の手順が同じ。左右反転を含む）は、採点の最も高い1問だけを残す
//   d. 似ている作品（盤と手順がよく似ている）は、採点の最も高い1問だけを残す
//   e. 種類ごとの比率の上限（MULTI_PLY_KIND_CAPS。a〜d の後の数が基準）を超えた分を、採点の低い順に外す
// 実戦の棋譜・公開問題集・古典は対象外。外した作品は verification_reason が review-multi-* になり、再検証で出題に戻らない。
//
// 使い方: node scripts/prune-tsume-multi.mjs [--db .data/tsume.sqlite] [--plies 3,5,7,9] [--report work/prune-tsume-multi.json] [--apply]
//   --apply なしは対象の一覧を出すだけ（データは変えない）。--apply は実行前にDBを backups/ へ複製する。
import Database from "better-sqlite3";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MULTI_PLY_KIND_CAPS, MULTI_PLY_KIND_MIN, multiPlyQuality } from "../lib/tsume-compose-techniques.mjs";
import { composedTooSimilar, sameContinuation } from "../lib/tsume-compose-records.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const dbFile = option("--db", process.env.TSUME_DB_FILE || ".data/tsume.sqlite");
const reportFile = option("--report", "work/prune-tsume-multi.json");
const plies = option("--plies", "3,5,7,9").split(",").map(Number).filter((ply) => ply >= 3 && ply <= 13);
const apply = args.includes("--apply");
/** f. この点未満を易しい作品として外す。新しく作る基準（MULTI_PLY_EASY_SCORE = 1）より1点低い */
const EASY_BELOW = 0;

const db = new Database(dbFile, { readonly: !apply });
const removed = new Map(); // id → reason
const summary = {};
const samples = {};
for (const ply of plies) {
  const rows = db.prepare("SELECT id,sfen,solution_json,created_at FROM tsume_problems WHERE mate_ply=? AND source_type='composed' AND verified_status='verified'").all(ply);
  const problems = rows.map((row) => {
    const solution = JSON.parse(row.solution_json);
    return { id: row.id, sfen: row.sfen, solution, createdAt: row.created_at, quality: multiPlyQuality(row.sfen, solution) };
  });
  const remove = (problem, reason) => { if (!removed.has(problem.id)) { removed.set(problem.id, reason); problem.reason = reason; } };
  const alive = () => problems.filter((p) => !removed.has(p.id));
  for (const p of problems) {
    if (p.quality.firstSquares <= 4 && p.quality.pieces <= 5) remove(p, "a-narrow-sparse");
    else if (p.quality.score < EASY_BELOW) remove(p, "f-easy");
  }
  // b・d. 兄弟作・似ている作品: 採点の高い順に見て、残した作品と兄弟・似ているものを外す
  const kept = [];
  for (const p of alive().sort((a, b) => b.quality.score - a.quality.score || a.createdAt.localeCompare(b.createdAt))) {
    const sibling = kept.find((other) => sameContinuation(p.solution, other.solution));
    const twin = sibling ? null : kept.find((other) => composedTooSimilar(p, other));
    if (sibling) { remove(p, "b-sibling"); p.keptInstead = sibling.id; }
    else if (twin) { remove(p, "d-similar"); p.keptInstead = twin.id; }
    else kept.push(p);
  }
  // e. 種類ごとの比率の上限。上限は a〜d の後に残った数を基準に1回だけ決める
  const base = alive();
  for (const [kind, ratio] of Object.entries(MULTI_PLY_KIND_CAPS)) {
    const cap = Math.max(MULTI_PLY_KIND_MIN, Math.floor(ratio * base.length));
    const members = base.filter((p) => p.quality.kinds.includes(kind) && !removed.has(p.id)).sort((a, b) => b.quality.score - a.quality.score);
    for (const p of members.slice(cap)) remove(p, "e-kind-cap");
  }
  const left = alive(), gone = problems.filter((p) => removed.has(p.id));
  const tally = (list, by) => list.reduce((acc, p) => { for (const key of [by(p)].flat()) acc[key] = (acc[key] || 0) + 1; return acc; }, {});
  summary[ply] = { total: problems.length, removed: gone.length, kept: left.length, byReason: tally(gone, (p) => p.reason),
    keptKinds: tally(left, (p) => p.quality.kinds.length ? p.quality.kinds : ["other"]) };
  samples[ply] = Object.fromEntries(Object.keys(summary[ply].byReason).map((reason) => [reason, gone.filter((p) => p.reason === reason).slice(0, 3)
    .map((p) => ({ id: p.id, sfen: p.sfen, solution: p.solution, score: p.quality.score, tags: p.quality.tags, ...(p.keptInstead ? { keptInstead: p.keptInstead } : {}) }))]));
}
mkdirSync(dirname(reportFile), { recursive: true });
writeFileSync(reportFile, JSON.stringify({ at: new Date().toISOString(), apply, summary, samples, removed: [...removed].map(([id, reason]) => ({ id, reason })) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`report: ${reportFile}`);

if (apply) {
  const backup = join(dirname(dbFile), "backups", `tsume-before-prune-multi-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
  mkdirSync(dirname(backup), { recursive: true });
  await db.backup(backup);
  const now = new Date().toISOString();
  const exclude = db.prepare("INSERT OR IGNORE INTO tsume_compose_exclusions(problem_id,created_at) VALUES(?,?)");
  const reject = db.prepare("UPDATE tsume_problems SET verified_status='rejected',verification_reason=? WHERE id=? AND source_type='composed' AND verified_status='verified'");
  db.transaction(() => { for (const [id, reason] of removed) { exclude.run(id, now); reject.run(`review-multi-${reason}`, id); } })();
  console.log(`applied: ${removed.size} problems excluded (backup: ${backup})`);
}
db.close();
