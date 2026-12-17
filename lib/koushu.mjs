// 次の一手「好手問題」: 実戦の局面から、駒を取らない・王手でない「見えにくい好手」を出題する（2026-11-28）。
// 仕様と、Web上の次の一手問題の分析は docs/specs/next-move-koushu.md。
// ここには判定・分類の純粋な関数だけを置き、エンジンを動かす作成処理は scripts/generate-koushu.mjs に置く。
import { Color, PieceType, Position, Square, unpromotedPieceType } from "tsshogi";
import { listLegalMoves, solveTsumeIterative, parsePosition } from "./tsume-solver.mjs";

// 版2（2026-11-28）: 素人の第一感で選びそうな手（逃げる手・当たりをかける手など）を正解にしない
export const KOUSHU_VERSION = 4;

// 調べ直しの版。採る手の種類を広げたとき（2026-11-28 に飛車切り・角切りを認めた）に変えると、
// 作成処理（lib/koushu-runner.mjs）が、調べ終えた対局も最初から調べ直す
export const KOUSHU_SELECTION_MS = 60_000;

export const KOUSHU_SCAN_VERSION = "2026-12-01-lesson";

// 採択条件（評価値はすべて手番側から見た値）
export const KOUSHU_RULES = Object.freeze({
  minPly: 24,          // 定跡の範囲は除く
  minLegalMoves: 12,   // 指せる手が少ない局面は、消去法で解けてしまう
  minBest: 800,        // 正解の評価値の下限
  maxAlternativeExclusive: 300, // 正解以外はこの値未満
  screenGap: 150,      // 一次選別（短時間）の最善手と次善手の差
  minWinRateGap: 0.1,  // 勝率に直した差（互角付近の 250 点と、優勢での 250 点を同じに扱わない）
  minDiscoveryDepth: 5, // 浅い読み（深さ1〜4）では別の手を選ぶ＝見えにくい
  minDistractorLoss: 200, // 選択肢の誤答は、正解より 200 点以上悪い手に限る
});

// やねうら王の評価値から勝率への換算（Ponanza 定数 600）
export const winRate = (cp) => 1 / (1 + Math.exp(-cp / 600));

const VALUE = { pawn: 1, lance: 3, knight: 4, silver: 5, gold: 6, bishop: 8, rook: 10, king: 0 };
export const pieceValue = (type) => VALUE[unpromotedPieceType(type)] ?? 0;

// 相手の陣（手番側から見て 1〜3 段目）か、自陣（7〜9 段目）か
const relativeRank = (color, rank) => (color === Color.BLACK ? rank : 10 - rank);

/** 着手の性質。駒取り・王手・成り・打つ手・引く手などを返す。 */
export function classifyMove(sfen, usi) {
  const position = Position.newBySFEN(sfen);
  const move = position?.createMoveByUSI(usi);
  if (!position || !move || !position.isValidMove(move)) return null;
  const color = position.color;
  const captured = position.board.at(move.to);
  const drop = typeof move.from === "string";
  const fromRank = drop ? null : relativeRank(color, move.from.rank);
  const toRank = relativeRank(color, move.to.rank);
  const after = position.clone();
  after.doMove(move);
  // 大駒（飛・角と竜・馬）で飛・角より小さい駒を取り、取り返される所へ行く手＝飛車切り・角切り（駒損を承知で攻める派手な手）
  const opponent = color === Color.BLACK ? Color.WHITE : Color.BLACK;
  const big = [PieceType.ROOK, PieceType.DRAGON, PieceType.BISHOP, PieceType.HORSE].includes(move.pieceType);
  const bigSacrifice = Boolean(captured) && big && !drop && pieceValue(captured.type) < VALUE.bishop && after.board.hasPower(move.to, opponent);
  return {
    usi,
    color,
    pieceType: move.pieceType,
    bigSacrifice,
    sacrificeName: bigSacrifice ? ([PieceType.ROOK, PieceType.DRAGON].includes(move.pieceType) ? "飛車を切る" : "角を切る") : null,
    drop,
    capture: Boolean(captured),
    capturedType: captured?.type || null,
    check: after.checked,
    promote: Boolean(move.promote),
    king: move.pieceType === PieceType.KING,
    retreat: !drop && toRank > fromRank,
    sideways: !drop && toRank === fromRank,
    toRank,
    to: `${move.to.file}${move.to.rank}`,
  };
}

/**
 * 正解にできる手。王手は除く。駒を取る手は、飛車切り・角切り（大駒で小さい駒を取って取り返される手）だけを認める
 * （2026-11-28 ユーザー要望：派手な手があれば嬉しい）。駒を取らない手で、成るだけの手も目立つので除く。
 */
export const isQuietMove = (info) => Boolean(info) && !info.check && (info.capture ? info.bigSacrifice : !info.promote);

/**
 * 受けるだけの歩（解答後のタグは「受けの歩」）。自陣（7〜9段目）に打つ歩か、相手の飛・角・香の離れた所からの利きを止める歩で、
 * 歩の手筋（叩き・合わせ・底歩など）に当たらないもの。手筋らしくないので正解にしない（2026-11-28 ユーザー判断）
 */
export function isDefensivePawn(sfen, usi) {
  const info = classifyMove(sfen, usi);
  if (!info || !info.drop || info.pieceType !== PieceType.PAWN) return false;
  if (koushuMotifs(sfen, usi)?.pawn) return false;
  const position = Position.newBySFEN(sfen);
  const after = position.clone();
  after.doMove(position.createMoveByUSI(usi));
  return info.toRank >= 7 || blocksRangedPiece(after, info.to, info.color);
}

/** 手番側から見た評価値（USI の score cp はもともと手番側の値）。詰みは ±30000 寄りの値にする。 */
export function scoreValue(score) {
  if (!score) return null;
  if (score.type === "mate") return score.value > 0 ? 30000 - score.value : -30000 - score.value;
  return Number.isFinite(score.value) ? score.value : null;
}

/** 一次選別。lines は MultiPV の結果（multipv 順、score は手番側）。 */
export function screenPosition({ sfen, ply, lines }, rules = KOUSHU_RULES) {
  const reasons = checkPosition({ sfen, ply }, rules);
  if (reasons) return { ok: false, reason: reasons };
  if (!Array.isArray(lines) || lines.length < 2) return { ok: false, reason: "lines" };
  const [first, second] = lines;
  if (first.score?.type !== "cp" || second.score?.type !== "cp" || first.score.bound || second.score.bound) return { ok: false, reason: "score-type" };
  const best = first.score.value, gap = best - second.score.value;
  if (best < rules.minBest - 100) return { ok: false, reason: "balance" };
  if (gap < rules.screenGap) return { ok: false, reason: "gap" };
  const info = classifyMove(sfen, first.pv?.[0]);
  if (!isQuietMove(info)) return { ok: false, reason: "not-quiet" };
  return { ok: true, move: first.pv[0], best, gap };
}

/** 局面そのものの条件（手数、王手がかかっていない、合法手の数）。満たさないときは理由を返す。 */
export function checkPosition({ sfen, ply }, rules = KOUSHU_RULES) {
  const position = Position.newBySFEN(sfen);
  if (!position) return "sfen";
  if (Number(ply) < rules.minPly) return "opening";
  if (position.checked) return "in-check";
  if (listLegalMoves(position).length < rules.minLegalMoves) return "few-moves";
  return null;
}

/** 出題側から見た評価で、単一正解として十分な差があるかを調べる。 */
export function koushuScoreReason(best, alternatives, rules = KOUSHU_RULES) {
  if (!Number.isFinite(best) || best < rules.minBest) return "balance";
  if (!alternatives.length || alternatives.some(score => !Number.isFinite(score))) return "score-type";
  const second = Math.max(...alternatives);
  if (second >= rules.maxAlternativeExclusive) return "alternative-score";
  if (winRate(best) - winRate(second) < rules.minWinRateGap) return "win-rate-gap";
  return null;
}

/**
 * 本解析の判定。lines は MultiPV 3 以上、discoveryDepth は「その深さ以降ずっと最善手が同じ」になった最初の深さ。
 * 採択なら { ok:true, bestMove, best, second, gap }。
 */
export function judgeCandidate({ sfen, lines, discoveryDepth }, rules = KOUSHU_RULES) {
  if (!Array.isArray(lines) || lines.length < 2) return { ok: false, reason: "lines" };
  if (lines.some((line) => line.score?.type !== "cp" || line.score.bound)) return { ok: false, reason: "score-type" };
  const best = lines[0].score.value, second = lines[1].score.value, gap = best - second;
  const reason = koushuScoreReason(best, lines.slice(1).map(line => line.score.value), rules);
  if (reason) return { ok: false, reason };
  const bestMove = lines[0].pv?.[0];
  if (!isQuietMove(classifyMove(sfen, bestMove))) return { ok: false, reason: "not-quiet" };
  if (isDefensivePawn(sfen, bestMove)) return { ok: false, reason: "defensive-pawn" };
  if (!(discoveryDepth >= rules.minDiscoveryDepth)) return { ok: false, reason: "obvious" };
  const impression = firstImpression(sfen, bestMove);
  if (impression.looksNatural) return { ok: false, reason: "first-instinct" };
  return { ok: true, bestMove, best, second, gap, impression };
}

/** 反復深化の各深さの最善手（深さ順）から、最善手が最後まで変わらなくなった最初の深さを求める。 */
export function discoveryDepth(bestByDepth, finalMove) {
  const depths = Object.keys(bestByDepth).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!depths.length || bestByDepth[depths.at(-1)] !== finalMove) return null;
  let found = depths.at(-1);
  for (let i = depths.length - 1; i >= 0 && bestByDepth[depths[i]] === finalMove; i -= 1) found = depths[i];
  return found;
}

/** 選択肢（三択）の誤答の候補を、指したくなる順に並べる。 */
export function distractorCandidates({ sfen, bestMove, shallowMoves = [], shallowTop = [], playedMove, lines = [] }) {
  const position = Position.newBySFEN(sfen);
  if (!position) return [];
  const legal = listLegalMoves(position).map((move) => move.usi);
  const out = [];
  const push = (usi, role) => {
    if (!usi || usi === bestMove || !legal.includes(usi) || out.some((item) => item.move === usi)) return;
    out.push({ move: usi, role });
  };
  // 1) 浅い読みで選ばれる手（うっかり指したくなる手）。似た手ばかりにならないよう、最初は1つだけ
  push(shallowMoves[0], "trap");
  // 2) 浅い読みの上位の手のうち、第一感で指したくなる手（逃げる・当たりをかける）
  const natural = shallowTop.filter((usi) => usi !== bestMove && firstImpression(sfen, usi)?.looksNatural);
  push(natural[0], "natural");
  // 3) 実戦で指された手（最善手と違うとき）
  push(playedMove, "played");
  // 4) いちばん大きい駒を取る手・王手（目に付く手）
  const loud = legal.map((usi) => classifyMove(sfen, usi)).filter((info) => info && (info.capture || info.check))
    .sort((a, b) => pieceValue(b.capturedType || "pawn") * (b.capture ? 2 : 1) - pieceValue(a.capturedType || "pawn") * (a.capture ? 2 : 1));
  for (const info of loud.slice(0, 2)) push(info.usi, info.capture ? "capture" : "check");
  // 5) 次善手、6) 残りの浅い読みの手
  for (const line of lines.slice(1)) push(line.pv?.[0], "second");
  for (const usi of natural.slice(1)) push(usi, "natural");
  for (const usi of shallowMoves.slice(1)) push(usi, "trap");
  return out;
}

/**
 * 素人の第一感で選びそうな手かどうか（2026-11-28 ユーザー要望: 難しく、素人の第一感らしくない手を正解にしたい）。
 * 第一感の手: 狙われた駒を逃げる手、駒に当たりをかける手、玉の近くに駒を打つ手。
 * 第一感に逆らう手: 取られる所へ行く（捨て駒・突き捨て）、引く、寄る、玉を動かす、自陣に打つ、何にも当たらない歩を打つ。
 * 逃げる手は、取られる所へ行く場合を除いて第一感とみなす。当たり・玉の近くへの打ち込みは、第一感に逆らう要素が1つもないときだけ第一感とみなす。
 */
export function firstImpression(sfen, usi) {
  const info = classifyMove(sfen, usi);
  if (!info) return null;
  const before = Position.newBySFEN(sfen);
  const after = before.clone();
  after.doMove(before.createMoveByUSI(usi));
  const me = info.color, opponent = me === Color.BLACK ? Color.WHITE : Color.BLACK;
  const to = new Square(Number(info.to[0]), Number(info.to[1]));
  const natural = [], counter = [];
  const exposed = after.board.hasPower(to, opponent);
  // 狙われていた駒を、取られない所へ逃げる
  if (!info.drop && !info.king && info.pieceType !== PieceType.PAWN) {
    const from = before.createMoveByUSI(usi).from;
    if (before.board.hasPower(from, opponent) && !exposed) natural.push("狙われた駒を逃げる");
  }
  // 新しく当たりになった相手の駒（桂以上と成駒）
  const newTargets = [];
  for (const square of Square.all) {
    const piece = after.board.at(square);
    if (!piece || piece.color !== opponent || piece.type === PieceType.KING) continue;
    if (pieceValue(piece.type) < VALUE.knight && piece.type === unpromotedPieceType(piece.type)) continue;
    if (after.board.hasPower(square, me) && !before.board.hasPower(square, me)) newTargets.push(square);
  }
  if (newTargets.length && !exposed) natural.push("駒に当たりをかける");
  if (info.drop && info.pieceType !== PieceType.PAWN && !exposed) {
    const king = before.board.findKing(opponent);
    if (king && Math.max(Math.abs(king.file - to.file), Math.abs(king.rank - to.rank)) <= 2) natural.push("玉の近くに打つ");
  }
  if (exposed && !info.king) counter.push("取られる所へ行く");
  if (info.king) counter.push("玉を動かす");
  else if (info.retreat) counter.push("引く");
  else if (info.sideways) counter.push("寄る");
  if (info.drop && info.toRank >= 7) counter.push("自陣に打つ");
  if (info.drop && info.pieceType === PieceType.PAWN && !newTargets.length && !squareAt(before, info.to, me === Color.BLACK ? -1 : 1)) counter.push("何にも当たらない歩を打つ");
  if (!newTargets.length && !natural.length) counter.push("駒に当てない手");
  const escape = natural.includes("狙われた駒を逃げる");
  const looksNatural = escape || (natural.length > 0 && counter.length === 0);
  return { natural, counter, looksNatural };
}

// 相手の駒に利かされている駒（玉を除く）の升＝駒がぶつかっている所
const attackersOf = (position, square, color) => position.listAttackers(square).filter((from) => position.board.at(from)?.color === color);
function contactSquares(position) {
  const squares = [];
  for (const square of Square.all) {
    const piece = position.board.at(square);
    if (!piece || piece.type === PieceType.KING) continue;
    if (attackersOf(position, square, piece.color === Color.BLACK ? Color.WHITE : Color.BLACK).length) squares.push(square);
  }
  return squares;
}
export const PAWN_TESUJI = ["叩きの歩", "合わせの歩", "焦点の歩", "垂れ歩", "控えの歩", "底歩", "歩の突き捨て"];
export const KOUSHU_THEMES = { pawn: "歩の手筋", collide: "駒をぶつける" };

/**
 * 手筋のモチーフ（2026-11-28 ユーザー要望: 駒がぶつかっている局面でさらに駒をぶつける手、歩の突き捨て、歩の手筋）。
 * pawn: 歩の手筋の名前（なければ null）。
 * collide: すでに駒がぶつかっている所に加わる手。着手した駒が、すでに利かされている相手の駒にさらに利くか、
 * ぶつかっている所のすぐ隣（1升以内）で取られる所へ行く。
 */
export function koushuMotifs(sfen, usi) {
  const info = classifyMove(sfen, usi);
  if (!info) return null;
  const before = Position.newBySFEN(sfen);
  const after = before.clone();
  after.doMove(before.createMoveByUSI(usi));
  const me = info.color, opponent = me === Color.BLACK ? Color.WHITE : Color.BLACK;
  const to = new Square(Number(info.to[0]), Number(info.to[1]));
  const enemyAttackers = attackersOf(after, to, opponent).length;
  const exposed = enemyAttackers > 0;
  const contacts = contactSquares(before);
  const tension = contacts.length > 0;
  // すでに自分の駒に利かされている相手の駒に、着手した駒がさらに利くか
  const pilesOn = contacts.some((square) => {
    const piece = after.board.at(square);
    return piece?.color === opponent && after.listAttackers(square).some((from) => from.equals(to));
  });
  const nearContact = contacts.some((square) => !square.equals(to) && Math.max(Math.abs(square.file - to.file), Math.abs(square.rank - to.rank)) <= 1);
  let pawn = null;
  if (info.pieceType === PieceType.PAWN) {
    const ahead = squareAt(before, info.to, me === Color.BLACK ? -1 : 1);
    if (exposed && enemyAttackers >= 2) pawn = "焦点の歩";
    else if (info.drop && ahead?.color === opponent && ahead.type === PieceType.PAWN) pawn = "合わせの歩";
    else if (info.drop && ahead?.color === opponent && exposed) pawn = "叩きの歩";
    else if (!info.drop) pawn = exposed ? "歩の突き捨て" : null;
    else if (!ahead && info.toRank <= 4) pawn = "垂れ歩";
    else if (info.toRank === 9) pawn = "底歩";
    // 控えの歩（2026-11-28 定義を見直し）：相手の駒の一つ手前を空けて打ち、次に突くと当たる歩。打った所は相手に取られない。
    // 相手の飛車・香の筋に打って利きを止めるだけの歩（例：▲8六歩で△8四飛の飛車先を受ける）は控えの歩ではない
    else if (!ahead && !exposed && info.toRank >= 4 && info.toRank <= 6 && squareAt(before, info.to, me === Color.BLACK ? -2 : 2)?.color === opponent) pawn = "控えの歩";
  }
  const collide = tension && !info.king && (pilesOn || (exposed && nearContact));
  const themes = [];
  if (pawn) themes.push("pawn");
  if (collide) themes.push("collide");
  return { tension, collide, pawn, themes };
}

/** 好手の性質を表すタグ（解答後に「狙い」として見せる）。 */
export function themeTags(sfen, usi, { mateThreat = false, best = 0 } = {}) {
  const info = classifyMove(sfen, usi);
  if (!info) return [];
  const tags = [];
  const motifs = koushuMotifs(sfen, usi);
  const position = Position.newBySFEN(sfen);
  const after = position.clone();
  after.doMove(position.createMoveByUSI(usi));
  // 着手した駒が、すぐ取られる場所にあるか（捨て駒・突き捨て）
  const exposed = listLegalMoves(after).some((reply) => `${reply.to.file}${reply.to.rank}` === info.to);
  if (info.bigSacrifice) tags.push(info.sacrificeName);
  else if (info.king) tags.push(best <= 200 ? "玉の早逃げ" : "玉の移動");
  else if (motifs.pawn) tags.push(motifs.pawn);
  else if (info.drop && info.pieceType === PieceType.PAWN) tags.push(info.toRank >= 7 || blocksRangedPiece(after, info.to, info.color) ? "受けの歩" : "歩を打つ");
  else if (info.drop) tags.push(info.toRank >= 7 ? "自陣への打ち込み" : info.toRank <= 3 ? "敵陣への打ち込み" : "駒を打つ");
  else if (info.pieceType === PieceType.PAWN) tags.push("歩を突く");
  else if (info.retreat) tags.push("引く手");
  else if (info.sideways) tags.push("寄る手");
  else tags.push("駒を前に出す");
  if (motifs.collide && !motifs.pawn) tags.push("駒をぶつける");
  if (exposed && !info.king && !info.bigSacrifice && info.pieceType !== PieceType.PAWN) tags.push("捨て駒");
  if (info.toRank >= 7 && !info.king && !info.drop && info.pieceType !== PieceType.PAWN) tags.push("自陣を固める");
  if (mateThreat) tags.push("詰めろ");
  return tags;
}

/** 保存済みの問題に、今の判定でタグとテーマを付け直す（判定を直したときに作り直さずに済むよう、出題時に計算する）。 */
export function decorateKoushu(problem) {
  try {
    const motifs = koushuMotifs(problem.sfen, problem.bestMove);
    const tags = themeTags(problem.sfen, problem.bestMove, { mateThreat: Boolean(problem.tags?.includes("詰めろ")), best: problem.bestScore });
    return { ...problem, tags, themes: motifs?.themes || [] };
  } catch { return problem; }
}

/** 打った駒が、相手の飛・角・香（成駒を含む）の離れた所からの利きの上にあり、その利きを止めているか */
function blocksRangedPiece(after, key, color) {
  const to = new Square(Number(key[0]), Number(key[1]));
  const opponent = color === Color.BLACK ? Color.WHITE : Color.BLACK;
  const ranged = [PieceType.ROOK, PieceType.DRAGON, PieceType.BISHOP, PieceType.HORSE, PieceType.LANCE];
  return attackersOf(after, to, opponent).some((from) => ranged.includes(after.board.at(from)?.type) && Math.max(Math.abs(from.file - to.file), Math.abs(from.rank - to.rank)) > 1);
}

function squareAt(position, key, forward) {
  const file = Number(key[0]), rank = Number(key[1]) + forward;
  if (rank < 1 || rank > 9) return null;
  return position.board.at(new Square(file, rank));
}

/** 好手の後に詰めろ（相手が手を指さなければ11手以内に詰む）があるか、短い手数から調べる。 */
export function createsMateThreat(sfen, usi, { maxPly = 11, timeoutMs = 800, nodeLimit = 180_000 } = {}) {
  try {
    const position = parsePosition(sfen);
    const move = position.createMoveByUSI(usi);
    if (!move || !position.doMove(move)) return false;
    const parts = position.sfen.split(" ");
    parts[1] = parts[1] === "b" ? "w" : "b";
    const passed = parsePosition(parts.join(" "));
    if (passed.checked) return false;
    const result = solveTsumeIterative(passed, { attacker: passed.color, maxPly, timeoutMs, nodeLimit, proofOnly: true });
    return result.status === "mate";
  } catch { return false; }
}

/** 難しさ。浅い読みで見つからないほど、正解と誤答の差が小さいほど難しい。浅い読みの上位3手にも入らなければさらに難しい。 */
export function difficultyOf({ discoveryDepth: depth, gap, shallowMiss = false }) {
  const score = depth + (gap < 400 ? 2 : gap < 700 ? 1 : 0) + (shallowMiss ? 2 : 0);
  return score >= 12 ? "hard" : score >= 8 ? "normal" : "easy";
}
export const DIFFICULTY_LABELS = { easy: "やさしい", normal: "ふつう", hard: "むずかしい" };

/** 局面の段階。駒得の差ではなく、手数と盤上の駒の数で大まかに分ける。 */
export function phaseOf(sfen, ply) {
  const position = Position.newBySFEN(sfen);
  const handCount = position ? ["pawn", "lance", "knight", "silver", "gold", "bishop", "rook"].reduce((sum, type) => sum + position.hand(Color.BLACK).count(type) + position.hand(Color.WHITE).count(type), 0) : 0;
  return ply >= 90 || handCount >= 6 ? "endgame" : "middlegame";
}
export const PHASE_LABELS = { middlegame: "中盤", endgame: "終盤" };

/** 形勢の言葉（手番側から見た評価値）。 */
export function balanceLabel(cp) {
  const abs = Math.abs(cp);
  const who = cp >= 0 ? "手番側" : "相手";
  if (abs < 200) return "ほぼ互角";
  if (abs < 500) return `${who}がやや良い`;
  if (abs < 1000) return `${who}が良い`;
  return `${who}が優勢`;
}

/**
 * 出題中の判定。問題に保存した評価だけで判定する（出題中にエンジンを動かさない）。
 * 出題時に保存された評価と読み筋で判定する。
 */
export function judgeKoushuAnswer(problem, usi) {
  if (!problem || !usi) return { status: "unanswered" };
  if (usi === problem.bestMove) return { status: "correct", score: problem.bestScore, pv: problem.pv };
  const known = problem.evaluated?.[usi];
  if (known && Number.isFinite(known.score)) {
    const loss = problem.bestScore - known.score;
    return { status: loss <= 100 ? "alternative" : "incorrect", score: known.score, loss, pv: known.pv || [], role: known.role };
  }
  return { status: "incorrect", loss: problem.gap, lowerBound: true };
}

export const KOUSHU_ROLE_LABELS = { correct: "正解", trap: "浅く読むと選びやすい手", natural: "第一感で指したくなる手", played: "実戦の手", capture: "駒を取る手", check: "王手", second: "次善手" };
