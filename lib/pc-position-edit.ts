import { Color, Piece, PieceType, Position, Square, promotedPieceType, unpromotedPieceType, reverseColor } from "tsshogi";

export function editPcPosition(sfen: string, source: string, action: "promote" | "flip" | "move", destination?: string): string {
  const position = Position.newBySFEN(sfen);
  if (!position) throw new Error("局面の形式が正しくありません。");
  const hand = source.match(/^hand:(black|white):(.+)$/);
  const square = /^[1-9]{2}$/.test(source) ? new Square(Number(source[0]), Number(source[1])) : null;
  const piece = square ? position.board.at(square) : hand && position.hand(hand[1] as Color).count(hand[2] as PieceType) > 0 ? new Piece(hand[1] as Color, hand[2] as PieceType) : null;
  if (!piece) return sfen;
  if (action !== "move") {
    if (!square) return sfen;
    const base = unpromotedPieceType(piece.type);
    position.board.set(square, action === "flip" ? new Piece(reverseColor(piece.color), piece.type) : new Piece(piece.color, base === piece.type ? promotedPieceType(base) : base));
    return position.sfen;
  }
  if (source === destination) return sfen;
  const targetHand = destination?.match(/^hand:(black|white)$/);
  const targetSquare = destination && /^[1-9]{2}$/.test(destination) ? new Square(Number(destination[0]), Number(destination[1])) : null;
  if (!targetHand && !targetSquare) return sfen;
  if (targetHand && piece.type === PieceType.KING) throw new Error("玉は持ち駒にできません。盤上で移動してください。");
  const occupied = targetSquare ? position.board.at(targetSquare) : null;
  if (occupied && !square) throw new Error("持ち駒は空いているマスに置いてください。");
  if (square) position.board.remove(square);
  else if (hand) position.hand(hand[1] as Color).reduce(piece.type, 1);
  if (targetHand) position.hand(targetHand[1] as Color).add(unpromotedPieceType(piece.type), 1);
  else if (targetSquare) {
    position.board.set(targetSquare, piece);
    if (occupied && square) position.board.set(square, occupied);
  }
  return position.sfen;
}
