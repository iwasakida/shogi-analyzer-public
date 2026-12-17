// 手筋から逆算した候補の生成（3手詰の自動作成用）。
// 乱数で駒を散らす代わりに「玉方の駒で逃げ道をふさぎ、攻方の各駒を、玉の周りの升に利く位置へ置く」。
// 置いた駒はすべて玉の周りの攻防に関わるため、駒余りや無関係な駒が減り、詰みと手筋のある候補が増える。
// 候補の合否は従来どおり composeOnce の解析・採点・検証が決める（ここでは形を作るだけ）。
import { buildPosition, placementOk, randomCandidate } from "./tsume-compose.mjs";

const HAND_ORDER = ["r", "b", "g", "s", "n", "l", "p"];
const GOLD = [[0, -1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1]];
const STEP = {
  G: GOLD, "+P": GOLD, "+S": GOLD, "+N": GOLD, "+L": GOLD,
  S: [[0, -1], [1, -1], [-1, -1], [1, 1], [-1, 1]],
  N: [[1, -2], [-1, -2]],
  P: [[0, -1]],
};
const SLIDE = {
  L: [[0, -1]],
  R: [[0, -1], [0, 1], [1, 0], [-1, 0]],
  B: [[1, 1], [-1, 1], [1, -1], [-1, -1]],
  "+R": [[0, -1], [0, 1], [1, 0], [-1, 0]],
  "+B": [[1, 1], [-1, 1], [1, -1], [-1, -1]],
};
const KING_STEP = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const DEFENDERS = ["p", "p", "p", "g", "g", "s", "s", "l", "n", "b", "r", "+p"];
const ATTACKERS = ["G", "G", "S", "S", "R", "B", "N", "N", "L", "P", "+R", "+B", "+P", "+S"];
const HAND = ["g", "g", "g", "s", "s", "r", "b", "n", "n", "l", "p"];

const pick = (rng, items) => items[Math.floor(rng() * items.length)];
const inside = (file, rank) => file >= 1 && file <= 9 && rank >= 1 && rank <= 9;
const key = (file, rank) => `${file},${rank}`;

/** piece が target に利く位置（まだ空いている升）の候補 */
export function attackingSquares(piece, target, board) {
  const out = [];
  const add = (file, rank) => { if (inside(file, rank) && !board.has(key(file, rank)) && placementOk(piece, file, rank)) out.push([file, rank]); };
  const steps = [...(STEP[piece] || []), ...(piece.startsWith("+") ? KING_STEP : [])];
  for (const [df, dr] of steps) add(target[0] - df, target[1] - dr);
  for (const [df, dr] of SLIDE[piece] || []) for (let dist = 1; dist <= 8; dist += 1) add(target[0] - df * dist, target[1] - dr * dist);
  return out;
}

// 1手詰用の持駒: 打つ駒の種類を均等に選ぶ（空は盤上の駒を動かす詰み）。乱数の偏りで桂打ちばかりになるのを防ぐ。
// 持駒なし（駒を動かす・成る詰み）を約4割にする（2026-11-25: 1/8 では新作99問がすべて持駒を打つ詰みだった）
const ONE_PLY_HANDS = [["g"], ["s"], ["r"], ["b"], ["l"], ["n"], ["p"], [], [], [], [], []];
const SLIDE_ATTACKERS = ["R", "+R", "B", "+B", "L"];
const BLOCKER_ATTACKERS = ["S", "G", "N", "+S", "+P", "P"];
const MOBILE_ATTACKERS = ["+B", "+R", "B", "R", "S", "G", "N", "+S", "+P"];
const LINE_HAND = ["r", "b", "l"];
const SAC_HAND = ["b", "r", "s", "n", "g", "l"];

function placeKing(rng, onePly = false) {
  const kingFile = onePly ? pick(rng, [2, 3, 4, 5, 6]) : pick(rng, [1, 1, 2, 2, 2, 3, 3, 4, 5]);
  const kingRank = onePly ? pick(rng, [2, 3, 3, 4, 5]) : pick(rng, [1, 1, 2, 2, 3, 3, 4]);
  const board = new Map([[key(kingFile, kingRank), "k"]]);
  const around = KING_STEP.map(([df, dr]) => [kingFile + df, kingRank + dr]).filter(([f, r]) => inside(f, r));
  return { kingFile, kingRank, board, around };
}

function addDefenders(rng, board, around, count) {
  for (let i = 0; i < count; i += 1) {
    const [file, rank] = pick(rng, around), piece = pick(rng, DEFENDERS);
    if (!board.has(key(file, rank)) && placementOk(piece, file, rank)) board.set(key(file, rank), piece);
  }
}

function addAttackers(rng, board, around, count, pool = ATTACKERS) {
  for (let i = 0; i < count; i += 1) {
    const piece = pick(rng, pool);
    const squares = attackingSquares(piece, pick(rng, around), board);
    if (!squares.length) continue;
    const [file, rank] = pick(rng, squares);
    board.set(key(file, rank), piece);
  }
}

function sortHand(hand) {
  return hand.sort((a, b) => HAND_ORDER.indexOf(a) - HAND_ORDER.indexOf(b));
}

/** テンプレート1: 開き王手＋どき手型（遠方大駒・香と玉の間に自駒を挟む） */
export function discoveredCheckTemplate(rng) {
  const { kingFile, kingRank, board, around } = placeKing(rng);
  const slider = pick(rng, SLIDE_ATTACKERS);
  const dirs = SLIDE[slider];
  const [df, dr] = pick(rng, dirs);
  const dist = pick(rng, [3, 4, 5]);
  const sf = kingFile - df * dist, sr = kingRank - dr * dist;
  if (inside(sf, sr) && placementOk(slider, sf, sr)) {
    board.set(key(sf, sr), slider);
    const midDist = pick(rng, dist >= 4 ? [1, 2] : [1]);
    const mf = kingFile - df * midDist, mr = kingRank - dr * midDist;
    const blocker = pick(rng, BLOCKER_ATTACKERS);
    if (inside(mf, mr) && !board.has(key(mf, mr)) && placementOk(blocker, mf, mr)) board.set(key(mf, mr), blocker);
  }
  addDefenders(rng, board, around, pick(rng, [2, 3, 3, 4]));
  addAttackers(rng, board, around, pick(rng, [1, 2, 2, 3]), MOBILE_ATTACKERS);
  const hand = rng() < 0.55 ? [] : [pick(rng, HAND)];
  return { board, hand: sortHand(hand) };
}

/** テンプレート2: 邪魔駒消去・焦点捨て型（玉方駒をどかす大駒ライン＋捨て駒用持駒） */
export function clearanceSacrificeTemplate(rng) {
  const { board, around } = placeKing(rng);
  const defCount = pick(rng, [2, 3, 3, 4]);
  addDefenders(rng, board, around, defCount);
  const defSquares = [...board].filter(([, p]) => p !== "k" && p === p.toLowerCase()).map(([at]) => at.split(",").map(Number));
  if (defSquares.length) {
    const focus = pick(rng, defSquares);
    const sniper = pick(rng, ["+B", "+R", "B", "R"]);
    const spots = attackingSquares(sniper, focus, board).filter(([f, r]) => Math.max(Math.abs(f - focus[0]), Math.abs(r - focus[1])) >= 2);
    if (spots.length) {
      const [sf, sr] = pick(rng, spots);
      board.set(key(sf, sr), sniper);
    }
  }
  addAttackers(rng, board, around, pick(rng, [1, 2, 2]), MOBILE_ATTACKERS);
  const hand = [pick(rng, SAC_HAND)];
  if (rng() < 0.45) hand.push(pick(rng, HAND));
  return { board, hand: sortHand(hand) };
}

/** テンプレート3: 盤上駒移動収束・引き離れ手型（持駒を抑え、盤上機動駒の連携で詰める） */
export function movingMateTemplate(rng) {
  const { board, around } = placeKing(rng);
  addDefenders(rng, board, around, pick(rng, [2, 3, 3, 4]));
  addAttackers(rng, board, around, pick(rng, [3, 4, 4]), MOBILE_ATTACKERS);
  const hand = rng() < 0.6 ? [] : [pick(rng, SAC_HAND)];
  return { board, hand: sortHand(hand) };
}

/** テンプレート4: 遠打・合駒型（距離2〜4の直線/斜めラインを空けて飛び駒を持たせる） */
export function farDropTemplate(rng) {
  const { kingFile, kingRank, board, around } = placeKing(rng);
  const linePiece = pick(rng, LINE_HAND);
  const dirs = SLIDE[linePiece.toUpperCase()];
  const [df, dr] = pick(rng, dirs);
  const reserved = new Set();
  for (let d = 1; d <= 3; d += 1) reserved.add(key(kingFile - df * d, kingRank - dr * d));
  const freeAround = around.filter(([f, r]) => !reserved.has(key(f, r)));
  if (freeAround.length) addDefenders(rng, board, freeAround, pick(rng, [2, 3, 3, 4]));
  addAttackers(rng, board, freeAround.length ? freeAround : around, pick(rng, [2, 3, 3]), MOBILE_ATTACKERS);
  const hand = [linePiece];
  if (rng() < 0.5) hand.push(pick(rng, HAND));
  return { board, hand: sortHand(hand) };
}

function build(rng, onePly = false) {
  if (onePly) {
    const { board, around } = placeKing(rng, true);
    addDefenders(rng, board, around, pick(rng, [4, 5, 6, 7]));
    addAttackers(rng, board, around, pick(rng, [5, 6, 7, 8]), ATTACKERS);
    return { board, hand: [...pick(rng, ONE_PLY_HANDS)] };
  }
  const r = rng();
  if (r < 0.22) return discoveredCheckTemplate(rng);
  if (r < 0.44) return clearanceSacrificeTemplate(rng);
  if (r < 0.66) return movingMateTemplate(rng);
  if (r < 0.88) return farDropTemplate(rng);
  const { board, around } = placeKing(rng, false);
  addDefenders(rng, board, around, pick(rng, [2, 2, 3, 3, 4]));
  addAttackers(rng, board, around, pick(rng, [2, 3, 3, 4]), ATTACKERS);
  const hand = [];
  for (let i = pick(rng, [0, 0, 1, 1, 2]); i > 0; i -= 1) hand.push(pick(rng, HAND));
  return { board, hand: sortHand(hand) };
}

/** 形を作る。玉方に王手がかかる・二歩など不正な形は、解析に回さず作り直す */
export function motifCandidate(rng) {
  let candidate;
  for (let tries = 0; tries < 8; tries += 1) { candidate = build(rng); if (buildPosition(candidate)) break; }
  return candidate;
}

/** 5手以上の新規配置用パズル候補（テンプレートベース＋5手以上向けに厚めの駒数と持駒） */
export function puzzleLongCandidate(rng, matePly = 5) {
  let candidate;
  for (let tries = 0; tries < 8; tries += 1) {
    candidate = build(rng, false);
    const kingEntry = [...candidate.board].find(([, p]) => p === "k");
    if (kingEntry) {
      const [kf, kr] = kingEntry[0].split(",").map(Number);
      const around = KING_STEP.map(([df, dr]) => [kf + df, kr + dr]).filter(([f, r]) => inside(f, r));
      if (matePly >= 5) addAttackers(rng, candidate.board, around, 1, MOBILE_ATTACKERS);
      if (matePly >= 7) addDefenders(rng, candidate.board, around, 1);
    }
    const targetHand = matePly >= 7 ? pick(rng, [2, 2, 3]) : pick(rng, [1, 2, 2]);
    while (candidate.hand.length < targetHand) candidate.hand.push(pick(rng, SAC_HAND));
    candidate.hand = sortHand(candidate.hand);
    if (buildPosition(candidate)) break;
  }
  return candidate;
}

/** 1手詰の形。持駒を1枚だけ（または盤上の駒の移動で詰む形）にそろえて作る */
export function onePlyCandidate(rng) {
  let candidate;
  for (let tries = 0; tries < 8; tries += 1) { candidate = build(rng, true); if (buildPosition(candidate)) break; }
  return candidate;
}

export const MOTIF_RATIO = 0.85;
/** 大半はパズル構造テンプレート、残りは従来の乱数配置。形の偏りを避けるため乱数配置も混ぜる */
export function mixedCandidate(rng) { return rng() < MOTIF_RATIO ? motifCandidate(rng) : randomCandidate(rng); }
