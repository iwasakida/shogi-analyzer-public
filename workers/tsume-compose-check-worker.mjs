import { parentPort, workerData } from "node:worker_threads";
import { analyzeThreePly, buildPosition, isPlainCompose, needsComposeReview, problemFromSfen, scoreProblem } from "../lib/tsume-compose.mjs";
import { analyzeLong, scoreLong } from "../lib/tsume-compose-long.mjs";
import { setMateCheck } from "../lib/tsume-compose-long.mjs";
import { createSyncMateCheck } from "../lib/tsume-mate-engine-sync.mjs";

// 詰将棋専用エンジンで、確定した不合格（不詰・短い詰み）を重い探索の前に落とす（docs/tsume-compose/mate-engine.md）
setMateCheck(createSyncMateCheck());

try {
  const { sfen, ply, solution } = workerData;
  const problem = problemFromSfen(sfen), position = buildPosition(problem);
  if (!position || (ply > 1 && isPlainCompose(sfen, solution))) parentPort.postMessage({ ok: false, reason: "illegal-or-plain" });
  else {
    const result = ply === 3 ? analyzeThreePly(position) : analyzeLong(position, ply, { nodeLimit: 300000 });
    const moves = result.ok ? (ply === 3 ? [result.first, result.reply, result.final] : result.moves) : [];
    parentPort.postMessage({ ok: result.ok === true && result.pv?.join(" ") === solution.join(" "), reason: result.reason || null,
      condition7Review: Boolean(result.condition7Review), condition15Review: result.ok ? needsComposeReview(moves) : false, pv: result.pv || [],
      quality: result.ok ? (ply === 3 ? scoreProblem(problem, result) : scoreLong(problem, result)) : null });
  }
} catch (error) { parentPort.postMessage({ ok: false, reason: "error", message: error.message }); }
