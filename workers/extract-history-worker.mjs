import { createHash } from "node:crypto";
import { parentPort, workerData } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { Color, RecordFormatType, detectRecordFormat, importKIF, importKI2 } from "tsshogi";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { isCompleteTsumeResult } from "../lib/tsume-playback.mjs";
import { listLegalMoves, normalizePositionKey, parsePosition, solveTsumeIterative, TSUME_SOLVER_NAME, TSUME_SOLVER_VERSION, validatePosition } from "../lib/tsume-solver.mjs";
import { createSyncMateCheck } from "../lib/tsume-mate-engine-sync.mjs";
import { MATE_ENGINE_NAME } from "../lib/tsume-mate-engine.mjs";
import { PRACTICAL_MATE_VERSION, practicalEngineMate } from "../lib/tsume-practical-mate.mjs";

// ownerId: 利用者の対局から作る実戦詰将棋の持ち主（その人にだけ出す）。プロ棋譜からなら null（全員で共有）
// engineOnly: 解図器を使わず、詰将棋専用エンジンで手数が確定した minPly 手以上の詰みだけを拾う（処理済みの棋譜の見直し用）
const { historyFile, dbFile, maxPly, timeoutMs, nodeLimit, problemLimit, ownerId = null, engineOnly = false, minPly = 1, engineTimeoutMs = 3000 } = workerData;
const store = createTsumeStore(dbFile);
// 解図器は駒の多い実戦の局面で9手以上の詰みをほぼ確定できないので、長手数は専用エンジンで確定する（lib/tsume-practical-mate.mjs）。
// エンジンは王手のある局面で初めて起動する。
let mateCheck;
const engineMate = (position) => {
  if (mateCheck === undefined) mateCheck = createSyncMateCheck({ hashMb: 64 });
  return practicalEngineMate(position, { mateCheck, maxPly, timeoutMs: engineTimeoutMs });
};
let processed = 0, found = 0, skipped = 0, created = 0;
const rebuildPositions = (text) => {
  if (typeof text !== "string" || !text.trim()) return [];
  const normalized = text.replace(/\r\n?/g, "\n").trim(), format = detectRecordFormat(normalized);
  const record = format === RecordFormatType.KI2 ? importKI2(normalized) : importKIF(normalized);
  if (record instanceof Error) return [];
  const positions = []; record.goto(0); positions.push({ sfen: record.position.sfen });
  while (record.goForward()) positions.push({ sfen: record.position.sfen });
  record.goto(0); return positions;
};
try {
  const history = workerData.games || (workerData.game ? [workerData.game] : JSON.parse(await readFile(historyFile, "utf8")));
  const games = Array.isArray(history) ? history.filter(game => !game.deletedAt) : [];
  const prepared = games.map((game) => ({ game, positions: Array.isArray(game.positions) && game.positions.length ? game.positions : rebuildPositions(game.text) }));
  const total = prepared.reduce((sum, item) => sum + item.positions.length, 0);
  const seen = new Set();
  for (const item of prepared) {
    const { game, positions } = item;
    for (let index = positions.length - 1; index >= 0; index -= 1) {
      if (found >= problemLimit) break;
      processed += 1;
      const sfen = positions[index]?.sfen;
      try {
        const key = normalizePositionKey(sfen);
        if (seen.has(key)) { skipped += 1; continue; }
        seen.add(key);
        const position = parsePosition(sfen);
        if (!validatePosition(position) || listLegalMoves(position).length === 0) { skipped += 1; continue; }
        let result = engineOnly ? null : store.getCache(sfen, maxPly, position.color, true), engine = null;
        if (!isCompleteTsumeResult(result)) {
          result = null;
          // 9手以上はエンジンの確定を使う。エンジンが詰まないと確定した局面は解図器にかけない。
          // 短い詰みと、エンジンで決められない局面は今までどおり解図器で解き、解図器も決められなければエンジンの確定を使う。
          const verdict = engineMate(position);
          if (verdict?.status === "mate" && (verdict.distance >= 9 || engineOnly)) engine = verdict;
          else if (verdict?.status !== "nomate" && !engineOnly) {
            result = solveTsumeIterative(position, { attacker: position.color, maxPly, timeoutMs, nodeLimit });
            store.putCache(sfen, maxPly, result, position.color, true);
            if (!isCompleteTsumeResult(result) && verdict?.status === "mate") engine = verdict;
          }
        }
        const solved = engine?.status === "mate" ? { distance: engine.distance, pv: engine.pv, engineName: MATE_ENGINE_NAME, engineVersion: PRACTICAL_MATE_VERSION,
            conditions: { maxPly, engineTimeoutMs, method: "mate-engine-bounds" } }
          : isCompleteTsumeResult(result) && result.status === "mate" ? { distance: result.distance, pv: result.pv, engineName: TSUME_SOLVER_NAME, engineVersion: TSUME_SOLVER_VERSION,
            conditions: { maxPly, timeoutMs, nodeLimit, iterative: true } } : null;
        if (solved && solved.distance > 0 && solved.distance <= maxPly && solved.distance >= minPly) {
          const id = `tp_${createHash("sha256").update(key).digest("hex").slice(0,24)}`;
          const existing = store.get(id);
          store.upsertProblem({ sfen, attacker: position.color === Color.WHITE ? "white" : "black", matePly: solved.distance,
            sourceType: "history", sourceId: game.id || null, sourceName: game.source || `${game.blackName || "先手"} 対 ${game.whiteName || "後手"}`, blackName: game.blackName || "", whiteName: game.whiteName || "",
            sourcePly: workerData.sourcePly ?? index, engineName: solved.engineName, engineVersion: solved.engineVersion,
            conditions: solved.conditions, solution: solved.pv, verifiedStatus: "verified", ownerId });
          found += 1;
          if (!existing) created += 1;
        }
      } catch { skipped += 1; }
      if (processed % 5 === 0) parentPort.postMessage({ type: "progress", processed, total, found, skipped, current: game.source || game.id || "棋譜" });
    }
    if (found >= problemLimit) break;
  }
  parentPort.postMessage({ type: "done", processed, total, found, skipped, created });
} catch (error) {
  parentPort.postMessage({ type: "error", error: error instanceof Error ? error.message : String(error), processed, found, skipped });
} finally {
  mateCheck?.close?.();
  store.close();
}
