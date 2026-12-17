// 次の一手のヒント（2026-11-28 ユーザー依頼）。PC対戦のヒントと同じく、盤上に3本の矢印で候補手を示す。
// 3手のうち1手は必ず正解にし、残り2手は紛らわしい不正解の手を選ぶ。並びは問題ごとに固定した順不同にする。
import { Position } from "tsshogi";
import { listLegalMoves } from "./tsume-client";

export function seededShuffle<T>(items: T[], seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) { hash = (hash * 1103515245 + 12345) >>> 0; const j = hash % (i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

/**
 * 正解1手と紛らわしい手2手を、順不同の3手にして返す。
 * distractors は優先する順に渡す。合法でない手は除き、足りないときは残りの合法手から補う。
 */
export function hintMovesWithAnswer(sfen: string, correct: string, distractors: string[], seed: string) {
  const position = Position.newBySFEN(sfen);
  if (!position) return [];
  const legal = listLegalMoves(position).map((move) => move.usi);
  const legalSet = new Set(legal);
  if (!legalSet.has(correct)) return [];
  const picked = [correct];
  for (const move of [...distractors, ...seededShuffle(legal, `${seed}:fill`)]) {
    if (picked.length >= 3) break;
    if (legalSet.has(move) && !picked.includes(move)) picked.push(move);
  }
  return seededShuffle(picked, seed);
}

type HintScore = { type: "cp" | "mate"; value: number };
type HintCandidate = { move: string; score?: HintScore };
const scoreValue = (score: HintScore) => score.type === "mate" ? (score.value > 0 ? 30000 - score.value : -30000 - score.value) : score.value;

/**
 * 棋譜からの問題のヒント。正解は出題時の解析の最善手（解析がなければ問題作成時の最善手）。
 * 紛らわしい手は、実戦で指した手、最善手より100点を超えて悪い候補手、その他の候補手の順に選ぶ。
 * 判定（lib/next-move.mjs の judgeAnswer）は最善手との差が100点以内なら正解・別解とする。
 */
export function nextMoveHintMoves({ sfen, candidates, bestMove, playedMove, seed }: { sfen: string; candidates: HintCandidate[]; bestMove: string; playedMove?: string; seed: string }) {
  const best = candidates[0]?.move || bestMove;
  const bestScore = candidates[0]?.score;
  const loss = (candidate: HintCandidate) => bestScore && candidate.score ? scoreValue(bestScore) - scoreValue(candidate.score) : 0;
  const others = candidates.slice(1).filter((candidate) => candidate.move && candidate.move !== best);
  const distractors = [
    ...(playedMove && playedMove !== best ? [playedMove] : []),
    ...others.filter((candidate) => loss(candidate) > 100).map((candidate) => candidate.move),
    ...others.map((candidate) => candidate.move),
  ];
  return hintMovesWithAnswer(sfen, best, distractors, seed);
}
