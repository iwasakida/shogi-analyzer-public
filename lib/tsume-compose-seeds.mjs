// 実戦棋譜・履歴詰将棋からの「局所シード抽出」（2026-12-13）。
// 実戦由来データには、遠打（38.4%）・引き手（57.0%）・合駒（34.8%）・不成（5.1%）が自然に含まれるが、
// 盤上平均 26.7 枚と駒が多すぎてそのままでは詰将棋にならない。
// 玉の周囲（囲い）と手順・利きに関わった遠方駒だけを切り出してコンパクトな詰将棋シードに整形し、
// 3〜7手の新規作成や逆算の親素材として投入する。
import { Color, Position, Square } from "tsshogi";
import { buildPosition, squareKey, toSfen } from "./tsume-compose.mjs";

const PIECE_TO_SFEN = {
  king: "k", rook: "r", bishop: "b", gold: "g", silver: "s", knight: "n", lance: "l", pawn: "p",
  dragon: "+r", horse: "+b", promSilver: "+s", promKnight: "+n", promLance: "+l", promPawn: "+p",
};
const HAND_ORDER = ["r", "b", "g", "s", "n", "l", "p"];
const HAND_LETTER = { rook: "r", bishop: "b", gold: "g", silver: "s", knight: "n", lance: "l", pawn: "p" };
const SLIDE_TYPES = new Set(["rook", "bishop", "dragon", "horse", "lance"]);
const cheb = (f1, r1, f2, r2) => Math.max(Math.abs(f1 - f2), Math.abs(r1 - r2));

/**
 * 実戦の詰み局面（SFEN＋USI手順）から、玉周辺の囲いと手順関与駒・遠方利き駒だけを抜き出した
 * コンパクトな詰将棋シード { board, hand, sfen } を返す。抽出できなければ null。
 */
export function extractPracticalSeed(sfen, pv = [], { maxBoardPieces = 12, radius = 2 } = {}) {
  let position;
  try { position = Position.newBySFEN(sfen); } catch { return null; }
  if (!position) return null;
  const attackerColor = position.color;
  const defenderColor = attackerColor === Color.BLACK ? Color.WHITE : Color.BLACK;
  const flip = attackerColor === Color.WHITE;
  const king = position.board.findKing(defenderColor);
  if (!king) return null;

  // 1. 手順に登場する升と、攻方が打った持駒を集める
  const involved = new Set([`${king.file},${king.rank}`]);
  const usedDrops = [];
  const replay = position.clone();
  for (let i = 0; i < (pv?.length || 0); i += 1) {
    const move = replay.createMoveByUSI(pv[i]);
    if (!move || !replay.isValidMove(move)) break;
    if (move.from instanceof Square) involved.add(`${move.from.file},${move.from.rank}`);
    else if (i % 2 === 0 && HAND_LETTER[move.pieceType]) usedDrops.push(HAND_LETTER[move.pieceType]);
    involved.add(`${move.to.file},${move.to.rank}`);
    replay.doMove(move, { ignoreValidation: true });
  }

  // 2. 玉の周囲8升に直接利いている駒（遠方の飛角香馬龍を含む）も保護対象にする
  const influencing = new Set();
  for (let df = -1; df <= 1; df += 1) for (let dr = -1; dr <= 1; dr += 1) {
    const sq = new Square(king.file + df, king.rank + dr);
    if (!sq.valid) continue;
    for (const from of position.listAttackers(sq)) influencing.add(`${from.file},${from.rank}`);
  }

  // 3. 盤上の駒を重要度付きで収集（攻方玉は除外、玉方玉は必須）
  const entries = [];
  for (let f = 1; f <= 9; f += 1) for (let r = 1; r <= 9; r += 1) {
    const piece = position.board.at(new Square(f, r));
    if (!piece) continue;
    if (piece.type === "king" && piece.color === attackerColor) continue;
    const rawKey = `${f},${r}`;
    const dist = cheb(f, r, king.file, king.rank);
    const isDefenderKing = piece.type === "king" && piece.color === defenderColor;
    const keep = isDefenderKing || involved.has(rawKey) || dist <= radius
      || (influencing.has(rawKey) && (dist <= 4 || SLIDE_TYPES.has(piece.type)));
    if (!keep) continue;
    const outFile = flip ? 10 - f : f;
    const outRank = flip ? 10 - r : r;
    const base = PIECE_TO_SFEN[piece.type];
    if (!base) continue;
    const code = piece.color === attackerColor ? base.toUpperCase() : base.toLowerCase();
    const priority = isDefenderKing ? 100 : involved.has(rawKey) ? 50 : influencing.has(rawKey) ? 30 : 10 - dist;
    entries.push({ key: squareKey(outFile, outRank), code, priority, dist });
  }

  // 4. 盤上駒が多すぎる場合は重要度が低い駒から削る
  entries.sort((a, b) => b.priority - a.priority || a.dist - b.dist);
  const selected = entries.slice(0, maxBoardPieces + 1); // +1 は玉方玉の分
  const board = new Map(selected.map(({ key, code }) => [key, code]));
  if (![...board.values()].includes("k")) return null;

  // 5. 持駒は手順で使った駒（最大3枚）を採用。手順未指定なら攻方持駒から最大2枚
  const hand = [];
  if (usedDrops.length) {
    hand.push(...usedDrops.slice(0, 3));
  } else {
    const attHand = position.hand(attackerColor);
    for (const [type, letter] of Object.entries(HAND_LETTER)) {
      const count = attHand.count(type);
      for (let c = 0; c < count && hand.length < 2; c += 1) hand.push(letter);
    }
  }
  hand.sort((a, b) => HAND_ORDER.indexOf(a) - HAND_ORDER.indexOf(b));

  const problem = { board, hand };
  if (!buildPosition(problem)) return null;
  return { ...problem, sfen: toSfen(problem) };
}

/**
 * store の実戦詰将棋（history）から、指定手数向け（ply または ply-2）の局所シード SFEN を抽出する。
 * 同じ盤面は重複を除いて返す。
 */
export function collectPracticalSeeds(store, { ply = 5, limit = 60 } = {}) {
  if (!store?.list) return [];
  const targetPlies = ply <= 3 ? [3] : [ply - 2, ply];
  const out = [], seen = new Set();
  for (const matePly of targetPlies) {
    const rows = store.list({ source: "history", matePly, limit: limit * 2, offset: 0 });
    for (const row of rows) {
      if (out.length >= limit) return out;
      if (row.verifiedStatus !== "verified") continue;
      const seed = extractPracticalSeed(row.sfen, row.solution || []);
      if (!seed || seen.has(seed.sfen)) continue;
      seen.add(seed.sfen);
      out.push(seed.sfen);
    }
  }
  return out;
}
