import { createHash, randomUUID } from "node:crypto";
import { sendJsonResponse } from "./json-response.mjs";
import { applyUsiMove, isTsumeMate, isUselessInterposition, listLegalMoves, normalizePositionKey, parsePosition, solveTsumeDefense, validateMatePv, validatePosition } from "./tsume-solver.mjs";
import { TsumeError, classifyTsumeError, publicTsumeError } from "./tsume-errors.mjs";
import { isCompleteTsumeResult } from "./tsume-playback.mjs";
import { tsumePracticeProblem } from "./tsume-analysis-snapshot.mjs";
import { COMPOSE_PLIES, COMPOSE_VERIFY_VERSION, isCurrentRuleVersion, verifyComposition } from "./tsume-compose-verify.mjs";
import { findComposedDuplicate, listComposedProblems, normalizeComposedSfen, saveComposedProblem } from "./tsume-compose-records.mjs";
import { getMateEngine, MATE_ENGINE_NAME } from "./tsume-mate-engine.mjs";

const send = (res, status, value) => sendJsonResponse(res, status, value);
/**
 * 作品検証用の engineSolve。詰将棋専用エンジン（KomoringHeights）があればそれを使い、無ければ解析ソフトの通常探索を使う。未接続なら null。
 * 専用エンジンは「maxPly 手以内の詰み」だけを探して証明する（2026-11-27〜。通常探索は約2秒の読みで、詰まないことは示せなかった）。
 * 返す読み筋は検証側で validateMatePv を通してから使う。
 */
export function composeEngineSolve(engineFallback, extraContext = {}, mateEngine = getMateEngine()) {
  if (mateEngine) return async ({ sfen, maxPly, timeoutMs, signal }) => {
    signal?.throwIfAborted();
    const result = await mateEngine.mate(sfen, { timeoutMs: Math.max(100, Math.min(Number(timeoutMs) || 2000, 5000)), maxLen: maxPly });
    signal?.throwIfAborted();
    return { status: result.status === "mate" ? "mate" : result.status === "nomate" ? "nomate" : "unknown", pv: result.pv, engineName: MATE_ENGINE_NAME, engineVersion: "1.1.0+MaxMateLen", elapsedMs: result.ms };
  };
  if (!engineFallback?.solveTsumeFallback || engineFallback.diagnostics?.().available === false) return null;
  return async ({ sfen, maxPly, timeoutMs, signal }) => {
    const generation = randomUUID(), cancel = () => engineFallback.cancelTsume?.(generation);
    signal?.addEventListener("abort", cancel, { once: true });
    const started = Date.now();
    try {
      const result = await engineFallback.solveTsumeFallback({ generation, sfen, attacker: "black", context: { requestId: generation, purpose: "compose", ...extraContext }, options: { maxPly, timeoutMs, quickProbe: true } });
      console.info(`[ComposeEngine] ${JSON.stringify({ event: "probe-done", status: result?.status, maxPly, timeoutMs, elapsedMs: Date.now() - started })}`);
      return result;
    }
    catch (error) { console.warn(`[ComposeEngine] ${JSON.stringify({ event: "probe-failed", code: error?.code || error?.name, message: String(error?.message || "").slice(0, 160), maxPly, timeoutMs, elapsedMs: Date.now() - started, sfen })}`); throw error; }
    finally { signal?.removeEventListener("abort", cancel); }
  };
}
/** 確認待ちの理由が人の確認（条件7・15）だけか */
export const onlyReviewPending = (check) => check?.status === "incomplete" && !check.failures?.length && check.pending?.length > 0 && check.pending.every((item) => item.endsWith("-review"));
const holdReason = (verification) => verification.status === "checked" ? null : verification.status === "failed" ? "verification-failed" : "awaiting-review";

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 100_000) throw new TsumeError("INVALID_RESPONSE", "リクエストデータが大きすぎます", { status:413, phase:"request-body" }); }
  try { return raw ? JSON.parse(raw) : {}; } catch (error) { throw new TsumeError("INVALID_RESPONSE", "JSON形式が不正です", { status:400, phase:"request-body", cause:error }); }
}
const maxSolvePly = 31;
const optionsFrom = (value) => ({
  ...(value.attacker === "white" || value.attacker === "black" ? { attacker: value.attacker } : {}),
  maxPly: Math.min(maxSolvePly, Math.max(1, Number(value.maxPly || 11))),
  timeoutMs: Math.min(60_000, Math.max(100, Number(value.timeoutMs || 5000))),
  nodeLimit: Math.min(4_000_000, Math.max(1000, Number(value.nodeLimit || 250000))),
  // Interactive play needs exact mate distance for every defender reply.
  // First-proof search remains opt-in for verification/import performance.
  stopAtFirstMate: value.stopAtFirstMate === true,
  defense:value.purpose === "defense" || value.purpose === "background-defense",
  confirmAttack:value.confirmAttack === true,
});

const sfenHash = (sfen) => createHash("sha256").update(String(sfen || "")).digest("hex").slice(0, 12);
const analysisEngineKey = (engine, position) => {
  const info = engine?.diagnostics?.(position) || {};
  return createHash("sha256").update(JSON.stringify(["position-engine-v2", info.profileId, info.engineName, info.executable, info.evaluationModel,
    info.options || process.env.USI_ENGINE_OPTIONS || "", process.env.USI_ENGINE_ARGS || ""])).digest("hex").slice(0, 24);
};
const requestText = (value, fallback) => typeof value === "string" && value ? value.slice(0, 120) : fallback;
const boundedNumber = (value, maximum) => Number.isFinite(Number(value))
  ? Math.min(maximum, Math.max(0, Number(value)))
  : 0;
const logTsume = (level, value) => console[level](`[Tsume] ${JSON.stringify({ timestamp:new Date().toISOString(), ...value })}`);
const retryableSearchReason = (reason) => ["timeout", "node-limit", "incomplete"].some((value) => String(reason || "").includes(value));
const reusableDefenseCache = (result) => result?.complete === true
  && (result.status === "nomate" && result.distanceExact === true && result.depthLimited === false
    || result.status === "mate" && result.allRepliesComplete === true && result.distanceExact === true
      && result.selection === "longest-resistance");
const verifiedBoundedEscape = (result, options, context) => options.defense
  && Number.isInteger(options.escapeWithinPly) && result?.status === "nomate"
  && result.selection === "bounded-escape" && result.complete === true && result.exactWithinLimit === true
  && result.survivesPly === options.escapeWithinPly && context.legalMoves.includes(result.pv?.[0]);
const failureCodeForResult = (result) => {
  const reason = String(result?.reason || "");
  if (reason === "cancelled") return "ABORTED";
  if (reason.includes("timeout")) return "TIMEOUT";
  if (reason.includes("node-limit")) return "NODE_LIMIT";
  return "INVALID_RESPONSE";
};

export async function solveTsumeWithRetry({ service, generation, sfen, options, autoRetry = false, fallback = null,
  totalBudgetMs = 0, fallbackReserveMs = 0, engineOnly = false, onAttempt = () => {}, cancelFallback = () => {} }) {
  const startedPipelineAt = Date.now();
  const budgetMs = Number.isFinite(Number(totalBudgetMs)) ? Math.max(0, Number(totalBudgetMs)) : 0;
  const reserveMs = budgetMs && fallback
    ? Math.min(budgetMs, Math.max(0, Number(fallbackReserveMs) || 0))
    : 0;
  const remainingBudget = (reserve = 0) => budgetMs
    ? Math.max(0, budgetMs - (Date.now() - startedPipelineAt) - reserve)
    : Number.POSITIVE_INFINITY;
  const runService = async (stageOptions, deadlineMs) => {
    const solvePromise = service.solve({ generation, sfen, options:stageOptions, background:options.background === true,
      deadlineAt:budgetMs && Number.isFinite(deadlineMs) ? Date.now() + Math.floor(deadlineMs) : undefined });
    if (!budgetMs || !Number.isFinite(deadlineMs)) return solvePromise;
    let timer;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(() => {
        resolve({ status:"unknown", pv:[], reason:"timeout", complete:false });
        service.cancel?.(generation, "deadline");
      }, Math.max(1, Math.floor(deadlineMs)));
    });
    try { return await Promise.race([solvePromise, deadline]); }
    finally { clearTimeout(timer); }
  };
  const stages = engineOnly ? [] : [options];
  if (autoRetry && !engineOnly) stages.push({
    ...options,
    timeoutMs:options.defense ? 60_000 : Math.min(60_000, Math.max(15_000, Number(options.timeoutMs || 5000) * 3)),
    nodeLimit:Math.min(2_000_000, Math.max(1_000_000, Number(options.nodeLimit || 250000) * 5)),
  });
  if (autoRetry && !engineOnly && options.defense && budgetMs > 60_000) stages.push({...stages[1]});
  const attempts = [];
  let result = null;
  let knownRootMoves = options.knownRootMoves || null;
  for (let index = 0; index < stages.length; index += 1) {
    const availableMs = remainingBudget(reserveMs);
    if (availableMs < 100) {
      result = result || { status:"unknown", pv:[], reason:"timeout", complete:false };
      break;
    }
    const configuredStage = stages[index];
    // Give a bounded retry the remaining budget without shortening every pass
    // to a one-second slice; completed reply proofs are reused below.
    const stage = Number.isFinite(availableMs)
      ? { ...configuredStage, timeoutMs:Math.max(100, Math.min(configuredStage.timeoutMs, Math.floor(availableMs))) }
      : configuredStage;
    if (knownRootMoves?.length) stage.knownRootMoves = knownRootMoves;
    const startedAt = Date.now();
    onAttempt({ type:"start", source:"internal", stage:index + 1, options:stage });
    result = await runService(stage, Number.isFinite(availableMs) ? Math.min(stage.timeoutMs, availableMs) : stage.timeoutMs);
    if (result && !result.source) result = { ...result, source:"internal" };
    const attempt = { source:"internal", stage:index + 1, timeoutMs:stage.timeoutMs, nodeLimit:stage.nodeLimit, elapsedMs:Date.now() - startedAt,
      queueWaitMs:result?.queueWaitMs||0, workerElapsedMs:result?.workerElapsedMs||0, rootMoves:result?.rootMoves||[], status:result?.status || "unknown", reason:result?.reason || null, nodes:Number(result?.nodes || 0) };
    attempts.push(attempt);
    onAttempt({ type:"complete", ...attempt });
    knownRootMoves = Array.isArray(result?.rootMoves)
      ? result.rootMoves.filter((item) => item?.complete === true && ["mate", "nomate"].includes(item.status))
      : null;
    if (result?.status !== "unknown" || result.reason === "cancelled" || !autoRetry) break;
    if (!retryableSearchReason(result.reason)) break;
  }
  let fallbackError = null;
  if (fallback && (engineOnly || result?.status === "unknown" && retryableSearchReason(result.reason)
    && !(options.defense && result.provisionalMove))) {
    const availableMs = remainingBudget();
    const fallbackOptions = Number.isFinite(availableMs)
      ? { ...options, timeoutMs:Math.max(100, Math.min(20_000, Math.floor(availableMs))) }
      : options;
    const stage = attempts.length + 1, startedAt = Date.now();
    onAttempt({ type:"start", source:"usi", stage, options:fallbackOptions });
    try {
      if (availableMs < 100) throw new TsumeError("TIMEOUT", undefined, { phase:"usi-fallback-budget" });
      let fallbackResult;
      if (!Number.isFinite(availableMs)) fallbackResult = await fallback({ generation, sfen, options:fallbackOptions });
      else {
        let fallbackTimer;
        const fallbackPromise = fallback({ generation, sfen, options:fallbackOptions });
        const fallbackDeadline = new Promise((resolve) => {
          fallbackTimer = setTimeout(() => {
            cancelFallback();
            resolve({ status:"unknown", pv:[], nodes:0, reason:"timeout", complete:false });
          }, Math.max(1, Math.floor(availableMs)));
        });
        try { fallbackResult = await Promise.race([fallbackPromise, fallbackDeadline]); }
        finally { clearTimeout(fallbackTimer); }
      }
      const attempt = { source:"usi", stage, timeoutMs:fallbackOptions.timeoutMs, nodeLimit:fallbackOptions.nodeLimit,
        elapsedMs:Date.now() - startedAt, status:fallbackResult?.status || "unknown", reason:fallbackResult?.reason || null,
        nodes:Number(fallbackResult?.nodes || 0), commands:fallbackResult?.commands || [], receivedPv:fallbackResult?.pv || [] };
      attempts.push(attempt); onAttempt({ type:"complete", ...attempt });
      if (engineOnly) result = fallbackResult || { status:"unknown", pv:[], nodes:0, reason:"engine-fallback-failed", complete:false };
      else if (options.defense && fallbackResult?.pv?.[0]) {
        // A USI PV is usable for tempo, but it is not proof of all replies.
        // Keep it explicitly provisional and never write it to the proof cache.
        result={...fallbackResult,status:"unknown",complete:false,distanceExact:false,provisional:true,
          provisionalMove:fallbackResult.pv?.[0],selection:"time-budget-candidate",reason:"timeout"};
      } else if (fallbackResult?.status === "mate") result = fallbackResult;
    } catch (error) {
      fallbackError = error;
      const classified = classifyTsumeError(error, { phase:"usi-fallback" });
      const sample = error?.lastSample;
      const sampleNodes = Number(sample?.nodes || 0);
      const samplePv = Array.isArray(sample?.pv) ? sample.pv : [];
      const attempt = { source:"usi", stage, timeoutMs:fallbackOptions.timeoutMs, nodeLimit:fallbackOptions.nodeLimit,
        elapsedMs:Date.now() - startedAt, status:"unknown", reason:"engine-fallback-failed", nodes:sampleNodes, depth:Number(sample?.depth || 0) || undefined,
        receivedPv:samplePv, code:classified.code };
      attempts.push(attempt); onAttempt({ type:"complete", ...attempt });
      if (!result) result = { status:"unknown", pv:[], nodes:sampleNodes, depth:Number(sample?.depth || 0) || undefined, reason:classified.code === "TIMEOUT" ? "timeout" : "engine-fallback-failed", complete:false };
    }
  }
  return { result, attempts, fallbackError, elapsedMs:Date.now() - startedPipelineAt };
}

function storedSolutionForRequest(problem, input, options, attacker) {
  if (!Number.isInteger(Number(input.playedPly))) return null;
  if (!problem || problem.verifiedStatus !== "verified" || !Array.isArray(problem.solution) || !problem.solution.length) return null;
  const playedPly = Number(input.playedPly);
  if (playedPly < 0 || playedPly > problem.solution.length) return null;
  let replay = parsePosition(problem.sfen);
  for (const move of problem.solution.slice(0, playedPly)) {
    replay = applyUsiMove(replay, move);
    if (!replay) return null;
  }
  if (normalizePositionKey(replay.sfen) !== normalizePositionKey(input.sfen)) return null;
  const pv = problem.solution.slice(playedPly, playedPly + options.maxPly);
  const checked = validateMatePv(replay, pv, { attacker, maxPly:options.maxPly });
  return checked.valid ? { status:"mate", distance:checked.distance, pv, nodes:0, complete:true, exact:false, distanceExact:false,
    selection:"stored-solution", source:"problem-solution", solver:problem.engineName, version:problem.engineVersion } : null;
}

function validateSolveRequest(input, options, context) {
  context.phase = "position-parse";
  let position;
  try { position = parsePosition(input.sfen); }
  catch (error) { throw new TsumeError("INVALID_SFEN", error instanceof Error ? error.message : undefined, { ...context, cause:error }); }
  if (input.purpose === "hisshi-defense") {
    if (input.attacker !== "black" || position.board.findKing("black") || !position.board.findKing("white"))
      throw new TsumeError("INVALID_SFEN", "必死問題の片玉局面が必要です", context);
    if (position.color !== "white") throw new TsumeError("TURN_MISMATCH", "玉方の手番ではありません", context);
    context.legalMoves=listLegalMoves(position).map(move=>move.usi);
    context.legalReplies=context.legalMoves.length;
    return position;
  }
  const defender = options.attacker === "black" ? "white" : "black";
  if (!validatePosition(position) && !(options.allowMissingAttackerKing && position.board.findKing(defender))) throw new TsumeError("INVALID_SFEN", "盤上の玉を確認できません", context);
  if (options.defense) {
    context.phase = "turn-check";
    const attacker = input.attacker === "white" ? "white" : "black";
    if (position.color === attacker) throw new TsumeError("TURN_MISMATCH", "玉方の応手局面で攻め方の手番になっています", context);
    context.phase = "check-state";
    if (!position.checked) throw new TsumeError("CHECK_STATE_ERROR", "玉方の応手局面が王手ではありません", context);
    const targetPly = Number(input.targetPly), playedPly = Number(input.playedPly);
    if (Number.isInteger(targetPly) && Number.isInteger(playedPly)) {
      const expected = options.classic ? Math.min(maxSolvePly, targetPly - playedPly) : targetPly - playedPly;
      if (expected > 0 && expected !== options.maxPly) throw new TsumeError("TURN_MISMATCH", `残り手数が一致しません (target=${targetPly}, played=${playedPly}, remaining=${options.maxPly})`, context);
    }
    const started=performance.now();
    context.legalMoves = listLegalMoves(position).map(move=>move.usi);
    context.legalGenerationMs=performance.now()-started;
    context.legalReplies = context.legalMoves.length;
  }
  return position;
}

export async function handleTsumeApi(req, res, url, { store, service, extraction, publicImport, engineFallback = null, compose = null, composeIdle = null, composeVerifier = null, admin = true, mateEngine: sharedMateEngine = getMateEngine() }) {
  const apiStarted=performance.now();
  const timings={cacheReadMs:0,cacheWriteMs:0};
  const context = { requestId:randomUUID(), problemId:null, phase:"route", sfenHash:null, playedPly:null, remainingTargetPly:null };
  const verify = composeVerifier || ((item, options = {}) => verifyComposition(item, { engineSolve: composeEngineSolve(engineFallback, {}, sharedMateEngine), ...options }));
  const recheckCompose = async (problem, onFail = "none") => {
    const verification = await verify({ sfen: problem.sfen, solution: problem.solution, ply: problem.matePly, approvals: problem.conditions?.compose?.approvals || {} });
    const record = store.recordComposeVerification(problem.id, { ...verification, source: "recheck" });
    if (verification.status === "failed" && onFail === "exclude") store.excludeComposeProblem(problem.id, "verification-failed");
    if (verification.status === "failed" && onFail === "delete") store.deleteComposeProblem(problem.id);
    return record;
  };
  try {
    const route = url.pathname.slice("/api/tsume".length).replace(/^\//, "");
    // 認証層でも制限しているが、作品作成の操作は管理者以外には常に拒否する。
    if (route.startsWith("compose") && !admin) return send(res, 403, { error: "管理者のみ利用できます。" });
    if (route === "compose" && compose) {
      if (req.method === "GET") return send(res, 200, compose.getState());
      if (req.method === "POST") return send(res, 202, compose.start(await readBody(req)));
      if (req.method === "DELETE") return send(res, 200, compose.cancel());
    }
    if (route === "compose-jobs" && compose) {
      if (req.method === "GET") return send(res, 200, { jobs: compose.listJobs() });
      if (req.method === "POST") { const input = await readBody(req); return send(res, 200, compose.selectJob(String(input.id || ""))); }
    }
    if (route === "compose-check" && req.method === "POST" && compose) {
      const input = await readBody(req), state = compose.getState();
      const item = state.candidates?.[Number(input.index)];
      if (!item || state.id !== input.jobId) return send(res, 404, { error: "候補が見つかりません" });
      if (!composeVerifier && !sharedMateEngine && (!engineFallback?.solveTsumeFallback || engineFallback.diagnostics?.().available === false)) throw new TsumeError("ENGINE_DISCONNECTED", undefined, context);
      const verification = await verify({ sfen: item.sfen, solution: item.solution, ply: state.ply });
      const check = { ...verification, eligible: verification.status === "checked", requiresReview: onlyReviewPending(verification) };
      if (!compose.recordCheck(state.id, Number(input.index), item.sfen, check)) return send(res, 409, { error: "候補が変更されました。もう一度確認してください。" });
      return send(res, 200, check);
    }
    if (route === "compose-approve" && req.method === "POST" && compose) {
      const input = await readBody(req), state = compose.getState(), index = Number(input.index);
      const item = state.candidates?.[index], previous = state.checks?.[index];
      if (!item || state.id !== input.jobId || input.confirmed !== true || !onlyReviewPending(previous)) return send(res, 409, { error: "確認できる候補ではありません" });
      const approval = { sfen: item.sfen, solution: previous.internal?.pv || item.solution, approvedAt: new Date().toISOString() };
      const approvals = { ...(previous.review?.condition7 ? { condition7: approval } : {}), ...(previous.review?.condition15 ? { condition15: approval } : {}) };
      const check = { ...previous, status: "checked", pending: [], eligible: true, reviewed: true, approvals, message: "要確認の条件を人が確認しました。" };
      if (!compose.recordCheck(state.id, index, item.sfen, check)) return send(res, 409, { error: "候補が変更されました" });
      return send(res, 200, check);
    }
    if (route === "compose-adopt" && req.method === "POST" && compose) {
      const input = await readBody(req), state = compose.getState(), index = Number(input.index);
      const item = state.candidates?.[index], check = state.checks?.[index];
      if (!item || state.id !== input.jobId || !check?.eligible || check.verifyVersion !== COMPOSE_VERIFY_VERSION || !isCurrentRuleVersion(state.ply, check.ruleVersion)) return send(res, 409, { error: "現在の条件で候補を再検証してください" });
      if (findComposedDuplicate(store, item.sfen)) return send(res, 409, { error: "左右反転を含む同じ作品が登録済みです" });
      const problem = saveComposedProblem(store, { sfen: item.sfen, solution: item.solution, ply: state.ply, attackerKing: item.attackerKing, score: check.internal?.quality?.score ?? item.score, tags: item.tags || [],
        origin: "job", sourceId: `app-${state.id}-${index}`, verification: check, approvals: check.approvals || {} });
      return send(res, 201, { problem });
    }
    if (route === "compose-manual" && req.method === "POST") {
      const input = await readBody(req), ply = Number(input.ply);
      const normalized = normalizeComposedSfen(input.sfen);
      if (!COMPOSE_PLIES.includes(ply) || !normalized) return send(res, 400, { error: "局面または手数が不正です" });
      const solution = (Array.isArray(input.solution) ? input.solution : String(input.solution || "").split(/\s+/)).map(String).filter(Boolean);
      if (solution.length > ply || solution.some((move) => !/^([1-9][a-i][1-9][a-i]\+?|[RBGSNLP]\*[1-9][a-i])$/.test(move))) return send(res, 400, { error: "解答手順はUSI形式で入力してください" });
      if (findComposedDuplicate(store, normalized.sfen)) return send(res, 409, { error: "左右反転を含む同じ作品が登録済みです" });
      const verification = await verify({ sfen: normalized.sfen, solution, ply });
      const problem = saveComposedProblem(store, { sfen: normalized.sfen, solution: solution.length ? solution : verification.internal?.pv || [], ply, attackerKing: normalized.attackerKing,
        score: verification.internal?.quality?.score ?? null, tags: verification.internal?.quality?.tags || [], origin: "manual", sourceId: `manual-${randomUUID()}`, verification, hold: holdReason(verification) });
      return send(res, 201, { problem, verification });
    }
    if (route === "compose-recheck" && req.method === "POST") {
      const input = await readBody(req), problem = store.get(String(input.problemId || ""));
      if (!problem || problem.sourceType !== "composed") return send(res, 404, { error: "作品が見つかりません" });
      return send(res, 200, await recheckCompose(problem, ["exclude", "none"].includes(input.onFail) ? input.onFail : "none"));
    }
    if (route === "compose-batch" && compose) {
      if (req.method === "GET") return send(res, 200, compose.getBatch());
      if (req.method === "DELETE") return send(res, 200, compose.cancelBatch());
      if (req.method === "POST") {
        const input = await readBody(req), ply = input.ply === "all" ? "all" : Number(input.ply), onFail = ["exclude", "delete"].includes(input.onFail) ? input.onFail : "none";
        if (ply !== "all" && !COMPOSE_PLIES.includes(ply)) return send(res, 400, { error: "手数が不正です" });
        const problems = listComposedProblems(store, ply === "all" ? {} : { matePly: ply });
        return send(res, 202, compose.startBatch(ply, problems, async (problem) => (await recheckCompose(problem, onFail)).verification.status, { onFail }));
      }
    }
    if (route === "compose-failures" && req.method === "POST") {
      const input = await readBody(req);
      if (!["exclude", "delete"].includes(input.action)) return send(res, 400, { error: "処理が不正です" });
      let count = 0;
      for (const problem of listComposedProblems(store)) {
        if (problem.conditions?.compose?.latest?.status !== "failed") continue;
        if (input.action === "delete") count += store.deleteComposeProblem(problem.id) ? 1 : 0;
        else if (problem.verificationReason !== "verification-failed" && problem.verificationReason !== "excluded-by-user") count += store.excludeComposeProblem(problem.id, "verification-failed") ? 1 : 0;
      }
      return send(res, 200, { action: input.action, count });
    }
    if (route === "compose-delete" && req.method === "POST") {
      const input = await readBody(req);
      return store.deleteComposeProblem(String(input.problemId || "")) ? send(res, 200, { deleted: true }) : send(res, 404, { error: "作品が見つかりません" });
    }
    if (route === "compose-idle" && composeIdle) {
      if (req.method === "GET") return send(res, 200, composeIdle.getState());
      if (req.method === "POST") return send(res, 200, await composeIdle.setSettings(await readBody(req)));
    }
    if (route === "compose-exclude" && req.method === "POST") {
      const input = await readBody(req), problem = store.excludeComposeProblem(String(input.problemId || ""));
      return problem ? send(res, 200, { problem }) : send(res, 404, { error: "作品が見つかりません" });
    }
    if (route === "compose-restore" && req.method === "POST") {
      const input = await readBody(req), id = String(input.problemId || ""), problem = store.get(id);
      if (!problem || problem.sourceType !== "composed") return send(res, 404, { error: "作品が見つかりません" });
      const latest = store.listComposeVerifications(id)[0];
      if (!isCurrentRuleVersion(problem.matePly, latest?.verification?.ruleVersion) || latest?.verification?.verifyVersion !== COMPOSE_VERIFY_VERSION) return send(res, 409, { error: "現在の条件で再検証してください" });
      const restored = store.restoreComposeProblem(id);
      return restored ? send(res, 200, { problem: restored }) : send(res, 409, { error: "再検証を完了してください" });
    }
    if (route === "providers" && req.method === "GET") return send(res, 200, { providers: store.providers(), counts: store.stats() });
    if (route === "ready" && req.method === "GET") {
      const engine = engineFallback?.diagnostics?.() || { connected:false, starting:false, available:false, processRunning:false };
      return send(res, 200, { ready:Boolean(engine.connected), starting:Boolean(engine.starting), available:Boolean(engine.available), engine });
    }
    if (route === "problems" && req.method === "GET") return send(res, 200, store.list(Object.fromEntries(url.searchParams)));
    if (route === "problem-index" && req.method === "GET") return send(res, 200, store.index(Object.fromEntries(url.searchParams)));
    if (route === "practice-report" && req.method === "GET") {
      return send(res, 200, url.searchParams.has("timeZone")
        ? store.practiceReportDetails(url.searchParams.get("timeZone"), {
          source: url.searchParams.getAll("source"), matePly: url.searchParams.getAll("matePly"),
        }) : store.practiceReport());
    }
    if (route.startsWith("compose-verifications/") && req.method === "GET") {
      const id = route.slice("compose-verifications/".length);
      const problem = store.get(id);
      if (!problem || problem.sourceType !== "composed") return send(res, 404, { error: "作品が見つかりません" });
      return send(res, 200, { problem, verifications: store.listComposeVerifications(id) });
    }
    if (route.startsWith("problems/") && req.method === "GET") { const problem = store.get(route.slice("problems/".length, 120)); return problem ? send(res, 200, problem) : send(res, 404, { error: "問題が見つかりません" }); }
    if (route === "random" && req.method === "GET") {
      const problem = store.random(Object.fromEntries(url.searchParams));
      if (problem) return send(res, 200, problem);
      const source = url.searchParams.get("source");
      return send(res, 404, { code: source === "public" ? "NO_PUBLIC_PROBLEMS" : "NO_MATCHING_PROBLEMS", error: source === "public" ? "公開問題はまだ取り込まれていません。マイページの詰将棋にある「公開問題を追加」から取り込んでください。" : "条件に合う検証済み問題がありません。出題条件を変更してください。" });
    }
    if (route === "progress" && req.method === "POST") {
      const input = await readBody(req); input.elapsedMs = Math.min(24 * 60 * 60 * 1000, Math.max(0, Number(input.elapsedMs || 0))); const problem = store.updateProgress(String(input.problemId || "").slice(0, 100), input);
      return problem ? send(res, 200, problem) : send(res, 404, { error: "問題が見つかりません" });
    }
    if (route === "solve" && req.method === "POST") {
      context.phase = "request-body";
      const input = await readBody(req);
      if (String(input.requestId || "").startsWith("preanalysis-") || String(input.generation || "").startsWith("prefetch-")) {
        return send(res, 410, { error:"事前解析は廃止しました。画面を再読み込みしてください。" });
      }
      const savedProblem = typeof input.problemId === "string" ? store.get?.(input.problemId.slice(0, 120)) : null;
      const practiceProblem = savedProblem?.conditions?.hideAttackerKing && savedProblem.attacker === input.attacker && !input.verify
        ? tsumePracticeProblem(savedProblem) : null;
      const usesPracticePosition = Boolean(practiceProblem && input.initialSfen === practiceProblem.sfen);
      const storedProblem = usesPracticePosition ? practiceProblem : savedProblem;
      if (input.purpose === "answer") {
        const initialSfen = storedProblem?.sfen || input.initialSfen;
        if (typeof initialSfen === "string") {
          input.initialSfen = initialSfen; input.sfen = initialSfen; input.playedPly = 0;
          if (Number.isInteger(Number(input.targetPly))) input.maxPly = Number(input.targetPly);
        }
      }
      const options = optionsFrom(input), generation = String(input.generation || Date.now());
      const longAnswer = input.purpose === "answer" && options.maxPly >= 11;
      const totalBudgetMs = longAnswer ? Math.max(30_000, boundedNumber(input.totalBudgetMs, 30_000)) : boundedNumber(input.totalBudgetMs, options.defense ? 90_000 : 30_000);
      const requestedReserveMs = boundedNumber(input.fallbackReserveMs, 30_000);
      const fallbackReserveMs = totalBudgetMs ? Math.min(totalBudgetMs, longAnswer ? Math.max(20_000, requestedReserveMs) : requestedReserveMs) : 0;
      context.requestId = requestText(input.requestId, context.requestId);
      context.problemId = requestText(input.problemId, null);
      context.purpose = requestText(input.purpose, "analysis");
      context.playedPly = Number.isInteger(Number(input.playedPly)) ? Number(input.playedPly) : null;
      context.remainingTargetPly = options.maxPly;
      context.targetPly = Number.isInteger(Number(input.targetPly)) ? Number(input.targetPly) : null;
      context.initialSfen = typeof input.initialSfen === "string" ? input.initialSfen : typeof input.sfen === "string" ? input.sfen : null;
      context.currentSfen = typeof input.sfen === "string" ? input.sfen : null;
      if (typeof input.sfen !== "string") throw new TsumeError("INVALID_SFEN", "SFENが必要です", context);
      context.sfenHash = sfenHash(input.sfen);
      const attacker = input.attacker === "white" ? "white" : input.attacker === "black" ? "black" : undefined;
      context.attacker = attacker || null;
      const iterative = Boolean(input.verify || input.iterative);
      const engineOnly = input.engineOnly === true;
      const allowStoredData = !engineOnly || input.useStoredSolution === true;
      const policy = options.defense ? "defense-longest-v2" : iterative ? "iterative-shortest" : options.stopAtFirstMate ? "first-proof" : "full-minimax-distance";
      options.background = input.purpose === "background-answer" || input.purpose === "background-defense";
      if (storedProblem?.sourceType === "classic" && storedProblem.attacker === attacker) {
        options.classic = true;
        options.allowMissingAttackerKing = true;
      }
      if (usesPracticePosition) options.allowMissingAttackerKing = true;
      const position = validateSolveRequest(input, options, context);
      const engineKey = analysisEngineKey(engineFallback, position);
      if (options.defense && input.training === true || input.purpose === "hisshi-defense") {
        // Exclude only drops that can be taken immediately to mate. Timed
        // practice is not an exact proof of longer variations.
        const allowedMoves = options.defense ? context.legalMoves.filter(usi =>
          isUselessInterposition(position, position.createMoveByUSI(usi), attacker,
            after => isTsumeMate(after, attacker) ? "mate" : "nomate") !== true) : context.legalMoves;
        const identity = {generation,requestId:context.requestId,problemId:context.problemId,currentSfen:context.currentSfen,playedPly:context.playedPly};
        if (options.defense && !allowedMoves.length) {
          return send(res,200,{status:"mate",pv:[],distance:0,nodes:0,complete:true,distanceExact:true,selection:"terminal",...identity});
        }
        if (!engineFallback?.solveTsumeFallback) throw new TsumeError("ENGINE_DISCONNECTED", undefined, context);
        const kind = `practice-${options.timeoutMs}`;
        let result;
        try { result = store.getLiveAnalysis?.(input.sfen, options.maxPly, attacker, engineKey, kind); } catch {}
        if (result?.status !== "practice" || !allowedMoves.includes(result.pv?.[0])) result = null;
        if (!result) {
          const filtered = allowedMoves.length < context.legalMoves.length;
          try {
            result = await engineFallback.solveTsumeFallback({generation,sfen:input.sfen,attacker,context,
              options:{...options,training:true,allowedMoves}});
          } catch (error) {
            // Some engines cannot search a list containing drops. If their
            // unrestricted search yields only excluded moves, keep practice playable.
            if (!filtered || error.code !== "TIMEOUT") throw error;
            result = {status:"practice",pv:[allowedMoves[0]],nodes:0,source:"internal"};
          }
        }
        if (result?.status !== "practice" || !allowedMoves.includes(result.pv?.[0])) {
          throw new TsumeError("INVALID_RESPONSE", "練習用の合法な応手を取得できませんでした。", context);
        }
        // Timed play is reusable only as a legal practice move, never as a proof.
        if (result.source !== "cache") {
          try { store.putLiveAnalysis?.(input.sfen, options.maxPly, attacker, engineKey, {...result, selection:"time-budget-play"}, kind); }
          catch (error) { logTsume("error", {event:"live-cache-error", message:String(error)}); }
        }
        return send(res,200,{...result,complete:false,exact:false,distanceExact:false,selection:"time-budget-play",
          ...identity});
      }
      // The published target is a scoring limit, not a bound on resistance.
      // After a missed mate, still compare defenses across the supported range.
      if (options.defense) options.maxPly = Math.max(12, options.maxPly);
      context.sideToMove = position.color;
      if (input.stream === true && ["answer","background-answer"].includes(input.purpose)) {
        // Persist display candidates separately; never promote a PV to an all-replies proof.
        logTsume("info",{event:"live-answer-start",...context,generation,background:options.background});
        res.writeHead(200,{"Content-Type":"application/x-ndjson; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no"});
        res.flushHeaders?.();
        const identity={generation,requestId:context.requestId,problemId:context.problemId,currentSfen:input.sfen,playedPly:0};
        let latest={status:"unknown",pv:[],complete:false,reason:"awaiting-pv"},closed=false,lastSent="";
        const update=(sample, persist = true)=>{
          const replay=position.clone(),pv=[];
          for(const usi of (sample.pv||[]).slice(0,options.maxPly)){
            const move=replay.createMoveByUSI(usi),attacking=replay.color===attacker;
            if(!move||!replay.isValidMove(move)||!replay.doMove(move)||attacking&&!replay.checked)break;
            pv.push(usi);
          }
          if(!pv.length)return;
          const checked=validateMatePv(input.sfen,pv,{attacker,maxPly:options.maxPly});
          if(latest.status==="mate"&&!checked.valid)return;
          latest={status:checked.valid?"mate":"unknown",pv,distance:checked.valid?checked.distance:undefined,
            nodes:Number(sample.nodes||0),depth:sample.depth,complete:false,exact:false,distanceExact:false,reason:"live-answer",
            source:sample.source || "usi",engineName:sample.engineName};
          if (persist) {
            try { store.putLiveAnalysis?.(input.sfen, options.maxPly, attacker, engineKey, latest); }
            catch (error) { logTsume("error", {event:"live-cache-error", requestId:context.requestId,message:String(error)}); }
          }
          publish("update");
        };
        const publish=(type)=>{
          if(closed||res.destroyed)return;
          const result={...latest,...identity,...(latest.status==="unknown"?{failure:{code:"ANALYZING",userMessage:"読み筋を解析中です。",retryable:false}}:{})};
          const key=JSON.stringify(result);
          if(type==="update"&&key===lastSent)return;
          lastSent=key;res.write(JSON.stringify({type,result})+"\n");
        };
        let cached;
        try { cached=store.getLiveAnalysis?.(input.sfen,options.maxPly,attacker,engineKey); }
        catch (error) { logTsume("error", {event:"live-cache-error",message:String(error)}); }
        if (cached?.pv?.length) update(cached, false);
        else update({pv:storedProblem?.solution||[],source:"problem-solution"}, false);
        if (input.purpose === "answer" && latest.pv.length && !input.force) {
          res.end(JSON.stringify({type:"result",result:{...latest,...identity,
            ...(latest.status==="unknown"?{failure:{code:"ANALYZING",userMessage:"保存済みの読み筋です。詰みは未確定です。",retryable:false}}:{})}})+"\n");
          return;
        }
        const disconnect=()=>{if(res.writableEnded)return;closed=true;engineFallback?.cancelTsume?.(generation);};
        res.once?.("close",disconnect);
        try {
          if(!engineFallback?.solveTsumeFallback)throw new TsumeError("ENGINE_DISCONNECTED",undefined,context);
          const result=await engineFallback.solveTsumeFallback({generation,sfen:input.sfen,attacker,context,onUpdate:update,
            options:{...options,liveAnswer:true,timeoutMs:Math.max(3_000,Math.min(60_000,options.timeoutMs))}});
          update(result);
        } catch(error) {
          const failure=publicTsumeError(classifyTsumeError(error,context));
          logTsume("error",{event:"live-answer-error",requestId:context.requestId,problemId:context.problemId,generation,code:failure.code,message:failure.userMessage});
          latest={...latest,failure,reason:"analysis-error"};
        }
        if(!closed&&!res.destroyed){
          res.end(JSON.stringify({type:"result",result:{...latest,...identity,
            ...(latest.status==="unknown"?{failure:latest.failure||{code:"TIMEOUT",userMessage:latest.pv.length?"解析を終了しました。":"読み筋を取得できませんでした。",retryable:true}}:{})}})+"\n");
        }
        logTsume("info",{event:"live-answer-end",requestId:context.requestId,generation,status:latest.status,nodes:latest.nodes||0,closed});
        res.off?.("close",disconnect);
        return;
      }
      if (options.defense && storedProblem?.matePly === context.targetPly && context.playedPly > 0
        && context.targetPly - context.playedPly >= 2) {
        options.escapeWithinPly = context.targetPly - context.playedPly;
      }
      if (input.verify && !options.defense && Array.isArray(storedProblem?.solution) && storedProblem.solution.length) {
        try {
          if (validateMatePv(position, storedProblem.solution, { attacker, maxPly:options.maxPly }).valid) options.preferredPv = [...storedProblem.solution];
        } catch {}
      }
      logTsume("info", { event:"solve-request", ...context, generation, purpose:input.purpose || "analysis", attacker, policy,
        timeoutMs:options.timeoutMs, nodeLimit:options.nodeLimit, totalBudgetMs, fallbackReserveMs });
      let readyState = null;
      if (input.purpose === "hint" && !input.force && !input.verify) {
        try {
          const cached = store.getLiveAnalysis?.(input.sfen, options.maxPly, attacker, engineKey);
          if (cached?.status === "mate" && validateMatePv(position, cached.pv, {attacker,maxPly:options.maxPly}).valid) {
            return send(res, 200, {...cached,generation,requestId:context.requestId,problemId:context.problemId,
              currentSfen:input.sfen,playedPly:context.playedPly});
          }
        } catch (error) { logTsume("error", {event:"live-cache-error",message:String(error)}); }
      }
      // Only an independently verified saved PV is reusable as an answer.
      // but it does not prove that a defender move is the longest resistance.
      // Defense always goes through the all-legal-replies minimax/cache path.
      const singleReplyShortcut=options.defense && !engineOnly && context.legalReplies<2 && input.confirmAttack !== true;
      const savedSolution=allowStoredData && !options.defense && !input.force && !input.verify && !singleReplyShortcut ? storedSolutionForRequest(storedProblem,input,options,attacker) : null;
      if(allowStoredData && options.defense && context.legalReplies>=2){
        options.preferredPv=savedSolution?.pv||[];
        options.knownRootMoves=[];
        for(const move of context.legalMoves){
          const child=applyUsiMove(position,move),started=performance.now();
          try {
            const maxChildPly=Math.max(1,options.maxPly-1);
            const exact=store.getCache(child.sfen,maxChildPly,attacker,true,"iterative-shortest",options);
            const proof=store.getCache(child.sfen,maxChildPly,attacker,false,"defense-proof-v1",options);
            const cached=exact?.complete===true&&exact.distanceExact===true ? exact : proof;
            const reusableProof=cached?.complete===true&&cached.status==="mate"&&cached.allRepliesComplete===true
              &&["first-proof","shortest-mate","longest-resistance"].includes(cached.selection);
            if(cached?.complete===true&&["mate","nomate"].includes(cached.status)
              && (cached.status !== "nomate" || cached.depthLimited === false)
              &&(cached.distanceExact===true||reusableProof))options.knownRootMoves.push({...cached,move,pv:[move,...cached.pv],distance:cached.distance==null?undefined:cached.distance+1});
          }catch{}finally{timings.cacheReadMs+=performance.now()-started;}
        }
      }
      let result = singleReplyShortcut ? {...solveTsumeDefense(position,{...options,attacker}),source:"internal"}
        : savedSolution || null, cacheWarning = null, attempts = [], cacheSeed = null;
      if (result) attempts = [{ stage:0, source:result.source||"problem-solution", status:result.status, reason:null, nodes:0, elapsedMs:0 }];
      if (allowStoredData && !result) {
        context.phase = "cache-read";
        try {
          const started=performance.now();
          const cached = store.getCache(input.sfen, options.maxPly, attacker, iterative, policy, options);
          timings.cacheReadMs+=performance.now()-started;
          const seed = cached || (input.verify ? store.getCacheSeed?.(input.sfen, options.maxPly, attacker, iterative, policy) : null);
          if (input.verify && ((cached && !isCompleteTsumeResult(cached)) || (!cached && seed))) {
            cacheSeed = seed;
            result = null;
          } else {
            result = cached ? { ...cached, source:"cache" } : cached;
            if(options.defense && !reusableDefenseCache(result))result=null;
          }
          if (cacheSeed) {
            options.preferredPv = Array.isArray(cacheSeed.pv) ? cacheSeed.pv : options.preferredPv;
            options.knownRootMoves = Array.isArray(cacheSeed.rootMoves) ? cacheSeed.rootMoves : options.knownRootMoves;
            attempts = [{ stage:0, source:"cache", status:cacheSeed.status, reason:"partial-cache-seed", nodes:Number(cacheSeed.nodes || 0), elapsedMs:0 }];
          }
        }
        catch (error) {
          cacheWarning = publicTsumeError(classifyTsumeError(error, { ...context, phase:"cache-read" }));
          logTsume("error", { event:"cache-error", ...context, code:cacheWarning.code, message:error instanceof Error ? error.message : String(error) });
        }
      }
      if ((!result || input.force) && !singleReplyShortcut) {
        const engineBefore = engineFallback?.diagnostics?.();
        if (input.purpose === "answer" && input.force === true && !options.background && engineBefore?.available && engineFallback?.prepareTsume) {
          // Explicit answer requests are foreground work. Preanalysis also
          // uses purpose=answer, but must enter the cancellable USI queue first
          // so a live board request can take priority while the engine is busy.
          context.phase = "engine-ready";
          readyState = await engineFallback.prepareTsume(context);
          logTsume("info", { event:"engine-ready", ...context, generation, waitedMs:readyState.waitedMs, restarted:readyState.restarted });
        } else if (engineBefore?.available && !engineBefore.connected && engineFallback?.waitForReady) {
          context.phase = "engine-ready";
          readyState = await engineFallback.waitForReady(context);
          logTsume("info", { event:"engine-ready", ...context, generation, waitedMs:readyState.waitedMs, restarted:readyState.restarted });
        }
        context.phase = "search";
        // 詰将棋専用エンジンで先に詰み手順を探し、内部の解図器が読む順番に使う（証明が早く終わる）。
        // 解図器が時間内に確定できなかったときは、この手順（validateMatePv で確かめた詰み手順）を解析ソフトの読み筋と同じ扱いで返す。
        const mateEngine = !options.defense && !engineOnly ? sharedMateEngine : null;
        let mateEngineResult = null;
        if (mateEngine) {
          const started = performance.now();
          const found = await mateEngine.mate(input.sfen, { timeoutMs: Math.max(200, Math.min(3000, Math.floor((totalBudgetMs || options.timeoutMs || 5000) / 3))), maxLen: options.maxPly });
          timings.mateEngineMs = performance.now() - started;
          const checked = found.status === "mate" ? validateMatePv(position, found.pv, { attacker, maxPly: options.maxPly }) : { valid: false };
          if (checked.valid) {
            if (!options.preferredPv?.length) options.preferredPv = [...checked.pv];
            mateEngineResult = { status: "mate", distance: checked.distance, pv: checked.pv, nodes: 0, complete: true, distanceExact: false, selection: "first-proof",
              source: "mate-engine", solver: MATE_ENGINE_NAME, engineName: MATE_ENGINE_NAME, engineVersion: "1.1.0+MaxMateLen" };
          }
          logTsume("info", { event: "mate-engine", ...context, generation, status: found.status, length: found.pv.length, valid: checked.valid, elapsedMs: found.ms });
        }
        const searched = await solveTsumeWithRetry({ service, generation, sfen:input.sfen, options:{ ...options, iterative }, engineOnly, autoRetry:input.autoRetry === true,
          totalBudgetMs, fallbackReserveMs,
        fallback:input.allowEngineFallback === false ? null : async (payload) => {
            if (!engineFallback?.solveTsumeFallback) throw new TsumeError("ENGINE_DISCONNECTED", undefined, context);
            return engineFallback.solveTsumeFallback({ ...payload, attacker, context });
          },
          cancelFallback:() => engineFallback?.cancelTsume?.(generation),
          onAttempt:(attempt) => logTsume("info", { event:`search-${attempt.type}`, ...context, generation, ...attempt }) });
        result = searched.result; attempts = [...attempts, ...searched.attempts];
        if (mateEngineResult && result?.status === "unknown") {
          result = mateEngineResult;
          attempts = [...attempts, { stage: attempts.length + 1, source: "mate-engine", status: "mate", reason: null, nodes: 0, elapsedMs: Math.round(timings.mateEngineMs || 0) }];
        }
        if (!result || !["mate", "nomate", "unknown", "forced"].includes(result.status)) throw new TsumeError("UNKNOWN_SEARCH_RESULT", "ソルバーが結果を返しませんでした", context);
        if(options.defense){
          for(const reply of result.rootMoves||[]){
            const exact=reply.complete===true&&reply.distanceExact===true&&["mate","nomate"].includes(reply.status);
            const proof=reply.complete===true&&reply.status==="mate"&&reply.allRepliesComplete===true;
            if(!exact&&!proof)continue;
            const started=performance.now();
            try{store.putCache(applyUsiMove(position,reply.move).sfen,Math.max(1,options.maxPly-1),{...reply,pv:reply.pv.slice(1),distance:reply.distance==null?undefined:reply.distance-1},attacker,exact,exact?"iterative-shortest":"defense-proof-v1",options);}
            catch(error){logTsume("error",{event:"cache-error",...context,message:String(error)});}
            finally{timings.cacheWriteMs+=performance.now()-started;}
          }
        }
        if (result.status !== "unknown" && result.selection !== "bounded-escape") {
          context.phase = "cache-write";
          const usedLimits = attempts.at(-1) || options;
          try { const started=performance.now();store.putCache(input.sfen, options.maxPly, result, attacker, iterative, policy, usedLimits);timings.cacheWriteMs+=performance.now()-started; }
          catch (error) {
            cacheWarning = publicTsumeError(classifyTsumeError(error, { ...context, phase:"cache-write" }));
            logTsume("error", { event:"cache-error", ...context, code:cacheWarning.code, message:error instanceof Error ? error.message : String(error) });
          }
        }
        if (searched.fallbackError) context.fallbackError = classifyTsumeError(searched.fallbackError, { ...context, phase:"usi-fallback" });
      } else if (!attempts.length) {
        attempts = [{ stage:0, source:"cache", status:result.status, reason:result.reason || null, nodes:Number(result.nodes || 0), elapsedMs:0 }];
      }
      if (typeof input.problemId === "string" && input.verify && input.purpose !== "hint") {
        context.phase = "verify-write";
        try { store.verifyProblem(input.problemId, result); }
        catch (error) {
          cacheWarning = publicTsumeError(classifyTsumeError(error, { ...context, phase:"verify-write" }));
          logTsume("error", { event:"cache-error", ...context, code:cacheWarning.code, message:error instanceof Error ? error.message : String(error) });
        }
      }
      context.phase = "search-result";
      if (options.defense && context.legalReplies > 1 && ["mate", "nomate"].includes(result.status)
        && !reusableDefenseCache(result) && !verifiedBoundedEscape(result, options, context) && result.selection !== "terminal") {
        result = { ...result, status:"unknown", complete:false, provisional:true,
          provisionalMove:result.pv?.[0], reason:"incomplete", selection:"time-budget-candidate" };
      }
      let failure = result.status === "unknown"
        ? publicTsumeError(context.fallbackError || new TsumeError(failureCodeForResult(result), undefined, context))
        : null;
      if (failure && options.defense && ["depth-limit", "incomplete"].includes(result.reason)) {
        failure = { ...failure, userMessage:"最長の応手を確定できませんでした。現在の局面を保持しています。再解析してください。" };
      }
      if (failure && input.purpose === "hint" && failure.code === "TIMEOUT") {
        failure = { ...failure, userMessage:"制限時間内にヒントを確定できませんでした。一手戻すか、もう一度ヒントを試してください。" };
      }
      if (failure && input.purpose === "answer" && failure.userMessage.includes("応手")) {
        failure = { ...failure, userMessage:"制限時間内に解答手順を確定できませんでした。探索範囲を広げて再解析できます。" };
      }
      context.phase = "response";
      logTsume("info", { event:"solve-response", ...context, generation, status:result.status, reason:result.reason || null,
        distance:result.distance ?? null, nodes:Number(result.nodes || 0), attempts:attempts.length, code:failure?.code || null });
      const diagnostics = { timings:{...timings,apiMs:performance.now()-apiStarted,legalGenerationMs:context.legalGenerationMs||0},legalMoves:context.legalMoves, api:"POST /api/tsume/solve", initialSfen:context.initialSfen, currentSfen:context.currentSfen,
        targetPly:Number.isInteger(Number(input.targetPly)) ? Number(input.targetPly) : options.maxPly,
        playedPly:context.playedPly, remainingTargetPly:options.maxPly, sideToMove:context.sideToMove, attacker,
        maxPly:options.maxPly, timeoutMs:options.timeoutMs, nodeLimit:options.nodeLimit,
        totalBudgetMs, fallbackReserveMs, engineReadyWaitMs:Number(readyState?.waitedMs || 0), engineStopReadyMs:Number(context.engineStopReadyMs||0),engineQueueWaitMs:Number(context.engineQueueWaitMs||0), engineRestarted:Boolean(readyState?.restarted),
        engine:engineFallback?.diagnostics?.() || { connected:false, commands:[], receivedPv:[] } };
      return send(res, 200, { ...result, generation, requestId:context.requestId, problemId:context.problemId, currentSfen:context.currentSfen, playedPly:context.playedPly, attempts, diagnostics,
        ...(failure ? { failure } : {}), ...(cacheWarning ? { warning:cacheWarning } : {}) });
    }
    if (route === "cancel" && req.method === "POST") { const input = await readBody(req), generation=String(input.generation || ""); service.cancel(generation, ["position-change", "navigation", "superseded"].includes(input.reason) ? input.reason : "requested"); engineFallback?.cancelTsume?.(generation); return send(res, 200, { ok: true }); }
    if (route === "extraction" && req.method === "GET") return send(res, 200, extraction.getState());
    if (route === "extraction" && req.method === "POST") { const input = await readBody(req); return send(res, 202, extraction.start({ ...optionsFrom(input), problemLimit: input.problemLimit })); }
    if (route === "extraction" && req.method === "DELETE") return send(res, 200, extraction.cancel());
    if (route === "public-import" && req.method === "GET") return send(res, 200, publicImport.getState());
    if (route === "public-import" && req.method === "POST") { const input=await readBody(req); return send(res,202,publicImport.start({plies:Array.isArray(input.plies)?input.plies.slice(0,5):[7,9,11],count:Math.min(1000,Math.max(1,Number(input.count||1000))),verify:false})); }
    if (route === "public-import" && req.method === "DELETE") return send(res,200,publicImport.cancel());
    return send(res, 404, { error: "Not Found" });
  } catch (error) {
    const classified = classifyTsumeError(error, context), body = publicTsumeError(classified, context);
    logTsume("error", { event:"solve-error", ...context, code:classified.code, retryable:classified.retryable,
      message:classified.message, stack:classified.workerStack || classified.stack });
    return send(res, classified.status || 500, body);
  }
}
