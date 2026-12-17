import { parentPort } from "node:worker_threads";
import { solveTsume, solveTsumeIterative, solveTsumeDefense } from "../lib/tsume-solver.mjs";
import { classifyTsumeError } from "../lib/tsume-errors.mjs";

let cancelled = new Set();
let defenseKey = "", searchMemo = new Map(), searchPreferred = new Map();

parentPort.on("message", (message) => {
  if (message.type === "cancel") {
    cancelled.add(message.generation);
    return;
  }
  if (message.type !== "solve") return;
  const { generation, sfen, options } = message;
  try {
    const key = options?.defense ? `${sfen}|${options.attacker}|${options.maxPly}` : "";
    if (!key || key !== defenseKey) { searchMemo.clear(); searchPreferred.clear(); }
    defenseKey = key;
    const reusedSearchEntries = searchMemo.size;
    // Leave time for the result to reach the server before its hard deadline.
    const remainingMs = Number.isFinite(message.deadlineAt) ? message.deadlineAt - Date.now() - Math.min(1000, (options?.timeoutMs ?? 1000) / 5) : null;
    if (remainingMs !== null && remainingMs <= 0) {
      parentPort.postMessage({ type:"result", generation, result:{status:"unknown",pv:[],reason:"timeout",complete:false,phase:"worker-start"} });
      return;
    }
    const result = (options?.confirmAttack ? solveTsume : options?.defense ? solveTsumeDefense : options?.iterative ? solveTsumeIterative : solveTsume)(sfen, {
      ...options,
      ...(key ? {searchMemo,searchPreferred} : {}),
      ...(remainingMs === null ? {} : {timeoutMs:Math.min(options?.timeoutMs ?? remainingMs, remainingMs)}),
      shouldCancel: () => cancelled.has(generation),
    });
    // One current-board checkpoint, bounded in memory; no incomplete verdicts
    // are cached. A retry resumes proven subtrees rather than starting over.
    for (const key of searchMemo.keys()) { if (searchMemo.size <= 150_000) break; searchMemo.delete(key); }
    for (const key of searchPreferred.keys()) { if (searchPreferred.size <= 20_000) break; searchPreferred.delete(key); }
    parentPort.postMessage({ type: "result", generation, result:{...result,reusedSearchEntries} });
  } catch (error) {
    const classified = classifyTsumeError(error, { phase:"search" });
    parentPort.postMessage({ type: "error", generation, error: {
      name: classified.name,
      code: classified.code,
      message: classified.message,
      userMessage: classified.userMessage,
      retryable: classified.retryable,
      phase: classified.phase,
      stack: error instanceof Error ? error.stack : undefined,
    } });
  } finally {
    cancelled.delete(generation);
  }
});
