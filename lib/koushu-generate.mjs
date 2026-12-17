// 好手問題の作成手順（2026-11-28）。エンジン（UsiEngine と同じ go/clear を持つもの）を受け取り、1局面を調べる。
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { Position } from "tsshogi";
import {
  KOUSHU_RULES, KOUSHU_SELECTION_MS, KOUSHU_VERSION, checkPosition, classifyMove, createsMateThreat, difficultyOf, discoveryDepth, isDefensivePawn,
  distractorCandidates, judgeCandidate, koushuScoreReason, phaseOf, screenPosition, themeTags,
} from "./koushu.mjs";
import { assessKoushuLesson } from "./koushu-lesson.mjs";
import { normalizePositionKey } from "./tsume-solver.mjs";

export const KOUSHU_BUDGET = Object.freeze({
  screenMs: 2_000,
  discoveryMs: 8_000,
  mainMs: KOUSHU_SELECTION_MS,
  distractorMs: 10_000,
  pvLength: 9,
});
const PREVIOUS_KOUSHU_VERSION = 3;

export const koushuId = (sfen) => `koushu-${createHash("sha256").update(normalizePositionKey(sfen)).digest("hex").slice(0, 12)}`;

const trimLine = (line, length) => ({ score: line.score.value, pv: line.pv.slice(0, length) });

/**
 * 1局面を調べる。採択なら problem、不採択なら reason を返す。
 * source: { type, id, blackName, whiteName, event, date, playedMove, previousMove }
 */
export async function examinePosition(engine, { sfen, ply, source = {} }, { rules = KOUSHU_RULES, budget = KOUSHU_BUDGET } = {}) {
  const early = checkPosition({ sfen, ply }, rules);
  if (early) return { reason: early, stage: "position" };
  // 1) 一次選別：短時間の MultiPV 2 で、最善手が静かな手で次善手と差があるか
  const screen = await engine.go({ sfen, multiPv: 2, movetime: budget.screenMs });
  const screened = screenPosition({ sfen, ply, lines: screen.lines }, rules);
  if (!screened.ok) return { reason: screened.reason, stage: "screen" };
  // 2) 置換表を消して読み直し、どの深さで最善手に気づくか（浅い読みでは別の手を選ぶか）を調べる
  await engine.clear();
  const discovery = await engine.go({ sfen, multiPv: 1, movetime: budget.discoveryMs });
  // 3) 本解析：MultiPV 3 で最善手・次善手の差を確かめる
  const mainMultiPv = 3;
  await engine.clear();
  const main = await engine.go({ sfen, multiPv: mainMultiPv, movetime: budget.mainMs });
  if (new Set(main.lines.map(line => line.pv?.[0]).filter(Boolean)).size < mainMultiPv) return { reason: "lines", stage: "main" };
  const finalMove = main.lines[0]?.pv?.[0];
  if (main.bestmove && main.bestmove !== finalMove) return { reason: "unstable-best", stage: "main" };
  const depth = discoveryDepth(discovery.bestByDepth, finalMove);
  const judged = judgeCandidate({ sfen, lines: main.lines, discoveryDepth: depth ?? 0 }, rules);
  if (!judged.ok) return { reason: judged.reason, stage: "main", discoveryDepth: depth };
  // 浅い読みが選んだ手（深さ順）。三択の「うっかり手」に使う
  const shallowMoves = [];
  for (const d of Object.keys(discovery.bestByDepth).map(Number).sort((a, b) => a - b)) {
    const move = discovery.bestByDepth[d];
    if (d < depth && move !== finalMove && !shallowMoves.includes(move)) shallowMoves.push(move);
  }
  // 置換表を消して深さ3で読み、浅い読みの上位5手を得る（第一感の誤答の候補と、難しさに使う）
  await engine.clear();
  const shallow = await engine.go({ sfen, multiPv: 5, depth: 3 });
  const shallowTop = shallow.lines.map((line) => line.pv[0]);
  const shallowMiss = !shallowTop.slice(0, 3).includes(judged.bestMove);
  // 4) 三択の誤答：指したくなる手を searchmoves で評価し、正解より十分悪い手だけを使う
  const evaluated = {};
  for (const line of main.lines.slice(1)) evaluated[line.pv[0]] = { ...trimLine(line, budget.pvLength), role: "second" };
  const pool = distractorCandidates({ sfen, bestMove: judged.bestMove, shallowMoves, shallowTop, playedMove: source.playedMove, lines: main.lines });
  const choices = [];
  for (let round = 0; round < 3 && choices.length < 2 && pool.length; round += 1) {
    const batch = pool.splice(0, 2 - choices.length);
    const missing = batch.filter((item) => !evaluated[item.move]);
    if (missing.length) {
      const result = await engine.go({ sfen, multiPv: missing.length, movetime: budget.distractorMs, searchmoves: missing.map((item) => item.move) });
      for (const line of result.lines) {
        if (line.score.type !== "cp" || line.score.bound) continue;
        const role = missing.find((item) => item.move === line.pv[0])?.role;
        if (role) evaluated[line.pv[0]] = { ...trimLine(line, budget.pvLength), role };
      }
    }
    for (const item of batch) {
      const known = evaluated[item.move];
      if (known && known.score < rules.maxAlternativeExclusive && judged.best - known.score >= rules.minDistractorLoss) { known.role = item.role; choices.push(item.move); }
    }
  }
  if (choices.length < 2) return { reason: "distractors", stage: "distractors" };
  const scoreReason = koushuScoreReason(judged.best, Object.values(evaluated).map(line => line.score), rules);
  if (scoreReason) return { reason: scoreReason, stage: "distractors" };
  const mateThreat = createsMateThreat(sfen, judged.bestMove);
  const position = Position.newBySFEN(sfen);
  const problem = {
    id: koushuId(sfen),
    version: KOUSHU_VERSION,
    sfen,
    side: position.color,
    ply,
    previousMove: source.previousMove || "",
    bestMove: judged.bestMove,
    bestScore: judged.best,
    secondScore: judged.second,
    gap: judged.gap,
    pv: main.lines[0].pv.slice(0, budget.pvLength),
    discoveryDepth: depth,
    shallowMoves: shallowMoves.slice(0, 3),
    shallowTop,
    shallowMiss,
    firstImpression: judged.impression,
    difficulty: difficultyOf({ discoveryDepth: depth, gap: judged.gap, shallowMiss }),
    phase: phaseOf(sfen, ply),
    tags: themeTags(sfen, judged.bestMove, { mateThreat, best: judged.best }),
    move: classifyMove(sfen, judged.bestMove),
    choices,
    evaluated,
    source: { ...source, playedBest: source.playedMove === judged.bestMove },
    analysis: { checkedSingleAnswer: budget.mainMs >= KOUSHU_SELECTION_MS, engine: engine.name || "", budget, rules: { ...rules } },
    createdAt: new Date().toISOString(),
  };
  const { lesson, reason } = assessKoushuLesson(problem, { mateThreat, rules });
  if (!lesson) return { reason, stage: "lesson", discoveryDepth: depth };
  return { problem: { ...problem, lesson } };
}

export async function readKoushuProblems(file) {
  try {
    const data = JSON.parse(await readFile(file, "utf8"));
    return Array.isArray(data?.problems) ? data.problems : [];
  } catch (error) { if (error.code === "ENOENT") return []; throw error; }
}

let writing = Promise.resolve();
/** 問題を追加保存する。同じ局面は、保存済みのほうが古い版のときだけ置き換える（調べ直しで今の条件に通ったとき）。保存できたら true。 */
export function saveKoushuProblem(file, problem) {
  const operation = writing.catch(() => {}).then(async () => {
    const problems = await readKoushuProblems(file);
    const index = problems.findIndex((row) => row.id === problem.id);
    if (index >= 0 && !(Number(problems[index].version) < Number(problem.version))) return false;
    if (index >= 0) problems[index] = problem; else problems.push(problem);
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: KOUSHU_VERSION, problems }));
    await rename(temporary, file);
    return true;
  });
  writing = operation;
  return operation;
}

/** 問題の一覧をまとめて書き直す（版を上げる再検査で使う）。 */
export function writeKoushuProblems(file, problems) {
  const operation = writing.catch(() => {}).then(async () => {
    await mkdir(dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: KOUSHU_VERSION, problems }));
    await rename(temporary, file);
  });
  writing = operation;
  return operation;
}

const hasChoices = (problem) => Array.isArray(problem?.choices)
  && new Set(problem.choices.filter((move) => typeof move === "string" && move && move !== problem.bestMove)).size >= 2;

export function recheckKoushuProblem(problem) {
  if (problem?.version !== PREVIOUS_KOUSHU_VERSION || !hasChoices(problem)) return { problem, upgraded: false, reason: "previous-version" };
  const { lesson, reason } = assessKoushuLesson(problem);
  if (!lesson) return { problem, upgraded: false, reason };
  if (isDefensivePawn(problem.sfen, problem.bestMove)) return { problem, upgraded: false, reason: "defensive-pawn" };
  return { upgraded: true, problem: { ...problem, version: KOUSHU_VERSION, lesson } };
}

export async function reviewSavedKoushuProblems(file) {
  const problems = await readKoushuProblems(file);
  let upgraded = 0, excluded = 0;
  const reviewed = problems.map((problem) => {
    if (problem?.version !== PREVIOUS_KOUSHU_VERSION) return problem;
    const result = recheckKoushuProblem(problem);
    if (result.upgraded) upgraded += 1; else excluded += 1;
    return result.problem;
  });
  if (upgraded) await writeKoushuProblems(file, reviewed);
  return { upgraded, excluded, total: problems.length };
}

/** 出題に使える問題だけを返す（版が古いもの・壊れたものを除く）。 */
export function playableKoushu(problems) {
  return (Array.isArray(problems) ? problems : []).flatMap((row) => {
    const problem = row?.version === PREVIOUS_KOUSHU_VERSION ? recheckKoushuProblem(row).problem : row;
    return problem?.version === KOUSHU_VERSION && problem.id && hasChoices(problem)
      && problem.choices.includes(problem.lesson?.alternative) && typeof problem.sfen === "string" && Position.newBySFEN(problem.sfen)
      && problem.bestMove && !isDefensivePawn(problem.sfen, problem.bestMove) ? [problem] : [];
  });
}
