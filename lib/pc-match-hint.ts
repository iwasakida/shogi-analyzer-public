import { Position } from "tsshogi";
import { listLegalMoves } from "./tsume-client";

export function pcMatchHintMoves(sfen: string, moves: string[], random = Math.random) {
  const position = Position.newBySFEN(sfen);
  if (!position) return [];
  const legal = new Set(listLegalMoves(position).map(move => move.usi));
  const result = Array.from(new Set(moves)).filter(move => legal.has(move)).slice(0, 3);
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
