import { Color, Position } from "tsshogi";
import { rebuildTsumeSfen } from "./tsume-analysis-snapshot.mjs";
import { isTsumeMate, listLegalMoves, normalizePositionKey, validateMatePv } from "./tsume-solver.mjs";

const trustedStatuses = new Set(["verified", "provider-trusted"]);

export function isCompleteTsumeResult(result) {
  if (!result || !["mate", "nomate"].includes(result.status) || result.complete !== true
    || result.exact !== true || result.distanceExact !== true) return false;
  return result.status === "mate"
    ? result.allRepliesComplete === true && result.selection === "shortest-mate"
    : ["escape", "no-checking-mate", "terminal"].includes(result.selection);
}

export function getVerifiedTsumeSolution(problem) {
  if (!problem || !trustedStatuses.has(problem.verifiedStatus) || !Array.isArray(problem.solution)
    || !problem.solution.length || !Number.isInteger(problem.matePly)) return null;
  try {
    const checked = validateMatePv(problem.sfen, problem.solution, { attacker: problem.attacker, maxPly: problem.matePly });
    return checked.valid && checked.distance === problem.matePly && problem.solution.length === problem.matePly
      ? [...problem.solution]
      : null;
  } catch {
    return null;
  }
}

/** A saved PV can be playable without being an independently proven mate. */
export function hasVerifiedTsumeProof(problem) {
  return problem?.verifiedStatus === "verified" && Boolean(getVerifiedTsumeSolution(problem));
}

/** A single legal check evasion needs no engine or stored solution. */
export function forcedTsumeResponse(problem, currentSfen, moves = []) {
  let rebuilt;
  try { rebuilt = rebuildTsumeSfen(problem, moves); } catch { return null; }
  if (normalizePositionKey(rebuilt) !== normalizePositionKey(currentSfen)) return null;
  const position = Position.newBySFEN(currentSfen);
  if (!position || !position.checked || position.color === (problem.attacker === "white" ? Color.WHITE : Color.BLACK)) return null;
  const legal = listLegalMoves(position);
  // 唯一の応手が無駄合なら詰み（玉方は無駄合をしない）
  if (legal.length !== 1 || isTsumeMate(position) || !position.doMove(legal[0])) return null;
  return { move: legal[0].usi, sfen: position.sfen, moves: [...moves, legal[0].usi] };
}

/** Applies only the saved defender reply for a verified, complete solution PV. */
export function savedTsumeResponse(problem, currentSfen, moves = []) {
  if (!hasVerifiedTsumeProof(problem)) return null;
  const solution = getVerifiedTsumeSolution(problem);
  if (!solution || !Array.isArray(moves) || moves.length < 1 || moves.length >= solution.length
    || solution.slice(0, moves.length).some((move, index) => move !== moves[index])) return null;
  let rebuilt;
  try { rebuilt = rebuildTsumeSfen(problem, moves); } catch { return null; }
  if (normalizePositionKey(rebuilt) !== normalizePositionKey(currentSfen)) return null;
  const position = Position.newBySFEN(currentSfen);
  if (!position || position.color === (problem.attacker === "white" ? Color.WHITE : Color.BLACK)) return null;
  const reply = position.createMoveByUSI(solution[moves.length]);
  const legal = listLegalMoves(position);
  // A verified mate PV does not certify longest resistance at every position.
  // Only a forced reply can bypass the all-replies comparison.
  if (!reply || legal.length !== 1 || legal[0].usi !== reply.usi || !position.doMove(reply)) return null;
  return { move: reply.usi, sfen: position.sfen, moves: [...moves, reply.usi], source: "stored-solution" };
}

/**
 * 自動作成作品と古典作品には保存済みの本手順がある。解く人が本手順どおりに指したら、
 * 玉方は保存済みの本手順で応じる（駒余りになる変化へ逃げない＝詰将棋の約束）。
 */
export function composedMainLineResponse(problem, currentSfen, moves = []) {
  if (problem?.sourceType !== "classic" && !(problem?.conditions?.composed && problem.verifiedStatus === "verified")) return null;
  const solution = getVerifiedTsumeSolution(problem);
  if (!solution || !Array.isArray(moves) || moves.length < 1 || moves.length >= solution.length || moves.length % 2 === 0
    || moves.some((move, index) => move !== solution[index])) return null;
  let rebuilt;
  try { rebuilt = rebuildTsumeSfen(problem, moves); } catch { return null; }
  if (normalizePositionKey(rebuilt) !== normalizePositionKey(currentSfen)) return null;
  const position = Position.newBySFEN(currentSfen);
  if (!position || position.color === (problem.attacker === "white" ? Color.WHITE : Color.BLACK)) return null;
  const reply = position.createMoveByUSI(solution[moves.length]);
  if (!reply || !listLegalMoves(position).some((move) => move.usi === reply.usi) || !position.doMove(reply)) return null;
  return { move: reply.usi, sfen: position.sfen, moves: [...moves, reply.usi], source: "composed-main-line" };
}
