import { Worker } from "node:worker_threads";
import { TsumeError, classifyTsumeError } from "./tsume-errors.mjs";

export class TsumeService {
  constructor(workerUrl = new URL("../workers/tsume-solver-worker.mjs", import.meta.url)) {
    this.workerUrl = workerUrl;
    this.queue = [];
    this.active = null;
    this.idleWorker = null;
  }
  solve(payload) {
    return new Promise((resolve, reject) => {
      const job = { payload, resolve, reject, queuedAt:performance.now() };
      if (payload.background) this.queue.push(job);
      else {
        const firstBackground = this.queue.findIndex((queued) => queued.payload.background);
        if (firstBackground < 0) this.queue.push(job);
        else this.queue.splice(firstBackground, 0, job);
        // An invisible preanalysis/prefetch search must not consume the live
        // board's entire response budget while the player is waiting.
        if (this.active?.job.payload.background) this.cancel(this.active.job.payload.generation, "foreground-preempted");
      }
      this.#next();
    });
  }
  #next() {
    if (this.active || !this.queue.length) return;
    const job = this.queue.shift();
    const startedAt=performance.now(), queueWaitMs=startedAt-job.queuedAt;
    const worker = this.idleWorker || new Worker(this.workerUrl);
    this.idleWorker = null;
    worker.removeAllListeners();
    worker.ref();
    const active = { worker, job, settled:false };
    this.active = active;
    const finish = (kind, value) => {
      if (active.settled) return;
      active.settled = true;
      worker.removeAllListeners();
      if (kind === "resolve") {
        this.idleWorker = worker;
        worker.unref();
        worker.once("exit", () => { if (this.idleWorker === worker) this.idleWorker = null; });
      } else worker.terminate().catch(() => {});
      if (this.active === active) this.active = null;
      if (kind === "resolve") job.resolve(value); else job.reject(value);
      this.#next();
    };
    worker.once("message", (message) => {
      if (message.type === "result") return finish("resolve", {...message.result, queueWaitMs, workerElapsedMs:performance.now()-startedAt});
      const detail = message.error && typeof message.error === "object" ? message.error : { message:String(message.error || "詰み探索に失敗しました") };
      finish("reject", new TsumeError(detail.code || "ENGINE_PROTOCOL_ERROR", detail.message, {
        phase:detail.phase || "search", userMessage:detail.userMessage, retryable:detail.retryable, workerStack:detail.stack,
      }));
    });
    worker.once("error", (error) => finish("reject", classifyTsumeError(error, { phase:"worker" })));
    worker.once("exit", (code) => {
      if (!active.settled) finish("reject", new TsumeError("ENGINE_PROTOCOL_ERROR", `詰み探索Workerが結果を返さず終了しました (${code})`, { phase:"worker" }));
    });
    worker.postMessage({ type: "solve", ...job.payload });
  }
  cancel(generation, cancelReason = "requested") {
    this.queue = this.queue.filter((job) => {
      if (job.payload.generation !== generation) return true;
      job.resolve({ status: "unknown", pv: [], nodes: 0, reason: "cancelled", cancelReason });
      return false;
    });
    if (this.active?.job.payload.generation === generation) {
      const active = this.active;
      const { worker, job } = active;
      active.settled = true;
      worker.removeAllListeners();
      this.active = null;
      worker.terminate().catch(() => {});
      job.resolve({ status: "unknown", pv: [], nodes: 0, reason: "cancelled", cancelReason });
      this.#next();
    }
  }
}
