// 好手問題の作成用の小さな USI 接続（2026-11-28）。常駐サーバーのエンジン管理とは別に、作成スクリプトが自分で1本動かす。
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import { createInterface } from "node:readline";

export function parseInfoLine(line) {
  if (!line.startsWith("info ") || !line.includes(" pv ")) return null;
  const tokens = line.split(/\s+/);
  const info = { multipv: 1 };
  for (let i = 1; i < tokens.length; i += 1) {
    const key = tokens[i];
    if (key === "depth") info.depth = Number(tokens[++i]);
    else if (key === "multipv") info.multipv = Number(tokens[++i]);
    else if (key === "score") {
      const type = tokens[++i], value = Number(tokens[++i]);
      info.score = { type: type === "mate" ? "mate" : "cp", value };
      if (tokens[i + 1] === "lowerbound" || tokens[i + 1] === "upperbound") info.score.bound = tokens[++i];
    } else if (key === "pv") { info.pv = tokens.slice(i + 1); break; }
  }
  // やねうら王は詰みの手数が不明なとき "mate +" / "mate -" を出す
  if (info.score?.type === "mate" && !Number.isFinite(info.score.value)) info.score.value = /mate\s+-/.test(line) ? -1 : 1;
  return info.depth && info.score && info.pv?.length ? info : null;
}

export class UsiEngine {
  constructor(path, options = {}) {
    this.path = path;
    this.options = options;
    this.listeners = new Set();
    this.waiting = new Set();
  }
  start() {
    this.child = spawn(this.path, [], { cwd: dirname(this.path), stdio: ["pipe", "pipe", "ignore"] });
    this.child.stdin.on("error", () => {});
    this.exited = new Promise((resolve) => this.child.once("exit", () => {
      // 止めた（kill）ときや落ちたときは、待っている応答をすべて失敗にする
      for (const reject of [...this.waiting]) reject(Object.assign(new Error("将棋ソフトが終了しました。"), { name: this.killed ? "AbortError" : "Error" }));
      resolve();
    }));
    createInterface({ input: this.child.stdout }).on("line", (line) => { for (const listener of [...this.listeners]) listener(line); });
  }
  send(line) { if (this.child?.exitCode === null && !this.child.killed) this.child.stdin.write(`${line}\n`); }
  waitFor(predicate, onLine = () => {}, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); this.listeners.delete(listener); this.waiting.delete(fail); };
      const fail = (error) => { finish(); reject(error); };
      const timer = setTimeout(() => fail(new Error(`USI timeout: ${this.path}`)), timeoutMs);
      const listener = (line) => { onLine(line); if (predicate(line)) { finish(); resolve(line); } };
      this.listeners.add(listener);
      this.waiting.add(fail);
    });
  }
  /** すぐに止める（利用者が操作を始めたとき）。待っている応答は AbortError で終わる。 */
  kill() { if (!this.child || this.child.exitCode !== null) return; this.killed = true; this.child.kill("SIGKILL"); }
  async init() {
    this.start();
    const ok = this.waitFor((line) => line === "usiok");
    this.send("usi");
    await ok;
    for (const [name, value] of Object.entries(this.options)) this.send(`setoption name ${name} value ${value}`);
    await this.ready();
  }
  async ready() {
    const ok = this.waitFor((line) => line === "readyok");
    this.send("isready");
    await ok;
  }
  /** 置換表を消す（浅い読みの判定を、前の探索の記憶に左右させない）。 */
  async clear() {
    this.send("usinewgame");
    await this.ready();
  }
  /** 探索して、MultiPV の最終行と、深さごとの最善手を返す。score は手番側から見た値。 */
  async go({ sfen, multiPv = 1, movetime = 1000, depth, searchmoves = [] }) {
    if (this.multiPv !== multiPv) { this.send(`setoption name MultiPV value ${multiPv}`); this.multiPv = multiPv; }
    // 深さごとに、上下限でない（確定した）行だけを集める。探索を打ち切った最後の深さは行が欠けたり上下限だったりするので、
    // 全ての MultiPV が確定している最も深い深さの行を結果にする。
    const byDepth = new Map(), bestByDepth = {};
    const onLine = (line) => {
      const info = parseInfoLine(line);
      if (!info || info.score.bound) return;
      if (!byDepth.has(info.depth)) byDepth.set(info.depth, new Map());
      byDepth.get(info.depth).set(info.multipv, info);
      if (info.multipv === 1) bestByDepth[info.depth] = info.pv[0];
    };
    const done = this.waitFor((line) => line.startsWith("bestmove"), onLine, movetime + 60_000);
    this.send(`position sfen ${sfen}`);
    const limit = depth ? `depth ${depth}` : `movetime ${movetime}`;
    this.send(`go ${limit}${searchmoves.length ? ` searchmoves ${searchmoves.join(" ")}` : ""}`);
    const bestmove = (await done).split(/\s+/)[1];
    const want = Math.max(1, searchmoves.length ? Math.min(multiPv, searchmoves.length) : multiPv);
    const depths = [...byDepth.keys()].sort((a, b) => b - a);
    const complete = depths.find((d) => byDepth.get(d).size >= want) ?? depths[0];
    const lines = complete === undefined ? [] : [...byDepth.get(complete).values()].sort((a, b) => a.multipv - b.multipv);
    return { bestmove, bestByDepth, depth: complete ?? 0, lines };
  }
  async quit() {
    if (!this.child) return;
    this.send("quit");
    await Promise.race([this.exited, new Promise((resolve) => setTimeout(resolve, 3000))]);
    this.child.kill();
  }
}
