import { Position } from "tsshogi";
import { listLegalMoves, validateMatePv } from "./tsume-solver.mjs";
import { classifyKifuBlunders, normalizeScore, NEXT_MOVE_RULE_VERSION } from "./next-move.mjs";

// Compare both moves after applying them, with equal search budgets.
export async function verifyKifuProblem(row, settings, analyze, proveMate) {
  const root = Position.newBySFEN(row.sfen);
  if (!root || listLegalMoves(root).length <= 1) return { problem: null };
  const durationMs = Math.max(15_000, settings.durationMs);
  const verificationSettings = { seconds: durationMs / 1000, durationMs, multiPv: 1 };
  const analysis = await analyze(row.sfen, verificationSettings);
  const bestMove = analysis?.bestmove || analysis?.bestMove || analysis?.pv?.[0];
  if (!bestMove || !analysis.score || analysis.score.bound) return { problem: null, insufficient: true };
  if (bestMove === row.playedMove) return { problem: null };
  const evaluateMove = async (usi) => {
    const position = Position.newBySFEN(row.sfen), move = position?.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move) || !position.doMove(move)) return null;
    if (!listLegalMoves(position).length) {
      return position.checked ? { score: { type: "mate", value: row.side === "black" ? 1 : -1 }, pv: [] } : null;
    }
    const result = await analyze(position.sfen, verificationSettings);
    if (!result?.score || result.score.bound) return null;
    const score = result.score.type === "mate" ? { ...result.score, value: result.score.value + Math.sign(result.score.value) } : result.score;
    return { ...result, score };
  };
  const best = await evaluateMove(bestMove), played = await evaluateMove(row.playedMove);
  if (!best || !played) return { problem: null, insufficient: true };
  const bestScore = normalizeScore(best.score, row.side), playedScore = normalizeScore(played.score, row.side);
  if (!bestScore || !playedScore) return { problem: null, insufficient: true };
  const reasons = classifyKifuBlunders(bestScore, playedScore);
  const rootReasons = classifyKifuBlunders(normalizeScore(analysis.score, row.side), playedScore);
  if (!reasons.length || !reasons.some(reason => rootReasons.includes(reason) && row.extractionReasons.includes(reason))) return { problem: null };
  const immediateMate = async (usi, score, attacker, pv) => {
    const position = Position.newBySFEN(row.sfen);
    position.doMove(position.createMoveByUSI(usi));
    // A winning move must start with check; ordinary engine mate scores include quiet moves.
    if (attacker === row.side && !position.checked) return { status:"nomate" };
    if (!listLegalMoves(position).length) return { status:position.checked ? "mate" : "nomate", complete:true, allRepliesComplete:true };
    if (!proveMate) return { status:"unknown" };
    const maxPly = Math.max(1, Math.abs(score.value) - 1);
    const result = await proveMate(position.sfen, { attacker, maxPly, timeoutMs:durationMs, nodeLimit:250000, stopAtFirstMate:true, preferredPv:pv || [] });
    if (result?.status === "mate" && result.complete === true && result.allRepliesComplete === true
      && validateMatePv(position.sfen, result.pv, {attacker,maxPly}).valid) return result;
    return { status:result?.status === "nomate" && result.complete === true && result.depthLimited !== true ? "nomate" : "unknown" };
  };
  const mateReason = reasons.find(reason => reason === "mate-missed" || reason === "mated");
  if (mateReason) {
    const proof = mateReason === "mate-missed"
      ? await immediateMate(bestMove, bestScore, row.side, best.pv)
      : await immediateMate(row.playedMove, playedScore, row.side === "black" ? "white" : "black", played.pv);
    if (proof.status !== "mate") return { problem:null, ...(proof.status === "unknown" ? {insufficient:true} : {}) };
    // A checking alternative must not be called a missed mate merely because its normal score is CP.
    if (mateReason === "mate-missed") {
      const alternative = await immediateMate(row.playedMove, bestScore, row.side, played.pv);
      if (alternative.status !== "nomate") return { problem:null, ...(alternative.status === "unknown" ? {insufficient:true} : {}) };
    }
  }
  return { problem: { ...row, bestMove, bestScore: bestScore.type === "cp" ? bestScore.value : undefined,
    playedScore: playedScore.type === "cp" ? playedScore.value : undefined,
    loss: bestScore.type === "cp" && playedScore.type === "cp" ? bestScore.value - playedScore.value : undefined,
    extractionCondition: reasons[0], extractionReasons: reasons, extractionVersion: NEXT_MOVE_RULE_VERSION,
    pv: [bestMove, ...(best.pv || [])], playedPv: played.pv || [], alternatives: [],
    analysisSettings: { ...verificationSettings, engineName: analysis.engineName }, verified: true,
    ...(mateReason ? {immediateMateVerified:true} : {}) } };
}
