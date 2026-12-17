import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export class TsumeComposeManager {
  constructor({ directory }) {
    this.directory = directory; mkdirSync(directory, { recursive: true });
    this.file = join(directory, "compose-job.json"); this.raw = join(directory, "compose-candidates.jsonl");
    this.batchFile = join(directory, "compose-batch.json");
    this.child = null;
    try { this.state = JSON.parse(readFileSync(this.file, "utf8")); } catch { this.state = { status: "idle", candidates: [] }; }
    try { this.batch = JSON.parse(readFileSync(this.batchFile, "utf8")); } catch { this.batch = { status: "idle" }; }
    if (["running", "cancelling"].includes(this.batch.status)) { this.batch.status = "interrupted"; this.saveBatch(); }
    if (["running", "cancelling"].includes(this.state.status)) { this.state.status = "interrupted"; this.state.candidates = this.readCandidates(); this.save(); }
  }
  readCandidates() {
    try { return readFileSync(this.raw, "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }).sort((a, b) => Number(b.score || 0) - Number(a.score || 0)).slice(0, this.state.count || 100); } catch { return this.state.candidates || []; }
  }
  save() {
    const value = JSON.stringify(this.state), temp = `${this.file}.tmp`;
    if (this.state.id) { const archive = join(this.directory, `job-${this.state.id}.json`), pending = `${archive}.tmp`; writeFileSync(pending, value); renameSync(pending, archive); }
    writeFileSync(temp, value); renameSync(temp, this.file);
  }
  getState() { return this.child ? { ...this.state, candidates: this.readCandidates() } : this.state; }
  saveBatch() { const temp = `${this.batchFile}.tmp`; writeFileSync(temp, JSON.stringify(this.batch)); renameSync(temp, this.batchFile); }
  getBatch() { return this.batch; }
  // ply は手数か "all"（全作品）。verify は checked / failed / incomplete（旧形式の真偽値も可）を返す。
  startBatch(ply, problems, verify, { onFail = "none" } = {}) {
    if (["running", "cancelling"].includes(this.batch.status)) throw new Error("一括検証中です");
    if (ply !== "all" && ![1, 3, 5, 7, 9, 11, 13].includes(ply)) throw new Error("手数が不正です");
    const id = randomUUID(); this.batch = { id, status: "running", ply, onFail, total: problems.length, processed: 0, checked: 0, failed: 0, incomplete: 0, failedIds: [], startedAt: new Date().toISOString() }; this.saveBatch();
    void (async () => {
      for (const problem of problems) {
        if (this.batch.id !== id || this.batch.status !== "running") break;
        let status = "incomplete"; try { const result = await verify(problem); status = result === true ? "checked" : result === false ? "incomplete" : result; } catch {}
        if (this.batch.id !== id) return;
        if (!["checked", "failed"].includes(status)) status = "incomplete";
        this.batch.processed += 1; this.batch[status] += 1; if (status === "failed") this.batch.failedIds.push(problem.id); this.saveBatch();
      }
      if (this.batch.id !== id) return;
      this.batch.status = this.batch.status === "cancelling" ? "cancelled" : "done"; this.batch.finishedAt = new Date().toISOString(); this.saveBatch();
    })().catch((error) => { if (this.batch.id === id) { this.batch.status = "error"; this.batch.error = error.message; this.saveBatch(); } });
    return this.batch;
  }
  cancelBatch() { if (this.batch.status === "running") { this.batch.status = "cancelling"; this.saveBatch(); } return this.batch; }
  exportData() {
    const jobs = readdirSync(this.directory).filter((name) => /^job-[a-f0-9-]{36}\.json$/i.test(name)).flatMap((name) => {
      try { return [JSON.parse(readFileSync(join(this.directory, name), "utf8"))]; } catch { return []; }
    });
    const current = this.getState();
    if (current.id) { const index = jobs.findIndex((job) => job.id === current.id); if (index >= 0) jobs[index] = current; else jobs.push(current); }
    return { version: 1, jobs, batch: this.batch };
  }
  importData(data) {
    if (!data || data.version !== 1 || !Array.isArray(data.jobs) || data.jobs.length > 10000) throw new Error("作品作成バックアップの形式が不正です");
    for (const job of data.jobs) {
      if (!job || !/^[a-f0-9-]{36}$/i.test(job.id || "") || !Array.isArray(job.candidates) || job.candidates.length > 100) throw new Error("作品作成履歴の形式が不正です");
    }
    for (const job of data.jobs) {
      const path = join(this.directory, `job-${job.id}.json`);
      if (!existsSync(path)) writeFileSync(path, JSON.stringify({ ...job, status: ["running", "cancelling"].includes(job.status) ? "interrupted" : job.status }), { flag: "wx" });
    }
    if (data.batch && typeof data.batch === "object" && !Array.isArray(data.batch) && this.batch.status === "idle") {
      this.batch = { ...data.batch, status: ["running", "cancelling"].includes(data.batch.status) ? "interrupted" : data.batch.status }; this.saveBatch();
    }
  }
  listJobs() { return this.exportData().jobs.map(({ id, status, ply, startedAt, candidates }) => ({ id, status, ply, startedAt, count: candidates?.length || 0 })).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))); }
  selectJob(id) {
    if (this.child) throw new Error("作成中は履歴を切り替えられません");
    if (!/^[a-f0-9-]{36}$/i.test(id || "")) throw new Error("履歴IDが不正です");
    const job = JSON.parse(readFileSync(join(this.directory, `job-${id}.json`), "utf8"));
    if (job.id !== id || !Array.isArray(job.candidates)) throw new Error("履歴の形式が不正です");
    this.state = { ...job, status: ["running", "cancelling"].includes(job.status) ? "interrupted" : job.status }; this.save(); return this.state;
  }
  recordCheck(jobId, index, sfen, result) {
    if (this.state.id !== jobId || this.state.candidates?.[index]?.sfen !== sfen) return false;
    this.state.checks ||= {};
    this.state.checks[index] = { ...result, checkedAt: new Date().toISOString() };
    this.save(); return true;
  }
  start(input = {}) {
    if (this.child) throw Object.assign(new Error("作成中です"), { status: 409 });
    const ply = Number(input.ply), seconds = Number(input.seconds || 60), count = Number(input.count || 10);
    if (![1, 3, 5, 7, 9, 11, 13].includes(ply) || !Number.isInteger(seconds) || seconds < 1 || seconds > 600 || !Number.isInteger(count) || count < 1 || count > 100) throw Object.assign(new Error("手数、時間または問題数が不正です"), { status: 400 });
    const candidateCount = Math.min(500, count * 5);
    let args = ["scripts/generate-tsume3.mjs"];
    if (ply === 1) args = ["scripts/generate-tsume-long.mjs", "--plies", "1"];
    if (ply > 3) {
      const inputFile = `data/tsume-composed-${ply - 2}.json`;
      if (!existsSync(inputFile)) throw Object.assign(new Error("逆算元の作品がありません"), { status: 400 });
      args = ["scripts/generate-tsume-backward.mjs", "--input", inputFile, "--plies", String(ply)];
    }
    args.push("--seconds", String(seconds), "--count", String(candidateCount), "--out", this.raw);
    writeFileSync(this.raw, "");
    this.state = { id: randomUUID(), status: "running", ply, count, startedAt: new Date().toISOString(), candidates: [] }; this.save();
    const child = spawn(process.execPath, args, { cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] }); this.child = child;
    let errors = ""; child.stderr.on("data", (chunk) => { errors = (errors + chunk).slice(-2000); });
    child.on("error", (error) => { if (this.child !== child) return; this.child = null; this.state = { ...this.state, status: "error", error: error.message }; this.save(); });
    child.on("exit", (code) => {
      if (this.child !== child) return; this.child = null;
      const candidates = this.readCandidates();
      this.state = { ...this.state, status: this.state.status === "cancelling" ? "cancelled" : code === 0 ? "done" : "error", candidates, error: code && this.state.status !== "cancelling" ? errors || `終了コード ${code}` : undefined, finishedAt: new Date().toISOString() }; this.save();
    });
    return this.state;
  }
  cancel() { if (this.child) { this.state.status = "cancelling"; this.child.kill("SIGTERM"); this.save(); } return this.state; }
}
