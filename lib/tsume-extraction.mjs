import { createMateWorker } from "./tsume-mate-engine-sync.mjs";

export class TsumeExtractionManager {
  constructor({ historyFile, dbFile, ownerId = null }) {
    this.historyFile = historyFile;
    this.dbFile = dbFile;
    this.ownerId = ownerId;
    this.worker = null;
    this.state = { status: "idle", processed: 0, total: 0, found: 0, skipped: 0 };
  }
  start(options = {}) {
    if (this.worker) return this.state;
    this.state = { status: "running", processed: 0, total: 0, found: 0, skipped: 0, startedAt: new Date().toISOString() };
    this.worker = createMateWorker(new URL("../workers/extract-history-worker.mjs", import.meta.url), { workerData: {
      historyFile: this.historyFile, dbFile: this.dbFile, ownerId: this.ownerId,
      maxPly: Math.min(31, Math.max(1, Number(options.maxPly || 21))),
      timeoutMs: Math.min(60000, Math.max(100, Number(options.timeoutMs || 5000))),
      nodeLimit: Math.min(2000000, Math.max(1000, Number(options.nodeLimit || 250000))),
      problemLimit: Math.min(10000, Math.max(1, Number(options.problemLimit || 1000))),
    }});
    const worker = this.worker;
    worker.on("message", (message) => {
      if (this.worker !== worker) return;
      if (message.type === "progress") this.state = { ...this.state, ...message };
      if (message.type === "done") { this.state = { ...this.state, ...message, status: "done", finishedAt: new Date().toISOString() }; this.worker = null; }
      if (message.type === "error") { this.state = { ...this.state, ...message, status: "error", finishedAt: new Date().toISOString() }; this.worker = null; }
    });
    worker.on("error", (error) => { if (this.worker !== worker) return; this.state = { ...this.state, status: "error", error: error.message }; this.worker = null; });
    return this.state;
  }
  cancel() {
    if (this.worker) this.worker.terminate().catch(() => {});
    this.worker = null;
    this.state = { ...this.state, status: "cancelled", finishedAt: new Date().toISOString() };
    return this.state;
  }
  getState() { return this.state; }
}
