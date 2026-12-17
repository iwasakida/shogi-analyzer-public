// 既存作品の見直し（2026-11-21、ユーザー方針）。新しい条件（最低限の効き駒）と新しい採点（盤面の形・手順の妙・紛れ）を、
// 新ルール導入前に保存した作品に当てる。
//
// 1. 置き換えられる場合: 同じ詰み筋のまま弱い駒にでき、採点の内訳（全項目）が置き換え前とまったく同じ。
//    弱い駒に替えたことで別の駒が要らなくなる（不要駒が出る）置き換えは、別の作品になるのでしない。
//    - 置き換えた局面と同じ作品（左右反転を含む）が既にあれば不採択（元の作品を出題から外す）。
//    - 置き換えた局面を検証し、合格なら新しい作品として保存し、挑戦記録を引き継いで元の作品を外す。不合格なら不採択。
//      元の局面は、同じ採点で弱い駒にできる駒があるため検証の格下げ条件を満たさない（どちらも基準を満たさない）。
// 2. 置き換えられない場合（弱い駒にできない、または採点が変わる）: 元の局面を新しい採点で採点し、検証する。
//    合格なら点数を付け直して残す。不合格なら不採択。
// 検証が時間切れ・解析ソフト停止などで確かめられないときは、作品をそのままにして後でやり直す。
import { analyzeThreePly, buildPosition, pointsKey, problemFromSfen, scoreProblem, simplifyPieces, toSfen } from "./tsume-compose.mjs";
import { analyzeLong, scoreLong } from "./tsume-compose-long.mjs";
import { analyzeTechniques, MULTI_PLY_EASY_SCORE, multiPlyQuality, ONE_PLY_HARD_SCORE, onePlyQuality, onePlyStrayPieces } from "./tsume-compose-techniques.mjs";
import { attackerKingSpot } from "./tsume-compose-verify.mjs";

export const REVIEW_VERSION = "2026-11-21";
/** 見直しの対象: 新ルール（格下げ・新採点）を反映した版より前に保存した作品 */
export const REVIEW_BEFORE = "2026-11-20T13:30:00.000Z";

export { pointsKey };

/**
 * 置き換えの判定と新しい採点（同期・重い。ワーカーで呼ぶ）。
 * 返り値: { ok, replaced, sfen, solution, score, points, tags, pieces } / { ok: false, reason, incomplete }
 */
export function planReview({ sfen, ply, nodeLimit = 300_000 }) {
  const king = attackerKingSpot(sfen), problem = problemFromSfen(sfen), position = buildPosition(problem);
  if (!position) return { ok: false, reason: "illegal" };
  const analyze = ply === 3 ? (next) => analyzeThreePly(next, { details: false }) : (next) => analyzeLong(next, ply, { nodeLimit });
  const base = analyze(position);
  if (!base.ok) return { ok: false, reason: base.reason, incomplete: ["node-limit", "timeout"].includes(base.reason) };
  const quality = (next, result) => ply === 3 ? scoreProblem(next, analyzeThreePly(buildPosition(next))) : scoreLong(next, result);
  const simplified = simplifyPieces(problem, analyze, base, { same: (next, result) => pointsKey(quality(next, result).points), minimal: true });
  const replaced = simplified.changed, finalProblem = replaced ? simplified.problem : problem, finalResult = replaced ? simplified.result : base;
  const scored = quality(finalProblem, finalResult);
  return { ok: true, replaced, sfen: replaced ? toSfen(finalProblem, king ? { attackerKing: king } : {}) : sfen, solution: finalResult.pv,
    score: scored.score, points: scored.points, tags: scored.tags, pieces: scored.pieces };
}

// 良問の採点による見直し（2026-11-28、ユーザー方針「質の低い問題を落とすことが重要」「時間の5割を新しい採点基準での採点に」）。
// 出題中のすべての作品を、新しい採点（lib/tsume-compose-prize.mjs の良問の特徴を加えた採点）にかけ直し、
// 今の作品選びの条件を満たさない作品と、手数ごとの最低点に届かない作品を出題から外す（消さない）。
export const QUALITY_REVIEW_VERSION = "2026-12-13.1";
export const qualityReviewVersionFor = (ply) => ply >= 3 ? QUALITY_REVIEW_VERSION : "2026-12-01.2";
/**
 * 手数ごとの最低点（2026-12-13 新採点）。選手権（3〜13手 276作）のほぼ全問が通過し、
 * 現行自動作成の下位約4割（初手駒取り・隣接打ちのみ・大駒突撃連打等）を落とす基準。
 * 新しく作る作品にも同じ最低点を使う。1手詰は採点が別（onePlyDifficulty）なので、作品選びの条件だけを見る。
 */
export const QUALITY_FLOORS = { 3: 10, 5: 10, 7: 9, 9: 9, 11: 11, 13: 12 };
export const qualityFloor = (ply) => QUALITY_FLOORS[ply] ?? -Infinity;

/**
 * 1作品の採点のやり直しと、残すかの判定（同期・重い。ワーカーで呼ぶ）。局面と手順は変えないので、検証はやり直さない。
 * 返り値: { ok: true, drop: 理由 | null, score, points, tags } / { ok: false, reason, incomplete }
 */
export function planRescore({ sfen, solution, ply, nodeLimit = 300_000 }) {
  if (ply === 1) {
    const { score, tags } = onePlyQuality(sfen, solution);
    const drop = score < ONE_PLY_HARD_SCORE ? "one-ply-easy" : onePlyStrayPieces(sfen, solution) ? "one-ply-stray" : null;
    return { ok: true, score, points: { 難しさ: score }, tags, drop };
  }
  const problem = problemFromSfen(sfen), position = buildPosition(problem);
  if (!position) return { ok: false, reason: "illegal" };
  const result = ply === 3 ? analyzeThreePly(position, { details: false }) : analyzeLong(position, ply, { nodeLimit });
  if (!result.ok) return { ok: false, reason: result.reason, incomplete: ["node-limit", "timeout"].includes(result.reason) };
  const scored = ply === 3 ? scoreProblem(problem, analyzeThreePly(buildPosition(problem))) : scoreLong(problem, result, sfen);
  const base = { ok: true, score: scored.score, points: scored.points, tags: scored.tags,
    ...(scored.firstMoveEvidence ? { firstMoveEvidence: scored.firstMoveEvidence, scoreVersion: scored.scoreVersion } : {}) };
  if (analyzeTechniques(sfen, solution).score <= 0) return { ...base, drop: "no-technique" };
  if (multiPlyQuality(sfen, solution).score < MULTI_PLY_EASY_SCORE) return { ...base, drop: "multi-ply-easy" };
  if (scored.score < qualityFloor(ply)) return { ...base, drop: "low-score" };
  return { ...base, drop: null };
}
