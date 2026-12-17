import { parentPort } from "node:worker_threads";

parentPort.on("message", ({ generation, delayMs = 0 }) => {
  setTimeout(() => parentPort.postMessage({ type: "result", result: { status: "mate", generation, pv: [] } }), delayMs);
});
