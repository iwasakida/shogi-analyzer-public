import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Color, PieceType, Position, unpromotedPieceType } from "tsshogi";
import { normalizeScore } from "./next-move.mjs";
import { listLegalMoves, validatePosition } from "./tsume-solver.mjs";

export const DOJO_RULE_VERSION = 1;
export const dojoPositionKey = sfen => String(sfen).trim().split(/\s+/).slice(0, 3).join(" ");

export function endgamePlies(positions) {
  let captures = 0, promoted = false;
  const eligible = [];
  for (let ply = 1; ply < positions.length; ply++) {
    const before = Position.newBySFEN(positions[ply - 1].sfen);
    const move = before?.createMoveByUSI(positions[ply].moveUsi || "");
    if (move && before.isValidMove(move)) {
      const captured = before.board.at(move.to);
      if (captured && unpromotedPieceType(captured.type) !== PieceType.PAWN) captures++;
      if (move.promote) promoted = true;
    }
    if (ply >= 70 && (captures >= 2 || promoted) && dojoPositionKey(positions[ply].sfen) !== dojoPositionKey(positions[ply - 1].sfen)) eligible.push(ply);
  }
  return eligible;
}

export function dojoCandidate(sfen, analysis) {
  const position = Position.newBySFEN(sfen);
  if (!validatePosition(position) || position.checked || position.board.isChecked(position.color === Color.BLACK ? Color.WHITE : Color.BLACK)) return null;
  const legal = listLegalMoves(position);
  if (legal.length < 8) return null;
  const lines = analysis?.candidates;
  if (!Array.isArray(lines) || lines.length < 3) return null;
  const three = lines.slice(0, 3), moves = three.map(line => line.pv?.[0]);
  const scores = three.map(line => normalizeScore(line.score, position.color));
  if (new Set(moves).size !== 3 || moves.some(usi => !legal.some(move => move.usi === usi))) return null;
  if (scores.some(score => score?.type !== "cp" || score.bound)) return null;
  if (scores[0].value < 1000 || scores[0].value > 2000 || scores.some(score => score.value < 0)) return null;
  return { sfen, side:position.color, score:scores[0].value, thirdScore:scores[2].value };
}

export async function verifyDojoCandidate(sfen, analyze, signal) {
  signal.throwIfAborted();
  if (!dojoCandidate(sfen, await analyze(sfen, {seconds:3,durationMs:3000,multiPv:3}, signal))) return null;
  signal.throwIfAborted();
  // shortcut: finite searches cannot rule out every hidden long mate; exclude all reported mate scores.
  const result = dojoCandidate(sfen, await analyze(sfen, {seconds:15,durationMs:15000,multiPv:3}, signal));
  signal.throwIfAborted();
  return result;
}

export async function readDojoCandidates(file) {
  let rows;
  try { rows = JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  if (!Array.isArray(rows)) throw new Error("終盤道場の保存形式が不正です。");
  return rows;
}

let writing = Promise.resolve();
export function saveDojoCandidate(file, candidate, source) {
  const operation = writing.catch(() => {}).then(async () => {
    const rows = await readDojoCandidates(file);
    const id = createHash("sha256").update(dojoPositionKey(candidate.sfen)).digest("hex").slice(0, 24);
    if (rows.some(row => row.id === id && row.ruleVersion === DOJO_RULE_VERSION)) return false;
    const next = rows.filter(row => row.id !== id);
    next.push({ ...candidate, id, ruleVersion:DOJO_RULE_VERSION, source, createdAt:new Date().toISOString() });
    await mkdir(dirname(file), {recursive:true});
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(next));
    await rename(temporary, file);
    return true;
  });
  writing = operation;
  return operation;
}

// ownIds を渡すと、利用者の対局から作った局面はその人の対局のものだけを出す（ほかの人の対局の局面は出さない。2026-11-28）
export function drawDojoCandidate(rows, previous = "", random = Math.random, seen = new Set(), filters = {}) {
  const current = rows.filter(row => row.ruleVersion === DOJO_RULE_VERSION && row.id && Position.newBySFEN(row.sfen) && row.side === Position.newBySFEN(row.sfen).color && row.score >= 1000 && row.score <= 2000 && row.thirdScore >= 0 && (filters.source !== "pro" || row.source?.type === "pro") && (filters.source !== "own" || row.source?.type === "history" && filters.ownIds?.has(row.source.id)) && (row.source?.type !== "history" || !filters.ownIds || filters.ownIds.has(row.source.id)) && (filters.progress !== "lost" || filters.lost?.has(row.id)) && (filters.progress !== "unseen" || !seen.has(row.id)));
  const priority = row => filters.progress === "all" || filters.progress === "lost" ? 0 : (seen.has(row.id) || row.id === previous ? 2 : 0) + (row.source?.type === "pro" ? 0 : 1);
  const first = Math.min(...current.map(priority));
  const preferred = current.filter(row => priority(row) === first);
  const pool = filters.progress === "all" || filters.progress === "lost" ? preferred : preferred.length > 1 ? preferred.filter(row => row.id !== previous) : preferred;
  const row = pool[Math.floor(random() * pool.length)];
  return { count:current.length, position:row ? {id:row.id,sfen:row.sfen,side:row.side} : null };
}
