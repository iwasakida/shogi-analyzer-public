// 好手問題を、プロ棋士の棋譜から順に作る処理（2026-11-28）。手動のスクリプト（scripts/generate-koushu.mjs）と、
// Macの未操作時の作成（lib/koushu-compose-idle.mjs）の両方がこれを使う。進み具合のファイルは両方で共有し、
// ロックファイルで同時に動かないようにする。
import { appendFile, mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { engineProfiles } from "./engine-profiles.mjs";
import { idleGamePositions } from "./idle-analysis.mjs";
import { readProKifu } from "./pro-kifu.mjs";
import { UsiEngine } from "./koushu-usi.mjs";
import { examinePosition, playableKoushu, readKoushuProblems, reviewSavedKoushuProblems, saveKoushuProblem } from "./koushu-generate.mjs";
import { KOUSHU_RULES, KOUSHU_SCAN_VERSION } from "./koushu.mjs";

/** 管理者が選んだ将棋ソフト（無ければ使える最初のもの）を、作成用の設定で用意する。起動はしない。 */
export async function createKoushuEngine({ dataRoot, projectDir, env = process.env, threads = 4 }) {
  const selection = JSON.parse(await readFile(`${dataRoot}/engine-selection.json`, "utf8").catch(() => '{"id":"current"}'));
  const profiles = await engineProfiles(dataRoot, projectDir, env);
  const profile = profiles.find((item) => item.id === selection.id && item.available) || profiles.find((item) => item.available);
  if (!profile) throw new Error("使える将棋ソフトがありません。");
  const engine = new UsiEngine(profile.path, { ...profile.options, Threads: threads, MultiPV: 1, ConsiderationMode: false, PvInterval: 0, USI_Hash: 512 });
  engine.name = profile.engineName || profile.label;
  return engine;
}

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

export class KoushuGenerator {
  constructor({ problemsFile, stateFile, logFile, proFile, perGame = 2, spacing = 6 }) {
    Object.assign(this, { problemsFile, stateFile, logFile, proFile, perGame, spacing });
    this.lockFile = `${stateFile}.lock`;
  }
  /** 他の作成（手動のスクリプトか、未操作時の作成）が動いていなければロックを取る。取れたら true。 */
  async lock() {
    try {
      const handle = await open(this.lockFile, "wx");
      await handle.writeFile(String(process.pid)); await handle.close(); return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const pid = Number(await readFile(this.lockFile, "utf8").catch(() => ""));
      if (pid && pid !== process.pid && alive(pid)) return false;
      await rm(this.lockFile, { force: true });
      return this.lock();
    }
  }
  async unlock() {
    const pid = Number(await readFile(this.lockFile, "utf8").catch(() => ""));
    if (pid === process.pid) await rm(this.lockFile, { force: true });
  }
  async readState() {
    try { return { games: {}, examined: 0, accepted: 0, reasons: {}, ...JSON.parse(await readFile(this.stateFile, "utf8")) }; }
    catch { return { games: {}, examined: 0, accepted: 0, reasons: {} }; }
  }
  async saveState(state) {
    await mkdir(dirname(this.stateFile), { recursive: true });
    const temp = `${this.stateFile}.${process.pid}.tmp`;
    await writeFile(temp, JSON.stringify(state)); await rename(temp, this.stateFile);
  }
  async log(row) { try { await mkdir(dirname(this.logFile), { recursive: true }); await appendFile(this.logFile, `${JSON.stringify(row)}\n`); } catch {} }
  /**
   * 起動済みのエンジンで、締め切り（deadline）か目標数（target）まで局面を調べる。signal が止まれば途中で終わる（進み具合は保存する）。
   * 戻り値: { added, examined, finished }。finished は調べる棋譜が残っていないとき true。
   */
  async run(engine, { deadline = Infinity, target = Infinity, signal, onLabel = () => {}, onAccepted = () => {} } = {}) {
    const state = await this.readState();
    if (state.scanVersion !== KOUSHU_SCAN_VERSION) {
      await reviewSavedKoushuProblems(this.problemsFile);
      const scanned = Object.keys(state.games);
      for (const id of scanned) state.games[id] = { ply: KOUSHU_RULES.minPly };
      if (scanned.length) state.rescans = [...(state.rescans || []), { version: KOUSHU_SCAN_VERSION, games: scanned.length, at: new Date().toISOString() }];
      state.scanVersion = KOUSHU_SCAN_VERSION;
      await this.saveState(state);
    }
    const games = (await readProKifu(this.proFile)).filter((game) => !game.deletedAt);
    // 新しい棋譜から順に調べる（棋戦・戦型が偏らないよう、1局から採るのは perGame 問まで）
    games.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    // 1局あたりの上限は、出題している問題だけで数える（古い版のまま出題しない問題で、調べ直しが止まらないように）
    const keptByGame = new Map();
    for (const problem of playableKoushu(await readKoushuProblems(this.problemsFile))) {
      const id = problem.source?.id;
      const kept = keptByGame.get(id) || [];
      kept.push(problem.ply);
      keptByGame.set(id, kept);
    }
    let added = 0, examined = 0, finished = true;
    try {
      outer: for (const game of games) {
        const job = state.games[game.id] || { ply: KOUSHU_RULES.minPly };
        const kept = keptByGame.get(game.id) || [];
        if (job.done || kept.length >= this.perGame) continue;
        const positions = idleGamePositions(game);
        for (let ply = job.ply; ply < positions.length - 1; ply += 1) {
          if (signal?.aborted || Date.now() > deadline || added >= target) { finished = false; break outer; }
          const before = positions[ply], after = positions[ply + 1];
          job.ply = ply; state.games[game.id] = job;
          if (!after?.moveUsi) continue;
          // 同じ対局から採る問題は、局面が似ないよう spacing 手以上あける
          if (kept.some((acceptedPly) => Math.abs(ply + 1 - acceptedPly) < this.spacing)) continue;
          onLabel(`好手問題の作成 · ${game.blackName} 対 ${game.whiteName} · ${ply + 1}手目`);
          const source = { type: "pro", id: game.id, blackName: game.blackName, whiteName: game.whiteName, event: game.event || "", date: game.date || "", playedMove: after.moveUsi, previousMove: before.moveUsi || "" };
          const started = Date.now();
          let result;
          try { result = await examinePosition(engine, { sfen: before.sfen, ply: ply + 1, source }); }
          catch (error) {
            // 止めたときは、この局面をもう一度調べられるよう進み具合を進めない
            if (error.name === "AbortError" || signal?.aborted) { finished = false; break outer; }
            console.warn(`[Koushu] ${game.id} ${ply + 1}: ${error.message}`); result = { reason: "error" };
          }
          // 解析結果と停止の通知が前後しても、途中の局面は次の回に回す。
          if (signal?.aborted) { finished = false; break outer; }
          examined += 1; state.examined += 1;
          state.reasons[result.reason || "accepted"] = (state.reasons[result.reason || "accepted"] || 0) + 1;
          job.ply = ply + 1;
          if (result.stage !== "position" && result.stage !== "screen") await this.log({ game: game.id, ply: ply + 1, reason: result.reason || "accepted", stage: result.stage, discoveryDepth: result.discoveryDepth ?? result.problem?.discoveryDepth, ms: Date.now() - started, at: new Date().toISOString() });
          if (result.problem && await saveKoushuProblem(this.problemsFile, result.problem)) {
            added += 1; state.accepted += 1; kept.push(ply + 1);
            onAccepted(result.problem, game);
            if (kept.length >= this.perGame) { job.done = true; await this.saveState(state); continue outer; }
          }
          if (examined % 20 === 0) await this.saveState(state);
        }
        // ここに来るのは、この対局の局面を最後まで調べたとき（途中で止めたときは break outer で抜ける）
        job.done = true;
      }
    } finally { await this.saveState(state); }
    return { added, examined, finished };
  }
}
