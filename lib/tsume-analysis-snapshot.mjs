import { Color, Position } from "tsshogi";

const positionKey = (sfen) => String(sfen || "").trim().split(/\s+/).slice(0, 3).join(" ");

export function withoutTsumeAttackerKing(sfen, attacker) {
  const position = Position.newBySFEN(sfen);
  const king = position?.board.findKing(attacker);
  if (!position || !king) return sfen;
  position.board.remove(king);
  return position.getSFEN(Number(sfen.trim().split(/\s+/).at(-1)) || 1);
}

export function tsumePracticeProblem(problem) {
  if (!problem.conditions?.hideAttackerKing) return problem;
  const sfen = withoutTsumeAttackerKing(problem.sfen, problem.attacker);
  return sfen === problem.sfen ? problem : { ...problem, sfen };
}

function snapshotError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function rebuildTsumeSfen(problem, moves = []) {
  const position = Position.newBySFEN(problem?.sfen);
  if (!position) throw snapshotError("INVALID_SFEN", "初期SFENを読み込めませんでした");
  for (const usi of moves) {
    const move = position.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move) || !position.doMove(move)) throw snapshotError("ILLEGAL_MOVE", `指し手 ${usi} を局面へ適用できません`);
  }
  return position.sfen;
}

export function createTsumeSolveSnapshot(problem, currentSfen, moves = []) {
  if (!problem || typeof problem.id !== "string" || !problem.id || typeof problem.sfen !== "string") {
    throw snapshotError("INVALID_RESPONSE", "問題IDと初期局面が確定していません");
  }
  if (problem.attacker !== "black" && problem.attacker !== "white") throw snapshotError("TURN_MISMATCH", "攻め方が確定していません");
  if (!Number.isInteger(problem.matePly) || problem.matePly < 1) throw snapshotError("INVALID_RESPONSE", "詰み手数が確定していません");
  if (!Array.isArray(moves) || moves.some((move) => typeof move !== "string" || !move)) throw snapshotError("ILLEGAL_MOVE", "指し手履歴が不正です");
  const initial = Position.newBySFEN(problem.sfen);
  const current = Position.newBySFEN(currentSfen);
  if (!initial || !current) throw snapshotError("INVALID_SFEN", "SFENを読み込めませんでした");
  const attackerColor = problem.attacker === "white" ? Color.WHITE : Color.BLACK;
  if (initial.color !== attackerColor) throw snapshotError("TURN_MISMATCH", "初期局面の手番と攻め方が一致しません");
  const replay = Position.newBySFEN(rebuildTsumeSfen(problem, moves));
  if (!replay) throw snapshotError("INVALID_SFEN", "現在局面を再構築できませんでした");
  if (positionKey(replay.sfen) !== positionKey(current.sfen)) throw snapshotError("INVALID_SFEN", "表示局面と指し手履歴が一致しません");
  const expectedColor = moves.length % 2 === 0 ? attackerColor : attackerColor === Color.BLACK ? Color.WHITE : Color.BLACK;
  if (current.color !== expectedColor) throw snapshotError("TURN_MISMATCH", "現在局面の手番が一致しません");
  return Object.freeze({
    problemId:problem.id,
    initialSfen:problem.sfen,
    currentSfen:current.sfen,
    attacker:problem.attacker,
    targetPly:problem.matePly,
    playedPly:moves.length,
    remainingTargetPly:Math.max(1, problem.matePly - moves.length),
    moves:Object.freeze([...moves]),
    sideToMove:current.color === Color.WHITE ? "white" : "black",
  });
}

export function sameTsumeSolveSnapshot(left, right) {
  return Boolean(left && right && left.problemId === right.problemId && left.playedPly === right.playedPly
    && positionKey(left.currentSfen) === positionKey(right.currentSfen));
}

export function resultMatchesTsumeSolveSnapshot(result, snapshot) {
  return Boolean(result && snapshot
    && result.problemId === snapshot.problemId
    && Number(result.playedPly) === snapshot.playedPly
    && positionKey(result.currentSfen || result.diagnostics?.currentSfen) === positionKey(snapshot.currentSfen));
}
