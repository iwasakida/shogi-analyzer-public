// 未操作時の好手問題の作成（2026-11-28 ユーザー判断: バックグラウンド作成で好手問題も作る）。
// 必死問題と同じく、詰将棋の作成と並行して1回（ROUND_SECONDS 秒）ずつ回す。回ごとに将棋ソフトを起動し、
// 回の終わりか、利用者が操作を始めたとき（signal）にすぐ止める。作り方は手動のスクリプトと同じ（lib/koushu-runner.mjs）。
import { createKoushuEngine, KoushuGenerator } from "./koushu-runner.mjs";

import { macIdleMilliseconds } from "./idle-analysis.mjs";
import { playableKoushu, readKoushuProblems } from "./koushu-generate.mjs";
import { reviewDB, reviewOne } from "./koushu-review.mjs";

export const KOUSHU_IDLE_THREADS = 3;
export const KOUSHU_ROUND_SECONDS = 300;
/** 調べる棋譜がなくなったあと、新しいプロ棋譜が取り込まれていないか確かめる間隔 */
export const KOUSHU_RECHECK_MS = 60 * 60 * 1000;

export class KoushuComposeIdle {
  constructor({ problemsFile, stateFile, logFile, proFile, dataRoot, projectDir, env = process.env, enabled = () => true,
    reviewEnabled, prioritizeReview = false, idle = macIdleMilliseconds, threads = KOUSHU_IDLE_THREADS, roundSeconds = KOUSHU_ROUND_SECONDS, recheckMs = KOUSHU_RECHECK_MS, createEngine = createKoushuEngine }) {
    Object.assign(this, { dataRoot, projectDir, env, enabled, reviewEnabled, prioritizeReview, idle, threads, roundSeconds, recheckMs, createEngine });
    this.preferReview = true;
    this.generator = new KoushuGenerator({ problemsFile, stateFile, logFile, proFile });
    this.running = null; this.engine = null; this.current = "";
    this.stats = { rounds: 0, added: 0, examined: 0, finished: false, finishedAt: 0, lastError: "" };
  }
  getState() { return { ...this.stats, running: Boolean(this.running), current: this.current }; }
  /** 実行中の回を止める（利用者が操作を始めたときなど）。将棋ソフトはすぐ終了する。 */
  abort() { this.roundLimit?.abort(); this.engine?.kill(); }
  /** 1回分を作る。作業したら true。同時に2回は動かさない（動いていれば、その回の終わりを待つ）。 */
  step(signal, onLabel = () => {}) {
    if (this.running) return this.running;
    this.running = this.round(signal, onLabel).finally(() => { this.running = null; this.engine = null; this.current = ""; });
    return this.running;
  }
  async round(signal, onLabel) {
    if (!this.enabled() || signal?.aborted) return false;
    if ((!this.reviewEnabled || this.reviewCheckedAt > Date.now() - this.recheckMs) && this.stats.finished && Date.now() - this.stats.finishedAt < this.recheckMs) return false;
    // 手動のスクリプトが動いているときは、そちらに任せる
    if (!await this.generator.lock()) return false;
    const roundLimit = this.roundLimit = new AbortController();
    const roundSignal = signal ? AbortSignal.any([signal, roundLimit.signal]) : roundLimit.signal;
    const stop = () => this.engine?.kill();
    roundSignal.addEventListener("abort", stop, { once: true });
    let roundTimer, idleTimer;
    try {
      const engine = this.engine = await this.createEngine({ dataRoot: this.dataRoot, projectDir: this.projectDir, env: this.env, threads: this.threads });
      if (roundSignal.aborted) return false;
      await engine.init();
      const roundMs = this.roundSeconds * 1000;
      const deadline = Date.now() + roundMs;
      roundTimer = setTimeout(() => roundLimit.abort(), roundMs);
      if (this.reviewEnabled?.() && (this.prioritizeReview || this.preferReview || this.stats.finished) && await this.idle() >= 300000) {
        const db = reviewDB(this.dataRoot);
        try {
          const problems = playableKoushu(await readKoushuProblems(this.generator.problemsFile));
          const pending = problems.filter(p => !db.get(p).ready);
          // 単一正解かを先に確認し、応手の資料は次の巡回で集める。
          const needsRoot = pending.filter(p => !db.get(p).root);
          const rootOnly = needsRoot.length > 0;
          this.stats.review = { total: problems.length, ready: problems.length - pending.length };
          this.reviewCheckedAt = pending.length ? 0 : Date.now();
          if (pending.length) {
            this.preferReview = false;
            idleTimer = setInterval(async () => {
              try {
                if (!this.reviewEnabled() || await this.idle() < 300000) roundLimit.abort();
              } catch { roundLimit.abort(); }
            }, 2000);
            for (const p of (rootOnly ? needsRoot : pending)) {
              if (roundSignal.aborted || Date.now() >= deadline) break;
              try {
                const done = await reviewOne(p, db, engine, { signal: roundSignal, deadline, threads: this.threads, rootOnly,
                  label: label => { this.current = label; onLabel(label); } });
                if (!done) break;
                if (!rootOnly) this.stats.review.ready++;
              } catch (err) {
                if (roundSignal.aborted) return false;
                this.stats.lastError = String(err.message);
                console.warn("[KoushuReview]", p.id, err.message);
              }
            }
            return true;
          }
        } finally { db.close(); }
      }
      this.preferReview = true;
      if (this.stats.finished && Date.now() - this.stats.finishedAt < this.recheckMs) return false;
      const result = await this.generator.run(engine, { deadline, signal: roundSignal,
        onLabel: (label) => { this.current = label; onLabel(label); },
        onAccepted: (problem, game) => console.log(`[Koushu] 好手問題を追加 ${problem.id} ${game.blackName} 対 ${game.whiteName} ${problem.ply}手目`) });
      if (result.added) this.reviewCheckedAt = 0;
      this.stats.rounds += 1; this.stats.added += result.added; this.stats.examined += result.examined; this.stats.finished = result.finished; this.stats.finishedAt = result.finished ? Date.now() : 0; this.stats.lastError = "";
      return result.examined > 0;
    } catch (error) {
      if (error.name === "AbortError" || roundSignal.aborted) return false;
      this.stats.lastError = error.message;
      console.warn(`[Koushu] ${error.message}`);
      return false;
    } finally {
      clearInterval(idleTimer);
      clearTimeout(roundTimer);
      roundSignal.removeEventListener("abort", stop);
      if (this.engine) { if (roundSignal.aborted) this.engine.kill(); else await this.engine.quit().catch(() => this.engine?.kill()); }
      await this.generator.unlock();
    }
  }
}
