import Database from "better-sqlite3";
import { parseArgs } from "node:util";
import {
  applyUsiMove, isTsumeMate, isUselessInterposition, listLegalMoves,
  parsePosition, solveTsume, solveTsumeIterative, validateMatePv, validatePosition,
} from "../lib/tsume-solver.mjs";

const { values } = parseArgs({ options: {
  db: { type: "string", default: ".data/tsume.sqlite" },
  plies: { type: "string", default: "1,5" },
  details: { type: "boolean", default: false },
} });
const plies = [...new Set(values.plies.split(",").map(Number))];
if (plies.some((ply) => !Number.isSafeInteger(ply) || ply <= 0 || ply > 21 || ply % 2 === 0)) {
  throw new Error("--plies requires odd integers from 1 to 21");
}

const budget = { timeoutMs: 150, nodeLimit: 30_000 };
const db = new Database(values.db, { readonly: true, fileMustExist: true });
let rows;
try {
  rows = db.prepare(`SELECT id, source_type, sfen, attacker, mate_ply, solution_json, owner_id
    FROM tsume_problems
    WHERE source_type IN ('history','public')
      AND verified_status IN ('verified','provider-trusted')
      AND mate_ply IN (${plies.map(() => "?").join(",")})
    ORDER BY mate_ply, source_type, attacker, id`).all(...plies);
} finally {
  db.close();
}

function inspect(row) {
  const { sfen, mate_ply: ply, attacker } = row;
  const root = parsePosition(sfen);
  if (!validatePosition(root) || root.color !== attacker) return { result: "position-needs-review" };
  const exact = solveTsumeIterative(root, { ...budget, maxPly: ply, proofOnly: true });
  if (exact.status === "unknown") return { result: "proof-incomplete" };
  if (exact.status !== "mate" || exact.distance !== ply) {
    return { result: "distance-needs-review", proof: exact.status, provedPly: exact.distance ?? null };
  }

  const storedPv = JSON.parse(row.solution_json);
  const useStored = Array.isArray(storedPv) && storedPv.length === ply && validateMatePv(root, storedPv, { maxPly: ply }).valid;
  const pv = useStored ? storedPv : exact.pv;
  if (!useStored && (pv.length !== ply || !validateMatePv(root, pv, { maxPly: ply }).valid)) {
    return { result: "line-needs-review" };
  }
  const attacks = [], defenses = [];
  let incomplete = false;
  const prove = (position, remaining) => {
    if (remaining === 0) return { status: isTsumeMate(position, attacker) ? "mate" : "nomate" };
    const verdict = solveTsume(position, { ...budget, attacker, maxPly: remaining, stopAtFirstMate: true });
    if (verdict.status === "unknown") incomplete = true;
    return verdict;
  };

  let position = root;
  for (let i = 0; i < pv.length; i += 2) {
    const remaining = ply - i - 1;
    const checked = applyUsiMove(position, pv[i]);
    if (prove(checked, remaining).status !== "mate") {
      return { result: "line-needs-review", recovered: !useStored };
    }

    if (attacks.length < 2) {
      for (const move of listLegalMoves(position, true)) {
        if (move.usi === pv[i]) continue;
        const next = applyUsiMove(position, move.usi);
        const [reply, second] = listLegalMoves(next);
        if (!reply || second || (reply.capturedPieceType && reply.to.usi === move.to.usi)) continue;
        if (prove(next, remaining).status !== "nomate") continue;
        attacks.push({ ply: i + 1, answer: pv[i], alternative: move.usi, reply: reply.usi });
        break;
      }
    }

    if (!remaining) break;
    const reply = checked.createMoveByUSI(pv[i + 1]);
    if (defenses.length < 2) {
      for (const other of listLegalMoves(checked)) {
        if (other.to.usi === reply.to.usi) continue;
        const next = applyUsiMove(checked, other.usi);
        const follow = prove(next, remaining - 1);
        if (follow.status !== "mate") continue;
        const sameAttack = applyUsiMove(next, pv[i + 2]);
        if (sameAttack?.checked && prove(sameAttack, remaining - 2).status !== "nomate") continue;
        const useless = isUselessInterposition(checked, other, attacker, (afterCapture) => prove(afterCapture, remaining - 2).status);
        if (useless !== false) continue;
        defenses.push({ ply: i + 2, main: reply.usi, alternative: other.usi, continuation: follow.pv });
        break;
      }
    }
    position = applyUsiMove(checked, reply.usi);
  }
  if (incomplete) return { result: "score-incomplete", recovered: !useStored };
  return { result: "scored", subtotal: 2 * (attacks.length + defenses.length), attacks, defenses, recovered: !useStored };
}

const groups = {}, details = [];
for (const row of rows) {
  let assessment;
  try {
    assessment = inspect(row);
  } catch (error) {
    if (!(error instanceof SyntaxError) && error.message !== "SFENを解析できません" && error.message !== "SFENが不正です") throw error;
    assessment = { result: "position-needs-review" };
  }
  const group = groups[`${row.mate_ply}/${row.source_type}/${row.attacker}`] ??= { total: 0, recovered: 0, subtotals: {} };
  group.total += 1;
  if (assessment.recovered) group.recovered += 1;
  if (assessment.result === "scored") {
    const { subtotal } = assessment;
    group.subtotals[subtotal] = (group.subtotals[subtotal] ?? 0) + 1;
  } else {
    const { result } = assessment;
    group[result] = (group[result] ?? 0) + 1;
  }
  if (values.details && row.owner_id === null) {
    details.push({ id: row.id, source: row.source_type, attacker: row.attacker, matePly: row.mate_ply, ...assessment });
  }
}
console.log(JSON.stringify({ version: 1, groups, ...(values.details ? { details } : {}) }, null, 2));
