import {
  Color,
  Move,
  PieceType,
  Position,
  RecordFormatType,
  Square,
  detectRecordFormat,
  importKIF,
  importKI2,
  standardPieceName,
  type ImmutablePosition,
  type Record as ShogiRecord,
} from "tsshogi";

export type BoardPiece = { label: string; color: Color };
export type HandPiece = { type: PieceType; label: string; count: number };

export type AnalyzedPosition = {
  move: string;
  moveUsi?: string;
  blackName?: string;
  whiteName?: string;
  score: number;
  percent: number;
  line: string[];
  pieces: Record<string, BoardPiece>;
  last?: string;
  blackHand: string;
  whiteHand: string;
  blackHandPieces: HandPiece[];
  whiteHandPieces: HandPiece[];
  sfen: string;
};

const values: Record<PieceType, number> = {
  [PieceType.PAWN]: 100,
  [PieceType.LANCE]: 300,
  [PieceType.KNIGHT]: 320,
  [PieceType.SILVER]: 450,
  [PieceType.GOLD]: 520,
  [PieceType.BISHOP]: 780,
  [PieceType.ROOK]: 900,
  [PieceType.KING]: 0,
  [PieceType.PROM_PAWN]: 520,
  [PieceType.PROM_LANCE]: 520,
  [PieceType.PROM_KNIGHT]: 520,
  [PieceType.PROM_SILVER]: 520,
  [PieceType.HORSE]: 950,
  [PieceType.DRAGON]: 1100,
};

function evaluate(position: ImmutablePosition): number {
  let score = 0;
  for (const square of Square.all) {
    const piece = position.board.at(square);
    if (!piece) continue;
    const direction = piece.color === Color.BLACK ? 1 : -1;
    const advance = piece.color === Color.BLACK ? 9 - square.rank : square.rank - 1;
    score += direction * (values[piece.type] + (piece.type === PieceType.PAWN ? advance * 3 : 0));
  }
  position.blackHand.forEach((type, count) => { score += values[type] * count; });
  position.whiteHand.forEach((type, count) => { score -= values[type] * count; });
  return Math.round(score);
}

function handText(position: ImmutablePosition, color: Color): string {
  const items: string[] = [];
  position.hand(color).forEach((type, count) => {
    if (count > 0) items.push(`${standardPieceName(type)}${count > 1 ? count : ""}`);
  });
  return items.length ? items.join(" ") : "なし";
}

function handPieces(position: ImmutablePosition, color: Color): HandPiece[] {
  const items: HandPiece[] = [];
  position.hand(color).forEach((type, count) => {
    if (count > 0) items.push({ type, label: standardPieceName(type), count });
  });
  return items;
}

type PlayerNames = { blackName?: string; whiteName?: string };

function snapshot(record: ShogiRecord, allMoves: string[], playerNames: PlayerNames = {}): AnalyzedPosition {
  const pieces: Record<string, BoardPiece> = {};
  for (const square of Square.all) {
    const piece = record.position.board.at(square);
    if (piece) pieces[`${square.file}${square.rank}`] = {
      label: standardPieceName(piece.type),
      color: piece.color,
    };
  }

  const score = evaluate(record.position);
  const ply = record.current.ply;
  const currentMove = record.current.move;
  const last = currentMove instanceof Move ? `${currentMove.to.file}${currentMove.to.rank}` : undefined;
  return {
    move: ply === 0 ? "開始局面" : record.current.displayText || `${ply}手目`,
    moveUsi: currentMove instanceof Move ? currentMove.usi : undefined,
    ...playerNames,
    score,
    percent: Math.max(8, Math.min(92, Math.round(50 + score / 40))),
    line: allMoves.slice(ply, ply + 5),
    pieces,
    last,
    blackHand: handText(record.position, Color.BLACK),
    whiteHand: handText(record.position, Color.WHITE),
    blackHandPieces: handPieces(record.position, Color.BLACK),
    whiteHandPieces: handPieces(record.position, Color.WHITE),
    sfen: record.position.getSFEN(ply + 1),
  };
}

export function snapshotFromSFEN(sfen: string, move = "編集局面", playerNames: PlayerNames = {}): AnalyzedPosition {
  const position = Position.newBySFEN(sfen);
  if (!position) throw new Error("局面をSFENとして読み込めませんでした。");
  const pieces: Record<string, BoardPiece> = {};
  for (const square of Square.all) {
    const piece = position.board.at(square);
    if (piece) pieces[`${square.file}${square.rank}`] = {
      label: standardPieceName(piece.type),
      color: piece.color,
    };
  }
  const score = evaluate(position);
  return {
    move,
    ...playerNames,
    score,
    percent: Math.max(8, Math.min(92, Math.round(50 + score / 40))),
    line: [],
    pieces,
    blackHand: handText(position, Color.BLACK),
    whiteHand: handText(position, Color.WHITE),
    blackHandPieces: handPieces(position, Color.BLACK),
    whiteHandPieces: handPieces(position, Color.WHITE),
    sfen,
  };
}

export function analyzeKifu(text: string): AnalyzedPosition[] {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) throw new Error("棋譜を貼り付けてください。");

  const format = detectRecordFormat(normalized);
  const parsed = format === RecordFormatType.KI2 ? importKI2(normalized) : importKIF(normalized);
  if (parsed instanceof Error) {
    throw new Error(`棋譜を読み込めませんでした: ${parsed.message}`);
  }
  if (parsed.length === 0) throw new Error("指し手が見つかりませんでした。KIFまたはKI2形式を確認してください。");

  const readPlayerName = (side: "先手" | "後手") => {
    const match = normalized.match(new RegExp(`^\\s*${side}\\s*[：:]\\s*(.+?)\\s*$`, "m"));
    return match?.[1]?.trim() || undefined;
  };
  const playerNames = {
    blackName: readPlayerName("先手"),
    whiteName: readPlayerName("後手"),
  };
  const moves = parsed.moves.slice(1).map((node) => node.displayText).filter(Boolean);
  parsed.goto(0);
  const result = [snapshot(parsed, moves, playerNames)];
  while (parsed.goForward()) result.push(snapshot(parsed, moves, playerNames));
  parsed.goto(0);
  return result;
}

export function recoverKifuPrefix(text: string): AnalyzedPosition[] {
  try {
    return analyzeKifu(text);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "";
    const failedLine = message.match(/(?:Invalid move|Invalid destination):\s*(.+)$/)?.[1];
    if (!failedLine) throw cause;
    const normalized = text.replace(/\r\n?/g, "\n");
    const lineStart = normalized.split("\n").findIndex((line) => line.trim() === failedLine.trim());
    if (lineStart < 0) throw cause;
    const prefix = normalized.split("\n").slice(0, lineStart).join("\n").trim();
    if (!prefix) throw cause;
    return analyzeKifu(prefix);
  }
}
