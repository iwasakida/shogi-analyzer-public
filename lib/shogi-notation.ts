import { Piece, PieceType, Position, Square, formatMove, type Move } from "tsshogi";

const noDirectionModifier = new Set<PieceType>([PieceType.PAWN, PieceType.LANCE, PieceType.KING]);

export function nameWithRank(name: string, rank?: string): string {
  return name ? name + (rank ?? "") : name;
}

export function compactMoveText(text: string, pieceType: PieceType): string {
  let result = text.replace(/不成$/, "");
  // 歩と香は進行方向が一意で、同色の玉も1枚しかないため方向修飾は不要。
  if (noDirectionModifier.has(pieceType)) result = result.replace(/(?:右|左|直)?(?:引|寄|上)?(成)?$/, "$1");
  return result;
}

/** 検討画面向けの簡潔な日本語表記。成る手は明示し、不成は省略する。 */
export function displayMove(position: Position, move: Move, lastMove?: Move): string {
  // tsshogi の方向判定は「利いている駒」をすべて候補にするため、王手を放置する
  // ピン駒まで右・左・寄・上・引の曖昧性判定へ入る。合法に動けない候補だけを
  // 表記判定用の複製局面から除き、実際に指せる同種駒同士で修飾語を決める。
  const notationPosition = position.clone();
  const samePiece = new Piece(move.color, move.pieceType);
  for (const origin of position.listAttackersByPiece(move.to, samePiece)) {
    if (move.from instanceof Square && origin.equals(move.from)) continue;
    const candidate = position.createMove(origin, move.to);
    const legal = candidate && (position.isValidMove(candidate) || position.isValidMove(candidate.withPromote()));
    if (!legal) notationPosition.board.remove(origin);
  }
  return compactMoveText(formatMove(notationPosition, move, { lastMove, compatible: true }), move.pieceType);
}

export function displayPv(sfen: string, usiMoves: string[] = []): string[] {
  const position = Position.newBySFEN(sfen);
  if (!position) return usiMoves.length ? ["読み筋を更新中…"] : [];
  const result: string[] = [];
  let lastMove: Move | undefined;
  for (const usi of usiMoves) {
    const move = position.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move)) return result.length ? result : ["読み筋を更新中…"];
    result.push(displayMove(position, move, lastMove));
    if (!position.doMove(move)) return result.length ? result : ["読み筋を更新中…"];
    lastMove = move;
  }
  return result.length ? result : usiMoves.length ? ["読み筋を更新中…"] : [];
}
