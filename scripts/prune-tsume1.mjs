#!/usr/bin/env node
// 自動作成の1手詰の整理（2026-11-24、ユーザー方針）。質の低い作品を出題から外す（不採択にするだけで、元に戻せる）。
//   a. 両王手で、玉方の駒が1枚以下
//   b. 玉に接して持駒を打つだけ
//   c. 盤上の駒（玉を除く）5枚以下で、攻方の王手が8通り以下（駒が少なく、有効な王手が少ない）
//   f. 採点（onePlyQuality）が2点未満の易しい作品（紛れが少ない）
//   d. 似ている作品（同じ詰み方で盤もよく似ている。左右反転を含む）は、採点の最も高い1問だけを残す
//   e. 種類ごとの比率の上限（ONE_PLY_KIND_CAPS。a〜d の後の数が基準）を超えた分を、採点の低い順に外す
// 実戦の棋譜・公開問題集の1手詰は対象外。外した作品は verification_reason が review-1ply-* になり、再検証で出題に戻らない。
//
// 使い方: node scripts/prune-tsume1.mjs [--db .data/tsume.sqlite] [--report work/prune-tsume1.json] [--apply]
//   --apply なしは対象の一覧を出すだけ（データは変えない）。--apply は実行前にDBを backups/ へ複製する。
import Database from "better-sqlite3";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Color, Position } from "tsshogi";
import { ONE_PLY_KIND_CAPS, ONE_PLY_KIND_MIN, onePlyQuality } from "../lib/tsume-compose-techniques.mjs";
import { composedTooSimilar } from "../lib/tsume-compose-records.mjs";

const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const dbFile = option("--db", process.env.TSUME_DB_FILE || ".data/tsume.sqlite");
const reportFile = option("--report", "work/prune-tsume1.json");
const apply = args.includes("--apply");

const db = new Database(dbFile, { readonly: !apply });
const rows = db.prepare("SELECT id,sfen,solution_json,created_at FROM tsume_problems WHERE mate_ply=1 AND source_type='composed' AND verified_status='verified'").all();

/** 詰ます手の、玉からの相対位置（左右反転をそろえるため筋の差は絶対値）。似ている作品の組分けに使い、似ているかは composedTooSimilar で決める */
function moveKey(sfen, move) {
  const king = Position.newBySFEN(sfen)?.board.findKing(Color.WHITE);
  if (!king) return move;
  const body = move.endsWith("+") ? move.slice(0, -1) : move, rank = (c) => "abcdefghi".indexOf(c) + 1;
  const at = (file, r) => `${Math.abs(Number(file) - king.file)},${rank(r) - king.rank}`;
  const to = at(body[body.length - 2], body[body.length - 1]);
  return (body[1] === "*" ? `${body[0]}*` : `${at(body[0], body[1])}>`) + to + (move.endsWith("+") ? "+" : "");
}

const problems = rows.map((row) => {
  const solution = JSON.parse(row.solution_json), quality = onePlyQuality(row.sfen, solution);
  const position = Position.newBySFEN(row.sfen), answer = position?.createMoveByUSI(solution[0]), king = position?.board.findKing(Color.WHITE);
  const adjacentDrop = Boolean(answer && king && !answer.from?.file && Math.max(Math.abs(answer.to.file - king.file), Math.abs(answer.to.rank - king.rank)) <= 1);
  return { id: row.id, sfen: row.sfen, solution, createdAt: row.created_at, quality, adjacentDrop, key: moveKey(row.sfen, solution[0]) };
});

/** f. 採点（onePlyQuality）がこれ未満の易しい作品も外す。新しく作る基準（ONE_PLY_HARD_SCORE）より1点低い */
const EASY_BELOW = 2;
const removed = new Map(); // id → reason
const remove = (problem, reason) => { if (!removed.has(problem.id)) removed.set(problem.id, reason); };
for (const p of problems) {
  if (p.quality.kind === "double" && p.quality.defenders <= 1) remove(p, "a-double-sparse");
  else if (p.adjacentDrop) remove(p, "b-adjacent-drop");
  else if (p.quality.pieces <= 5 && p.quality.checks <= 8) remove(p, "c-few-pieces-few-checks");
  else if (p.quality.score < EASY_BELOW) remove(p, "f-easy");
}
// d. 似ている作品: 詰ます手の相対位置が同じ組の中で、盤がよく似ているものは採点の高い1問だけ残す
const groups = new Map();
for (const p of problems) if (!removed.has(p.id)) groups.set(p.key, [...(groups.get(p.key) || []), p]);
for (const group of groups.values()) {
  const kept = [];
  for (const p of group.sort((a, b) => b.quality.score - a.quality.score || a.createdAt.localeCompare(b.createdAt))) {
    const twin = kept.find((other) => composedTooSimilar(p, other));
    if (twin) remove(p, "d-similar"), p.similarTo = twin.id; else kept.push(p);
  }
}
// e. 種類ごとの比率の上限。上限は a〜d の後に残った数を基準に1回だけ決める（外した後の数で決め直すと、
//    上限のない種類が少ないため上限が下がり続け、ほぼ全部が外れる）
const base = problems.filter((p) => !removed.has(p.id));
for (const [kind, ratio] of Object.entries(ONE_PLY_KIND_CAPS)) {
  const cap = Math.max(ONE_PLY_KIND_MIN, Math.floor(ratio * base.length));
  const members = base.filter((p) => p.quality.kind === kind).sort((x, y) => y.quality.score - x.quality.score);
  for (const p of members.slice(cap)) remove(p, "e-kind-cap");
}

const kept = problems.filter((p) => !removed.has(p.id));
const tally = (list, by) => list.reduce((acc, p) => ({ ...acc, [by(p)]: (acc[by(p)] || 0) + 1 }), {});
const summary = {
  total: problems.length, removed: removed.size, kept: kept.length,
  byReason: tally([...removed.values()].map((reason) => ({ reason })), (x) => x.reason),
  keptByKind: tally(kept, (p) => p.quality.kind), removedByKind: tally(problems.filter((p) => removed.has(p.id)), (p) => p.quality.kind),
};
const samples = Object.fromEntries(Object.keys(summary.byReason).map((reason) => [reason, problems.filter((p) => removed.get(p.id) === reason).slice(0, 5)
  .map((p) => ({ id: p.id, sfen: p.sfen, solution: p.solution, score: p.quality.score, tags: p.quality.tags, ...(p.similarTo ? { similarTo: p.similarTo } : {}) }))]));
mkdirSync(dirname(reportFile), { recursive: true });
writeFileSync(reportFile, JSON.stringify({ at: new Date().toISOString(), apply, summary, samples,
  removed: problems.filter((p) => removed.has(p.id)).map((p) => ({ id: p.id, reason: removed.get(p.id), score: p.quality.score, kind: p.quality.kind })) }, null, 2));
console.log(JSON.stringify(summary, null, 2));
console.log(`report: ${reportFile}`);

if (apply) {
  const backup = join(dirname(dbFile), "backups", `tsume-before-prune1-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`);
  mkdirSync(dirname(backup), { recursive: true });
  await db.backup(backup);
  const now = new Date().toISOString();
  const exclude = db.prepare("INSERT OR IGNORE INTO tsume_compose_exclusions(problem_id,created_at) VALUES(?,?)");
  const reject = db.prepare("UPDATE tsume_problems SET verified_status='rejected',verification_reason=? WHERE id=? AND source_type='composed'");
  db.transaction(() => { for (const [id, reason] of removed) { exclude.run(id, now); reject.run(`review-1ply-${reason}`, id); } })();
  console.log(`applied: ${removed.size} problems excluded (backup: ${backup})`);
}
db.close();
