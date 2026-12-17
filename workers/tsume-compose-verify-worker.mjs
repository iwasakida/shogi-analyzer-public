import { parentPort, workerData } from "node:worker_threads";
import { confirmWithSolver, inspectComposition } from "../lib/tsume-compose-verify.mjs";
import { planRescore, planReview } from "../lib/tsume-compose-review.mjs";
import { setMateCheck } from "../lib/tsume-compose-long.mjs";
import { createSyncMateCheck } from "../lib/tsume-mate-engine-sync.mjs";

// 詰将棋専用エンジンで、確定した不合格（不詰・短い詰み）を重い探索の前に落とす（docs/tsume-compose/mate-engine.md）
setMateCheck(createSyncMateCheck());

try { parentPort.postMessage(workerData.mode === "confirm" ? confirmWithSolver({ ...workerData, mode: workerData.confirmMode }) : workerData.mode === "review" ? planReview(workerData) : workerData.mode === "rescore" ? planRescore(workerData) : inspectComposition(workerData)); }
catch (error) { parentPort.postMessage({ ok: false, reason: "error", message: error.message, incomplete: true }); }
