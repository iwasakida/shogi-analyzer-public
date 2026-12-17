import { invertEngineScore } from "./score-display.mjs";
export const NEXT_MOVE_RULE_VERSION = 6;
export const hasRequiredMateProof = (problem) => !["mate-missed", "mated"].includes(problem.extractionCondition)
  || (problem.extractionVersion === NEXT_MOVE_RULE_VERSION && problem.immediateMateVerified === true);

export const lossForSide = (side, best, played) => {
  if (!Number.isFinite(best) || !Number.isFinite(played)) return null;
  return side === "white" ? played - best : best - played;
};

export const buildProblem = (input) => {
  if (!input || !input.id || !input.sfen || !input.bestMove || !input.playedMove) return null;
  if (input.analysisStatus && input.analysisStatus !== "complete") return null;
  if (input.legalMoveCount !== undefined && input.legalMoveCount <= 1) return null;
  const best = normalizeScore(input.bestScore, input.side), played = normalizeScore(input.playedScore, input.side), extractionReasons = classifyKifuBlunders(best, played), extractionCondition = extractionReasons[0];
  if (!extractionCondition) return null;
  const loss = best?.type === "cp" && played?.type === "cp" ? best.value - played.value : undefined;
  return { id: input.id, sourceType: input.sourceType, sourceId: input.sourceId, sfen: input.sfen, afterSfen: input.afterSfen, side: input.side, ply: input.ply, playedMove: input.playedMove, bestMove: input.bestMove, bestScore: best?.type === "cp" ? best.value : undefined, playedScore: played?.type === "cp" ? played.value : undefined, loss, extractionCondition, extractionReasons, createdAt: input.createdAt || new Date().toISOString(), analysis: input.analysis || {} };
};

export const judgeAnswer = ({ answer, bestMove, bestScore, answerScore, side }) => {
  if (!answer) return { status: "unanswered" };
  const best = normalizeScore(bestScore, side), played = normalizeScore(answerScore, side);
  if (!best || !played) return { status: "pending", reason: "比較に必要な解析結果を取得できませんでした。" };
  // Compare the worst case allowed by each bound, without treating a bound as an exact score.
  if (best.type === "cp" && played.type === "cp" && (!best.bound || best.bound === "lowerbound") && (!played.bound || played.bound === "upperbound") && best.value - played.value > 100) {
    const loss = best.value - played.value;
    return { status: "incorrect", loss, reason: best.bound || played.bound ? `最善手との差が少なくとも${loss}点あり、許容範囲を超えています。` : "最善手より形勢を損ねる手です。" };
  }
  if (best.type === "cp" && played.type === "cp" && (!best.bound || best.bound === "upperbound") && (!played.bound || played.bound === "lowerbound") && best.value - played.value <= 100 && (best.bound || played.bound)) {
    const loss = Math.max(0, best.value - played.value);
    return { status: answer === bestMove ? "correct" : "alternative", loss, reason: `最善手との差は大きくても${loss}点で、100点以内です。` };
  }
  if (bestScore?.bound || answerScore?.bound) return { status: "pending", reason: "評価値が上下限のみで確定していないため、判定を保留しました。" };
  if (best.type === "mate" && best.value > 0 && !(played.type === "mate" && played.value > 0)) return { status: "incorrect", reason: "詰ませる手がある局面で、詰みを逃しています。" };
  if (played.type === "mate" && played.value <= 0 && !(best.type === "mate" && best.value <= 0 && answer === bestMove)) return { status: "incorrect", reason: "詰まされる手です。" };
  if (answer === bestMove) return { status: "correct", reason: "現在の解析の最善手です。" };
  if (played.type === "mate" && played.value > 0) return { status: "alternative", reason: "この手でも詰ませられます。" };
  if (best.type === "mate") return { status: "alternative", reason: "詰まされる筋を回避しています。" };
  const loss = Math.max(0, best.value - played.value);
  const accepted = loss <= 100;
  return { status: accepted ? "alternative" : "incorrect", loss, reason: accepted ? "最善手との差が100点以内です。" : "最善手より形勢を損ねる手です。" };
};

export const problemKey = (problem) => `${problem.sourceType || ""}:${problem.sourceId || ""}:${problem.ply ?? ""}:${problem.sfen || ""}`;

const shuffleProblemIds = (ids, random = Math.random, previousId = "") => {
  const order = ids.slice();
  for (let index = order.length - 1; index > 0; index -= 1) {
    const value = Number(random());
    const target = Math.min(index, Math.max(0, Math.floor((Number.isFinite(value) ? value : 0) * (index + 1))));
    [order[index], order[target]] = [order[target], order[index]];
  }
  if (order.length > 1 && previousId && order[0] === previousId) [order[0], order[1]] = [order[1], order[0]];
  return order;
};

export const drawNextProblem = (problems, state = {}, random = Math.random) => {
  const candidates = Array.isArray(problems) ? problems.filter((problem) => problem?.id && problem?.sfen) : [];
  const ids = candidates.map((problem) => problem.id);
  if (!ids.length) return { problem: null, state: { key: "", order: [], cursor: 0, lastId: state.lastId || "" } };
  const key = ids.map((id) => `${id}:${candidates.find((problem) => problem.id === id)?.sfen || ""}`).join("\u001f");
  const sameDeck = state.key === key && Array.isArray(state.order) && state.order.length === ids.length && ids.every((id) => state.order.includes(id));
  const order = sameDeck && state.cursor < state.order.length ? state.order : shuffleProblemIds(ids, random, state.lastId);
  const cursor = sameDeck && state.cursor < state.order.length ? state.cursor : 0;
  const id = order[cursor];
  return { problem: candidates.find((problem) => problem.id === id) || null, state: { key, order, cursor: cursor + 1, lastId: id } };
};

export const buildResearchProblemTargets = (project, options = {}) => {
  if (!project?.nodes) return [];
  const kinds = new Set(Array.isArray(options.kinds) && options.kinds.length ? options.kinds : ["procedure", "branch-response"]);
  const side = options.side === "black" || options.side === "white" ? options.side : "both";
  const rows = [];
  const seen = new Set();
  const add = (node, expectedMove, kind, alternatives = []) => {
    if (!node?.sfen || !expectedMove || (side !== "both" && node.turn !== side)) return;
    const key = `${kind}:${node.id}:${expectedMove}`;
    if (seen.has(key)) return;
    seen.add(key);
    const bestMove = node.analysis?.bestMoveUsi || node.analysis?.candidates?.[0]?.moveUsi || "";
    rows.push({ id: `research:${project.id}:${node.id}:${kind}`, sourceType: "research", sourceId: project.id, sourceName: project.name, sfen: node.sfen, side: node.turn, ply: node.ply, playedMove: expectedMove, expectedMove, bestMove, alternatives: Array.from(new Set([...(node.analysis?.candidates || []).map((candidate) => candidate.moveUsi), ...alternatives])).filter((move) => move && move !== bestMove), bestScore: node.analysis?.evaluationCp ?? undefined, researchKind: kind, researchNodeId: node.id, pv: node.analysis?.principalVariation || [] });
  };
  for (const node of Object.values(project.nodes)) {
    const child = node.mainChildId ? project.nodes[node.mainChildId] : null;
    const expectedMove = child?.moveUsi || "";
    const isProcedure = node.id === project.rootNodeId || node.isMainLine;
    if (kinds.has("procedure") && isProcedure) add(node, expectedMove, "procedure");
    if (kinds.has("important") && node.isImportant) add(node, expectedMove, "important");
    if (kinds.has("branch-choice") && node.childIds?.length > 1) add(node, expectedMove, "branch-choice", node.childIds.map((id) => project.nodes[id]?.moveUsi).filter(Boolean));
    if (kinds.has("branch-response") && node.parentId && project.nodes[node.parentId]?.childIds?.length > 1) add(node, expectedMove, "branch-response");
  }
  return rows;
};

export const buildResearchProblems = (project) => buildResearchProblemTargets(project, { kinds: ["procedure", "branch-response"] }).filter((problem) => problem.bestMove);

export const normalizeScore = (score, side) => {
  if (Number.isFinite(score)) return { type: "cp", value: side === "white" ? -score : score };
  if (!score || !Number.isFinite(score.value)) return null;
  const normalized = side === "white" ? invertEngineScore(score) : score;
  return { ...normalized, type: score.type === "mate" ? "mate" : "cp" };
};

export const classifyKifuBlunders = (beforeScore, afterScore) => {
  const reasons = [];
  if (!beforeScore || !afterScore || beforeScore.bound || afterScore.bound || !Number.isFinite(beforeScore.value) || !Number.isFinite(afterScore.value)) return reasons;
  if (beforeScore.type === "cp" && afterScore.type === "cp") {
    const best = beforeScore.value, played = afterScore.value, loss = best - played;
    if (best >= 800 && played <= 200 && loss >= 600) reasons.push("advantage-lost");
    if (best >= -200 && best <= 200 && played <= -800 && loss >= 600) reasons.push("balanced-to-losing");
    if (best >= 200 && played <= -200 && loss >= 500) reasons.push("swing");
  }
  if (beforeScore.type === "mate" && beforeScore.value > 0 && !(afterScore.type === "mate" && afterScore.value > 0)) reasons.push("mate-missed");
  if (beforeScore.type === "cp" && beforeScore.value >= -200 && afterScore.type === "mate" && afterScore.value < 0) reasons.push("mated");
  return reasons;
};
export const classifyKifuBlunder = (beforeScore, afterScore) => classifyKifuBlunders(beforeScore, afterScore)[0] || null;

export const buildKifuProblems = (history, options = {}) => {
  const result = [], seen = new Set();
  const plyStart = Number.isInteger(options.plyStart) && options.plyStart >= 0 ? options.plyStart : 0;
  const plyEnd = Number.isInteger(options.plyEnd) && options.plyEnd >= plyStart ? options.plyEnd : Number.MAX_SAFE_INTEGER;
  const allowedSides = options.side === "black" || options.side === "white" ? new Set([options.side]) : null;
  const excludedIds = options.excludeProblemIds instanceof Set ? options.excludeProblemIds : new Set();
  for (const game of Array.isArray(history) ? history : []) {
    if (Array.isArray(options.gameIds) && options.gameIds.length && !options.gameIds.includes(game?.id)) continue;
    const ownSide = playerSide(game, options.playerName ?? "owner");
    if (!ownSide) continue;
    const positions = Array.isArray(game?.positions) ? game.positions : [];
    for (let i = 0; i + 1 < positions.length; i += 1) {
      if (i < plyStart || i > plyEnd) continue;
      const before = positions[i], after = positions[i + 1];
      if (!before?.sfen || !after?.moveUsi || !before.analysis || !after.analysis) continue;
      const side = before.sfen.split(/\s+/)[1] === "w" ? "white" : "black";
      if (side !== ownSide || (allowedSides && !allowedSides.has(side))) continue;
      const best = normalizeScore(before.analysis.bestScore || before.analysis.score, side);
      const played = normalizeScore(after.analysis.score, side);
      if (!best || !played) continue;
      const extractionReasons = classifyKifuBlunders(best, played);
      if (!extractionReasons?.length) continue;
      const id = `kifu:${game.id}:${i}:${before.sfen}`;
      if (seen.has(id) || excludedIds.has(id)) continue;
      seen.add(id);
      const loss = best.type === "cp" && played.type === "cp" ? best.value - played.value : undefined;
      const bestMove = before.analysis.bestMove || before.analysis.bestMoveUsi || before.analysis.pv?.[0] || "";
      if (!bestMove) continue;
      result.push({ id, sourceType: "kifu", sourceId: game.id, sourceName: game.blackName && game.whiteName ? `${game.blackName} 対 ${game.whiteName}` : game.id, sfen: before.sfen, afterSfen: after.sfen, previousMove: before.moveUsi, side, ply: i, playedMove: after.moveUsi, bestMove, alternatives: before.analysis.alternatives || [], bestScore: best.type === "cp" ? best.value : undefined, playedScore: played.type === "cp" ? played.value : undefined, loss, extractionCondition: extractionReasons[0], extractionReasons, extractionVersion: NEXT_MOVE_RULE_VERSION, analysisStatus: "complete", swing: extractionReasons.includes("swing"), priority: extractionReasons.includes("swing") ? 3 : extractionReasons.includes("mate-missed") ? 2 : 1, pv: before.analysis.pv || [], playedPv: after.analysis.pv || [], analysisSettings: before.analysis.problemAnalysis || undefined, createdAt: new Date().toISOString() });
    }
  }
  return result.filter((problem) => problem.bestMove).sort((a, b) => b.priority - a.priority || (b.loss ?? -Infinity) - (a.loss ?? -Infinity));
};

export const normalizePlayerName = (name = "") => name.replace(/[\s　]/g, "").toLowerCase();
export const splitPlayerNames = (value = "") => {
  const names = new Map();
  for (const name of (typeof value === "string" ? value : "").split(/\r?\n/)) {
    const trimmed = name.trim();
    if (trimmed && !names.has(normalizePlayerName(trimmed))) names.set(normalizePlayerName(trimmed), trimmed);
  }
  return [...names.values()];
};
export const playerSide = (game, playerName = "owner") => {
  const targets = new Set(splitPlayerNames(playerName).flatMap(name => {
    const target = normalizePlayerName(name);
    return target === "owner" || target === "オーナー" ? ["owner", "オーナー"] : [target];
  }));
  return targets.has(normalizePlayerName(game?.blackName)) ? "black" : targets.has(normalizePlayerName(game?.whiteName)) ? "white" : null;
};
export const isOwnerGame = (game) => Boolean(playerSide(game, "owner"));
export const ownerSide = (game) => playerSide(game, "owner");
export const selectUnprocessedGames = (history, states = {}, count = 5, random = Math.random, options = {}) => {
  const candidates = (Array.isArray(history) ? history : []).filter((game) => {
    if (!playerSide(game, options.playerName ?? "owner")) return false;
    if (options.gameId && options.gameId !== "all" && game.id !== options.gameId) return false;
    if (options.side && options.side !== "auto" && playerSide(game, options.playerName ?? "owner") !== options.side) return false;
    const state = states[game.id] || (game.fingerprint && states[`fingerprint:${game.fingerprint}`]);
    return options.unprocessedOnly === false || state?.status !== "completed";
  });
  const pool = candidates.slice(); const selected = [];
  const target = Math.min(Math.max(0, Number(count) || 0), pool.length);
  while (pool.length && selected.length < target) selected.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return selected;
};
