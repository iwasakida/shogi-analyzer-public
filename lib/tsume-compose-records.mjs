// 作品（自作・自動作成）を問題集へ保存する共通処理。局面・解答・手数・検証結果を1件の問題に持たせる。
import { buildPosition, canonicalKey, problemFromSfen, solutionLabels, toSfen } from "./tsume-compose.mjs";
import { attackerKingSpot } from "./tsume-compose-verify.mjs";
import { normalizePositionKey } from "./tsume-solver.mjs";
import { createHash } from "node:crypto";
import { Color } from "tsshogi";

export const APP_COMPOSED_PROVIDER = "app-composed";
const KING_SPOTS = [[9, 9], [1, 9], [9, 8], [1, 8], [8, 9], [2, 9]];

export function listComposedProblems(store, filters = {}) {
  const problems = [];
  for (let offset = 0; ; offset += 500) {
    const page = store.list({ source: "composed", includePending: true, limit: 500, offset, ...filters });
    problems.push(...page);
    if (page.length < 500) return problems;
  }
}

export function indexComposedPositions(problems) {
  const index = new Map();
  for (const problem of problems) {
    try {
      const key = canonicalKey(problemFromSfen(problem.sfen));
      if (!index.has(key)) index.set(key, problem);
    } catch { /* Skip malformed saved positions, as in the single-position lookup. */ }
  }
  return index;
}

/** 左右反転を含めて同じ作品が登録済みなら、その問題を返す */
export function findComposedDuplicate(store, sfen, positionIndex) {
  const id = `tp_${createHash("sha256").update(normalizePositionKey(sfen)).digest("hex").slice(0, 24)}`;
  const same = store.get(id);
  if (same) return same;
  const canonical = canonicalKey(problemFromSfen(sfen));
  if (positionIndex) return positionIndex.get(canonical) || null;
  return listComposedProblems(store).find((problem) => { try { return canonicalKey(problemFromSfen(problem.sfen)) === canonical; } catch { return false; } }) || null;
}

// 盤上の駒（升＋駒）と持駒の集合。左右反転も見るため flip で筋を反転できる。
function layoutTokens(sfen, flip) {
  const [board = "", , hand = "-"] = String(sfen).trim().split(/\s+/), tokens = new Set();
  board.split("/").forEach((row, rank) => {
    let file = 9;
    for (let i = 0; i < row.length; i++) {
      const c = row[i];
      if (/\d/.test(c)) { file -= Number(c); continue; }
      const piece = c === "+" ? `+${row[++i]}` : c;
      tokens.add(`${flip ? 10 - file : file}${rank + 1}${piece}`); file--;
    }
  });
  if (hand !== "-") for (const m of hand.matchAll(/(\d*)([A-Za-z])/g)) for (let k = 1; k <= Number(m[1] || 1); k++) tokens.add(`h${m[2]}${k}`);
  return tokens;
}
const jaccard = (a, b) => { let both = 0; for (const x of a) if (b.has(x)) both++; return both / (a.size + b.size - both); };
/** 盤と持駒の重なり（0〜1、左右反転を含む）。1に近いほど見た目が似ている */
export function layoutSimilarity(sfenA, sfenB) {
  const a = layoutTokens(sfenA, false);
  return Math.max(jaccard(a, layoutTokens(sfenB, false)), jaccard(a, layoutTokens(sfenB, true)));
}
// 盤上の駒だけの重なり（持駒を除く）。持駒は手順に使わない余り駒で変わりやすいため、類似判定の本体にしない。
const boardTokens = (sfen, flip) => new Set([...layoutTokens(sfen, flip)].filter((t) => !t.startsWith("h")));
export function boardSimilarity(sfenA, sfenB) {
  const a = boardTokens(sfenA, false);
  return Math.max(jaccard(a, boardTokens(sfenB, false)), jaccard(a, boardTokens(sfenB, true)));
}

// 玉（後手玉 k）を原点とした盤上駒の相対配置。攻方玉 K は盤の隅のダミーなので除く。
function relativeBoardTokens(sfen, flip) {
  const board = String(sfen || "").trim().split(/\s+/)[0] || "";
  const cells = [];
  let king = null;
  board.split("/").forEach((row, rank) => {
    let file = 9;
    for (let i = 0; i < row.length; i += 1) {
      const c = row[i];
      if (/\d/.test(c)) { file -= Number(c); continue; }
      const piece = c === "+" ? `+${row[++i]}` : c;
      if (piece === "k") king = [file, rank + 1];
      else if (piece !== "K") cells.push([file, rank + 1, piece]);
      file -= 1;
    }
  });
  if (!king) return null;
  const side = flip ? -1 : 1;
  return new Set(cells.map(([f, r, piece]) => `${side * (f - king[0])},${r - king[1]}:${piece}`));
}
/** 玉を原点とした盤上駒の相対配置の重なり（0〜1、左右反転・平行移動を含む） */
export function relativeBoardSimilarity(sfenA, sfenB) {
  const a = relativeBoardTokens(sfenA, false);
  if (!a || !a.size) return 0;
  let best = 0;
  for (const flip of [false, true]) {
    const b = relativeBoardTokens(sfenB, flip);
    if (b && b.size) best = Math.max(best, jaccard(a, b));
  }
  return best;
}

// 解答手順を「後手玉からの相対位置」に直した手の並び。flip は左右反転。
function relativeMoves(sfen, solution, flip) {
  let king = null;
  String(sfen).split(/\s+/)[0].split("/").forEach((row, rank) => {
    let file = 9;
    for (const c of row) { if (/\d/.test(c)) file -= Number(c); else { if (c === "k") king = [file, rank + 1]; if (c !== "+") file--; } }
  });
  if (!king) return null;
  const rank = (ch) => "abcdefghi".indexOf(ch) + 1, side = flip ? -1 : 1;
  return (solution || []).map((m) => {
    const text = String(m), promote = text.endsWith("+"), body = promote ? text.slice(0, -1) : text;
    const dx = side * (Number(body[body.length - 2]) - king[0]), dy = rank(body[body.length - 1]) - king[1];
    return body[1] === "*" ? `${body[0]}*${dx},${dy}` : `${side * (Number(body[0]) - king[0])},${rank(body[1]) - king[1]}>${dx},${dy}${promote ? "+" : ""}`;
  });
}
/** 手数が同じで、各手（玉からの相対位置）がどれだけ一致するか（0〜1、左右反転を含む）。手数が違えば 0 */
export function solutionSimilarity(sfenA, solutionA, sfenB, solutionB) {
  const a = relativeMoves(sfenA, solutionA, false);
  if (!a?.length || a.length !== (solutionB || []).length) return 0;
  let best = 0;
  for (const flip of [false, true]) {
    const b = relativeMoves(sfenB, solutionB, flip);
    if (b) best = Math.max(best, a.filter((m, i) => m === b[i]).length / a.length);
  }
  return best;
}

export const SIMILAR_LAYOUT = 0.75;
export const SIMILAR_BOARD = 0.7;
export const SIMILAR_RELATIVE_BOARD = 0.85;
export const SIMILAR_SOLUTION = 0.8;
/** 2つの作品が似すぎているか。盤上の駒と解答手順がともによく似ているもの（平行移動クローンを含む） */
export function composedTooSimilar(a, b) {
  const solSim = solutionSimilarity(a.sfen, a.solution, b.sfen, b.solution);
  if (solSim < SIMILAR_SOLUTION) return false;
  if (boardSimilarity(a.sfen, b.sfen) >= SIMILAR_BOARD) return true;
  // 筋や段を平行移動しただけのクローン（相対配置がほぼ同一で相対手順が完全一致）も排除する
  return solSim >= 1 && relativeBoardSimilarity(a.sfen, b.sfen) >= SIMILAR_RELATIVE_BOARD;
}
/** 玉基準の相対配置と相対手順の正規化キー（左右反転・平行移動の重複検出用） */
export function relativeSignature(sfen, solution) {
  const keys = [];
  for (const flip of [false, true]) {
    const board = relativeBoardTokens(sfen, flip);
    const moves = relativeMoves(sfen, solution, flip);
    if (!board || !moves?.length) return null;
    keys.push(`${[...board].sort().join("|")}//${moves.join(" ")}`);
  }
  return keys[0] < keys[1] ? keys[0] : keys[1];
}
export const mirrorMove = (move) => String(move).replace(/\d(?=[a-i])/g, (file) => String(10 - Number(file)));
/**
 * 初手と2手目だけが違い、3手目以降の手順が同じ作品（左右反転を含む）。逆算は同じ元の作品の前に2手を足すので、
 * 捨てる駒や王手の位置だけを変えた兄弟作が並びやすい。5手以上で、同じ手数どうしを比べる。
 */
export function sameContinuation(solutionA, solutionB) {
  if (!solutionA?.length || solutionA.length < 5 || solutionA.length !== solutionB?.length) return false;
  const tail = solutionA.slice(2).join(" "), other = solutionB.slice(2);
  return tail === other.join(" ") || tail === other.map(mirrorMove).join(" ");
}
/** 盤＋解答手順で、作品の一覧（{ sfen, solution } の配列）のどれかに似すぎているか（findComposedSimilar の solution ありと同じ判定） */
export function similarToAny(item, problems) {
  return problems.some((problem) => composedTooSimilar(item, problem) || sameContinuation(item.solution, problem.solution));
}
/** 出題中の作品に、似すぎたものがあれば、その問題を返す。solution を渡すと盤＋解答手順（3手目以降が同じ兄弟作を含む）で、なければ見た目（持駒込み）で判定する */
export function findComposedSimilar(store, sfen, threshold = SIMILAR_LAYOUT, problems = listComposedProblems(store), solution = null) {
  return problems.find((problem) => problem.verifiedStatus === "verified"
    && (solution ? composedTooSimilar({ sfen, solution }, problem) || sameContinuation(solution, problem.solution) : layoutSimilarity(sfen, problem.sfen) >= threshold)) || null;
}

/** 自作局面の正規化: 先手番にし、攻方玉がなければ盤の隅に置く。不正なら null */
export function normalizeComposedSfen(input) {
  const parts = String(input || "").trim().split(/\s+/);
  if (parts.length < 3 || parts[0].length > 120) return null;
  let problem;
  try { problem = problemFromSfen(`${parts[0]} b ${parts[2]} 1`); } catch { return null; }
  if (!buildPosition(problem)) return null;
  const existing = attackerKingSpot(parts[0]);
  const spots = existing ? [existing] : KING_SPOTS.filter(([file, rank]) => !problem.board.has(`${file},${rank}`));
  for (const attackerKing of spots) {
    const position = buildPosition(problem, { attackerKing });
    if (position && !position.board.isChecked(Color.BLACK)) return { sfen: toSfen(problem, { attackerKing }), attackerKing };
  }
  return null;
}

/**
 * 作品を保存する。hold を渡すと出題せずに保存する（確認待ち・不合格）。
 * origin: job（作成画面）/ manual（自作）/ idle（未操作時の自動作成）
 */
export function saveComposedProblem(store, { sfen, solution, ply, attackerKing, score = null, tags = [], origin, sourceId, verification, approvals = {}, hold = null }) {
  const labels = (() => { try { return solution.length ? solutionLabels(sfen, solution) : []; } catch { return []; } })();
  const quality = verification?.internal?.quality;
  const qualityDetails = quality?.firstMoveEvidence
    ? { firstMoveEvidence: quality.firstMoveEvidence, points: quality.points, scoreVersion: quality.scoreVersion } : {};
  return store.transaction(() => {
    const saved = store.upsertProblem({ sfen, matePly: ply, attacker: "black", sourceType: "composed", sourceId, sourceName: "自動作成（作品）", providerId: APP_COMPOSED_PROVIDER,
      engineName: verification?.engine?.name || "tsshogi-compose", engineVersion: verification?.engine?.version || "",
      conditions: { composed: true, hideAttackerKing: true, attackerKing: attackerKing || attackerKingSpot(sfen), score, tags, labels, ...qualityDetails,
        compose: { origin, createdAt: new Date().toISOString(), approvals } },
      solution, verifiedStatus: "verified" });
    store.recordComposeVerification(saved.id, { ...verification, source: origin });
    if (hold) store.excludeComposeProblem(saved.id, hold);
    return store.get(saved.id);
  });
}
