import { Position } from "tsshogi";
import { snapshotFromSFEN } from "./analyze-kifu";
import { displayMove } from "./shogi-notation";

export function nextMoveReviewPositions(questionSfen: string, answer: string, answerSfen: string) {
  const position = Position.newBySFEN(questionSfen);
  const move = position?.createMoveByUSI(answer);
  if (!position || !move || !position.isValidMove(move)) throw new Error("回答の局面を開けませんでした。");
  const moveDisplay = displayMove(position, move);
  position.doMove(move);
  if (position.getSFEN(Number(questionSfen.split(" ")[3] || 1) + 1) !== answerSfen) throw new Error("回答の盤面が一致しません。");
  const question = snapshotFromSFEN(questionSfen, "出題局面");
  const answered = snapshotFromSFEN(answerSfen, moveDisplay);
  answered.moveUsi = answer;
  answered.last = `${move.to.file}${move.to.rank}`;
  return [question, answered];
}

export function nextMoveVariationPositions(questionSfen: string, moves: string[]) {
  const position = Position.newBySFEN(questionSfen);
  if (!position) return [];
  const ply = Number(questionSfen.split(' ')[3] || 1);
  const rows = [snapshotFromSFEN(questionSfen, '出題局面')];
  for (const usi of moves) {
    const move = position.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move)) break;
    const label = displayMove(position, move);
    position.doMove(move);
    const row = snapshotFromSFEN(position.getSFEN(ply + rows.length), label);
    row.moveUsi = usi;
    row.last = `${move.to.file}${move.to.rank}`;
    rows.push(row);
  }
  return rows;
}
