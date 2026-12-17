import { PieceType, Position, Square } from "tsshogi";
import { firstImpression, KOUSHU_RULES, pieceValue } from "./koushu.mjs";

const MAX_PLIES = 5;
const MIN_CAPTURE_VALUE = pieceValue(PieceType.LANCE);

function replayStep(position, usi) {
  const move = position.createMoveByUSI(usi);
  if (!move) return null;
  const captured = position.board.at(move.to);
  const after = position.clone();
  if (!after.doMove(move)) return null;
  return { move, captured, value: pieceValue(captured?.type), check: after.checked, after };
}

function replay(position, pv, first) {
  if (!Array.isArray(pv) || pv[0] !== first) return [];
  const steps = [];
  let material = 0;
  for (const [index, usi] of pv.slice(0, MAX_PLIES).entries()) {
    const step = typeof usi === "string" ? replayStep(position, usi) : null;
    if (!step) return [];
    material += index % 2 === 0 ? step.value : -step.value;
    steps.push({ ...step, material });
    position = step.after;
  }
  return steps;
}

function forkTargets(step) {
  const { after, move } = step;
  return Square.all.filter((square) => {
    const target = after.board.at(square);
    return target?.color === after.color && (pieceValue(target.type) >= MIN_CAPTURE_VALUE || target.type === PieceType.KING)
      && after.listAttackers(square).some((from) => from.equals(move.to)
        && (target.type === PieceType.KING || pieceValue(target.type) > pieceValue(move.pieceType) || !after.board.hasPower(square, target.color)));
  });
}

function attackingLesson(best, mateThreat) {
  const [first, reply, followUp, fourth, fifth] = best;
  const offered = first.move.to;
  const followsMovedPiece = (step, from) => step?.move.from instanceof Square && step.move.from.equals(from);
  const takesOffer = (step) => step?.captured && step.move.to.equals(offered) && step.value > first.value;
  const hasPayoff = (step) => step && (step.check || step.move.promote || step.value >= MIN_CAPTURE_VALUE || forkTargets(step).length >= 2);
  if (takesOffer(reply) && (hasPayoff(followUp) || hasPayoff(fifth) || mateThreat)) return "sacrifice";
  if (!followsMovedPiece(followUp, offered) && takesOffer(fourth) && (hasPayoff(fifth) || mateThreat)) return "sacrifice";

  if (followsMovedPiece(followUp, offered) && followUp.captured) {
    const targets = forkTargets(first);
    if (targets.length >= 2 && targets.some((square) => square.equals(followUp.move.to))) return "fork";
  }
  if (mateThreat) return "mate-threat";
  for (const step of [followUp, fifth]) {
    const from = step === fifth && followsMovedPiece(followUp, offered) ? followUp.move.to : offered;
    if (followsMovedPiece(step, from) && (step.move.promote || step.value >= MIN_CAPTURE_VALUE)) return "follow-up";
  }
  return null;
}

function temptingMove(problem, move, line, first) {
  return problem.source?.playedMove === move || problem.shallowMoves?.includes(move)
    || (line.role === "natural" && firstImpression(problem.sfen, move)?.looksNatural)
    || first.check || first.value >= MIN_CAPTURE_VALUE;
}

function refutesAlternative(best, wrong) {
  for (const index of [1, 3]) {
    const reply = wrong[index];
    const corresponding = best[index];
    if (!reply || !corresponding) continue;
    if (reply.check && (!corresponding.check || reply.move.usi !== corresponding.move.usi)) return true;
    const next = index + 1;
    if (best[next] && wrong[next] && (reply.value || best[next].value)
      && best[next].material - wrong[next].material >= MIN_CAPTURE_VALUE) return true;
  }
  return false;
}

export function assessKoushuLesson(problem, { mateThreat = problem.tags?.includes("詰めろ"), rules = KOUSHU_RULES } = {}) {
  if (typeof problem.sfen !== "string" || !Number.isFinite(problem.bestScore)) return { reason: "lesson-line" };
  const position = Position.newBySFEN(problem.sfen);
  if (!position) return { reason: "lesson-line" };
  const best = replay(position, problem.pv, problem.bestMove);
  if (best.length < 3) return { reason: "lesson-line" };
  const first = best[0];
  // 手が変わる理由を、正解と有力な誤答の読み筋から確かめる。
  const attack = attackingLesson(best, mateThreat);
  let fallback = null;
  for (const move of problem.choices ?? []) {
    if (move === problem.bestMove) continue;
    const line = problem.evaluated?.[move];
    if (!Number.isFinite(line?.score) || problem.bestScore - line.score < rules.minDistractorLoss) continue;
    const wrong = replay(position, line.pv, move);
    if (wrong.length < 2 || !temptingMove(problem, move, line, wrong[0])) continue;

    const reply = wrong[1];
    if (reply.check && !replayStep(first.after, reply.move.usi)?.check) {
      const kind = first.move.pieceType === PieceType.KING ? "king-escape" : "defense";
      return { lesson: { kind, alternative: move } };
    }
    if (attack && !fallback && refutesAlternative(best, wrong)) fallback = { kind: attack, alternative: move };
  }
  if (fallback) return { lesson: fallback };
  return { reason: attack ? "lesson-alternative" : "lesson-theme" };
}
