// 5・7・9手詰の自動作成（作品用）。3手詰（tsume-compose.mjs）と同じ考え方を長手数へ広げたもの。
// 必須条件:
//   ・最短の詰みがちょうどN手（それより短い詰みがない）
//   ・本手順の攻方の手は一つだけ。5手以上の最終手別解は駒余りなしなら減点（成・不成は同じ手）
//   ・玉方は最長に逃げ、同じ手数なら攻方の持駒が余らない手順が本手順。その本手順で駒余りなし
//   ・本手順と同じ手数の変化の駒余りは許容し、キズとして −1（1.6.0）
//   ・無駄合（ただ取られるだけの合駒）は玉方の応手にせず、手数に数えない（解図器 2.0.0 と同じ判定）
//   ・打歩詰めは指せない／不要駒なし／左右鏡像で重複除去
// 合駒はアプリの解図器と同じく1手として数える。無駄合だけは数えない（手数がアプリの判定と一致する）。
import { Color, Position, Square } from "tsshogi";
import { solveTsumeIterative, validateMatePv, isTsumeMate, isUselessInterposition } from "./tsume-solver.mjs";
import { attackingSquares, puzzleLongCandidate } from "./tsume-compose-motifs.mjs";
import { artistry } from "./tsume-compose-artistry.mjs";
import { prizeFeatures } from "./tsume-compose-prize.mjs";
import { analyzeTrapQuality, multiPlyQuality, onePlyQuality, onePlyDifficulty } from "./tsume-compose-techniques.mjs";
import {
  attackerChecks, defenderReplies, blockSquares, handTotal, isDrop, sameSquare, fromTo, PIECE_NAME, placementOk,
  squareKey, parseSquareKey, buildPosition, toSfen, canonicalKey, solutionLabels, simplifyPieces, solutionRoute, problemFromSfen, needsComposeReview, isPlainCompose, promotionAlsoChecks,
} from "./tsume-compose.mjs";

// 2.0.0（2026-12-13）: パズル感・意外な一手への刷新（初手駒取り原則厳格化、隣接打ちのみ減点、非単純紛れ・盤上駒移動収束・引き離れ手・ライン開通・打歩詰打開・大駒突撃連打減点、openingQuality探索拡大）
export const TSUME_COMPOSE_LONG_VERSION = "2.0.0";
export const TSUME_LONG_SCORE_VERSION = "2026-12-13.1";
const LIMIT = Symbol("node-limit");
const TIMEOUT = Symbol("timeout");
const shortKey = (position) => { const sfen = position.sfen; return sfen.slice(0, sfen.lastIndexOf(" ")); };
const kingFirst = (position, moves) => {
  const king = [], capture = [], rest = [], drops = [];
  for (const move of moves) {
    if (isDrop(move)) drops.push(move);
    else if (position.board.at(move.from)?.type === "king") king.push(move);
    else if (move.capturedPieceType) capture.push(move);
    else rest.push(move);
  }
  return [...king, ...capture, ...rest, ...drops];
};

export class MateSearch {
  constructor(nodeLimit = 300_000, deadline = 0) { this.attackMemo = new Map(); this.defendMemo = new Map(); this.leftMemo = new Map(); this.nodes = 0; this.nodeLimit = nodeLimit; this.deadline = deadline; }
  checkDeadline() { if (this.deadline && Date.now() >= this.deadline) throw TIMEOUT; }
  tick() { if (++this.nodes > this.nodeLimit) throw LIMIT; }

  /** 攻方の手番: depth手以内で詰む最短手数（奇数）。詰まなければ Infinity */
  attack(position, depth) {
    this.checkDeadline();
    const k = shortKey(position), entry = this.attackMemo.get(k);
    if (entry) {
      if (entry.mate !== undefined) return entry.mate <= depth ? entry.mate : Infinity;
      if (entry.none >= depth) return Infinity;
    }
    this.tick();
    const checks = attackerChecks(position);
    let best = Infinity;
    for (let d = Math.max(1, (entry?.none ?? -1) + 2); d <= depth && best === Infinity; d += 2) {
      for (const move of checks) {
        position.doMove(move, { ignoreValidation: true });
        let value;
        try { value = this.defend(position, d - 1); } finally { position.undoMove(move); }
        if (value <= d - 1) { best = value + 1; break; }
      }
    }
    this.attackMemo.set(k, best < Infinity ? { mate: best } : { none: Math.max(entry?.none ?? -1, depth) });
    return best;
  }

  /** 玉方の手番（王手されている）: 最長に逃げたときの詰みまでの手数。depth手以内に詰まなければ Infinity */
  defend(position, depth) {
    this.checkDeadline();
    const k = shortKey(position), entry = this.defendMemo.get(k);
    if (entry) {
      if (entry.value !== undefined) return entry.value <= depth ? entry.value : Infinity;
      if (entry.over >= depth) return Infinity;
    }
    // 深さ0では逃げる手が1つあれば不詰。残りの応手を列挙しない。ただし応手が無駄合だけなら詰み（無駄合は数えない）。
    const answers = defenderReplies(position, depth <= 0);
    if (!answers.length || (depth <= 0 && isDrop(answers[0]) && isTsumeMate(position))) { this.defendMemo.set(k, { value: 0 }); return 0; }
    if (depth <= 0) { this.defendMemo.set(k, { over: Math.max(entry?.over ?? -1, depth) }); return Infinity; }
    this.tick();
    // 無駄合の判定は重いので、玉方が選ぶ手（逃れ・最長）になった合駒だけを調べる。
    const values = [];
    for (const reply of kingFirst(position, answers)) {
      position.doMove(reply, { ignoreValidation: true });
      let value;
      try { value = this.attack(position, depth - 1); } finally { position.undoMove(reply); }
      values.push({ reply, value: value === Infinity ? Infinity : value + 1 });
      if (value === Infinity && !(isDrop(reply) && this.useless(position, reply, depth))) break;
    }
    let worst = 0;
    for (const item of values.sort((a, b) => b.value - a.value)) {
      if (isDrop(item.reply) && this.useless(position, item.reply, depth)) continue;
      worst = item.value; break;
    }
    this.defendMemo.set(k, worst < Infinity ? { value: worst } : { over: Math.max(entry?.over ?? -1, depth) });
    return worst;
  }

  /** 無駄合か（取ったあと、取った駒を使わずに同じ残り手数で詰む）。判定はアプリの解図器と同じ関数 */
  useless(position, reply, depth) {
    const attacker = position.color === Color.BLACK ? Color.WHITE : Color.BLACK;
    return isUselessInterposition(position, reply, attacker, (next) => this.defend(next, depth) <= depth ? "mate" : "nomate") === true;
  }

  /** depth手ちょうどで詰ませる攻方の手（＝その局面の最短の詰み手） */
  matingMoves(position, depth) {
    this.checkDeadline();
    const out = [];
    for (const move of attackerChecks(position)) {
      position.doMove(move, { ignoreValidation: true });
      let value;
      try { value = this.defend(position, depth - 1); } finally { position.undoMove(move); }
      if (value <= depth - 1) out.push(move);
    }
    return out;
  }

  /** 玉方の最長の応手（手数 depth を保つ応手） */
  longestReplies(position, depth) {
    this.checkDeadline();
    const out = [];
    for (const reply of defenderReplies(position)) {
      position.doMove(reply, { ignoreValidation: true });
      let value;
      try { value = this.attack(position, depth - 1); } finally { position.undoMove(reply); }
      if (value + 1 === depth && !(isDrop(reply) && this.useless(position, reply, depth))) out.push(reply);
    }
    return out;
  }

  /** 最善に進めたときに攻方の持駒がいくつ余るか（双方とも余りが少ない方を選ぶ） */
  leftoverAttack(position, depth) {
    this.checkDeadline();
    const k = `A${shortKey(position)}|${depth}`;
    if (this.leftMemo.has(k)) return this.leftMemo.get(k);
    let best = Infinity;
    for (const move of this.matingMoves(position, depth)) {
      position.doMove(move, { ignoreValidation: true });
      try { best = Math.min(best, this.leftoverDefend(position, depth - 1)); } finally { position.undoMove(move); }
      if (best === 0) break;
    }
    this.leftMemo.set(k, best);
    return best;
  }
  leftoverDefend(position, depth) {
    this.checkDeadline();
    if (depth === 0) return handTotal(position);
    const k = `D${shortKey(position)}|${depth}`;
    if (this.leftMemo.has(k)) return this.leftMemo.get(k);
    let best = Infinity;
    for (const reply of this.longestReplies(position, depth)) {
      position.doMove(reply, { ignoreValidation: true });
      try { best = Math.min(best, this.leftoverAttack(position, depth - 1)); } finally { position.undoMove(reply); }
      if (best === 0) break;
    }
    this.leftMemo.set(k, best);
    return best;
  }
}

/** N手詰の必須条件を判定し、本手順を返す */
/**
 * 詰将棋専用エンジン（KomoringHeights）で、重い探索の前に確定した不合格だけを落とす（docs/tsume-compose/mate-engine.md）。
 * エンジンは合駒をすべて数え、こちらは無駄合を数えないので「こちらの手数 ≤ エンジンの手数」。
 * 玉方の持駒をなくした局面では合駒そのものが打てないので「持駒なしのエンジンの手数 ≤ こちらの手数」。
 * エンジンには探す手数の上限（MaxMateLen）を渡す。上限なしでは「どこまで行っても詰まない」ことの証明に時間がかかる。
 *   ・持駒なしでも基準の手数以内に詰まない → こちらも基準の手数以内に詰まない
 *   ・エンジンが基準より短い手数以内に詰めた → こちらにも短い詰みがある
 * どちらでもなければ通常どおり探索する。作業スレッドで setMateCheck(createSyncMateCheck()) を呼ぶと有効になる。
 */
let defaultMateCheck = null;
export const MATE_CHECK_MS = 500;
export const mateCheckStats = { calls: 0, noMate: 0, shorter: 0, ms: 0 };
export function setMateCheck(check) { defaultMateCheck = check || null; }
export function getMateCheck() { return defaultMateCheck; }
/** 玉方（後手）の持駒をなくした SFEN */
export function withoutDefenderHand(sfen) {
  const parts = String(sfen).trim().split(/\s+/);
  const hand = (parts[2] || "-").replace(/\d*[a-z]/g, "");
  parts[2] = hand || "-";
  return parts.join(" ");
}
/**
 * @returns "no-mate"（maxPly 手以内に詰まない）/ "shorter-mate"（shorterThan 手より短い詰みがある）/ null（決められない）
 */
export function engineVerdict(sfen, maxPly, shorterThan, mateCheck = defaultMateCheck, timeoutMs = MATE_CHECK_MS) {
  if (!mateCheck) return null;
  const started = Date.now();
  try {
    const bare = mateCheck(withoutDefenderHand(sfen), { timeoutMs, maxLen: maxPly }); mateCheckStats.calls += 1;
    if (bare?.status === "nomate") { mateCheckStats.noMate += 1; return "no-mate"; }
    if (shorterThan - 2 < 1) return null;
    const full = mateCheck(sfen, { timeoutMs, maxLen: shorterThan - 2 }); mateCheckStats.calls += 1;
    if (full?.status === "mate" && full.pv.length < shorterThan) { mateCheckStats.shorter += 1; return "shorter-mate"; }
    return null;
  } finally { mateCheckStats.ms += Date.now() - started; }
}

export function analyzeLong(position, maxPly, { nodeLimit = 300_000, exact = true, minPly = 5, deadline = 0, mateCheck = defaultMateCheck } = {}) {
  const verdict = engineVerdict(position.sfen, maxPly, exact ? maxPly : minPly, mateCheck);
  if (verdict) return { ok: false, reason: verdict, nodes: 0, engine: "mate-engine" };
  const search = new MateSearch(nodeLimit, deadline);
  try {
    const distance = search.attack(position, maxPly);
    if (distance === Infinity) return { ok: false, reason: "no-mate", nodes: search.nodes };
    if (exact ? distance < maxPly : distance < minPly) return { ok: false, reason: "shorter-mate", nodes: search.nodes };
    const matePly = distance;
    const pv = [], moves = [];
    let finalAlternatives = 1, finalMoves = [];
    let mainLines = 1, rootChecks = attackerChecks(position).length, condition7Review = false, leftoverVariations = 0;
    const undo = [];
    try {
      for (let remaining = matePly; remaining > 0; remaining -= 2) {
        const mating = search.matingMoves(position, remaining);
        const distinct = new Set(mating.map(fromTo));
        const allowFinalAlternatives = matePly >= 5 && remaining === 1;
        if (!mating.length || (remaining === 1 ? !allowFinalAlternatives && distinct.size !== 1 : mating.length !== 1)) return { ok: false, reason: remaining === matePly ? "alternative-first-move" : "alternative-move", nodes: search.nodes };
        if (allowFinalAlternatives) {
          if (distinct.size > 1 && mating.some((candidate) => {
            position.doMove(candidate, { ignoreValidation: true });
            try { return handTotal(position) !== 0; } finally { position.undoMove(candidate); }
          })) return { ok: false, reason: "leftover-final-move", nodes: search.nodes };
          finalAlternatives = distinct.size;
          finalMoves = mating.map((candidate) => candidate.usi);
        }
        let move = mating[0];
        if (remaining === 1 && mating.length > 1) {
          // 最終手が複数なら成る手を優先し、本手順を安定させる
          move = mating.find((candidate) => candidate.promote) || move;
        }
        position.doMove(move, { ignoreValidation: true }); undo.push(move); pv.push(move.usi); moves.push(move);
        if (remaining === 1) break;
        const longest = search.longestReplies(position, remaining - 1);
        const blocks = blockSquares(position);
        const scored = longest.map((reply) => {
          position.doMove(reply, { ignoreValidation: true });
          try {
            const left = search.leftoverAttack(position, remaining - 2);
            const captured = isDrop(reply) && blocks.has(squareKey(reply.to.file, reply.to.rank))
              && search.matingMoves(position, remaining - 2).some((next) => sameSquare(next.to, reply.to));
            return { reply, left, captured };
          } finally { position.undoMove(reply); }
        });
        const minLeft = Math.min(...scored.map((item) => item.left));
        if (minLeft > 0) return { ok: false, reason: "leftover-pieces", nodes: search.nodes };
        // 変化の駒余り（本手順と同じ手数で駒が余る変化）は、詰将棋の慣習どおり許容してキズとして減点する（1.6.0、2026-11-27 ユーザー判断）。
        // 玉方は同じ手数なら駒の余らない本手順を選び、アプリも本手順で応じる。
        leftoverVariations += scored.filter((item) => item.left > 0).length;
        const mains = scored.filter((item) => item.left === 0);
        // 変同（同手数・駒余りなしの変化）は最終2手を除いて不採用（1.4.0）。同じ地点への合駒の種類違い（合駒非限定）は除く。
        const sameSquareDrops = mains.every((item) => isDrop(item.reply) && sameSquare(item.reply.to, mains[0].reply.to));
        if (mains.length > 1 && remaining >= 5 && !sameSquareDrops) return { ok: false, reason: "variation-same-length", nodes: search.nodes };
        if (mains.length > 1) mainLines += mains.length - 1;
        const main = mains.find((item) => !item.captured) || mains[0];
        if (main.captured) return { ok: false, reason: "useless-interposition-in-main-line", nodes: search.nodes };
        position.doMove(main.reply, { ignoreValidation: true }); undo.push(main.reply); pv.push(main.reply.usi); moves.push(main.reply);
      }
      if (handTotal(position) !== 0) return { ok: false, reason: "leftover-pieces", nodes: search.nodes };
    } finally {
      for (const move of undo.reverse()) position.undoMove(move);
    }
    return { ok: true, matePly, pv, moves, mainLines, finalAlternatives, finalMoves, condition7Review, leftoverVariations, checks: rootChecks, nodes: search.nodes };
  } catch (error) {
    if (error === TIMEOUT) return { ok: false, reason: "timeout", nodes: search.nodes };
    if (error === LIMIT) return { ok: false, reason: "node-limit", nodes: search.nodes };
    throw error;
  }
}

// ---- 候補生成（3手詰より駒を多めに、玉の周りを少し広く）
const pick = (rng, items) => items[Math.floor(rng() * items.length)];
const randint = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const DEF_TYPES = ["p", "p", "p", "g", "g", "s", "s", "l", "n", "b", "r", "+p", "g", "s"];
const ATT_TYPES = ["G", "S", "S", "R", "B", "N", "N", "L", "P", "P", "+R", "+B", "+P", "+S", "L"];
const HAND_TYPES = ["g", "g", "s", "s", "r", "b", "n", "n", "l", "p", "p"];
const HAND_SORT = ["r", "b", "g", "s", "n", "l", "p"];
export function randomLongCandidate(rng, matePly) {
  const kingFile = pick(rng, [1, 1, 2, 2, 3, 3, 4, 5]);
  const kingRank = pick(rng, [1, 1, 2, 2, 3]);
  const board = new Map([[squareKey(kingFile, kingRank), "k"]]);
  const place = (piece, fileSpan, rankMax) => {
    for (let tries = 0; tries < 20; tries += 1) {
      const file = randint(rng, Math.max(1, kingFile - fileSpan), Math.min(9, kingFile + fileSpan));
      const rank = randint(rng, 1, Math.min(9, kingRank + rankMax));
      const at = squareKey(file, rank);
      if (board.has(at) || !placementOk(piece, file, rank)) continue;
      board.set(at, piece);
      return true;
    }
    return false;
  };
  const extra = matePly >= 7 ? 1 : 0;
  for (let i = 0, n = pick(rng, [1, 2, 2, 3, 3, 4, 5]) + extra; i < n; i += 1) place(pick(rng, DEF_TYPES), 3, 3);
  for (let i = 0, n = pick(rng, [2, 2, 3, 3, 4, 5]); i < n; i += 1) place(pick(rng, ATT_TYPES), 3, 5);
  const hand = [];
  for (let i = 0, n = pick(rng, [1, 2, 2, 3, 3]) + extra; i < n; i += 1) hand.push(pick(rng, HAND_TYPES));
  return { board, hand: hand.sort((a, b) => HAND_SORT.indexOf(a) - HAND_SORT.indexOf(b)) };
}

// 整える途中経過の引き継ぎ（2026-11-27）: 最終確認が時間切れになると、次の回は整える（不要駒の除去・格下げ）を最初からやり直していた。
// 11・13手詰で時間切れにした24件を時間制限なしで測ると、24件とも最終確認を通り、時間の大半は整える段（50〜230秒）、
// 詰みの確認は1〜12秒だった。options.polishState（{ sfen, failed }）を渡すと、整えた途中の局面と、その局面から試して
// 確定的に駄目だった変形（時間切れ・探索上限は含めない）を残し、次の回はそこから続ける。整える手順は局面だけで決まるので、
// 続きから行っても同じ規則で整えた局面になる。
const DEFINITE_FAILURES = new Set(["no-mate", "shorter-mate", "alternative-first-move", "alternative-move", "leftover-final-move",
  "leftover-pieces", "leftover-variation", "variation-same-length", "useless-interposition-in-main-line"]);
function polishTools(matePly, options) {
  const state = options?.polishState, failed = new Set(state?.failed || []);
  return {
    analyze(position) {
      const key = shortKey(position);
      if (failed.has(key)) return { ok: false, reason: "known-failure", nodes: 0 };
      const analysis = analyzeLong(position, matePly, options);
      if (state && !analysis.ok && DEFINITE_FAILURES.has(analysis.reason)) { failed.add(key); state.failed.push(key); }
      return analysis;
    },
    // 局面が変わったら、それまでの「駄目だった変形」はもう現れない（駒は減るか弱くなるだけ）
    advance(problem) { if (state) { state.sfen = toSfen(problem); state.failed.length = 0; failed.clear(); } },
  };
}

/** 不要駒の除去 → 駒の格下げ（成駒→金など）→ もう一度除去 */
export function polishLong(problem, matePly, result, options) {
  const tools = polishTools(matePly, options);
  let current = { problem, result };
  for (;;) {
    current = reduceLong(current.problem, matePly, current.result, options, tools);
    const simplified = simplifyPieces(current.problem, tools.analyze, current.result,
      { score: (next, analysis) => scoreLong(next, analysis).score, onChange: (next) => tools.advance(next) });
    if (!simplified.changed) return current;
    current = { problem: simplified.problem, result: simplified.result };
  }
}

/**
 * 紛れを作る玉方の駒は、無くても詰む駒でも少し残す（2026-11-27 ユーザー判断「良問なら不要駒を少し許容」）。
 * 古典の傑作は玉方の駒が自動作成の約2倍あり、その駒がもっともらしい誤答を作っている
 * （docs/tsume-compose/classics-2026-11-27.md）。除くと紛れの採点（multiPlyQuality）が下がる玉方の駒を、
 * 1問あたり KEPT_DECOYS 枚まで残す。攻方の駒と、紛れに関係しない玉方の駒は今までどおり除く。
 */
export const KEPT_DECOYS = 3;
const decoyQuality = (problem, result) => {
  try {
    const sfen = toSfen(problem);
    const mq = multiPlyQuality(sfen, result.pv);
    return mq.score + (mq.nonTrivialTraps || 0) * 1.5 + (mq.twinPieceTrap ? 1 : 0);
  } catch { return 0; }
};

export function reduceLong(problem, matePly, result, options, tools = polishTools(matePly, options)) {
  let current = { board: new Map(problem.board), hand: [...problem.hand] }, currentResult = result;
  const kept = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const [at, piece] of current.board) {
      if (piece === "k" || kept.has(at)) continue;
      const next = { board: new Map(current.board), hand: current.hand };
      next.board.delete(at);
      const position = buildPosition(next);
      if (!position) continue;
      const analysis = tools.analyze(position);
      if (!analysis.ok) continue;
      if (matePly === 1 && analysis.pv[0] === currentResult.pv[0]
        && onePlyDifficulty(toSfen(next), analysis.pv) < onePlyDifficulty(toSfen(current), currentResult.pv)) continue;
      if (matePly !== 1 && options?.keepDecoys !== false && kept.size < KEPT_DECOYS && piece === piece.toLowerCase()
        && analysis.pv.join(" ") === currentResult.pv.join(" ") && decoyQuality(next, analysis) < decoyQuality(current, currentResult)) {
        kept.add(at); continue;
      }
      current = next; currentResult = analysis; changed = true; tools.advance(next); break;
    }
  }
  return { problem: current, result: currentResult, keptDecoys: kept.size };
}

// ---- 採点（3手詰の10項目を本手順全体に広げる）
const UNPROMOTED = { promPawn: "pawn", promLance: "lance", promKnight: "knight", promSilver: "silver", dragon: "rook", horse: "bishop" };
// 玉の隣に打ち続ける5手詰。初手に対する二つの応手で、最短で詰ます次の一手を比較する。
function distinctContinuations(position, first) {
  const search = new MateSearch(5000);
  const branches = [];
  position.doMove(first);
  try {
    for (const reply of defenderReplies(position)) {
      position.doMove(reply);
      try {
        const depth = search.attack(position, 3);
        if (!Number.isFinite(depth)) continue;
        const king = position.board.findKing(Color.WHITE).usi;
        const moves = search.matingMoves(position, depth);
        if (!moves.length) continue;
        // 玉の場所が違えば、同じ金打ちをずらすだけでも着手は違う。打つ駒か動かす駒が違う場合だけ数える。
        const exact = new Set(moves.map(move => move.usi));
        const origins = new Set(moves.map(move => move.usi.slice(0, 2)));
        if (branches.some(branch => branch.king === king
          ? branch.exact.isDisjointFrom(exact) : branch.origins.isDisjointFrom(origins))) return true;
        branches.push({ king, exact, origins });
      } finally { position.undoMove(reply); }
    }
    return false;
  } catch (error) {
    if (error === LIMIT) return null;
    throw error;
  } finally { position.undoMove(first); }
}

// Verify a move-order try. Holding the king's square fixed avoids rewarding
// a simple chase. Only a capture that actually defeats the premature check
// within the remaining length is evidence.
export function moveOrderWitness(problem, pv) {
  if (!pv || pv.length < 5) return null;
  const position = buildPosition(problem);
  if (!position) return null;
  const search = new MateSearch(400);
  for (let i = 0; i + 4 < pv.length; i += 2) {
    const setup = position.createMoveByUSI(pv[i]);
    if (!setup || !position.isValidMove(setup)) return null;
    const early = position.createMoveByUSI(pv[i + 2]);
    const before = position.sfen;
    position.doMove(setup);
    if (!position.checked) return null;
    const reply = position.createMoveByUSI(pv[i + 1]);
    if (!reply || !position.isValidMove(reply)) return null;
    const kingMoved = !isDrop(reply) && reply.pieceType === "king";
    position.doMove(reply);
    if (kingMoved || !early || early.usi === setup.usi) continue;
    const ready = position.createMoveByUSI(pv[i + 2]);
    if (!ready || !position.isValidMove(ready) || ready.pieceType !== early.pieceType) continue;
    // A piece moving onto the origin or a capture on the destination would
    // compare different material transactions.
    if ((!isDrop(ready) && (sameSquare(setup.to, ready.from) || sameSquare(reply.to, ready.from)))
      || ready.capturedPieceType !== early.capturedPieceType) continue;
    const trial = Position.newBySFEN(before);
    if (!trial.isValidMove(early) || (isDrop(early) && early.pieceType === "pawn" && trial.isPawnDropMate(early))) continue;
    trial.doMove(early);
    if (!trial.checked) continue;
    position.doMove(ready);
    try {
      if (!position.checked) return null;
      for (const capture of defenderReplies(trial)) {
        if (isDrop(capture) || capture.pieceType === "king" || !sameSquare(capture.to, early.to)) continue;
        const stillPossible = position.createMoveByUSI(capture.usi);
        if (stillPossible && position.isValidMove(stillPossible)) continue;
        trial.doMove(capture);
        try {
          if (search.attack(trial, pv.length - i - 2) === Infinity) {
            return { setupPly: i + 1, tryMove: early.usi, refutation: capture.usi };
          }
        } catch (error) {
          if (error === LIMIT) return null;
          throw error;
        } finally { trial.undoMove(capture); }
      }
    } finally { position.undoMove(ready); }
  }
  return null;
}

function openingQuality(position, result, witness) {
  const [first, reply] = result.moves;
  const king = position.board.findKing(Color.WHITE);
  const nearKing = (move) => Math.max(Math.abs(move.to.file - king.file), Math.abs(move.to.rank - king.rank)) === 1;
  const piece = isDrop(first) ? null : position.board.at(first.from)?.type;
  const alternatives = attackerChecks(position).filter(move => move.usi !== first.usi
    && (nearKing(move) || move.capturedPieceType || move.promote && ["rook", "bishop"].includes(move.pieceType)
      || isDrop(first) && isDrop(move) && move.pieceType === first.pieceType));
  const afterFirst = position.clone();
  afterFirst.doMove(first, { ignoreValidation: true });
  const capture = (move) => !isDrop(move) && sameSquare(move.to, first.to);
  const attackersAfterFirst = afterFirst.listAttackers(king).filter(at => afterFirst.board.at(at)?.color === Color.BLACK);
  const movedPieceChecks = attackersAfterFirst.some(at => sameSquare(at, first.to));
  const firstDiscoveredOnly = attackersAfterFirst.length === 1 && !movedPieceChecks;
  const safePromotion = movedPieceChecks && first.promote && ["rook", "bishop"].includes(piece) && !defenderReplies(afterFirst).some(capture);
  const firstIsCapture = !isDrop(first) && Boolean(position.board.at(first.to));
  const nearbyCapture = movedPieceChecks && first.capturedPieceType && nearKing(first);
  // 初手駒取りは選手権 0%。空き王手または直後に玉以外で取らせる捨て駒の布石のみ -1、それ以外は原則 -4
  const replyNonKingCapture = Boolean(reply && !isDrop(reply) && sameSquare(reply.to, first.to) && afterFirst.board.at(reply.from)?.type !== "king");
  if (firstIsCapture) {
    const score = (firstDiscoveredOnly || replyNonKingCapture) ? -1 : -4;
    return { score, reason: score === -4 ? "opening-capture" : "opening-capture-tactical", move: first.usi };
  }
  let penalty = safePromotion ? { score: -2, reason: "safe-major-promotion", move: first.usi } : null;
  const plies = result.moves.length;
  // 7手以上で探索打ち切りが多発しないよう手数に応じて予算を配分し、長手数は浅い比較も許容する
  const nodeBudget = plies <= 5 ? 1800 : plies <= 7 ? 3600 : 6000;
  const simple = [], search = new MateSearch(nodeBudget);
  let positive = witness?.setupPly === 1 && capture(reply)
    ? { score: 1, reason: "sacrifice-prepares-check", move: first.usi, ...witness } : null;
  try {
    for (const alternative of alternatives.slice(0, 12)) {
      const sameChoice = isDrop(first) ? isDrop(alternative) && first.pieceType === alternative.pieceType
        : !isDrop(alternative) && sameSquare(first.from, alternative.from);
      const trial = position.clone();
      trial.doMove(alternative, { ignoreValidation: true });
      const remaining = plies - 2;
      const checkDepth = plies >= 9 ? Math.min(remaining, 5) : remaining;
      for (const defense of kingFirst(trial, defenderReplies(trial))) {
        const sameReply = afterFirst.createMoveByUSI(defense.usi);
        const comparable = sameChoice && sameReply && afterFirst.isValidMove(sameReply);
        const direct = !isDrop(defense) && (sameSquare(defense.to, alternative.to) || defense.pieceType === "king");
        if (!direct && !comparable) continue;
        if (isDrop(defense) && search.useless(trial, defense, checkDepth + 1)) continue;
        trial.doMove(defense, { ignoreValidation: true });
        const escape = search.attack(trial, checkDepth) === Infinity;
        const hasCheck = escape && attackerChecks(trial).length > 0;
        trial.undoMove(defense);
        if (!escape) continue;
        if (direct) simple.push({ move: alternative.usi, reply: defense.usi });
        if (comparable) {
          const correct = afterFirst.clone();
          correct.doMove(sameReply);
          const next = search.matingMoves(correct, remaining)[0];
          if (next) {
            const score = hasCheck ? 2 : 1;
            if (score > (positive?.score ?? 0)) positive = { score, reason: "different-continuation", move: first.usi,
              alternative: alternative.usi, reply: defense.usi, continuation: next.usi };
            if (score === 2) return positive;
          }
        }
        // The first verified, direct refutation is enough for the penalty.
        if (direct) break;
      }
    }
    if (!penalty && nearbyCapture && simple.length === alternatives.length) {
      penalty = { score: -2, reason: "straightforward-capture", move: first.usi, refutations: simple };
    }
  } catch (error) {
    if (error !== LIMIT) throw error;
  }
  return positive || penalty || { score: 0, reason: "no-confirmed-feature", move: first.usi };
}

export function scoreLong(problem, result, sfen) {
  if (result.pv?.length === 1) {
    const { score, tags } = onePlyQuality(sfen ?? toSfen(problem), result.pv);
    return { score, points: { 難しさ: score }, tags, pieces: problem.board.size + problem.hand.length };
  }
  const position = buildPosition(problem), tags = new Set(), points = {};
  const add = (name, value) => { points[name] = (points[name] || 0) + value; };
  const moves = result.moves;
  let sacrifices = 0, laterSacrifices = 0, laterMajorSacrifices = 0;
  let contactFive = moves.length === 5;
  const witness = moveOrderWitness(problem, result.pv);
  const opening = sfen ? Position.newBySFEN(sfen) : position;
  const firstMoveEvidence = openingQuality(opening, result, witness);
  add("初手の意外性", firstMoveEvidence.score);
  for (let i = 0; i < moves.length; i += 1) {
    const move = moves[i];
    const piece = isDrop(move) ? move.pieceType : position.board.at(move.from)?.type;
    if (i % 2 === 0) {
      if (contactFive) {
        const king = position.board.findKing(Color.WHITE);
        contactFive = isDrop(move) && Math.max(Math.abs(move.to.file - king.file), Math.abs(move.to.rank - king.rank)) === 1;
      }
      if (i === 0 && !isDrop(move) && position.board.at(move.to)) {
        const taken = UNPROMOTED[position.board.at(move.to).type] || position.board.at(move.to).type;
        if (moves.some((later, j) => j > 0 && j % 2 === 0 && isDrop(later) && later.pieceType === taken)) tags.add("取った駒を打つ");
        else tags.add("初手駒取り");
      }
      const next = moves[i + 1];
      if (next && !isDrop(next) && !position.board.at(move.to) && sameSquare(next.to, move.to)) {
        sacrifices += 1;
        if (i > 0) laterSacrifices += 1;
        if (["rook", "bishop", "dragon", "horse"].includes(piece)) {
          tags.add("大駒の捨て駒");
          if (i > 0) laterMajorSacrifices += 1;
        }
      }
      if (!isDrop(move) && !move.promote && ["rook", "bishop", "silver", "knight", "lance", "pawn"].includes(piece) && Math.min(move.from.rank, move.to.rank) <= 3) {
        const promoted = position.createMove(move.from, move.to)?.withPromote();
        if (promoted && position.isValidMove(promoted) && promotionAlsoChecks(position, promoted)) { tags.add("不成"); if (i > 0) add("意外性", 2); }
      }
      position.doMove(move, { ignoreValidation: true });
      const attackers = position.listAttackers(position.board.findKing(Color.WHITE)).filter((at) => position.board.at(at)?.color === Color.BLACK);
      // 両王手は加点しない（自動作成に偏って多い。古典2%・自動作成13%。2026-11-28 良問の採点）
      if (attackers.length >= 2) tags.add("両王手");
      else if (attackers.some((at) => !sameSquare(at, move.to))) { tags.add("空き王手"); if (i > 0) add("意外性", 2); }
    } else {
      if (isDrop(move)) tags.add("合駒");
      position.doMove(move, { ignoreValidation: true });
    }
  }
  // 捨て駒の量は古典・自動作成・受賞作で差がないので、上限を +6 から +4 に下げた（2026-11-28）
  if (sacrifices) tags.add("捨て駒");
  if (laterSacrifices) add("意外性", Math.min(4, laterSacrifices * 2));
  if (laterMajorSacrifices) add("意外性", 1);
  if (sacrifices >= 2) tags.add("連続の捨て駒");
  const last = moves.at(-1);
  if (isDrop(last)) tags.add(`${PIECE_NAME[last.pieceType]}打ちで詰み`);
  const branches = contactFive ? distinctContinuations(buildPosition(problem), moves[0]) : null;
  const traps = analyzeTrapQuality(sfen ?? toSfen(problem), result.pv);
  // 探索上限に達したときは従来点を保つ。
  if (branches === null) add("紛れ", Math.min(2, Math.floor((result.checks - 1) / 5)));
  if (branches) { add("変化の指し分け", 2); tags.add("応手で詰め方が変わる"); }
  if (traps.nonTrivialTraps >= 2) { add("本物の罠", 3); tags.add("非単純紛れ"); }
  else if (traps.nonTrivialTraps === 1) { add("本物の罠", 2); tags.add("非単純紛れ"); }
  if (traps.twinPieceTrap) { add("同種駒の選択", 1); tags.add("同種駒の二択"); }
  if (traps.allContactDrops && !branches) { add("単調さ", -3); tags.add("隣接打ちのみ"); }
  const pieces = problem.board.size + problem.hand.length;
  // 駒の少ない軽い初形は、意外な手（不成・空き王手・捨て駒など）があれば長所なので減点しない。
  add("盤面の密度", pieces >= 11 ? 3 : pieces >= 9 ? 2 : pieces >= 8 ? 1 : pieces <= 6 && !((points["意外性"] || 0) > 0 || firstMoveEvidence.score > 0) ? -2 : 0);
  if (result.mainLines === 1) add("変化の明快さ", 1); else add("変化の明快さ", -1);
  if (result.finalAlternatives > 1) { tags.add("最終手の別解"); add("最終手の別解", -1); }
  if (result.leftoverVariations > 0) { tags.add("変化の駒余り"); add("変化の駒余り", -1); }
  // 盤面の形・手順の妙（古典の傑作から抜き出した加点。lib/tsume-compose-artistry.mjs）
  const art = artistry(problem, result.pv, undefined, { countPlausible: branches === null });
  for (const [name, value] of Object.entries(art.points)) if (value) add(name, value);
  art.tags.forEach((tag) => tags.add(tag));
  // 良問の特徴（看寿賞・選手権の受賞作との比較。lib/tsume-compose-prize.mjs）
  if (witness) { if (witness.setupPly > 1) add("手順前後", 1); tags.add("先に指すと取られる"); }
  const prize = prizeFeatures(problem, result.pv);
  for (const [name, value] of Object.entries(prize.points)) if (value) add(name, value);
  prize.tags.forEach((tag) => tags.add(tag));
  // 最終手が玉隣接の金銀打ちで、5手または主題・誘導・妙防が無い場合は減点
  if (isDrop(last) && (last.pieceType === "gold" || last.pieceType === "silver")) {
    const finalKing = position.board.findKing(Color.WHITE);
    if (finalKing && Math.max(Math.abs(last.to.file - finalKing.file), Math.abs(last.to.rank - finalKing.rank)) <= 1
      && (moves.length === 5 || !(prize.points.主題 || prize.points.玉方の誘導 >= 2 || prize.points.玉方の妙防))) {
      add("収束", -1); tags.add("隣接金銀打ち収束");
    }
  }
  const score = Object.values(points).reduce((sum, value) => sum + value, 0);
  return { score, points, tags: [...tags], pieces, scoreVersion: TSUME_LONG_SCORE_VERSION, firstMoveEvidence,
    ...(witness ? { moveOrderWitness: witness } : {}) };
}

const KING_SPOTS = [[9, 9], [1, 9], [9, 8], [1, 8], [8, 9], [2, 9]];
export function finalizeLong(problem, matePly, result, options) {
  const kingFile = parseSquareKey([...problem.board].find(([, piece]) => piece === "k")[0])[0];
  const spots = kingFile <= 5 ? KING_SPOTS : KING_SPOTS.map(([f, r]) => [10 - f, r]);
  for (const spot of spots) {
    if (options?.deadline && Date.now() >= options.deadline) { options.onDiagnostic?.({ stage: "finalize", reason: "timeout" }); return null; }
    if (problem.board.has(squareKey(...spot))) continue;
    const position = buildPosition(problem, { attackerKing: spot });
    if (!position || position.board.isChecked(Color.BLACK)) continue;
    const again = analyzeLong(position, matePly, options);
    if (!again.ok || again.pv.join(" ") !== result.pv.join(" ")) { options?.onDiagnostic?.({ stage: "king-analysis", reason: again.reason || "solution-mismatch" }); continue; }
    const sfen = toSfen(problem, { attackerKing: spot });
    const started = Date.now();
    // 証明の探索は本手順から読む（preferredPv）。本手順は analyzeLong で詰みを確かめた手順なので、証明が早く終わる。
    const solved = (options?.solve || solveTsumeIterative)(sfen, { maxPly: matePly, proofOnly: true, preferredPv: result.pv, timeoutMs: Math.min(options?.solverTimeoutMs ?? 120_000, options?.deadline ? Math.max(1, options.deadline - Date.now()) : 120_000), nodeLimit: options?.solverNodeLimit ?? 20_000_000 });
    options?.onDiagnostic?.({ stage: "solver", status: solved.status, reason: solved.reason || (solved.status === "mate" && solved.distance !== matePly ? "distance-mismatch" : solved.status), nodes: solved.nodes || 0, ms: Date.now() - started, testedPly: solved.testedPly });
    if (solved.status !== "mate" || solved.distance !== matePly) continue;
    if (!validateMatePv(sfen, result.pv, { maxPly: matePly }).valid) { options?.onDiagnostic?.({ stage: "pv", reason: "invalid-pv" }); continue; }
    return { sfen, attackerKing: spot };
  }
  return null;
}

/**
 * 一次解析が時間切れだった候補のふるい。証明モードの解図器で「指定手数ちょうどの詰み」が短時間で出るかだけを見る。
 * 作成記録（2026-11-14〜17）では、最終処理を通った候補の約96%が10秒以内にこの条件を満たした。採否の判定ではなく、
 * 重い厳密解析にかける候補を絞るためのもの。通過後も唯一解・駒余りなどの検査は省かない。
 */
export function screenLong(sfen, matePly, options = {}) {
  const started = Date.now(), problem = problemFromSfen(sfen);
  const kingAt = [...problem.board].find(([, piece]) => piece === "k")?.[0];
  if (!kingAt) return { pass: false, reason: "no-king", ms: 0, nodes: 0 };
  const kingFile = parseSquareKey(kingAt)[0];
  for (const spot of kingFile <= 5 ? KING_SPOTS : KING_SPOTS.map(([f, r]) => [10 - f, r])) {
    if (problem.board.has(squareKey(...spot))) continue;
    const position = buildPosition(problem, { attackerKing: spot });
    if (!position || position.board.isChecked(Color.BLACK)) continue;
    // 詰将棋専用エンジンが不詰・短い詰みを証明したら、解図器を待たずに落とす。詰めた手順は解図器の読む順に使う。
    const sfen = toSfen(problem, { attackerKing: spot }), verdict = engineVerdict(sfen, matePly, matePly, options.mateCheck ?? defaultMateCheck, 2000);
    if (verdict) return { pass: false, reason: verdict, ms: Date.now() - started, nodes: 0, engine: "mate-engine" };
    const solved = (options.solve || solveTsumeIterative)(sfen, { maxPly: matePly, proofOnly: true, timeoutMs: options.timeoutMs ?? 10_000, nodeLimit: options.nodeLimit ?? 600_000 });
    const pass = solved.status === "mate" && solved.distance === matePly;
    return { pass, reason: pass ? "mate" : solved.status === "mate" ? "shorter-mate" : solved.status === "nomate" ? "no-mate" : solved.reason || "unknown", ms: Date.now() - started, nodes: solved.nodes || 0 };
  }
  return { pass: false, reason: "no-king-spot", ms: Date.now() - started, nodes: 0 };
}

// 選定時にも候補の局面から必須条件を再計算し、入力のスコアや手順を信用しない。
export function rescoreLong(item, matePly, options = {}) {
  // 前回の整える途中から続ける（途中の局面は元の局面から整えたもので、詰みの条件を満たすことを確かめ済み）
  const resumed = !item.prepared && options.polishState?.sfen ? problemFromSfen(options.polishState.sfen) : null;
  const problem = resumed || problemFromSfen(item.sfen), position = buildPosition(problem);
  if (!position) return null;
  const result = analyzeLong(position, matePly, { ...options, exact: true });
  if (!result.ok) { options.onDiagnostic?.({ stage: "analysis", reason: result.reason }); return null; }
  const reduced = item.prepared ? { problem, result } : polishLong(problem, matePly, result, { ...options, exact: true });
  // 逆算で足した手は、格下げで打つ駒が弱くなっても同じ升の手なら同じ手順とみなす
  if (item.prefix && solutionRoute(reduced.result.pv.slice(0, item.prefix.length)) !== solutionRoute(item.prefix)) { options.onDiagnostic?.({ stage: "polish", reason: "changed-prefix" }); return null; }
  const prepared = { ...item, sfen: toSfen(reduced.problem), solution: reduced.result.pv, prepared: true };
  // 詰みの最終確認（重い）の前に、出題中の作品と似すぎた候補を落とす（どうせ検証の前の選別で外れるため）
  if (options.skip?.(prepared)) { options.onDiagnostic?.({ stage: "similar", reason: "similar" }); return null; }
  if (!options.deadline || Date.now() < options.deadline) options.onPrepared?.(prepared);
  const finalized = finalizeLong(reduced.problem, matePly, reduced.result, options);
  if (!finalized) return null;
  if (!options.allowPlain && matePly > 1 && isPlainCompose(finalized.sfen, reduced.result.pv)) return null;
  const quality = scoreLong(reduced.problem, reduced.result, finalized.sfen);
  return { ...item, ...finalized, key: canonicalKey(reduced.problem), matePly,
    solution: reduced.result.pv, labels: solutionLabels(finalized.sfen, reduced.result.pv),
    condition15Review: needsComposeReview(reduced.result.moves), condition7Review: reduced.result.condition7Review, ...quality,
    composeVersion: TSUME_COMPOSE_LONG_VERSION };
}

export function composeLongOnce(rng, matePly, stats = {}, options = {}) {
  const bump = (name) => { stats[name] = (stats[name] || 0) + 1; };
  bump("candidates");
  const defaultCandidate = matePly >= 5
    ? (r, p) => (r() < 0.65 ? puzzleLongCandidate(r, p) : randomLongCandidate(r, p))
    : randomLongCandidate;
  const candidate = (options.candidate || defaultCandidate)(rng, matePly);
  const position = buildPosition(candidate);
  if (!position) { bump("illegal"); return null; }
  const result = analyzeLong(position, matePly, options);
  if (!result.ok) { bump(result.reason); return null; }
  bump("analysis-ok");
  if (options.deferFinalization) return { sfen: toSfen(candidate), solution: result.pv, matePly, key: canonicalKey(candidate), method: "random" };
  const reduced = polishLong(candidate, matePly, result, { ...options, exact: true });
  const finalized = finalizeLong(reduced.problem, matePly, reduced.result, options);
  if (!finalized) { bump("solver-mismatch"); return null; }
  if (matePly > 1 && isPlainCompose(finalized.sfen, reduced.result.pv)) { bump("plain-line"); return null; }
  bump("accepted");
  const quality = scoreLong(reduced.problem, reduced.result, finalized.sfen);
  return {
    key: canonicalKey(reduced.problem), matePly, sfen: finalized.sfen, attackerKing: finalized.attackerKing,
    solution: reduced.result.pv, labels: solutionLabels(finalized.sfen, reduced.result.pv), condition15Review: needsComposeReview(reduced.result.moves), condition7Review: reduced.result.condition7Review,
    ...quality,
    checks: reduced.result.checks, mainLines: reduced.result.mainLines, composeVersion: TSUME_COMPOSE_LONG_VERSION,
  };
}

/**
 * やねうら王「詰将棋500万問」（自由利用可）の実戦局面から、玉の周りだけを切り出して候補にする。
 * 攻方が後手の局面は盤を180度回して先手の攻めにそろえる。攻方の玉と遠くの駒は取り除く。
 */
export function trimCandidate(sfen, radius = 3) {
  const [boardText, side, hands] = sfen.trim().replace(/^sfen\s+/, "").split(/\s+/);
  const flip = side === "w", board = new Map();
  boardText.split("/").forEach((row, index) => {
    let file = 9;
    for (let i = 0; i < row.length; i += 1) {
      const ch = row[i];
      if (/\d/.test(ch)) { file -= Number(ch); continue; }
      let piece = ch === "+" ? row.slice(i, i + 2) : ch;
      if (ch === "+") i += 1;
      const rank = index + 1;
      if (flip) piece = piece.replace(/[A-Za-z]/, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));
      board.set(flip ? squareKey(10 - file, 10 - rank) : squareKey(file, rank), piece);
      file -= 1;
    }
  });
  const kingAt = [...board].find(([, piece]) => piece === "k")?.[0];
  if (!kingAt) return null;
  const [kf, kr] = parseSquareKey(kingAt), kept = new Map();
  for (const [at, piece] of board) {
    if (piece === "K") continue;
    const [f, r] = parseSquareKey(at);
    if (Math.max(Math.abs(f - kf), Math.abs(r - kr)) <= radius) kept.set(at, piece);
  }
  const hand = [];
  for (const [, count, type] of (hands || "-").matchAll(/(\d*)([RBGSNLPrbgsnlp])/g)) {
    const attacker = flip ? type === type.toLowerCase() : type === type.toUpperCase();
    if (attacker) for (let i = 0; i < Number(count || 1); i += 1) hand.push(type.toLowerCase());
  }
  return { board: kept, hand: hand.sort((a, b) => HAND_SORT.indexOf(a) - HAND_SORT.indexOf(b)) };
}

export function composeFromSource(sfen, maxPly, stats = {}, options = {}) {
  const bump = (name) => { stats[name] = (stats[name] || 0) + 1; };
  bump("candidates");
  const trimmed = trimCandidate(sfen, options.radius ?? 3);
  if (!trimmed || !buildPosition(trimmed)) { bump("illegal"); return null; }
  // 切り出した局面は手数が縮むことがあるので、5手以上ならその手数の作品として扱う。
  // 実戦の持駒は余りがちなので、余ったときは持駒を1〜2枚減らして試す。
  const flexible = { ...options, exact: false, minPly: 5 };
  const hands = [trimmed.hand];
  for (let i = 0; i < trimmed.hand.length; i += 1) {
    hands.push(trimmed.hand.filter((_, j) => j !== i));
    for (let j = i + 1; j < trimmed.hand.length; j += 1) hands.push(trimmed.hand.filter((_, k) => k !== i && k !== j));
  }
  const tried = new Set();
  let candidate = null, result = null, reason = "no-mate";
  for (const hand of hands) {
    const id = hand.join("");
    if (tried.has(id) || !hand.length) continue;
    tried.add(id);
    const next = { board: trimmed.board, hand }, position = buildPosition(next);
    if (!position) continue;
    const analysis = analyzeLong(position, maxPly, flexible);
    if (analysis.ok) { candidate = next; result = analysis; break; }
    reason = analysis.reason;
    if (!["leftover-pieces", "leftover-variation", "alternative-first-move", "alternative-move"].includes(analysis.reason)) break;
  }
  if (!result) { bump(reason); return null; }
  const matePly = result.matePly, strict = { ...options, exact: true };
  const reduced = polishLong(candidate, matePly, result, strict);
  const finalized = finalizeLong(reduced.problem, matePly, reduced.result, strict);
  if (!finalized) { bump("solver-mismatch"); return null; }
  if (isPlainCompose(finalized.sfen, reduced.result.pv)) { bump("plain-line"); return null; }
  bump(`accepted-${matePly}`);
  const quality = scoreLong(reduced.problem, reduced.result, finalized.sfen);
  return {
    key: canonicalKey(reduced.problem), matePly, sfen: finalized.sfen, attackerKing: finalized.attackerKing,
    solution: reduced.result.pv, labels: solutionLabels(finalized.sfen, reduced.result.pv), condition15Review: needsComposeReview(reduced.result.moves), condition7Review: reduced.result.condition7Review,
    ...quality,
    checks: reduced.result.checks, mainLines: reduced.result.mainLines, composeVersion: TSUME_COMPOSE_LONG_VERSION,
    material: "yaneuraou-tsume-5m",
  };
}

/**
 * 逆算（詰将棋の創作で使う手法）: 完成したN手詰の局面から、玉が1マス手前にいて
 * 攻方が「捨て駒」をその場所に打ち、玉が取って元の局面になる形をN+2手詰の候補にする。
 * 成り立つかどうか（唯一解・駒余りなし等）は analyzeLong ですべて調べ直す。
 */
/** 王手→玉の移動／合駒で元の局面に戻る逆算。先頭2手を合法手で再現してから探索へ渡す。 */
export function quietBackwardCandidates(problem, { deadline = 0, limit = 64 } = {}) {
  const base = buildPosition(problem);
  if (!base) return [];
  const expected = shortKey(base), out = [], seen = new Set(), counts = {};
  const kingAt = [...problem.board].find(([, piece]) => piece === "k")[0];
  const [kf, kr] = parseSquareKey(kingAt), replies = [];
  for (const [df, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const f = kf + df, r = kr + dr, from = squareKey(f, r);
    if (f >= 1 && f <= 9 && r >= 1 && r <= 9 && !problem.board.has(from)) replies.push({ from, to: kingAt, kind: "king-escape" });
  }
  for (const [at, piece] of problem.board) {
    const [f, r] = parseSquareKey(at);
    if ("rbgsnlp".includes(piece) && Math.max(Math.abs(f - kf), Math.abs(r - kr)) <= 4) replies.push({ to: at, piece, kind: "interposition" });
  }
  for (const reply of replies) for (const [to, piece] of problem.board) {
    if (piece !== piece.toUpperCase() || piece === "K") continue;
    const board = new Map(problem.board);
    board.delete(to);
    board.delete(reply.to);
    if (reply.from) board.set(reply.from, "k");
    const target = new Square(...parseSquareKey(to));
    const origins = attackingSquares(piece, parseSquareKey(to), board)
      .filter(([f, r]) => Math.max(Math.abs(f - target.file), Math.abs(r - target.rank)) <= 4);
    if (!piece.startsWith("+")) origins.unshift(null); // 盤上の駒を持駒へ戻す逆算
    for (const origin of origins) {
      if ((counts[reply.kind] || 0) >= Math.ceil(limit / 2)) break;
      if ((deadline && Date.now() >= deadline) || out.length >= limit) return out;
      const candidate = { board: new Map(board), hand: [...problem.hand] };
      if (origin) candidate.board.set(squareKey(...origin), piece);
      else candidate.hand.push(piece.toLowerCase());
      const position = buildPosition(candidate);
      if (!position) continue;
      const first = position.createMove(origin ? new Square(...origin) : base.board.at(target).type, target);
      if (!first || !position.isValidMove(first) || (isDrop(first) && first.pieceType === "pawn" && position.isPawnDropMate(first))) continue;
      position.doMove(first, { ignoreValidation: true });
      if (!position.checked) continue;
      const response = position.createMove(reply.from ? new Square(...parseSquareKey(reply.from)) : base.board.at(new Square(...parseSquareKey(reply.to))).type, new Square(...parseSquareKey(reply.to)));
      if (!response || !position.isValidMove(response)) continue;
      position.doMove(response, { ignoreValidation: true });
      if (shortKey(position) !== expected) continue;
      const key = canonicalKey(candidate);
      if (seen.has(key)) continue;
      seen.add(key);
      counts[reply.kind] = (counts[reply.kind] || 0) + 1;
      out.push({ ...candidate, prefix: [first.usi, response.usi], backwardKind: reply.kind });
    }
  }
  return out;
}

const flipSquare = ([f, r]) => [10 - f, 10 - r];
/** 玉方の駒 piece が at へ動ける元の升（空き升）。盤を180度回して攻方の駒として数える。 */
function defenderOrigins(piece, at, board) {
  const flipped = new Map([...board].map(([key, value]) => [squareKey(...flipSquare(parseSquareKey(key))), value === value.toUpperCase() ? value.toLowerCase() : value.toUpperCase()]));
  return attackingSquares(piece.toUpperCase(), flipSquare(at), flipped).map(flipSquare);
}
const CAPTURED_TYPES = ["R", "B", "G", "S", "N", "L", "P", "+R", "+B"];

/**
 * 玉方の駒（玉以外）が攻方の駒を取って元の局面になる逆算。攻方の初手は
 *   ・取られる駒そのものを動かす／打つ王手（捨て駒を玉以外で取らせる）
 *   ・別の駒を動かす王手（空き王手を含む）。そのとき玉方の駒を取ってもよい（取った駒は攻方の持駒に残る）
 * のどちらか。例: 2二飛・3三角の局面で2三飛不成（歩を取る空き王手）、同桂（3三の角を取る）。
 */
export function captureBackwardCandidates(problem, { deadline = 0, limit = 48 } = {}) {
  const base = buildPosition(problem);
  if (!base) return [];
  const expected = shortKey(base), groups = new Map(), seen = new Set();
  const kingAt = [...problem.board].find(([, piece]) => piece === "k")[0];
  const [kf, kr] = parseSquareKey(kingAt);
  const near = (f, r, span) => Math.max(Math.abs(f - kf), Math.abs(r - kr)) <= span;
  const keep = (candidate, first, reply, type) => {
    const position = buildPosition(candidate);
    if (!position) return;
    const move = position.createMoveByUSI(first);
    if (!move || !position.isValidMove(move) || (isDrop(move) && move.pieceType === "pawn" && position.isPawnDropMate(move))) return;
    position.doMove(move, { ignoreValidation: true });
    if (!position.checked) return;
    const response = position.createMoveByUSI(reply);
    if (!response || !position.isValidMove(response)) return;
    position.doMove(response, { ignoreValidation: true });
    if (shortKey(position) !== expected) return;
    const key = canonicalKey(candidate);
    if (seen.has(key)) return;
    seen.add(key);
    if (!groups.has(type)) groups.set(type, []);
    groups.get(type).push({ ...candidate, prefix: [first, reply], backwardKind: "capture" });
  };
  const usi = ([f, r]) => `${f}${"abcdefghi"[r - 1]}`;
  for (const [at, defender] of problem.board) {
    if (defender === "k" || defender !== defender.toLowerCase()) continue;
    const target = parseSquareKey(at);
    if (!near(...target, 3)) continue;
    const without = new Map(problem.board);
    without.delete(at);
    for (const origin of defenderOrigins(defender, target, without)) {
      if (deadline && Date.now() >= deadline) break;
      const board = new Map(without);
      board.set(squareKey(...origin), defender);
      const reply = `${usi(origin)}${usi(target)}`;
      for (const type of CAPTURED_TYPES) {
        // (1) 取られる駒そのものを動かす・打つ王手
        const moved = [...attackingSquares(type, target, board).filter(([f, r]) => near(f, r, 4)), ...(type.startsWith("+") ? [] : [null])];
        for (const from of moved) {
          const candidate = { board: new Map(board), hand: [...problem.hand] };
          if (from) candidate.board.set(squareKey(...from), type);
          else candidate.hand.push(type.toLowerCase());
          keep(candidate, from ? `${usi(from)}${usi(target)}` : `${type}*${usi(target)}`, reply, type);
        }
        // (2) 取られる駒は置いたまま、別の攻方の駒を動かす王手
        const placed = new Map(board);
        placed.set(at, type);
        for (const [to, piece] of problem.board) {
          if (to === at || piece === "K" || piece !== piece.toUpperCase()) continue;
          const square = parseSquareKey(to), rest = new Map(placed);
          rest.delete(to);
          for (const from of attackingSquares(piece, square, rest).filter(([f, r]) => near(f, r, 4))) {
            const captures = [null, ...new Set(problem.hand)];
            for (const taken of captures) {
              const candidate = { board: new Map(rest), hand: [...problem.hand] };
              candidate.board.set(squareKey(...from), piece);
              if (taken) { candidate.hand.splice(candidate.hand.indexOf(taken), 1); candidate.board.set(to, taken); }
              keep(candidate, `${usi(from)}${usi(square)}`, reply, type);
            }
          }
        }
      }
    }
  }
  // 駒種ごとに交互に並べ、上限内で偏らないようにする。
  const lists = [...groups.values()], out = [];
  for (let i = 0; out.length < limit && lists.some((list) => i < list.length); i += 1) for (const list of lists) if (i < list.length && out.length < limit) out.push(list[i]);
  return out;
}

const UNPROMOTED_LETTER = { "+R": "R", "+B": "B", "+S": "S", "+N": "N", "+L": "L", "+P": "P" };
/**
 * 玉方が「取らずに」応じて元の局面になる逆算（駒取り型の残り）。玉方の応手は
 *   ・移動合（move-interposition）: 玉以外の玉方の駒が空き升から動いて、王手をさえぎる
 *   ・玉の駒取り（king-capture）: 玉が隣の升から、王手していない攻方の駒を取る（王手は空き王手など別の駒）
 * 攻方の初手は、元の局面の攻方の駒を動かす・打つ・成る王手で、玉方の駒を取ってもよい（取った駒は攻方の持駒に残る）。
 * 既存の型（捨て駒・玉の移動・合駒打ち・駒取り）では作れない、移動合と空き王手の手順を供給する。
 */
export function moveBackwardCandidates(problem, { deadline = 0, limit = 48 } = {}) {
  const base = buildPosition(problem);
  if (!base) return [];
  const expected = shortKey(base), groups = new Map(), seen = new Set();
  const kingAt = [...problem.board].find(([, piece]) => piece === "k")[0];
  const [kf, kr] = parseSquareKey(kingAt);
  const near = (f, r, span) => Math.max(Math.abs(f - kf), Math.abs(r - kr)) <= span;
  const usi = ([f, r]) => `${f}${"abcdefghi"[r - 1]}`;
  const keep = (candidate, first, reply, kind) => {
    const position = buildPosition(candidate);
    if (!position) return;
    const move = position.createMoveByUSI(first);
    if (!move || !position.isValidMove(move) || (isDrop(move) && move.pieceType === "pawn" && position.isPawnDropMate(move))) return;
    position.doMove(move, { ignoreValidation: true });
    if (!position.checked) return;
    const response = position.createMoveByUSI(reply);
    if (!response || !position.isValidMove(response)) return;
    position.doMove(response, { ignoreValidation: true });
    if (shortKey(position) !== expected) return;
    const key = canonicalKey(candidate);
    if (seen.has(key)) return;
    seen.add(key);
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push({ ...candidate, prefix: [first, reply], backwardKind: kind });
  };
  // 応手を戻した盤 board から、攻方の初手を戻して候補にする。
  const firstMoves = (board, hand, reply, kind) => {
    for (const [to, piece] of board) {
      if (piece === "K" || piece !== piece.toUpperCase()) continue;
      if (deadline && Date.now() >= deadline) return;
      const square = parseSquareKey(to), rest = new Map(board);
      rest.delete(to);
      const sources = attackingSquares(piece, square, rest).filter(([f, r]) => near(f, r, 4)).map((from) => ({ from, piece, promote: false }));
      if (UNPROMOTED_LETTER[piece]) sources.push(...attackingSquares(UNPROMOTED_LETTER[piece], square, rest).filter(([f, r]) => near(f, r, 4)).map((from) => ({ from, piece: UNPROMOTED_LETTER[piece], promote: true })));
      for (const source of sources) for (const taken of [null, ...new Set(hand)]) {
        const candidate = { board: new Map(rest), hand: [...hand] };
        candidate.board.set(squareKey(...source.from), source.piece);
        if (taken) { candidate.hand.splice(candidate.hand.indexOf(taken), 1); candidate.board.set(to, taken); }
        // 初手駒取りは「空き王手」か「直後に取られる捨て駒（king-capture）」のみ許容する
        if (taken && kind !== "king-capture") {
          const checkPos = buildPosition(candidate);
          if (!checkPos) continue;
          const m = checkPos.createMoveByUSI(`${usi(source.from)}${usi(square)}${source.promote ? "+" : ""}`);
          if (!m || !checkPos.isValidMove(m)) continue;
          checkPos.doMove(m, { ignoreValidation: true });
          const kw = checkPos.board.findKing(Color.WHITE);
          const discovered = kw && checkPos.listAttackers(kw).some((at) => checkPos.board.at(at)?.color === Color.BLACK && !sameSquare(at, m.to));
          if (!discovered) continue;
        }
        keep(candidate, `${usi(source.from)}${usi(square)}${source.promote ? "+" : ""}`, reply, kind);
      }
      if (!piece.startsWith("+") && near(...square, 4)) keep({ board: rest, hand: [...hand, piece.toLowerCase()] }, `${piece}*${usi(square)}`, reply, kind);
    }
  };
  // 移動合: 玉の近くの玉方の駒が、空き升から動いてきた形
  for (const [at, defender] of problem.board) {
    if (defender === "k" || defender !== defender.toLowerCase() || !near(...parseSquareKey(at), 3)) continue;
    const target = parseSquareKey(at), without = new Map(problem.board);
    without.delete(at);
    for (const origin of defenderOrigins(defender, target, without)) {
      const board = new Map(without);
      board.set(squareKey(...origin), defender);
      firstMoves(board, problem.hand, `${usi(origin)}${usi(target)}`, "move-interposition");
    }
  }
  // 玉の駒取り: 玉が隣の空き升から来て、そこにあった攻方の駒を取った形
  for (const [df, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const f = kf + df, r = kr + dr;
    if (f < 1 || f > 9 || r < 1 || r > 9 || problem.board.has(squareKey(f, r))) continue;
    for (const type of CAPTURED_TYPES) {
      const board = new Map(problem.board);
      board.set(squareKey(f, r), "k"); board.set(kingAt, type);
      firstMoves(board, problem.hand, `${usi([f, r])}${usi([kf, kr])}`, "king-capture");
    }
  }
  const lists = [...groups.values()], out = [];
  for (let i = 0; out.length < limit && lists.some((list) => i < list.length); i += 1) for (const list of lists) if (i < list.length && out.length < limit) out.push(list[i]);
  return out;
}

export function backwardCandidates(problem, options = {}) {
  const kingAt = [...problem.board].find(([, piece]) => piece === "k")?.[0];
  if (!kingAt) return [];
  const [kf, kr] = parseSquareKey(kingAt), out = [];
  for (const [df, dr] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const f = kf + df, r = kr + dr, at = squareKey(f, r);
    if (f < 1 || f > 9 || r < 1 || r > 9 || problem.board.has(at)) continue;
    for (const type of ["g", "s", "n", "l", "p", "r", "b"]) {
      const board = new Map(problem.board);
      board.delete(kingAt); board.set(at, "k");
      out.push({ board, hand: [...problem.hand, type].sort((a, b) => HAND_SORT.indexOf(a) - HAND_SORT.indexOf(b)), dropAt: kingAt, type });
    }
    // 盤上の駒を動かして捨てる形: 攻方の駒Pが s から元の玉の位置へ動いて王手し、玉が取る
    for (const piece of ["G", "S", "N", "L", "R", "B", "+R", "+B", "P"]) {
      for (const [sf, sr] of attackingSquares(piece, [kf, kr], problem.board)) {
        if (Math.abs(sf - kf) > 4 || Math.abs(sr - kr) > 4 || (sf === f && sr === r)) continue;
        const from = squareKey(sf, sr);
        const board = new Map(problem.board);
        board.delete(kingAt); board.set(at, "k"); board.set(from, piece);
        out.push({ board, hand: [...problem.hand], moveFrom: from, dropAt: kingAt, piece });
      }
    }
  }
  const quiet = quietBackwardCandidates(problem, options);
  // 時間制限があっても新しい型に到達できるよう、従来型と交互に調べる。
  // 駒取り型・移動合／玉の駒取り型は末尾に足す（保存済みの探索位置の番号を変えないため）。
  return [...Array.from({ length: Math.max(out.length, quiet.length) }, (_, i) => [out[i], quiet[i]].filter(Boolean)).flat(), ...captureBackwardCandidates(problem, options), ...moveBackwardCandidates(problem, options)];
}

// 逆算の候補を調べる順番（パズル性・意外な一手モード、2026-12-13 刷新）。
// 前に足す2手が「合駒の再移動・中合/移動合・限定遠打・引き/離れ手・焦点捨て・同じ駒で追う」に当たりそうな候補から調べる。
export const BACKWARD_ORDER = "puzzle-3";
const MAJOR = new Set(["R", "B"]);
const usiSquare = (text) => [Number(text[0]), "abcdefghi".indexOf(text[1]) + 1];
/** 逆算の候補1件の加点の見込み。sourceFirst は元の作品の初手（USI） */
export function backwardArtScore(problem, candidate, sourceFirst, movingDefenders) {
  const kingAt = [...candidate.board].find(([, piece]) => piece === "k")?.[0];
  if (!kingAt) return 0;
  const king = parseSquareKey(kingAt);
  const gap = (sq) => Math.max(Math.abs(sq[0] - king[0]), Math.abs(sq[1] - king[1]));
  let first, reply;
  if (candidate.prefix) [first, reply] = candidate.prefix;
  else {
    const name = (key) => { const [f, r] = parseSquareKey(key); return `${f}${"abcdefghi"[r - 1]}`; };
    first = candidate.moveFrom ? `${name(candidate.moveFrom)}${name(candidate.dropAt)}` : `${candidate.type.toUpperCase()}*${name(candidate.dropAt)}`;
    reply = null;
  }
  let score = 0;
  const drop = first[1] === "*", dest = usiSquare(first.slice(2, 4));
  // 限定打: 飛・角・香を玉から2升以上離して打つ
  if (drop && "RBL".includes(first[0]) && gap(dest) >= 2) score += 3;
  // 引き・遠ざかり移動: 盤上の駒が玉から離れる、または後ろ（段が増える方向）へ動く王手
  if (!drop) {
    const orig = usiSquare(first.slice(0, 2));
    if (gap(dest) > gap(orig) || dest[1] > orig[1]) score += 3;
  }
  // 同じ駒で追う: 足した王手で動いた駒が、元の作品の初手でまた動く
  if (!drop && sourceFirst && sourceFirst[1] !== "*" && sourceFirst.slice(0, 2) === first.slice(2, 4)) score += 2;
  // 中合・移動合: 玉から2升以上離れた升で王手をさえぎる
  if (reply && (candidate.backwardKind === "interposition" || candidate.backwardKind === "move-interposition") && gap(usiSquare(reply.slice(-2))) >= 2) score += 3;
  // 元の手順で動く駒を、その前の合駒として盤上に導く。
  if (reply && (candidate.backwardKind === "interposition" || candidate.backwardKind === "move-interposition")
    && movingDefenders?.has(reply.slice(2, 4))) score += 4;
  // 駒が消える（煙詰の芽）: 初形の盤上の駒が増える逆算（取った玉方の駒を盤へ戻す）
  if (candidate.board.size > problem.board.size) score += 1;
  // 大駒の捨て駒・玉以外の駒で取らせる捨て駒（焦点・退路封鎖）
  if (!candidate.prefix && (MAJOR.has(candidate.piece) || MAJOR.has(candidate.type?.toUpperCase()))) score += 1;
  if (candidate.backwardKind === "capture") score += 2;
  // 玉の隣へ打つだけの単純な追加は優先度を下げる
  if (drop && gap(dest) <= 1 && !candidate.backwardKind) score -= 1;
  return score;
}
// 元局面の駒が取られたり別の駒に入れ替わったりする前に、玉方がその升から動いたか。
function movingDefenderSquares(solution) {
  const touched = new Set(), moved = new Set();
  solution.forEach((usi, i) => {
    if (usi[1] !== "*") {
      const from = usi.slice(0, 2);
      if (i % 2 === 1 && !touched.has(from)) moved.add(from);
      touched.add(from);
    }
    touched.add(usi.slice(2, 4));
  });
  return moved;
}
function sourceLine(problem, matePly) {
  if (matePly < 3) return null;
  const position = buildPosition(problem);
  if (!position) return null;
  const result = analyzeLong(position, matePly - 2, { exact: true, minPly: 1, nodeLimit: 30_000 });
  return result.ok ? result.pv : null;
}

export function composeBackward(problem, matePly, stats = {}, options = {}) {
  const bump = (name) => { stats[name] = (stats[name] || 0) + 1; };
  const strict = { ...options, exact: true }, made = [];
  const progress = options.progress || { cursor: 0 };
  // 候補の並びを再開時にも固定するため、列挙自体は途中で打ち切らない。
  let all = backwardCandidates(problem, { ...options, deadline: 0 });
  const order = progress.cursor > 0 ? progress.order : BACKWARD_ORDER;
  if (options.artOrder !== false && (order === BACKWARD_ORDER || order === "art-2" || order === "art-1")) {
    const line = options.sourceSolution ?? sourceLine(problem, matePly) ?? [];
    const defenders = order !== "art-1" ? movingDefenderSquares(line) : null;
    all = all.map((candidate, index) => ({ candidate, index, score: backwardArtScore(problem, candidate, line[0], defenders) }))
      .sort((a, b) => b.score - a.score || a.index - b.index).map(({ candidate }) => candidate);
    progress.order = order;
  }
  for (let index = progress.cursor || 0; index < all.length; index += 1) {
    if (options.maxDeferred && made.length >= options.maxDeferred) break;
    const candidate = all[index];
    if (options.deadline && Date.now() > options.deadline) break;
    if (options.seenLimit && options.seen?.size >= options.seenLimit) break;
    try {
    bump("candidates");
    if (options.seen) {
      const key = canonicalKey(candidate);
      if (options.seen.has(key)) { bump("duplicate"); continue; }
      options.seen.add(key);
    }
    const position = buildPosition(candidate);
    if (!position) { bump("illegal"); continue; }
    if (!candidate.prefix) {
      // 打った（動かした）駒が王手になる形だけを調べる（ならなければ逆算として意味がない）
      const target = new Square(...parseSquareKey(candidate.dropAt));
      const drop = candidate.moveFrom
        ? [position.createMove(new Square(...parseSquareKey(candidate.moveFrom)), target)].flatMap((move) => move ? [move, move.withPromote()] : []).find((move) => position.isValidMove(move))
        : position.createMove({ g: "gold", s: "silver", n: "knight", l: "lance", p: "pawn", r: "rook", b: "bishop" }[candidate.type], target);
      if (!drop || !position.isValidMove(drop)) { bump("illegal"); continue; }
      position.doMove(drop, { ignoreValidation: true });
      const checks = position.checked;
      position.undoMove(drop);
      if (!checks) { bump("not-check"); continue; }
    }
    bump(`attempt-${candidate.backwardKind || "sacrifice"}`);
    const firstLimit = Math.min(options.nodeLimit ?? 300_000, 15_000);
    let result = analyzeLong(position, matePly, { ...strict, nodeLimit: firstLimit });
    if (result.reason === "node-limit" && firstLimit < (options.nodeLimit ?? 300_000)) {
      bump("deep-retry");
      result = analyzeLong(buildPosition(candidate), matePly, strict);
    }
    if (!result.ok) {
      bump(result.reason);
      if (options.deferFinalization && ["timeout", "node-limit"].includes(result.reason)) {
        const item = { key: canonicalKey(candidate), sfen: toSfen(candidate), solution: [], matePly, method: "backward", prefix: candidate.prefix, backwardKind: candidate.backwardKind || "sacrifice" };
        made.push(item); options.onDeferred?.(item); progress.cursor = index + 1;
      }
      continue;
    }
    bump("analysis-ok");
    if (options.deferFinalization) {
      const item = { key: canonicalKey(candidate), sfen: toSfen(candidate), solution: result.pv, matePly, method: "backward", prefix: candidate.prefix, backwardKind: candidate.backwardKind || "sacrifice" };
      made.push(item); options.onDeferred?.(item);
      continue;
    }
    const reduced = polishLong({ board: candidate.board, hand: candidate.hand }, matePly, result, strict);
    if (candidate.prefix && solutionRoute(reduced.result.pv.slice(0, candidate.prefix.length)) !== solutionRoute(candidate.prefix)) { bump("changed-prefix"); continue; }
    const finalized = finalizeLong(reduced.problem, matePly, reduced.result, strict);
    if (!finalized) { bump("solver-mismatch"); continue; }
    if (isPlainCompose(finalized.sfen, reduced.result.pv)) { bump("plain-line"); continue; }
    bump(`accepted-${matePly}`);
    bump(`accepted-${candidate.backwardKind || "sacrifice"}`);
    const quality = scoreLong(reduced.problem, reduced.result, finalized.sfen);
    made.push({
      key: canonicalKey(reduced.problem), matePly, sfen: finalized.sfen, attackerKing: finalized.attackerKing,
      solution: reduced.result.pv, labels: solutionLabels(finalized.sfen, reduced.result.pv), condition15Review: needsComposeReview(reduced.result.moves), condition7Review: reduced.result.condition7Review,
      ...quality,
      checks: reduced.result.checks, mainLines: reduced.result.mainLines, composeVersion: TSUME_COMPOSE_LONG_VERSION, method: "backward", prefix: candidate.prefix, backwardKind: candidate.backwardKind || "sacrifice",
    });
    } finally {
      if (!options.deadline || Date.now() < options.deadline) progress.cursor = index + 1;
      options.onProgress?.(progress);
    }
    if (options.maxDeferred && made.length >= options.maxDeferred) break;
  }
  progress.done = progress.cursor >= all.length;
  return made;
}
