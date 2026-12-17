// 詰将棋ならではの手筋を調べ、作品として評価する（自動作成の候補の順位づけ・採点に使う）。
// 作意の手順と、その各局面での玉方の応手（合駒を含む）を調べ、見つけた手筋ごとに点を付ける。
//   中合      : 王手した飛び駒と玉の間のうち、玉に隣り合わない升への合駒
//   限定合    : 合駒の駒種によって、次の詰ませ方が変わる合駒（駒種を限定して詰ます）
//   打歩詰め打開 : 歩を打てば詰むが打歩詰めで打てない局面で、不成や捨て駒など別の手で詰ませる
//   打歩詰め回避 : 同じ局面だが、不成・捨て駒を伴わず別の手で詰ませる（点は低い）
//   捨て駒・不成・空き王手・両王手 : 既存の判定（composeThemes）
// 点数は順位づけに使い、3手詰以上で手筋がない作品は検証で不合格にする。
import { Color, Position, Square } from "tsshogi";
import { attackerChecks, blockSquares, composeThemes, defenderReplies, isDrop, promotionAlsoChecks } from "./tsume-compose.mjs";
import { solveTsumeIterative } from "./tsume-solver.mjs";

export const TECHNIQUE_VERSION = "1.2.0";
export const TECHNIQUE_POINTS = { 限定合: 3, 中合: 3, 打歩詰め打開: 3, 打歩詰め回避: 1, 打歩詰め回避の不成: 3, 捨て駒: 2, 不成: 2, 空き王手: 2, 両王手: 1 };

const kingDistance = (position, at) => {
  const king = position.board.findKing(Color.WHITE);
  return Math.max(Math.abs(at.file - king.file), Math.abs(at.rank - king.rank));
};

/** 玉の真下（攻方の歩が王手になる升）へ歩を打てば詰むが、打歩詰めで禁じ手になる局面か */
function pawnDropMateBanned(position) {
  if (position.blackHand.count("pawn") < 1) return false;
  const king = position.board.findKing(Color.WHITE);
  if (!king || king.rank >= 9) return false;
  const move = position.createMoveByUSI(`P*${king.file}${"abcdefghi"[king.rank]}`);
  return Boolean(move) && !position.board.at(move.to) && position.isPawnDropMate(move);
}

const NON_PROMOTION_TYPES = ["rook", "bishop", "silver", "knight", "lance", "pawn"];
/** 成れるのに成らない手（不成） */
function isNonPromotion(position, move) {
  const piece = isDrop(move) ? null : position.board.at(move.from);
  if (!piece || move.promote || !NON_PROMOTION_TYPES.includes(piece.type)) return false;
  const promoted = position.createMove(move.from, move.to)?.withPromote();
  return Boolean(promoted) && position.isValidMove(promoted) && promotionAlsoChecks(position, promoted);
}

/** 駒種ごとの合駒で、次の詰ませ方（攻方の最初の手）が変わるか。解図器で確かめる（上限つき）。 */
function interpositionChangesMate(position, square, remaining, options) {
  const firsts = new Set();
  for (const move of defenderReplies(position)) {
    if (!isDrop(move) || move.to.file !== square.file || move.to.rank !== square.rank) continue;
    position.doMove(move, { ignoreValidation: true });
    let first = null;
    try {
      const solved = solveTsumeIterative(position.sfen, { maxPly: remaining, timeoutMs: options.timeoutMs, nodeLimit: options.nodeLimit });
      if (solved.status === "mate" && solved.pv?.[0]) first = solved.pv[0];
    } catch { /* 解けなければ判定に使わない */ }
    position.undoMove(move);
    if (first) firsts.add(first);
  }
  return firsts.size > 1;
}

// 王手後の全応手について、残り手数以内に詰むかを確かめる。null は探索未確定。
function checkAfterAttack(position, remaining, options) {
  if (!position.checked) return false;
  const replies = defenderReplies(position);
  if (!replies.length) return true;
  for (const reply of replies) {
    position.doMove(reply, { ignoreValidation: true });
    let solved;
    try { solved = solveTsumeIterative(position.sfen, { maxPly: remaining - 1, timeoutMs: options.timeoutMs, nodeLimit: options.nodeLimit }); }
    catch { solved = { status: "unknown" }; }
    position.undoMove(reply);
    if (solved.status === "nomate" || solved.status === "mate" && solved.distance > remaining - 1) return false;
    if (solved.status !== "mate") return null;
  }
  return true;
}

/** 成ると禁じ手になる歩打ちが、不成なら合法で詰みに繋がる。同じ応手で比較する。 */
function nonPromotionAllowsPawnDrop(position, move, remaining, options) {
  // 歩は不成の手そのもので取る場合がある（例: 2三飛不成で歩を取り、1二歩と打つ）ので、指す前の持駒は問わない。
  if (remaining < 2) return false;
  const promoted = Position.newBySFEN(position.sfen);
  promoted.doMove(promoted.createMoveByUSI(move.usi).withPromote(), { ignoreValidation: true });
  for (const reply of defenderReplies(promoted)) {
    promoted.doMove(reply, { ignoreValidation: true });
    const banned = pawnDropMateBanned(promoted);
    promoted.undoMove(reply);
    if (!banned) continue;
    const plain = Position.newBySFEN(position.sfen);
    plain.doMove(plain.createMoveByUSI(move.usi), { ignoreValidation: true });
    const sameReply = plain.createMoveByUSI(reply.usi);
    if (!sameReply || !plain.isValidMove(sameReply)) continue;
    plain.doMove(sameReply, { ignoreValidation: true });
    const king = plain.board.findKing(Color.WHITE);
    const pawn = plain.createMoveByUSI(`P*${king.file}${"abcdefghi"[king.rank]}`);
    if (!pawn || !plain.isValidMove(pawn) || plain.isPawnDropMate(pawn)) continue;
    plain.doMove(pawn, { ignoreValidation: true });
    if (checkAfterAttack(plain, remaining - 2, options) === true) return true;
  }
  return false;
}

/** 作意の手順にある手筋を調べる。返り値: { tags, points, score } */
export function analyzeTechniques(sfen, solution, { timeoutMs = 300, nodeLimit = 60_000, interposition = true } = {}) {
  const tags = new Set(composeThemes(sfen, solution));
  const position = Position.newBySFEN(sfen);
  if (!position) return { tags: [...tags], points: {}, score: 0 };
  // 打歩詰め: 歩を打てば詰むが禁じ手になる局面で、不成や捨て駒など別の手で詰ませる手順を評価する。
  const options = { timeoutMs, nodeLimit };
  let nonPromotionMatters = false, discoveredMatters = false, doubleCheckMatters = false;
  for (let i = 0; i < solution.length; i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (!move || !position.isValidMove(move)) break;
    let banned = false, notPromoted = false, capture = false;
    if (i % 2 === 0) {
      banned = pawnDropMateBanned(position);
      capture = Boolean(position.board.at(move.to));
      notPromoted = isNonPromotion(position, move);
      if (i < solution.length - 1 && notPromoted && tags.has("不成")) {
        const promoted = position.createMove(move.from, move.to).withPromote();
        position.doMove(promoted, { ignoreValidation: true });
        const mates = checkAfterAttack(position, solution.length - i - 1, options);
        position.undoMove(promoted);
        if (mates !== true) nonPromotionMatters = true;
        // 未確定は加点しない。作意以外の玉方の変化も比較対象にする。
        if (mates === false && nonPromotionAllowsPawnDrop(position, move, solution.length - i - 1, options)) tags.add("打歩詰め回避の不成");
      }
    } else if (position.checked && position.color === Color.WHITE) {
      const squares = blockSquares(position);
      if (isDrop(move) && squares.has(`${move.to.file},${move.to.rank}`)) {
        if (kingDistance(position, move.to) >= 2) tags.add("中合");
        if (interposition && interpositionChangesMate(position, move.to, solution.length - i - 1, options)) tags.add("限定合");
      }
    }
    const before = position.sfen;
    position.doMove(move, { ignoreValidation: true });
    if (i % 2 === 0) {
      const king = position.board.findKing(Color.WHITE);
      const attackers = position.listAttackers(king).filter((at) => position.board.at(at)?.color === Color.BLACK);
      if (tags.has("両王手") && attackers.length >= 2 && defenderReplies(position).every((reply) => !isDrop(reply) && position.board.at(reply.from)?.type === "king")) doubleCheckMatters = true;
      if (tags.has("空き王手") && attackers.length === 1 && (attackers[0].file !== move.to.file || attackers[0].rank !== move.to.rank)) {
        const at = attackers[0], piece = position.board.at(at);
        if (["rook", "bishop", "lance", "dragon", "horse"].includes(piece?.type)) {
          const without = Position.newBySFEN(before);
          without.board.remove(at);
          let solved;
          try { solved = solveTsumeIterative(without.sfen, { maxPly: solution.length - i, timeoutMs, nodeLimit }); }
          catch { solved = { status: "unknown" }; }
          if (solved.status !== "mate" || solved.distance > solution.length - i) discoveredMatters = true;
        }
      }
    }
    if (i % 2 === 0 && banned) {
      const reply = solution[i + 1] ? position.createMoveByUSI(solution[i + 1]) : null;
      const sacrifice = reply && !capture && !isDrop(reply) && reply.to.file === move.to.file && reply.to.rank === move.to.rank;
      if (notPromoted || sacrifice) tags.add("打歩詰め打開");
      else if (!tags.has("打歩詰め打開")) tags.add("打歩詰め回避");
    }
  }
  if (!nonPromotionMatters) tags.delete("不成");
  if (!discoveredMatters) tags.delete("空き王手");
  if (!doubleCheckMatters) tags.delete("両王手");
  if (tags.has("打歩詰め打開")) tags.delete("打歩詰め回避");
  const points = {};
  for (const tag of tags) if (TECHNIQUE_POINTS[tag]) points[tag] = TECHNIQUE_POINTS[tag];
  return { tags: [...tags], points, score: Object.values(points).reduce((sum, value) => sum + value, 0) };
}

/** 候補を手筋の点の高い順に並べ替える（同点は元の順 = 既存の採点の高い順を保つ）。 */
export function rankByTechniques(candidates, options) {
  return candidates.map((item, index) => {
    let technique;
    try { technique = analyzeTechniques(item.sfen, item.solution, options); } catch { technique = { tags: [], points: {}, score: 0 }; }
    return { item: { ...item, techniques: technique.tags, techniqueScore: technique.score }, index, score: technique.score };
  }).sort((a, b) => b.score - a.score || a.index - b.index).map(({ item }) => item);
}

// １手詰は玉の周囲の混雑と、詰みそうな王手にどう応じられるかで難しさを測る。
export const ONE_PLY_VERSION = 3;
export const ONE_PLY_HARD_SCORE = 4;
/**
 * 1手詰の種類ごとの比率の上限（出題中の自動作成の1手詰に占める割合）。上限のない種類（move）は制限しない。
 * 作品が少ないうちに作れなくならないよう、上限は少なくとも ONE_PLY_KIND_MIN 問とする。
 */
export const ONE_PLY_KIND_CAPS = { double: 0.1, "drop-N": 0.2, "drop-G": 0.15, "drop-S": 0.15, "drop-R": 0.15, "drop-B": 0.15, "drop-L": 0.15, "drop-P": 0.15, promote: 0.3 };
export const ONE_PLY_KIND_MIN = 10;
/** その種類の1手詰をもう1問増やすと上限を超えるか。counts: 種類 → 出題中の数、total: 出題中の自動作成の1手詰の数 */
export function onePlyKindFull(kind, counts, total) {
  const cap = ONE_PLY_KIND_CAPS[kind];
  if (cap === undefined) return false;
  return (counts.get?.(kind) ?? counts[kind] ?? 0) + 1 > Math.max(ONE_PLY_KIND_MIN, Math.floor(cap * (total + 1)));
}
const MAJOR_TYPES = new Set(["rook", "bishop", "dragon", "horse"]);
const sameAt = (a, b) => a.file === b.file && a.rank === b.rank;
/** 指した手が空き王手（動かした駒以外の攻方の駒が玉に利く）になるか */
function discoveredCheck(position, move) {
  if (isDrop(move)) return false;
  position.doMove(move, { ignoreValidation: true });
  const king = position.board.findKing(Color.WHITE);
  const found = Boolean(king) && position.listAttackers(king).some((at) => position.board.at(at)?.color === Color.BLACK && !sameAt(at, move.to));
  position.undoMove(move);
  return found;
}
/** 1手詰の種類（比率の上限に使う）: double（両王手）/ drop-<駒> / promote（成って詰ます）/ move */
export function onePlyKind(sfen, solution) {
  const move = String(solution?.[0] || "");
  if (move.includes("*")) return `drop-${move[0].toUpperCase()}`;
  const position = Position.newBySFEN(sfen), answer = position?.createMoveByUSI(move);
  if (!position || !answer) return "move";
  position.doMove(answer, { ignoreValidation: true });
  const king = position.board.findKing(Color.WHITE);
  const checkers = king ? position.listAttackers(king).filter((at) => position.board.at(at)?.color === Color.BLACK).length : 0;
  position.undoMove(answer);
  return checkers >= 2 ? "double" : answer.promote ? "promote" : "move";
}
/** 1手詰の採点の内訳。tags は紛れ・減点の理由 */
export function onePlyQuality(sfen, solution) {
  const empty = { score: 0, kind: "move", tags: [], checks: 0, plausible: 0, distinctReplies: 0, nearby: 0, pieces: 0, defenders: 0 };
  const position = Position.newBySFEN(sfen);
  const answer = position?.createMoveByUSI(solution?.[0]);
  if (!position || !answer || !position.isValidMove(answer)) return empty;
  const tags = [];
  const king = position.board.findKing(Color.WHITE);
  if (!king) return empty;
  let pieces = 0, defenders = 0, majors = 0, nearby = 0;
  for (let file = 1; file <= 9; file += 1) for (let rank = 1; rank <= 9; rank += 1) {
    const piece = position.board.at(new Square(file, rank));
    if (!piece || piece.type === "king") continue;
    pieces += 1;
    if (Math.max(Math.abs(file - king.file), Math.abs(rank - king.rank)) <= 2) nearby += 1;
    if (piece.color === Color.WHITE) defenders += 1; else if (MAJOR_TYPES.has(piece.type)) majors += 1;
  }
  const defenses = new Set();
  let alternateOrigin = false;
  const answerDiscovered = discoveredCheck(position, answer);
  let checks = 0, plausible = 0, wrongDiscovered = 0;
  for (const move of attackerChecks(position)) {
    checks += 1;
    if (move.usi === answer.usi) continue;
    if (discoveredCheck(position, move)) wrongDiscovered += 1;
    position.doMove(move, { ignoreValidation: true });
    const replies = defenderReplies(position);
    if (replies.length === 1) {
      plausible += 1;
      if (!isDrop(move) && !isDrop(answer) && move.pieceType === answer.pieceType
        && sameAt(move.to, answer.to) && !sameAt(move.from, answer.from)) alternateOrigin = true;
      const reply = replies[0];
      // 王手駒を取るだけの受けは、同じ駒で取る限り、打ち場所がずれても一つと数える。
      const capturesChecker = sameAt(reply.to, move.to) && reply.capturedPieceType;
      defenses.add(capturesChecker ? `capture:${reply.from.usi}` : reply.usi);
    }
    position.undoMove(move);
  }
  const kind = onePlyKind(sfen, solution);
  const distinctReplies = defenses.size;
  let score = Math.min(distinctReplies, 4);
  if (alternateOrigin) { tags.push("同種の駒の動かし分け"); score += 1; }
  if (distinctReplies >= 2) tags.push("紛れごとに受けが異なる");
  if (nearby >= 6) {
    tags.push("玉の周囲に駒が密集");
    score += nearby >= 9 ? 3 : 2;
  } else if (nearby <= 4) score -= 2;
  if (wrongDiscovered && !answerDiscovered) { tags.push("空き王手の紛れ"); score += 3; }
  if (isNonPromotion(position, answer)) { tags.push("不成で詰み"); score += 3; }
  if (pawnDropMateBanned(position) && !(isDrop(answer) && answer.pieceType === "pawn")) { tags.push("打歩詰めの回避"); score += 3; }
  if (isDrop(answer)) {
    const near = Math.max(Math.abs(answer.to.file - king.file), Math.abs(answer.to.rank - king.rank)) <= 1;
    if (!near && ["rook", "bishop", "lance"].includes(answer.pieceType)) { tags.push("離れた升に打つ"); score += 2; }
  } else {
    score += 1;
    if (position.board.at(answer.to)) score += 1;
  }
  if (kind === "double") {
    tags.push("両王手");
    if (nearby < 6 || distinctReplies < 2) score -= 3;
  }
  if (defenders <= 1) { tags.push("玉方の駒が少ない"); score -= 2; }
  // 大駒の多さ・王手の少なさは、駒の少ない作り物の盤面でだけ減点する（実戦の局面は大駒が多く王手も少なめでも自然）
  if (majors >= 2 && pieces <= 8) { tags.push("攻方の大駒が多い"); score -= 1; }
  if (pieces <= 5) { tags.push("盤上の駒が少ない"); score -= 1; }
  if (pieces <= 8 && checks <= 8) { tags.push("王手が少ない"); score -= 1; }
  return { score: Math.round(score * 100) / 100, kind, tags, checks, plausible, distinctReplies, nearby, pieces, defenders };
}
/** 1手詰の難しさ（onePlyQuality の点）。ONE_PLY_HARD_SCORE 以上を作品として残す */
export function onePlyDifficulty(sfen, solution) {
  return onePlyQuality(sfen, solution).score;
}

/**
 * 1手詰で、玉から遠い（筋・段の差が3を超える）のに詰みに関わらない駒の数。
 * 王手をかける駒・動かす駒は離れていてよい（飛・角・香の利きなど理由がある）。それ以外の駒を不用意に離さない。
 */
export function onePlyStrayPieces(sfen, solution) {
  const position = Position.newBySFEN(sfen);
  const answer = position?.createMoveByUSI(solution?.[0]);
  if (!position || !answer || !position.isValidMove(answer)) return 0;
  const king = position.board.findKing(Color.WHITE);
  if (!king) return 0;
  const involved = new Set();
  function recordInfluence() {
    for (let df = -1; df <= 1; df += 1) for (let dr = -1; dr <= 1; dr += 1) {
      const square = new Square(king.file + df, king.rank + dr);
      if (square.valid) for (const from of position.listAttackers(square)) involved.add(from.usi);
    }
  }
  recordInfluence();
  position.doMove(answer, { ignoreValidation: true });
  recordInfluence();
  involved.add(answer.to.usi);
  let stray = 0;
  for (let file = 1; file <= 9; file += 1) for (let rank = 1; rank <= 9; rank += 1) {
    const at = new Square(file, rank);
    const piece = position.board.at(at);
    if (!piece || (file === king.file && rank === king.rank) || (piece.type === "king" && piece.color === Color.BLACK)) continue; // 攻方玉は盤の隅に置くため数えない
    if (Math.max(Math.abs(file - king.file), Math.abs(rank - king.rank)) <= 3) continue;
    if (involved.has(at.usi)) continue;
    stray += 1;
  }
  return stray;
}

// 3手詰以上の採点（2026-11-24、MULTI_PLY_VERSION 1）。1手詰の改訂と同じ考え方で、紛れの「幅」を見る。
// 旧採点は王手を手の数で数えたため、同じ升に金を打つか銀を打つかの違いも別の紛れになり、
// 王手できる升が3か所しかない易しい作品（例: 5pkp1/6p1G/5P3/... の▲2二銀打・△同歩・▲2一金打）が10点になっていた。
// 長い手数は迷いどころが途中に出るので、本手順の攻方の各手番で数える。
//   紛れ: 正解と違う升への王手で、玉方の応手が1通りしかないもの（いかにも決まりそう）1つ +0.5（各手番2つ・合計3まで）、
//        空き王手の筋があるのに不正解（正解は空き王手でない）+2、王手できる升の数（初手）5か所以上 +1・8か所以上 +2
//   減点: 初手で王手できる升が4か所以下 -2（盤上の駒も5枚以下なら さらに -1）、両王手 -2、最終手が玉に接した金打ち -0.5
// 捨て駒は作品の97〜99%にあり差がつかないので、ここでは数えない。
export const MULTI_PLY_VERSION = 2;
export const MULTI_PLY_EASY_SCORE = 1;
/** 3手詰以上の種類ごとの比率の上限（出題中の同じ手数の自動作成の作品に占める割合）。少ないうちは MULTI_PLY_KIND_MIN 問まで作れる */
export const MULTI_PLY_KIND_CAPS = { double: 0.1, "finish-G": 0.25, "finish-S": 0.2, "finish-R": 0.2, "finish-B": 0.2, "finish-N": 0.2, "finish-L": 0.2, "finish-P": 0.2 };
export const MULTI_PLY_KIND_MIN = 10;
const checkSquares = (position) => {
  const squares = new Map();
  for (const move of attackerChecks(position)) {
    const at = `${move.to.file},${move.to.rank}`;
    squares.set(at, [...(squares.get(at) || []), move]);
  }
  return squares;
};

/**
 * 3手詰・長手数共通の「本物の罠（非単純紛れ）」と「同種駒二択」・全手隣接打ちの解析。
 * - nonTrivialTraps: 応手が1通りしかない不正解王手のうち、「打った/動かした駒を単に取り返す」以外の応手で逃れる異なる升の数
 * - twinPieceTrap: 初手で正解と同種駒を別升へ打つ／別駒を動かす王手が応手2通り以下の有力紛れになっているか
 * - allContactDrops: 攻方の全着手が玉隣接（距離1）の駒打ちのみか
 */
export function analyzeTrapQuality(sfen, solution) {
  const empty = { nonTrivialTraps: 0, twinPieceTrap: false, allContactDrops: false };
  const position = Position.newBySFEN(sfen);
  if (!position || !solution?.length || solution.length < 3) return empty;
  let allContactDrops = true;
  let nonTrivialTraps = 0;
  let twinPieceTrap = false;
  for (let i = 0; i < solution.length; i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (!move || !position.isValidMove(move)) return empty;
    if (i % 2 === 0) {
      const king = position.board.findKing(Color.WHITE);
      const isDropMove = !(move.from instanceof Square);
      if (!isDropMove || !king || Math.max(Math.abs(move.to.file - king.file), Math.abs(move.to.rank - king.rank)) > 1) {
        allContactDrops = false;
      }
      // 初手（および5手以上では3手目）で有力な非単純紛れを調べる
      if (i === 0 || (solution.length >= 5 && i === 2)) {
        const trappedSquares = new Set();
        for (const alt of attackerChecks(position)) {
          if (alt.usi === move.usi) continue;
          const altDrop = !(alt.from instanceof Square);
          position.doMove(alt, { ignoreValidation: true });
          const reps = defenderReplies(position);
          position.undoMove(alt);
          if (reps.length <= 2 && i === 0) {
            const sameKind = isDropMove ? (altDrop && alt.pieceType === move.pieceType) : (!altDrop && alt.pieceType === move.pieceType);
            if (sameKind) twinPieceTrap = true;
          }
          if (reps.length === 1) {
            const rep = reps[0];
            const simpleCapture = rep.from instanceof Square && rep.to.file === alt.to.file && rep.to.rank === alt.to.rank;
            if (!simpleCapture) trappedSquares.add(`${alt.to.file},${alt.to.rank}`);
          }
        }
        nonTrivialTraps += Math.min(trappedSquares.size, 2);
      }
    }
    position.doMove(move, { ignoreValidation: true });
  }
  return { nonTrivialTraps, twinPieceTrap, allContactDrops };
}
/** 作品の種類（比率の上限に使う）。両王手を含む作品は double と、最終手の打った駒 finish-<駒> の両方に数える */
export function multiPlyKinds(sfen, solution) {
  const kinds = [], last = String(solution?.at(-1) || "");
  if (last.includes("*")) kinds.push(`finish-${last[0].toUpperCase()}`);
  const position = Position.newBySFEN(sfen);
  if (!position) return kinds;
  for (let i = 0; i < (solution?.length || 0); i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (!move) break;
    position.doMove(move, { ignoreValidation: true });
    if (i % 2 === 0) {
      const king = position.board.findKing(Color.WHITE);
      if (king && position.listAttackers(king).filter((at) => position.board.at(at)?.color === Color.BLACK).length >= 2) { kinds.push("double"); break; }
    }
  }
  return kinds;
}
/** 3手詰以上の採点の内訳 */
export function multiPlyQuality(sfen, solution) {
  const empty = { score: 0, kinds: [], tags: [], firstSquares: 0, pieces: 0, decoys: 0 };
  const position = Position.newBySFEN(sfen);
  if (!position || !solution?.length) return empty;
  let pieces = 0;
  for (let file = 1; file <= 9; file += 1) for (let rank = 1; rank <= 9; rank += 1) {
    const piece = position.board.at(new Square(file, rank));
    if (piece && piece.type !== "king") pieces += 1;
  }
  const tags = [];
  let firstSquares = 0, decoys = 0, discoveredDecoy = false;
  for (let i = 0; i < solution.length; i += 1) {
    const move = position.createMoveByUSI(solution[i]);
    if (!move) return empty;
    if (i % 2 === 0) {
      const squares = checkSquares(position);
      if (i === 0) firstSquares = squares.size;
      const answerAt = `${move.to.file},${move.to.rank}`, answerDiscovered = discoveredCheck(position, move);
      let here = 0;
      for (const [at, moves] of squares) {
        if (at === answerAt) continue;
        let plausible = false;
        for (const other of moves) {
          if (!answerDiscovered && discoveredCheck(position, other)) discoveredDecoy = true;
          position.doMove(other, { ignoreValidation: true });
          if (defenderReplies(position).length === 1) plausible = true;
          position.undoMove(other);
        }
        if (plausible) here += 1;
      }
      decoys += Math.min(here, 2);
    }
    position.doMove(move, { ignoreValidation: true });
  }
  const kinds = multiPlyKinds(sfen, solution);
  const traps = analyzeTrapQuality(sfen, solution);
  let score = Math.min(decoys * 0.5, 3);
  if (traps.nonTrivialTraps >= 2) { tags.push("非単純紛れ"); score += 1.5; }
  else if (traps.nonTrivialTraps === 1) { tags.push("非単純紛れ"); score += 0.75; }
  if (traps.allContactDrops) { tags.push("隣接打ちのみ"); score -= 1.5; }
  if (discoveredDecoy) { tags.push("空き王手の紛れ"); score += 2; }
  if (firstSquares >= 8) score += 2; else if (firstSquares >= 5) score += 1;
  if (firstSquares <= 4) {
    tags.push("王手の升が少ない"); score -= 2;
    if (pieces <= 5) { tags.push("盤上の駒が少ない"); score -= 1; }
  }
  if (kinds.includes("double")) { tags.push("両王手"); score -= 2; }
  const last = String(solution.at(-1));
  if (last.startsWith("G*")) {
    const king = position.board.findKing(Color.WHITE), file = Number(last[2]), rank = "abcdefghi".indexOf(last[3]) + 1;
    if (king && Math.max(Math.abs(file - king.file), Math.abs(rank - king.rank)) <= 1) { tags.push("頭金などの金打ち"); score -= 0.5; }
  }
  return { score: Math.round(score * 100) / 100, kinds, tags, firstSquares, pieces, decoys, nonTrivialTraps: traps.nonTrivialTraps, twinPieceTrap: traps.twinPieceTrap, allContactDrops: traps.allContactDrops };
}
/** その種類の作品をもう1問増やすと上限を超えるか（どれか1つの種類でも超えれば true） */
export function multiPlyKindFull(kinds, counts, total) {
  return kinds.some((kind) => {
    const cap = MULTI_PLY_KIND_CAPS[kind];
    return cap !== undefined && (counts.get?.(kind) ?? counts[kind] ?? 0) + 1 > Math.max(MULTI_PLY_KIND_MIN, Math.floor(cap * (total + 1)));
  });
}
