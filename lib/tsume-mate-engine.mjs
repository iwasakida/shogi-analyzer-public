// 詰将棋専用エンジン（KomoringHeights、df-pn+、GPL-3.0）を USI の `go mate` で使う。
// engines/KomoringHeights にソースを置き、`make normal TARGET_CPU=M1 COMPILER=clang++` でビルドしたものを bin/ に置く。
// 手を加えた点: `MaxMateLen`（この手数以内の詰みだけを探し、無ければ nomate）を `go` のたびに読むようにした
// （source/engine/user-engine の engine_option.hpp・komoring_heights.*・user-search.cpp）。
//
// アプリの解図器（lib/tsume-solver.mjs）との関係（docs/tsume-compose/mate-engine.md）:
//   KomoringHeights は合駒をすべて1手に数える。アプリは無駄合を数えない（解図器 2.0.0）。
//   無駄合は「取ったあと同じ残り手数で詰む合駒」なので、アプリの詰み手数 ≤ KomoringHeights の詰み手数 になる。
//   したがって次の2つだけは確定した結果として使える。それ以外はアプリの解図器で確かめる。
//     ・KomoringHeights が不詰を証明した → アプリでも詰まない
//     ・KomoringHeights が N 手で詰めた → アプリでも N 手以内に詰む（手順は validateMatePv で確かめて使う）
import { spawn } from "node:child_process";
import { isMainThread } from "node:worker_threads";
import { accessSync, constants } from "node:fs";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

export const MATE_ENGINE_NAME = "KomoringHeights";
export const MATE_ENGINE_PATH = process.env.TSUME_MATE_ENGINE_PATH
  || fileURLToPath(new URL("../engines/KomoringHeights/bin/KomoringHeights", import.meta.url));

export function mateEngineAvailable(path = MATE_ENGINE_PATH) {
  if (process.env.TSUME_MATE_ENGINE === "off") return false;
  try { accessSync(path, constants.X_OK); return true; } catch { return false; }
}

/** `checkmate ...` の行を結果にする */
export function parseCheckmate(line) {
  const body = String(line).replace(/^checkmate\s*/, "").trim();
  if (body === "nomate") return { status: "nomate", pv: [] };
  if (body === "timeout" || body === "") return { status: "timeout", pv: [] };
  if (body === "notimplemented") return { status: "error", pv: [] };
  return { status: "mate", pv: body.split(/\s+/) };
}

/**
 * 1プロセスを順番に使う。`mate(sfen, { timeoutMs })` は { status: "mate"|"nomate"|"timeout"|"error", pv, ms } を返す。
 * 応答がなければ stop を送り、それでも返らなければプロセスを作り直す。
 */
export class MateEngine {
  constructor({ path = MATE_ENGINE_PATH, hashMb = 256, threads = 1, log = () => {} } = {}) {
    if (!isMainThread) throw new Error("MateEngine child processes must be owned by the main thread.");
    Object.assign(this, { path, hashMb, threads, log });
    this.proc = null; this.ready = null; this.exited = null; this.queue = Promise.resolve(); this.waiter = null; this.closed = false; this.maxLen = 0;
  }
  start() {
    if (this.ready) return this.ready;
    const proc = spawn(this.path, [], { stdio: ["pipe", "pipe", "ignore"] });
    this.proc = proc; this.maxLen = 0;
    this.exited = new Promise(resolve => proc.once("close", resolve));
    const lines = readline.createInterface({ input: proc.stdout });
    lines.on("line", (line) => { if (this.waiter?.test(line)) { const { resolve } = this.waiter; this.waiter = null; resolve(line); } });
    proc.on("exit", () => {
      if (this.proc !== proc) return;
      this.proc = null; this.ready = null;
      this.waiter?.reject(new Error("mate engine exited")); this.waiter = null;
    });
    proc.on("error", (error) => { this.waiter?.reject(error); this.waiter = null; });
    proc.stdin.on("error", () => {});
    // 待っていない間はプロセスがアプリやテストの終了を妨げないようにする（答えを待つ間はタイマーが生きている）
    proc.unref(); proc.stdin.unref?.(); proc.stdout.unref?.();
    this.ready = (async () => {
      this.send("usi"); await this.wait(/^usiok/, 10_000);
      // GenerateAllLegalMoves: 歩・角・飛の不成も読む（読まないと不詰を誤って証明しうる）。MinLength: 最短の詰み手数を返す。
      for (const option of [`USI_Hash value ${this.hashMb}`, `Threads value ${this.threads}`, "GenerateAllLegalMoves value true", "PostSearchLevel value MinLength"]) this.send(`setoption name ${option}`);
      this.send("isready"); await this.wait(/^readyok/, 30_000);
    })();
    return this.ready;
  }
  send(command) { this.proc?.stdin.write(`${command}\n`); }
  wait(pattern, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (this.waiter === entry) this.waiter = null; reject(Object.assign(new Error("mate engine timeout"), { code: "TIMEOUT" })); }, timeoutMs);
      const entry = { test: (line) => pattern.test(line), resolve: (line) => { clearTimeout(timer); resolve(line); }, reject: (error) => { clearTimeout(timer); reject(error); } };
      this.waiter = entry;
    });
  }
  async stopProcess() {
    const proc = this.proc, exited = this.exited;
    if (proc) {
      proc.ref();
      try { proc.kill("SIGKILL"); } catch {}
    }
    await exited;
    if (this.proc === proc) { this.proc = null; this.ready = null; }
  }
  /**
   * @param maxLen この手数以内の詰みだけを探す（0 なら制限なし）。見つからなければ nomate（＝その手数以内には詰まない）。
   */
  mate(sfen, { timeoutMs = 3000, maxLen = 0 } = {}) {
    const run = async () => {
      if (this.closed) return { status: "error", pv: [], ms: 0 };
      const started = Date.now();
      try {
        await this.start();
        if (this.closed) return { status: "error", pv: [], ms: Date.now() - started };
        const limitLen = Math.max(0, Math.min(3999, Math.floor(Number(maxLen) || 0)));
        if (limitLen !== this.maxLen) { this.send(`setoption name MaxMateLen value ${limitLen}`); this.maxLen = limitLen; }
        this.send(`position sfen ${String(sfen).replace(/^sfen\s+/, "")}`);
        const limit = Math.max(10, Math.floor(timeoutMs));
        const answer = this.wait(/^checkmate/, limit + 2000);
        this.send(`go mate ${limit}`);
        let line;
        try { line = await answer; }
        catch (error) {
          if (error?.code !== "TIMEOUT") throw error;
          // 時間を過ぎても答えがない: 止めて待ち、だめならプロセスを作り直す
          const stopped = this.wait(/^checkmate/, 3000); this.send("stop");
          try { line = await stopped; } catch { await this.stopProcess(); return { status: "timeout", pv: [], ms: Date.now() - started }; }
        }
        const parsed = parseCheckmate(line);
        // 上限を超える手順が返ったら（念のため）結果として使わない
        if (limitLen && parsed.status === "mate" && parsed.pv.length > limitLen) return { status: "timeout", pv: [], ms: Date.now() - started };
        return { ...parsed, ms: Date.now() - started };
      } catch (error) {
        this.log({ event: "mate-engine-error", message: String(error?.message || error) });
        await this.stopProcess();
        return { status: "error", pv: [], ms: Date.now() - started };
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }
  close() {
    if (this.closing) return this.closing;
    this.closed = true;
    const proc = this.proc, exited = this.exited;
    if (!proc) return exited ?? Promise.resolve();
    proc.ref();
    try { this.send("quit"); } catch {}
    const timer = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 500);
    this.closing = exited.finally(() => clearTimeout(timer));
    return this.closing;
  }
}

let shared = null;
/** 同じスレッドで共有するエンジン（無ければ null） */
export function getMateEngine(options = {}) {
  if (!mateEngineAvailable()) return null;
  shared ||= new MateEngine(options);
  return shared;
}
