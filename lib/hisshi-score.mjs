// 必死問題の採点（2026-11-27、docs/hisshi/scoring.md）。
// Web上の必死の解説（将棋世界「ミニ必死道場」の決まり形5分類、Wikipedia「必至」、寄せの手筋の解説）から、
// 判定できる狙いを点にした。成立の判定（lib/hisshi.mjs）は変えず、成立した問題の良し悪しだけを測る。
import { Color, Square } from "tsshogi";
import { applyUsiMove, listLegalMoves, parsePosition, solveTsume } from "./tsume-solver.mjs";

export const HISSHI_SCORE_VERSION = "1.0.0";
/** 量産分の採択に要る最低点（docs/hisshi/scoring.md の分布から決めた） */
export const HISSHI_MIN_SCORE = 2;
/**
 * 解く人の学びになる狙い（出題画面の「狙い」に出すもの。components/HisshiPractice.tsx の LESSON_TAGS と同じ）のうち、
 * 量産分のほぼ全部に付く「二つの詰めろ」を除いたもの。
 */
export const HISSHI_LESSON_TAGS = ["送りの手筋", "捨て駒", "不成", "遠くからの必死", "一間竜", "腹銀", "挟撃", "両王手"];
/** 学びになる狙いが「二つの詰めろ」だけの問題に上乗せする点（2点以上 → 4点以上。2026-11-28 ユーザー判断） */
export const HISSHI_PLAIN_EXTRA = 2;

/**
 * 量産分として採るか。最低点以上で、学びになる狙いがあるか、狙いが無くても最低点＋HISSHI_PLAIN_EXTRA 以上。
 * 2026-11-27 の一晩では、2点以上の1手必死198問のうち、狙いがあるのは74問（37％）だった（docs/reports/compose-overnight-2026-11-28.md）。
 */
export function hisshiAcceptable(score, minScore = HISSHI_MIN_SCORE) {
  if (!score || score.score < minScore) return false;
  return (score.tags || []).some((tag) => HISSHI_LESSON_TAGS.includes(tag)) || score.score >= minScore + HISSHI_PLAIN_EXTRA;
}

const ATTACKER = Color.BLACK, DEFENDER = Color.WHITE;
const distance = (a, b) => Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));
const isDropUsi = (usi) => usi.includes("*");
const flip = (sfen) => sfen.replace(" w ", " b ");

/** 玉方が指さなければ7手以内に詰む攻め方の王手の数（詰め筋の数） */
function mateThreats(position, maxPly = 7) {
  const attack = parsePosition(flip(position.sfen));
  let count = 0;
  for (const move of listLegalMoves(attack, true)) {
    const next = applyUsiMove(attack, move.usi);
    if (!next?.checked) continue;
    const solved = solveTsume(next, { attacker: ATTACKER, allowMissingAttackerKing: true, maxPly: maxPly - 1, timeoutMs: 300, nodeLimit: 30_000, stopAtFirstMate: true });
    if (solved.status === "mate") count += 1;
  }
  return count;
}

/** 手順のどこかで両王手になるか */
function hasDoubleCheck(position, pv) {
  let current = parsePosition(position.sfen);
  for (let i = 0; i < pv.length; i += 1) {
    current = applyUsiMove(current, pv[i]);
    if (!current) return false;
    if (i % 2 === 0) {
      const king = current.board.findKing(DEFENDER);
      if (king && current.listAttackers(king).filter((at) => current.board.at(at)?.color === ATTACKER).length >= 2) return true;
    }
  }
  return false;
}

/** 正解の駒が作る寄せの形（正解で動いた・打った駒が関わるものだけ） */
function shapes(after, to) {
  const king = after.board.findKing(DEFENDER), tags = [];
  const piece = king && after.board.at(to);
  if (!piece || piece.color !== ATTACKER) return tags;
  const at = (file, rank) => file >= 1 && file <= 9 && rank >= 1 && rank <= 9 ? after.board.at(new Square(file, rank)) : null;
  // 一間竜: 玉と縦か横に1升あけた竜（間の升は空き）
  if (piece.type === "dragon" && (to.file === king.file || to.rank === king.rank) && distance(to, king) === 2
    && !at((to.file + king.file) / 2, (to.rank + king.rank) / 2)) tags.push("一間竜");
  // 腹銀: 玉の真横の銀
  if (piece.type === "silver" && to.rank === king.rank && Math.abs(to.file - king.file) === 1) tags.push("腹銀");
  // 挟撃: 正解の駒と、玉をはさんだ反対側（2筋以内・上下1段以内）の攻め駒（歩以外）
  const side = Math.sign(to.file - king.file);
  if (side && Math.abs(to.file - king.file) <= 2 && Math.abs(to.rank - king.rank) <= 1) {
    for (let step = 1; step <= 2; step += 1) for (let dr = -1; dr <= 1; dr += 1) {
      const other = at(king.file - side * step, king.rank + dr);
      if (other?.color === ATTACKER && other.type !== "pawn" && !tags.includes("挟撃")) tags.push("挟撃");
    }
  }
  return tags;
}

/**
 * 1手必死の採点。proof は verifyHisshi の結果（accepted）。
 * @returns { score, points: {名前: 点}, tags: [狙いの名前], features }
 */
export function scoreHisshi(sfen, proof) {
  const points = {}, tags = [];
  const add = (name, value, tag = name) => { if (!value) return; points[name] = (points[name] || 0) + value; if (tag && !tags.includes(tag)) tags.push(tag); };
  const position = parsePosition(sfen), answer = proof.correct[0], move = position.createMoveByUSI(answer);
  const after = applyUsiMove(position, answer), result = proof.answers[answer] || {};
  const king = position.board.findKing(DEFENDER);
  const features = {};
  // 手の意外さ
  const captured = !isDropUsi(answer) && Boolean(position.board.at(move.to));
  const sacrifice = listLegalMoves(after).some((reply) => reply.to.file === move.to.file && reply.to.rank === move.to.rank);
  features.sacrifice = sacrifice; features.capture = captured;
  if (sacrifice) add("捨て駒の必死", 3, "捨て駒");
  else if (captured) add("駒を取るだけの手", -1, "駒取り");
  if (king && distance(move.to, king) >= 3) add("離れた所からの手", 1, "遠くからの必死");
  if (!isDropUsi(answer) && !move.promote) {
    const promoted = move.withPromote();
    if (promoted && position.isValidMove(promoted)) add("不成", 2);
  }
  // 決まり形（ミニ必死道場の5分類のうち判定できるもの）
  const threats = mateThreats(after);
  features.threats = threats;
  // 量産分のほぼ全部（94問中91問）に付き、良し悪しを分けないので点にしない（タグだけ残す）
  if (threats >= 2) tags.push("二つの詰めろ");
  if (hasDoubleCheck(parsePosition(flip(after.sfen)), result.threat || [])) add("両王手の詰め筋", 1, "両王手");
  for (const shape of shapes(after, move.to)) add(shape, 1);
  // 受けと紛れ
  const branches = result.branches || [];
  const kinds = new Set(branches.map(({ move: reply }) => isDropUsi(reply) ? "drop" : after.board.at(after.createMoveByUSI(reply)?.from)?.type === "king" ? "king" : "move"));
  features.defenseKinds = kinds.size; features.defenses = branches.length;
  if (kinds.size >= 3) add("受けが多彩", 1);
  const longest = Math.max(0, ...branches.map((branch) => branch.pv?.length || 0), result.threat?.length || 0);
  features.longest = longest;
  add("詰みの深さ", longest >= 7 ? 2 : longest >= 5 ? 1 : 0);
  const decoys = Object.values(proof.answers).filter((item) => item?.status === "incorrect" && item.reason === "defense").length;
  features.decoys = decoys;
  add("紛れ（詰めろだが受けのある手）", decoys >= 5 ? 2 : decoys >= 2 ? 1 : 0, "紛れ");
  // 簡素さ
  const pieces = Square.all.filter((square) => { const piece = position.board.at(square); return piece && piece.type !== "king"; }).length;
  features.pieces = pieces;
  // 駒の削減で量産分のほとんどが5枚以下になるので点にしない（タグだけ残す）
  if (pieces <= 5) tags.push("簡素な配置");
  const score = Object.values(points).reduce((sum, value) => sum + value, 0);
  return { version: HISSHI_SCORE_VERSION, score, points, tags, features };
}

/**
 * 3手必至（送りの手筋）の採点。初手の捨て駒の王手（送り）に3点と、△同玉の後の1手必死の点を足す。
 * @param child 送った後の1手必死の { sfen, proof } か { score }（無ければ送りの点だけ）
 */
export function scoreHisshiIntroduction(sfen, proof, child = null) {
  // child.score があれば（逆算の元として残した、採らなかった1手必死）採点し直さずに使う
  const inner = child?.score ? child.score : child?.proof ? scoreHisshi(child.sfen, child.proof) : { score: 0, points: {}, tags: [], features: {} };
  const points = { "送りの手筋": 3, ...Object.fromEntries(Object.entries(inner.points).map(([name, value]) => [`1手必死: ${name}`, value])) };
  return { version: HISSHI_SCORE_VERSION, score: 3 + inner.score, points, tags: ["送りの手筋", "3手必至", ...inner.tags], features: { ...inner.features, introduction: proof.correct[0] } };
}
