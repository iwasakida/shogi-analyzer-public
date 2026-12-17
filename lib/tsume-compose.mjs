// 3手詰の自動作成（作品用）。
// 手順は docs の「3手詰の自動作成手順」に対応する:
//   候補生成 → 合法性 → 1手詰なし → 3手詰（全応手） → 初手・3手目の唯一性
//   → 駒余りなし → 不要駒の除去 → 詰将棋らしさの採点 → 鏡像込みの重複除去
// 生成中は攻方の玉を置かず（詰将棋の正式な形）、保存時だけ盤の隅に置いて
// アプリの解図器と同じ結論になることを確かめる。
import { Color, Position, Square } from "tsshogi";
import { listLegalMoves, solveTsumeIterative, validateMatePv } from "./tsume-solver.mjs";
import { artistry } from "./tsume-compose-artistry.mjs";

// 2.0.0（2026-12-13）: パズル性・意外な一手（初手駒取り厳格化、隣接打ちのみ減点、盤上駒移動収束・引き離れ手・非単純紛れ加点）へ刷新
export const TSUME_COMPOSE_VERSION = "2.0.0";

const TOTAL = { r: 2, b: 2, g: 4, s: 4, n: 4, l: 4, p: 18 };
const HAND_ORDER = ["r", "b", "g", "s", "n", "l", "p"];
const BASE = { r: "r", b: "b", g: "g", s: "s", n: "n", l: "l", p: "p", "+r": "r", "+b": "b", "+s": "s", "+n": "n", "+l": "l", "+p": "p" };
const PIECE_NAME = { rook: "飛", dragon: "龍", bishop: "角", horse: "馬", gold: "金", silver: "銀", promSilver: "成銀",
  knight: "桂", promKnight: "成桂", lance: "香", promLance: "成香", pawn: "歩", promPawn: "と", king: "玉" };
const DIRS8 = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const ZEN = "０１２３４５６７８９", KAN = "〇一二三四五六七八九";

export function createRng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (rng, items) => items[Math.floor(rng() * items.length)];
const randint = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const key = (file, rank) => `${file},${rank}`;
const sq = (s) => s.split(",").map(Number);

// ---- 局面表現: { board: Map("筋,段" -> "K"/"+R"/"p"...), hand: ["g","s"] (攻方=先手の持駒) }
export function toSfen(problem, { attackerKing = null } = {}) {
  const board = new Map(problem.board);
  if (attackerKing) board.set(key(...attackerKing), "K");
  const rows = [];
  for (let rank = 1; rank <= 9; rank += 1) {
    let row = "", empty = 0;
    for (let file = 9; file >= 1; file -= 1) {
      const piece = board.get(key(file, rank));
      if (!piece) { empty += 1; continue; }
      if (empty) { row += empty; empty = 0; }
      row += piece;
    }
    rows.push(row + (empty || ""));
  }
  const used = { r: 0, b: 0, g: 0, s: 0, n: 0, l: 0, p: 0 };
  for (const piece of board.values()) { const base = BASE[piece.toLowerCase()]; if (base) used[base] += 1; }
  const black = { r: 0, b: 0, g: 0, s: 0, n: 0, l: 0, p: 0 };
  for (const type of problem.hand) { black[type] += 1; used[type] += 1; }
  let hands = "";
  for (const type of HAND_ORDER) if (black[type]) hands += `${black[type] > 1 ? black[type] : ""}${type.toUpperCase()}`;
  // 玉方は残り駒すべてを持駒にする（詰将棋の約束）
  for (const type of HAND_ORDER) { const rest = TOTAL[type] - used[type]; if (rest > 0) hands += `${rest > 1 ? rest : ""}${type}`; }
  return `${rows.join("/")} b ${hands || "-"} 1`;
}

function withinLimits(problem) {
  const used = { r: 0, b: 0, g: 0, s: 0, n: 0, l: 0, p: 0 };
  for (const piece of problem.board.values()) { const base = BASE[piece.toLowerCase()]; if (base) used[base] += 1; }
  for (const type of problem.hand) used[type] += 1;
  return HAND_ORDER.every((type) => used[type] <= TOTAL[type]);
}

function placementOk(piece, file, rank) {
  const black = piece === piece.toUpperCase(), type = piece.toLowerCase();
  if (type === "p" || type === "l") return black ? rank > 1 : rank < 9;
  if (type === "n") return black ? rank > 2 : rank < 8;
  return true;
}

function nifuFree(problem) {
  const seen = new Set();
  for (const [at, piece] of problem.board) {
    if (piece !== "P" && piece !== "p") continue;
    const id = `${piece}${sq(at)[0]}`;
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

// ---- 候補生成: 端に寄せた玉の周り5×5に少数の駒を置く
const DEF_TYPES = ["p", "p", "p", "g", "g", "s", "s", "l", "n", "b", "r", "+p"];
const ATT_TYPES = ["G", "G", "S", "S", "R", "B", "N", "N", "L", "P", "+R", "+B", "+P", "+S"];
const HAND_TYPES = ["g", "g", "g", "s", "s", "r", "b", "n", "n", "l", "p"];

export function randomCandidate(rng) {
  const kingFile = pick(rng, [1, 1, 1, 2, 2, 2, 3, 3, 4, 5]);
  const kingRank = pick(rng, [1, 1, 1, 2, 2, 3]);
  const board = new Map([[key(kingFile, kingRank), "k"]]);
  const place = (piece, fileSpan, rankMax) => {
    for (let tries = 0; tries < 20; tries += 1) {
      const file = randint(rng, Math.max(1, kingFile - fileSpan), Math.min(9, kingFile + fileSpan));
      const rank = randint(rng, 1, Math.min(9, kingRank + rankMax));
      const at = key(file, rank);
      if (board.has(at) || !placementOk(piece, file, rank)) continue;
      board.set(at, piece);
      return true;
    }
    return false;
  };
  const defenders = pick(rng, [1, 2, 2, 3, 3, 4, 5]);
  for (let i = 0; i < defenders; i += 1) place(pick(rng, DEF_TYPES), 2, 2);
  const attackers = pick(rng, [2, 3, 3, 4, 4, 5]);
  for (let i = 0; i < attackers; i += 1) place(pick(rng, ATT_TYPES), 3, 4);
  const hand = [];
  const handCount = pick(rng, [0, 1, 1, 1, 2, 2]);
  for (let i = 0; i < handCount; i += 1) hand.push(pick(rng, HAND_TYPES));
  return { board, hand: hand.sort((a, b) => HAND_ORDER.indexOf(a) - HAND_ORDER.indexOf(b)) };
}

export function buildPosition(problem, options) {
  if (!withinLimits(problem) || !nifuFree(problem)) return null;
  for (const [at, piece] of problem.board) { const [file, rank] = sq(at); if (!placementOk(piece, file, rank)) return null; }
  const position = Position.newBySFEN(toSfen(problem, options));
  if (!position || !position.board.findKing(Color.WHITE)) return null;
  // 手番でない玉方の玉に王手がかかっている局面は不正
  if (position.board.isChecked(Color.WHITE)) return null;
  return position;
}

// ---- 探索部品
const isDrop = (move) => !(move.from instanceof Square);
const sameSquare = (a, b) => a.file === b.file && a.rank === b.rank;

export function attackerChecks(position) {
  return listLegalMoves(position, true).filter((move) => !(isDrop(move) && move.pieceType === "pawn" && position.isPawnDropMate(move)));
}
const HAND_TYPES_FULL = ["rook", "bishop", "gold", "silver", "knight", "lance", "pawn"];
/**
 * 玉方の応手。王手されている局面では、合駒できるマスが飛び駒と玉の間だけなので
 * 打つ手はそこだけ調べる（全マスを調べる汎用版より速い。結果は同じ）。
 */
function replies(position, firstOnly = false) {
  if (position.color !== Color.WHITE || !position.checked) return listLegalMoves(position, false, firstOnly);
  const hand = position.whiteHand, saved = HAND_TYPES_FULL.map((type) => hand.count(type));
  HAND_TYPES_FULL.forEach((type) => hand.set(type, 0));
  let moves;
  try { moves = listLegalMoves(position, false, firstOnly); } finally { HAND_TYPES_FULL.forEach((type, i) => hand.set(type, saved[i])); }
  if (firstOnly && moves.length) return moves;
  for (const at of blockSquares(position)) {
    const [file, rank] = sq(at), to = new Square(file, rank);
    for (let i = 0; i < HAND_TYPES_FULL.length; i += 1) {
      if (!saved[i]) continue;
      const move = position.createMove(HAND_TYPES_FULL[i], to);
      if (move && position.isValidMove(move)) { moves.push(move); if (firstOnly) return moves; }
    }
  }
  return moves.sort((a, b) => a.usi.localeCompare(b.usi));
}

function slides(type, df, dr) {
  const orthogonal = df === 0 || dr === 0;
  if (type === "rook" || type === "dragon") return orthogonal;
  if (type === "bishop" || type === "horse") return !orthogonal;
  if (type === "lance") return df === 0 && dr === 1; // 先手の香は玉より下の段から上へ利く
  return false;
}

/** 王手している飛び駒と玉の間のマス（合駒できるマス） */
function blockSquares(position) {
  const king = position.board.findKing(Color.WHITE), out = new Set();
  for (const [df, dr] of DIRS8) {
    const path = [];
    for (let file = king.file + df, rank = king.rank + dr; file >= 1 && file <= 9 && rank >= 1 && rank <= 9; file += df, rank += dr) {
      const piece = position.board.at(new Square(file, rank));
      if (!piece) { path.push(key(file, rank)); continue; }
      if (piece.color === Color.BLACK && path.length && slides(piece.type, df, dr)) for (const at of path) out.add(at);
      break;
    }
  }
  return out;
}

const isTrueMate = (position) => position.checked && replies(position, true).length === 0;

/** 詰み、または「合駒しても取って詰む（無駄合）」だけが残る王手 */
function isMateLike(position) {
  if (!position.checked) return false;
  const answers = replies(position);
  if (!answers.length) return true;
  const blocks = blockSquares(position);
  if (!answers.every((move) => isDrop(move) && blocks.has(key(move.to.file, move.to.rank)))) return false;
  return answers.every((reply) => {
    position.doMove(reply, { ignoreValidation: true });
    const ok = attackerChecks(position).some((move) => {
      if (!sameSquare(move.to, reply.to)) return false;
      position.doMove(move, { ignoreValidation: true });
      const mate = isTrueMate(position);
      position.undoMove(move);
      return mate;
    });
    position.undoMove(reply);
    return ok;
  });
}

const handTotal = (position) => HAND_ORDER.reduce((sum, type) => sum + position.blackHand.count({ r: "rook", b: "bishop", g: "gold", s: "silver", n: "knight", l: "lance", p: "pawn" }[type]), 0);

function mateMoves(position) {
  const out = [];
  for (const move of attackerChecks(position)) {
    position.doMove(move, { ignoreValidation: true });
    if (isTrueMate(position)) out.push({ move, leftover: handTotal(position) });
    position.undoMove(move);
  }
  return out;
}

const fromTo = (move) => `${isDrop(move) ? move.pieceType : key(move.from.file, move.from.rank)}>${key(move.to.file, move.to.rank)}`;

/**
 * 必須条件の判定。ok:false のときは reason に落ちた理由を返す。
 */
function hasMate(position) {
  for (const move of attackerChecks(position)) {
    position.doMove(move, { ignoreValidation: true });
    const mate = isTrueMate(position);
    position.undoMove(move);
    if (mate) return true;
  }
  return false;
}

/** 初手 first の後、玉方のどの応手にも1手で詰むか（早期打ち切り） */
function refutes(position, first) {
  position.doMove(first, { ignoreValidation: true });
  let failed = 0;
  for (const reply of replies(position)) {
    position.doMove(reply, { ignoreValidation: true });
    const mate = hasMate(position);
    position.undoMove(reply);
    if (!mate) { failed += 1; break; }
  }
  position.undoMove(first);
  return failed > 0;
}

/**
 * 必須条件の判定。ok:false のときは reason に落ちた理由を返す。
 */
export function analyzeThreePly(position, { details = true } = {}) {
  const checks = attackerChecks(position);
  if (!checks.length) return { ok: false, reason: "no-check" };
  // 1手詰（無駄合しか残らない王手を含む）があれば不採用
  for (const first of checks) {
    position.doMove(first, { ignoreValidation: true });
    const mateLike = isMateLike(position);
    position.undoMove(first);
    if (mateLike) return { ok: false, reason: "mate-in-1" };
  }
  const solved = [];
  for (const first of checks) {
    if (refutes(position, first)) continue;
    solved.push(first);
    if (solved.length > 1) return { ok: false, reason: "alternative-first-move" };
  }
  if (!solved.length) return { ok: false, reason: "no-mate-in-3" };
  const first = solved[0];
  position.doMove(first, { ignoreValidation: true });
  const blocks = blockSquares(position), branches = [];
  for (const reply of replies(position)) {
    position.doMove(reply, { ignoreValidation: true });
    branches.push({ reply, mates: mateMoves(position), interposition: isDrop(reply) && blocks.has(key(reply.to.file, reply.to.rank)) });
    position.undoMove(reply);
  }
  position.undoMove(first);
  const primary = branches.some((branch) => !branch.interposition) ? branches.filter((branch) => !branch.interposition) : branches;
  const scored = primary.map((branch) => ({ ...branch, minLeftover: Math.min(...branch.mates.map((mate) => mate.leftover)) }));
  const best = Math.min(...scored.map((branch) => branch.minLeftover));
  if (best > 0) return { ok: false, reason: "leftover-pieces" };
  // 変化で駒余りの詰みしかない応手（例: 合駒すると、取らずに別の手で詰んで持駒が余る）は、
  // 詰将棋の慣習どおり許容し、キズとして −1（1.7.0、2026-11-27 ユーザー判断）。合駒を取って詰む無駄合は数えない。
  const leftoverVariation = branches.some((branch) => {
    const min = Math.min(...branch.mates.map((mate) => mate.leftover));
    if (min === 0) return false;
    return !(branch.interposition && branch.mates.some((mate) => mate.leftover === min && sameSquare(mate.move.to, branch.reply.to)));
  });
  const condition7Review = false;
  const distinct = (branch) => new Set(branch.mates.map((m) => fromTo(m.move))).size;
  const mains = scored.filter((branch) => branch.minLeftover === 0).sort((a, b) => distinct(a) - distinct(b));
  const main = mains[0];
  if (distinct(main) !== 1) return { ok: false, reason: "alternative-final-move" };
  const finalMate = main.mates.find((mate) => mate.leftover === 0) || main.mates[0];
  let nearMisses = 0;
  if (details) {
    for (const other of checks) {
      if (other === first) continue;
      position.doMove(other, { ignoreValidation: true });
      let failed = 0;
      for (const reply of replies(position)) {
        position.doMove(reply, { ignoreValidation: true });
        if (!hasMate(position)) failed += 1;
        position.undoMove(reply);
        if (failed > 1) break;
      }
      position.undoMove(other);
      if (failed === 1) nearMisses += 1;
    }
  }
  return {
    ok: true,
    condition7Review,
    leftoverVariation,
    pv: [first.usi, main.reply.usi, finalMate.move.usi],
    first, reply: main.reply, final: finalMate.move,
    finalPromotionChoice: main.mates.length > 1,
    mainLines: mains.length,
    branches: branches.length,
    altFinalVariations: branches.filter((branch) => distinct(branch) > 1).length,
    checks: checks.length,
    nearMisses,
  };
}

// 駒打ちだけでも捨て駒は許す。それ以外の駒打ちだけの手順は人が狙いを確認する。
export function needsComposeReview(moves) {
  if (moves.length < 3) return false; // 1手詰は手順がなく、狙いを確認する対象がない
  const attacks = moves.filter((_, index) => index % 2 === 0);
  if (!attacks.every(isDrop)) return false;
  return !attacks.some((move, index) => {
    const reply = moves[index * 2 + 1];
    return reply && !isDrop(reply) && sameSquare(reply.to, move.to);
  });
}

// 手順全体に現れる手筋を調べる。駒数や紛れの点数は手筋の代わりにしない。
export function composeThemes(sfen, solution) {
  const position = Position.newBySFEN(sfen), themes = new Set();
  let previousAttack = null, previousCapture = false;
  for (let i = 0; i < solution.length; i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (!move || !position.isValidMove(move)) throw new Error("invalid compose solution");
    if (i % 2 === 1) {
      if (!isDrop(move) && previousAttack && !previousCapture && sameSquare(move.to, previousAttack.to)) themes.add("捨て駒");
    } else {
      previousAttack = move;
      previousCapture = Boolean(position.board.at(move.to)); // 駒を取る手を取り返されるのは捨て駒ではなく、ただの交換
      const piece = isDrop(move) ? null : position.board.at(move.from);
      if (i < solution.length - 1 && piece && !move.promote && ["rook", "bishop", "silver", "knight", "lance", "pawn"].includes(piece.type)) {
        const promoted = position.createMove(move.from, move.to)?.withPromote();
        if (promoted && position.isValidMove(promoted) && promotionAlsoChecks(position, promoted)) themes.add("不成");
      }
    }
    position.doMove(move, { ignoreValidation: true });
    if (i % 2 === 0) {
      const king = position.board.findKing(Color.WHITE);
      const attackers = position.listAttackers(king).filter((at) => position.board.at(at)?.color === Color.BLACK);
      if (attackers.length >= 2) themes.add("両王手");
      else if (attackers.some((at) => !sameSquare(at, move.to))) themes.add("空き王手");
    }
  }
  return [...themes];
}

// 玉の近くで王手を続け、玉が取らずに逃げ、最後に近くへ打つだけの手順。
export function isPlainCompose(sfen, solution) {
  if (composeThemes(sfen, solution).length) return false;
  const position = Position.newBySFEN(sfen);
  for (let i = 0; i < solution.length; i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (i % 2 === 0) {
      const king = position.board.findKing(Color.WHITE);
      if (Math.max(Math.abs(move.to.file - king.file), Math.abs(move.to.rank - king.rank)) > 1) return false;
      if (i === solution.length - 1 && !isDrop(move)) return false;
    } else if (isDrop(move) || position.board.at(move.from)?.type !== "king" || position.board.at(move.to)) return false;
    position.doMove(move, { ignoreValidation: true });
  }
  return true;
}

/** 不要駒の除去: 取り除いても同じ条件で成立する駒は消す（玉は残す） */
export function reduceProblem(problem, result) {
  let current = { board: new Map(problem.board), hand: [...problem.hand] }, currentResult = result;
  for (let changed = true; changed;) {
    changed = false;
    for (const [at, piece] of current.board) {
      if (piece === "k") continue;
      const next = { board: new Map(current.board), hand: current.hand };
      next.board.delete(at);
      const position = buildPosition(next);
      if (!position) continue;
      const analysis = analyzeThreePly(position, { details: false });
      if (analysis.ok) { current = next; currentResult = analysis; changed = true; break; }
    }
  }
  return { problem: current, result: currentResult };
}

// ---- 鏡像込みの重複キー
export function canonicalKey(problem) {
  const plain = toSfen(problem).split(" ").slice(0, 3).join(" ");
  const mirrored = toSfen({ board: new Map([...problem.board].map(([at, piece]) => { const [f, r] = sq(at); return [key(10 - f, r), piece]; })), hand: problem.hand })
    .split(" ").slice(0, 3).join(" ");
  return plain < mirrored ? plain : mirrored;
}

// ---- 表記
const squareName = (s) => `${ZEN[s.file]}${KAN[s.rank]}`;
export function moveLabel(position, move, previous = null) {
  const side = move.color === Color.BLACK ? "▲" : "△";
  const to = previous && sameSquare(previous.to, move.to) ? "同" : squareName(move.to);
  if (isDrop(move)) return `${side}${to}${PIECE_NAME[move.pieceType]}打`;
  const piece = position.board.at(move.from);
  const canPromote = !move.promote && ["rook", "bishop", "silver", "knight", "lance", "pawn"].includes(piece.type)
    && (move.color === Color.BLACK ? Math.min(move.from.rank, move.to.rank) <= 3 : Math.max(move.from.rank, move.to.rank) >= 7);
  return `${side}${to}${PIECE_NAME[piece.type]}${move.promote ? "成" : canPromote ? "不成" : ""}`;
}

export function solutionLabels(sfen, pv) {
  const position = Position.newBySFEN(sfen), labels = [];
  let previous = null;
  for (const usi of pv) {
    const move = position.createMoveByUSI(usi);
    labels.push(moveLabel(position, move, previous));
    position.doMove(move, { ignoreValidation: true });
    previous = move;
  }
  return labels;
}

/** 成った手も王手になるか（成ると王手にならないなら、成らずに王手するのは自明で「不成」の妙手とは言えない） */
export function promotionAlsoChecks(position, promoted) {
  position.doMove(promoted, { ignoreValidation: true });
  const king = position.board.findKing(Color.WHITE);
  const checks = Boolean(king) && position.listAttackers(king).some((at) => position.board.at(at)?.color === Color.BLACK);
  position.undoMove(promoted);
  return checks;
}

// ---- 詰将棋らしさの採点（2026-12-13 刷新: パズル感・意外な一手重視）
const THREE_PLY_PULL = new Set(["rook", "dragon", "bishop", "horse", "silver", "gold"]);
export function scoreProblem(problem, result) {
  const position = buildPosition(problem);
  const tags = [], points = {};
  const add = (name, value) => { points[name] = (points[name] || 0) + value; };
  const { first, reply, final } = result;
  const king = position.board.findKing(Color.WHITE);
  const firstPiece = isDrop(first) ? first.pieceType : position.board.at(first.from).type;
  // 1. 初手の意外性
  const sacrifice = !isDrop(reply) && !position.board.at(first.to) && sameSquare(reply.to, first.to);
  if (sacrifice) {
    tags.push("捨て駒"); add("初手の意外性", 3);
    if (!isDrop(first) && sameSquare(first.from, final.to)) {
      tags.push("捨てた駒の元の升で詰む");
      add("邪魔駒消去", 1);
    }
    if (["rook", "bishop", "dragon", "horse"].includes(firstPiece)) { tags.push("大駒の捨て駒"); add("初手の意外性", 1); }
  }
  if (!isDrop(first) && !first.promote && ["rook", "bishop", "silver", "knight", "lance", "pawn"].includes(firstPiece)
    && (Math.min(first.from.rank, first.to.rank) <= 3)) {
    const promoted = position.createMove(first.from, first.to)?.withPromote();
    if (promoted && position.isValidMove(promoted) && promotionAlsoChecks(position, promoted)) { tags.push("不成"); add("初手の意外性", 2); }
  }
  const firstIsCapture = !isDrop(first) && Boolean(position.board.at(first.to));
  const distance = Math.max(Math.abs(first.to.file - king.file), Math.abs(first.to.rank - king.rank));
  if (distance >= 2 && ["rook", "bishop", "lance", "dragon", "horse"].includes(firstPiece)) { tags.push(isDrop(first) ? "離し打ち" : "遠くからの王手"); add("初手の意外性", 1); }
  // 引き・離れ移動（初手・最終手のどちらかで玉から離れる、または後ろへ引く王手）
  let pullMove = false;
  if (!isDrop(first)) {
    const beforeGap = Math.max(Math.abs(first.from.file - king.file), Math.abs(first.from.rank - king.rank));
    if (distance > beforeGap || (first.to.rank > first.from.rank && THREE_PLY_PULL.has(firstPiece))) pullMove = true;
  }
  // 初手の非単純紛れ・同種駒の二択
  let nonTrivialTraps = 0, twinPieceTrap = false;
  const trapSquares = new Set();
  for (const alt of attackerChecks(position)) {
    if (alt.usi === first.usi) continue;
    position.doMove(alt, { ignoreValidation: true });
    const reps = replies(position);
    position.undoMove(alt);
    if (reps.length <= 2) {
      const sameKind = isDrop(first) ? (isDrop(alt) && alt.pieceType === first.pieceType) : (!isDrop(alt) && alt.pieceType === first.pieceType);
      if (sameKind) twinPieceTrap = true;
    }
    if (reps.length === 1) {
      const rep = reps[0];
      const simpleCapture = !isDrop(rep) && sameSquare(rep.to, alt.to);
      if (!simpleCapture) trapSquares.add(`${alt.to.file},${alt.to.rank}`);
    }
  }
  nonTrivialTraps = trapSquares.size;

  position.doMove(first, { ignoreValidation: true });
  const attackers = position.listAttackers(position.board.findKing(Color.WHITE)).filter((at) => position.board.at(at)?.color === Color.BLACK);
  const checkingPieces = attackers.length, discovered = attackers.some((at) => !sameSquare(at, first.to));
  if (checkingPieces >= 2) tags.push("両王手"); // 加点しない（2026-11-28 良問の採点。自動作成に偏って多い）
  else if (discovered) { tags.push("空き王手"); add("初手の意外性", 2); }
  // 初手の駒取りは原則厳しく減点（選手権 0%）。空き王手のみ例外で -1
  if (firstIsCapture) { tags.push("初手駒取り"); add("初手の意外性", discovered && checkingPieces === 1 ? -1 : -4); }
  position.doMove(reply, { ignoreValidation: true });
  const kingAfterReply = position.board.findKing(Color.WHITE);
  const finalGap = kingAfterReply ? Math.max(Math.abs(final.to.file - kingAfterReply.file), Math.abs(final.to.rank - kingAfterReply.rank)) : 1;
  if (!isDrop(final) && kingAfterReply) {
    const finalPiece = position.board.at(final.from)?.type;
    const beforeFinalGap = Math.max(Math.abs(final.from.file - kingAfterReply.file), Math.abs(final.from.rank - kingAfterReply.rank));
    if (finalGap > beforeFinalGap || (final.to.rank > final.from.rank && THREE_PLY_PULL.has(finalPiece))) pullMove = true;
  }
  position.undoMove(reply);
  position.undoMove(first);
  if (pullMove) { tags.push("引き・離れ手"); add("パズル性", 2); }
  // 全手が玉隣接の駒打ちのみは単調なので減点
  if (isDrop(first) && distance <= 1 && isDrop(final) && finalGap <= 1) {
    tags.push("隣接打ちのみ"); add("単調さ", -3);
  }
  // 2. 紛れ
  add("紛れ", Math.min(2, Math.floor((result.checks - 1) / 4)) + (result.nearMisses >= 2 ? 1 : 0));
  if (nonTrivialTraps >= 2) { tags.push("非単純紛れ"); add("本物の罠", 3); }
  else if (nonTrivialTraps === 1) { tags.push("非単純紛れ"); add("本物の罠", 2); }
  if (twinPieceTrap) { tags.push("同種駒の二択"); add("同種駒の選択", 1); }
  // 4. 初形の簡潔さ
  const pieces = problem.board.size + problem.hand.length;
  // 盤面の密度（不要駒なしが前提。駒が多く絡み合っている方を好む）
  add("盤面の密度", pieces >= 10 ? 3 : pieces >= 8 ? 2 : pieces >= 7 ? 1 : pieces <= 5 ? -2 : 0);
  // 5. 持駒
  if (problem.hand.length >= 1 && problem.hand.length <= 2) add("持駒", 1);
  // 6. 自然な配置（攻方の駒が玉から遠すぎない）
  for (const [at, piece] of problem.board) {
    if (piece !== piece.toUpperCase()) continue;
    const [f, r] = sq(at);
    if (Math.max(Math.abs(f - king.file), Math.abs(r - king.rank)) > 4) add("自然な配置", -1);
  }
  // 7. 詰め上がり（盤上駒の移動収束を優遇、隣接金銀打ち収束を減点）
  const kingReply = !isDrop(reply) && position.board.at(reply.from)?.type === "king";
  if (kingReply && !sacrifice && !reply.capturedPieceType) { tags.push("玉が逃げる"); add("詰め上がり", 1); }
  // 「王手→玉が逃げる→駒打ち」だけの基本形は控えめに評価する
  if (!sacrifice && !tags.includes("不成") && !tags.includes("空き王手") && !tags.includes("両王手") && isDrop(first) && distance <= 1) add("初手の意外性", -1);
  if (isDrop(final)) {
    tags.push(`${PIECE_NAME[final.pieceType]}打ちで詰み`);
    if ((final.pieceType === "gold" || final.pieceType === "silver") && finalGap <= 1) {
      tags.push("隣接金銀打ち収束"); add("収束", -1);
    }
  } else {
    tags.push("盤上駒で詰み"); add("収束", 2);
  }
  // 8. 変化の明快さ
  if (result.mainLines === 1) add("変化の明快さ", 1);
  if (result.finalPromotionChoice) add("変化の明快さ", -1);
  if (result.altFinalVariations > 2) add("変化の明快さ", -1);
  if (result.leftoverVariation) { tags.push("変化の駒余り"); add("変化の駒余り", -1); }
  // 盤面の形・手順の妙（古典の傑作から抜き出した加点。lib/tsume-compose-artistry.mjs）
  const art = artistry(problem, result.pv, undefined, { firstFar: false }); // 初手の離し打ちは「初手の意外性」で数える
  for (const [name, value] of Object.entries(art.points)) if (value) add(name, value);
  tags.push(...art.tags);
  const score = Object.values(points).reduce((sum, value) => sum + value, 0);
  return { score, points, tags, pieces };
}

// ---- 攻方の玉を隅に置いて、アプリの解図器と照合する
const KING_SPOTS = [[9, 9], [1, 9], [9, 8], [1, 8], [8, 9], [2, 9]];
export function finalizeProblem(problem, result) {
  const kingFile = sq([...problem.board].find(([, piece]) => piece === "k")[0])[0];
  const spots = kingFile <= 5 ? KING_SPOTS : [[1, 9], [9, 9], [1, 8], [9, 8], [2, 9], [8, 9]];
  for (const spot of spots) {
    if (problem.board.has(key(...spot))) continue;
    const position = buildPosition(problem, { attackerKing: spot });
    if (!position || position.board.isChecked(Color.BLACK)) continue;
    const again = analyzeThreePly(position);
    if (!again.ok || again.pv.join(" ") !== result.pv.join(" ")) continue;
    const sfen = toSfen(problem, { attackerKing: spot });
    const solved = solveTsumeIterative(sfen, { maxPly: 3, timeoutMs: 20000, nodeLimit: 2_000_000 });
    if (solved.status !== "mate" || solved.distance !== 3) continue;
    const checked = validateMatePv(sfen, result.pv, { maxPly: 3 });
    if (!checked.valid) continue;
    return { sfen, attackerKing: spot, solverPv: solved.pv };
  }
  return null;
}

/** 保存済みSFEN（攻方の玉入り）から生成時の形へ戻す */
export function problemFromSfen(sfen) {
  const [board, , hands] = sfen.split(" ");
  const map = new Map();
  board.split("/").forEach((row, index) => {
    let file = 9;
    for (let i = 0; i < row.length; i += 1) {
      const ch = row[i];
      if (/\d/.test(ch)) { file -= Number(ch); continue; }
      const piece = ch === "+" ? row.slice(i, i + 2) : ch;
      if (ch === "+") i += 1;
      if (piece !== "K") map.set(key(file, index + 1), piece);
      file -= 1;
    }
  });
  const hand = [];
  for (const [, count, type] of hands.matchAll(/(\d*)([RBGSNLP])/g)) for (let i = 0; i < Number(count || 1); i += 1) hand.push(type.toLowerCase());
  return { board: map, hand };
}

/** 保存済みの問題を最新の採点で付け直す */
/**
 * 駒の格下げ: と・成銀・成桂・成香は金で、龍は飛、馬は角で同じ問題が成り立つならそちらにする。
 * 「なぜ金でなく成銀なのか」と解く人に余計な意図を考えさせないため（攻方・玉方とも）。
 */
const SIMPLER = { "+P": "G", "+S": "G", "+N": "G", "+L": "G", "+R": "R", "+B": "B" };
/**
 * 最低限の効き駒（ユーザー方針 2026-11-20）: 盤上の駒（攻方・玉方とも）と攻方の持駒は、より弱い駒に替えても
 * 同じ手数・同じ詰み筋（各手の移動元・移動先、打つ升）で唯一解が成り立つなら、成り立つうちで最も弱い駒にする。
 * 例: 持駒の金を歩にしても同じ升に打って同じ手順で詰むなら歩にする。駒の強さは 歩<香<桂<銀<金<角<飛 とし、
 * 成駒は金（と・成香・成桂・成銀）、角（馬）、飛（龍）と同じ強さ以上として、それより弱い駒を候補にする。
 */
const WEAK_ORDER = ["p", "l", "n", "s", "g", "b", "r"];
const STRENGTH = { p: 0, l: 1, n: 2, s: 3, g: 4, b: 5, r: 6, "+p": 5, "+l": 5, "+n": 5, "+s": 5, "+b": 6, "+r": 7 };
/** piece より弱い駒（弱い順、同じ側の表記）。盤上・持駒とも同じ表記（持駒は小文字）で渡す */
export function weakerPieces(piece) {
  const lower = piece.toLowerCase(), black = piece !== lower, strength = STRENGTH[lower];
  if (strength === undefined) return [];
  return WEAK_ORDER.filter((type) => STRENGTH[type] < strength).map((type) => black ? type.toUpperCase() : type);
}
/** 詰み筋: 各手の移動元と移動先（打つ手は打つ升）。駒の種類や成・不成は問わない */
export const solutionRoute = (pv = []) => pv.map((usi) => usi.includes("*") ? `*${usi.split("*")[1].slice(0, 2)}` : usi.slice(0, 4)).join(" ");
/**
 * 安い事前確認: 駒を替えた局面で、元の手順を同じ升の動きで指し通せるか（攻方は毎手王手、最後は詰み）。
 * 打つ駒を替えた持駒は替えた駒で打ち、成れない駒になった手は成らずに指す。指し通せなければ同じ詰み筋は成り立たない。
 * 厳密な判定（唯一解・手数）は解析で行う。ここは重い解析にかける候補を絞るだけ。
 */
const USI_LETTER = { p: "P", l: "L", n: "N", s: "S", g: "G", b: "B", r: "R" };
export function routePlayable(variant, pv, options) {
  if (!pv?.length) return false;
  if (variant.at !== "hand") return replayRoute(variant, pv, -1, options);
  // 同じ種類の駒を何度か打つ手順では、どの1枚を弱い駒にしたかで変わるので、それぞれ試す
  const drops = pv.map((usi, i) => i % 2 === 0 && usi.startsWith(`${USI_LETTER[variant.from]}*`) ? i : -1).filter((i) => i >= 0);
  return drops.some((index) => replayRoute(variant, pv, index, options));
}
function replayRoute(variant, pv, swap, options) {
  const position = buildPosition(variant.problem, options);
  if (!position) return false;
  for (let i = 0; i < pv.length; i += 1) {
    let usi = pv[i];
    if (i === swap) usi = `${USI_LETTER[variant.to]}${usi.slice(1)}`;
    let move = position.createMoveByUSI(usi);
    if ((!move || !position.isValidMove(move)) && usi.endsWith("+")) move = position.createMoveByUSI(usi.slice(0, -1));
    if (!move || !position.isValidMove(move)) return false;
    position.doMove(move);
    if (i % 2 === 0 && !position.checked) return false;
  }
  return listLegalMoves(position, false, true).length === 0;
}
/** 駒を1枚替えた問題の一覧（成駒→元の駒・金と、より弱い駒）。weak は「詰み筋も同じ」ことを求める候補 */
export function pieceVariants(problem) {
  const variants = [];
  for (const [at, piece] of problem.board) {
    if (piece === "k") continue;
    const upper = piece.toUpperCase(), simple = SIMPLER[upper];
    if (simple) { const next = { board: new Map(problem.board), hand: problem.hand }; next.board.set(at, piece === upper ? simple : simple.toLowerCase()); variants.push({ problem: next, at, from: piece, to: next.board.get(at), weak: false }); }
    for (const weaker of weakerPieces(piece)) {
      if (simple && weaker.toUpperCase() === simple) continue;
      const next = { board: new Map(problem.board), hand: problem.hand }; next.board.set(at, weaker);
      variants.push({ problem: next, at, from: piece, to: weaker, weak: true });
    }
  }
  [...new Set(problem.hand)].forEach((type) => {
    for (const weaker of weakerPieces(type)) {
      const hand = [...problem.hand]; hand[hand.indexOf(type)] = weaker;
      variants.push({ problem: { board: problem.board, hand: hand.sort((a, b) => HAND_ORDER.indexOf(a) - HAND_ORDER.indexOf(b)) }, at: "hand", from: type, to: weaker, weak: true });
    }
  });
  return variants;
}
/**
 * 駒の格下げ。成駒→元の駒・金は同じ手数で成り立てば替える（従来どおり）。より弱い駒への置き換えは、
 * result（今の解析結果）と同じ詰み筋で成り立つときだけ替える。替えたら最初からやり直す。
 */
/** 採点の内訳を比べるための鍵（0点の項目は除き、項目名の順にそろえる） */
export const pointsKey = (points = {}) => JSON.stringify(Object.entries(points).filter(([, value]) => value).sort(([a], [b]) => a.localeCompare(b)));
/** 外しても同じ手数で成り立つ駒（不要駒）があるか */
export function hasUnnecessaryPiece(problem, analyze) {
  for (const [at, piece] of problem.board) {
    if (piece === "k") continue;
    const next = { board: new Map(problem.board), hand: problem.hand };
    next.board.delete(at);
    const position = buildPosition(next);
    if (position && analyze(position).ok) return true;
  }
  return false;
}
/**
 * minimal: 弱い駒に替えた結果、別の駒が要らなくなる置き換えはしない（元とは別の作品になるため。既存作品の見直し用）。
 */
export function simplifyPieces(problem, analyze, result = null, { score = null, same = null, minimal = false, onChange = null } = {}) {
  let current = { board: new Map(problem.board), hand: [...problem.hand] }, currentResult = result, changed = false;
  // same: 既存作品の見直し用。採点の内訳（盤面の形・紛れなど全項目）が置き換え前とまったく同じときだけ置き換える
  const sameKey = same && currentResult?.pv ? same(current, currentResult) : null;
  // 作品上の役割がある駒（形を整える駒・もっともらしい誤答を作る駒）は残す: より弱い駒に替えて採点
  // （盤面の形・紛れ・手順の妙など）が下がるなら替えない。採点が同じか上がるときだけ弱い駒にする。
  let currentScore = score && currentResult?.pv ? score(current, currentResult) : null;
  for (let again = true; again;) {
    again = false;
    for (const variant of pieceVariants(current)) {
      if (variant.weak && (!currentResult?.pv || !routePlayable(variant, currentResult.pv))) continue;
      const position = buildPosition(variant.problem);
      if (!position) continue;
      const analysis = analyze(position);
      if (!analysis.ok || (variant.weak && solutionRoute(analysis.pv) !== solutionRoute(currentResult.pv))) continue;
      if (sameKey !== null && same(variant.problem, analysis) !== sameKey) continue;
      if (minimal && hasUnnecessaryPiece(variant.problem, analyze)) continue;
      const nextScore = score ? score(variant.problem, analysis) : null;
      if (variant.weak && currentScore !== null && nextScore < currentScore) continue;
      current = { board: new Map(variant.problem.board), hand: [...variant.problem.hand] }; currentResult = analysis; currentScore = nextScore; changed = true; again = true; onChange?.(current); break;
    }
  }
  return { problem: current, result: currentResult, changed };
}

/** 3手詰の採点（格下げで役割のある駒を残す判定に使う。詳細解析が要る） */
export const threePlyScore = (problem) => { const position = buildPosition(problem); const full = position && analyzeThreePly(position); return full?.ok ? scoreProblem(problem, full).score : -Infinity; };

/** 3手詰の仕上げ: 不要駒の除去 → 駒の格下げ → もう一度不要駒の除去 → 採点用の詳細解析 */
function polishThreePly(problem, result) {
  let current = { problem, result };
  for (;;) {
    current = reduceProblem(current.problem, current.result);
    const simplified = simplifyPieces(current.problem, (position) => analyzeThreePly(position, { details: false }), current.result, { score: threePlyScore });
    if (!simplified.changed) break;
    current = { problem: simplified.problem, result: simplified.result };
  }
  return { problem: current.problem, result: analyzeThreePly(buildPosition(current.problem)) };
}

export function condition15Approved(item) {
  return !item.condition15Review || (item.condition15Approval?.sfen === item.sfen
    && JSON.stringify(item.condition15Approval?.solution) === JSON.stringify(item.solution));
}

export function condition7Approved(item) {
  return !item.condition7Review || (item.condition7Approval?.sfen === item.sfen
    && JSON.stringify(item.condition7Approval?.solution) === JSON.stringify(item.solution));
}

/** 保存済みの問題を最新の条件・採点で付け直す（格下げで形が変わったら作り直す） */
export function rescore(item) {
  const problem = problemFromSfen(item.sfen);
  const position = buildPosition(problem);
  if (!position) return null;
  const first = analyzeThreePly(position, { details: false });
  if (!first.ok) return null;
  const polished = polishThreePly(problem, first);
  if (!polished.result.ok) return null;
  const finalized = finalizeProblem(polished.problem, polished.result);
  if (!finalized) return null;
  const { sfen, attackerKing } = finalized, solution = polished.result.pv, labels = solutionLabels(sfen, solution);
  if (isPlainCompose(sfen, solution)) return null;
  const quality = scoreProblem(polished.problem, polished.result);
  const condition15Review = needsComposeReview([polished.result.first, polished.result.reply, polished.result.final]);
  return { ...item, sfen, attackerKing, solution, labels, condition15Review, condition7Review: polished.result.condition7Review, key: canonicalKey(polished.problem), score: quality.score, points: quality.points, tags: quality.tags, pieces: quality.pieces };
}

/** 1問作る（失敗時は reason 付きで null） */
export function composeOnce(rng, stats = {}, { candidate: makeCandidate = randomCandidate } = {}) {
  const bump = (name) => { stats[name] = (stats[name] || 0) + 1; };
  bump("candidates");
  const candidate = makeCandidate(rng);
  const position = buildPosition(candidate);
  if (!position) { bump("illegal"); return null; }
  const result = analyzeThreePly(position, { details: false });
  if (!result.ok) { bump(result.reason); return null; }
  bump("analysis-ok");
  const reduced = polishThreePly(candidate, result);
  if (!reduced.result.ok) { bump("polish-failed"); return null; }
  const finalized = finalizeProblem(reduced.problem, reduced.result);
  if (!finalized) { bump("solver-mismatch"); return null; }
  if (isPlainCompose(finalized.sfen, reduced.result.pv)) { bump("plain-line"); return null; }
  bump("accepted");
  const quality = scoreProblem(reduced.problem, reduced.result);
  return {
    key: canonicalKey(reduced.problem),
    sfen: finalized.sfen,
    attackerKing: finalized.attackerKing,
    solution: reduced.result.pv,
    condition15Review: needsComposeReview([reduced.result.first, reduced.result.reply, reduced.result.final]),
    condition7Review: reduced.result.condition7Review,
    labels: solutionLabels(finalized.sfen, reduced.result.pv),
    score: quality.score, points: quality.points, tags: quality.tags, pieces: quality.pieces,
    checks: reduced.result.checks, branches: reduced.result.branches,
  };
}

// 長手数の作成（tsume-compose-long.mjs）で使う部品
export { replies as defenderReplies, blockSquares, handTotal, isDrop, sameSquare, fromTo, PIECE_NAME, placementOk, key as squareKey, sq as parseSquareKey };
