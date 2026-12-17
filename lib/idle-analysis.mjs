import { forceComposeActive } from "./force-compose.mjs";
import { Move, RecordFormatType, detectRecordFormat, importKIF, importKI2 } from "tsshogi";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, mkdir, writeFile, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { verifyKifuProblem } from "./next-move-verification.mjs";
import { buildKifuProblems, playerSide, NEXT_MOVE_RULE_VERSION } from "./next-move.mjs";
import { parseNextMoveAnalysisSettings, sameNextMoveAnalysisSettings } from "./next-move-analysis-settings.mjs";
import { mergeSharedNextProblems } from "./shared-puzzles.mjs";
import { DOJO_RULE_VERSION, endgamePlies, verifyDojoCandidate, saveDojoCandidate } from "./endgame-dojo.mjs";
import { readProKifu } from "./pro-kifu.mjs";
const execute = promisify(execFile);
export const PRO_EVERY = 50;
const HISTORY_JOB_KEY = /^(.*):([a-f0-9]{64}):([\s\S]*):(\d+):(\d+):rules-v(\d+)$/;
const LEGACY_PROGRESS_VERSION = 6;
export function idleGamePositions(game) {
  if (game.positions?.length) return game.positions;
  const text = String(game.text || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const record = detectRecordFormat(text) === RecordFormatType.KI2 ? importKI2(text) : importKIF(text);
  if (record instanceof Error) return [];
  record.goto(0); const positions = [{sfen:record.position.sfen}];
  while (record.goForward()) positions.push({sfen:record.position.sfen,moveUsi:record.current.move instanceof Move ? record.current.move.usi : undefined});
  return positions;
}
export async function macIdleMilliseconds() {
  if (process.platform !== "darwin") throw new Error("自動解析はMacで利用できます。");
  const { stdout } = await execute("/usr/sbin/ioreg", ["-r", "-c", "IOHIDSystem"], { timeout: 3000, maxBuffer: 1024 * 1024 });
  const value = stdout.match(/"HIDIdleTime"\s*=\s*(\d+)/)?.[1];
  if (!value) throw new Error("Macの未操作時間を取得できません。");
  return Number(value) / 1_000_000;
}
const readJSON = async (file, fallback) => { try { return JSON.parse(await readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return fallback; throw error; } };
let writes = Promise.resolve();
const saveJSON = (file, value) => { const serialized = JSON.stringify(value); const result = writes.catch(() => {}).then(async () => { await mkdir(dirname(file), { recursive: true }); const temp = `${file}.${randomUUID()}.tmp`; await writeFile(temp, serialized); await rename(temp, file); }); writes = result; return result; };
export class IdleAnalysis {
  constructor({ stateFile, historyFile, settingsFile, problemsFile, progressFile, dojoFile, proFile, canProcessPro, playerName, ownerId, enabledByAdmin, analyze, proveMate, extract, busy, claim, release, complete, composeStep, busyReason, idle = macIdleMilliseconds }) {
    Object.assign(this, { stateFile, historyFile, settingsFile, problemsFile, progressFile, dojoFile, proFile, canProcessPro, playerName, ownerId, enabledByAdmin, analyze, proveMate, extract, busy, claim, release, complete, composeStep, busyReason, idle });
    this.state = { enabled: false, jobs: {}, processed: 0, next: 0, tsume: 0 };
    this.status = "loading";
    this.loaded = readJSON(stateFile, this.state).then(state => { this.state = state; this.status = "waiting"; }).catch(error => { this.error = error.message; this.status = "error"; this.loadFailed = true; });
    this.timer = setInterval(() => { void this.tick(); }, 2000);
    this.timer.unref();
  }
  getState() { const { jobs, dojoJobs, proJobs, ...state } = this.state; return { ...state, status: this.status, current: this.current || "", error: this.error || "", idleMinutes: 5 }; }
  async setEnabled(enabled) { await this.loaded; if (this.loadFailed) throw new Error(this.error); this.state.enabled = enabled; if (!enabled) this.pause(); await saveJSON(this.stateFile, this.state); return this.getState(); }
  pause() { this.controller?.abort(); }
  close() { clearInterval(this.timer); this.pause(); }
  async games(file, pro = false) {
    const info = await stat(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
    const stamp = info ? `${info.mtimeMs}:${info.size}` : "missing";
    this.gameCache ||= new Map();
    const cached = this.gameCache.get(file);
    if (cached?.stamp === stamp) return cached.rows;
    const rows = pro ? await readProKifu(file) : await readJSON(file, []);
    if (!Array.isArray(rows)) throw new Error("棋譜の保存形式が不正です。");
    this.gameCache.set(file, {stamp,rows});
    this.preparedGames = new WeakMap();
    return rows;
  }
  prepare(saved) {
    this.preparedGames ||= new WeakMap();
    if (!this.preparedGames.has(saved)) {
      const positions = idleGamePositions(saved);
      const hash = createHash("sha256").update(positions.map(p => p.sfen).join("|")).digest("hex");
      this.preparedGames.set(saved, {...saved,positions,positionHash:hash,dojoKey:`${saved.id}:${hash}:dojo-v${DOJO_RULE_VERSION}`,dojoPlies:endgamePlies(positions)});
    }
    return this.preparedGames.get(saved);
  }
  historyKey(game, name, settings) {
    return `${game.id}:${game.positionHash}:side=${playerSide(game,name) ?? "none"}:${settings.durationMs}:${settings.multiPv}:rules-v${NEXT_MOVE_RULE_VERSION}`;
  }
  async historyWork({ restore = false } = {}) {
    const settings = await readJSON(this.settingsFile, {}), prefs = JSON.parse(settings["shogi-settings"] || "{}");
    const name = prefs.userPreferences?.playerName ?? this.playerName;
    const analysisSettings = parseNextMoveAnalysisSettings(prefs.nextMoveAnalysis) || {seconds:3,durationMs:3000,multiPv:1};
    const games = new Map((await this.games(this.historyFile)).filter(game => !game.deletedAt).map(saved => [saved.id, this.prepare(saved)]));
    const canPrune = restore && this.gameCache.get(this.historyFile)?.stamp !== "missing";
    const legacyJobs = new Map();
    let changed = false;
    for (const [key, job] of Object.entries(this.state.jobs)) {
      const parts = key.match(HISTORY_JOB_KEY);
      if (!parts) continue;
      const [, id, hash, oldName, duration, multiPv, version] = parts;
      const game = games.get(id);
      if (!game && canPrune) { delete this.state.jobs[key]; changed = true; }
      if (!game || oldName.startsWith("side=") || hash !== game.positionHash ||
          Number(duration) !== analysisSettings.durationMs || Number(multiPv) !== analysisSettings.multiPv ||
          Number(version) !== NEXT_MOVE_RULE_VERSION || playerSide(game,oldName) !== playerSide(game,name)) continue;
      if (!legacyJobs.has(id) || legacyJobs.get(id).ply < job.ply) legacyJobs.set(id, job);
    }
    let progress, target, dojo;
    for (const game of games.values()) {
      const key = this.historyKey(game,name,analysisSettings);
      const dojoPly = this.dojoFile ? game.dojoPlies.find(ply => !this.state.dojoJobs?.[game.dojoKey]?.includes(ply)) : undefined;
      if (!dojo && dojoPly !== undefined) dojo = { game, ply: dojoPly };
      const savedJob = this.state.jobs[key];
      const legacyJob = legacyJobs.get(game.id);
      let job = !savedJob || (legacyJob && legacyJob.ply > savedJob.ply) ? legacyJob : savedJob;
      if ((job?.ply ?? 0) < game.positions.length && dojoPly === undefined && game.fingerprint && this.progressFile) {
        progress ??= await readJSON(this.progressFile, {}) || {};
        const side = playerSide(game,name);
        const record = progress[game.id];
        // Both statuses are written after the last tsume/dojo step. "failed" records incomplete next-move evidence.
        if (record?.fingerprint === game.fingerprint && ["completed","failed"].includes(record.status) &&
            sameNextMoveAnalysisSettings(record.analysisSettings,analysisSettings) &&
            (record.history
              ? record.history.positionHash === game.positionHash && record.history.side === side && record.history.version === NEXT_MOVE_RULE_VERSION
              // Old records for the primary workspace predate side and position hashes.
              : this.ownerId === "owner" && NEXT_MOVE_RULE_VERSION === LEGACY_PROGRESS_VERSION && side === playerSide(game))) {
          job = { ply: game.positions.length, analyses: {}, phase: "next", insufficient: record.status === "failed" };
        }
      }
      if (restore && job && job !== savedJob) { this.state.jobs[key] = structuredClone(job); job = this.state.jobs[key]; changed = true; }
      if (!target && (job?.ply ?? 0) < game.positions.length) {
        if (!restore) return { target: true };
        target = { game, key, job: job || { ply: 0, analyses: {}, phase: "next" } };
      }
    }
    if (changed) await saveJSON(this.stateFile,this.state);
    return { target, dojo, name, analysisSettings };
  }
  async hasPendingHistory() {
    await this.loaded;
    if (this.loadFailed) return true;
    const {target, dojo} = await this.historyWork();
    return Boolean(target || dojo);
  }
  async extractDojo(game, ply, sourceType, signal) {
    if (!this.dojoFile || !game.dojoPlies.includes(ply) || this.state.dojoJobs?.[game.dojoKey]?.includes(ply)) return;
    let candidate;
    try { candidate = await verifyDojoCandidate(game.positions[ply].sfen, this.analyze, signal); }
    catch (error) { if (error.code !== "INSUFFICIENT_ANALYSIS") throw error; }
    signal.throwIfAborted();
    const file = sourceType === "pro" ? this.proFile : this.historyFile;
    const latest = await this.games(file, sourceType === "pro");
    if (!latest.some(saved => !saved.deletedAt && this.prepare(saved).dojoKey === game.dojoKey)) return;
    if (candidate && await saveDojoCandidate(this.dojoFile,candidate,{type:sourceType,id:game.id,ply})) this.state.dojo = (this.state.dojo || 0) + 1;
    this.state.dojoJobs ||= {};
    (this.state.dojoJobs[game.dojoKey] ||= []).push(ply);
  }
  async processPro(signal) {
    if (!this.proFile) return false;
    if (this.canProcessPro && !await this.canProcessPro()) { this.status = "waiting-history"; this.current = ""; return true; }
    this.state.proJobs ||= {};
    for (const saved of await this.games(this.proFile,true)) {
      const game = this.prepare(saved), savedJob = this.state.proJobs[game.dojoKey];
      const job = typeof savedJob === "number" ? {ply:savedJob,phase:"tsume"} : savedJob || {ply:0,phase:"tsume"};
      const ply = job.ply;
      if (saved.deletedAt || ply >= game.positions.length) continue;
      this.status = "running"; this.error = ""; this.current = `プロ棋士棋譜 · ${ply}手目`;
      signal.throwIfAborted();
      if (job.phase === "tsume") {
        this.state.tsume += await this.extract({...game,backgroundSource:"pro"},ply,signal);
        job.phase = "dojo"; this.state.proJobs[game.dojoKey] = job;
        await saveJSON(this.stateFile,this.state);
      }
      await this.extractDojo(game,ply,"pro",signal);
      signal.throwIfAborted();
      this.state.proJobs[game.dojoKey] = {ply:ply + 1,phase:"tsume"};
      this.state.proProcessed = (this.state.proProcessed || 0) + 1;
      await saveJSON(this.stateFile,this.state);
      return true;
    }
    return false;
  }
  async tick() {
    let ownsRun = false;
    let lane, started, worked;
    try {
      await this.loaded;
      if (this.loadFailed) return;
      const forced = Boolean(this.composeStep) && forceComposeActive();
      if (forced && !this.forceTicked) { this.forceTicked = true; console.log(`[ForceCompose] tick user=${this.ownerId} busy=${Boolean(this.busy())}`); }
      if (!forced && !(this.enabledByAdmin ? this.enabledByAdmin() : this.state.enabled)) { this.pause(); this.status = "disabled"; return; }
      if ((!forced && await this.idle() < 300_000) || this.busy()) { if (this.running && this.busyReason) console.warn(`[IdleAnalysis] 作成中に中断: ${this.busyReason()}`); this.pause(); this.status = "waiting"; return; }
      if (this.running || Date.now() < (this.retryAt || 0)) return;
      this.running = true; ownsRun = true;
      this.controller = new AbortController();
      const turn = await this.claim?.();
      if (turn === false) { this.status = "waiting"; return; }
      this.controller.signal.throwIfAborted();
      if (this.busy()) { this.status = "waiting"; return; }
      if (forced) {
        if (!this.forceLogged) { this.forceLogged = true; console.log("[ForceCompose] 詰将棋の作成を開始"); }
        const worked = await this.composeStep(this.controller.signal, label => { this.status = "running"; this.error = ""; this.current = label; });
        if (!worked) { this.status = "complete"; this.current = ""; }
      } else {
        lane = turn;
        started = performance.now();
        worked = await this.step(this.controller.signal, lane);
      }
    } catch (error) { if (error.name !== "AbortError") { console.warn(`[IdleAnalysis] tick error: ${error.stack || error.message}`); this.error = error.message; this.status = "error"; this.retryAt = Date.now() + 60_000; } }
    finally { if (ownsRun) { if (this.controller?.signal.aborted) this.status = "waiting"; this.running = false; this.release?.(lane, started === undefined ? 0 : performance.now() - started, worked); } }
  }
  async step(signal, lane) {
    const { target, dojo, name, analysisSettings } = await this.historyWork({restore:true});
    signal.throwIfAborted();
    const compose = () => this.composeStep && this.composeStep(signal, label => { this.status = "running"; this.error = ""; this.current = label; });
    if (lane === "compose") {
      if (await compose()) return true;
      this.status = "waiting"; this.current = ""; return false;
    }
    if (!target) {
      if (dojo) {
        const { game, ply } = dojo;
        this.status = "running"; this.error = ""; this.current = `終盤道場 · ${ply}手目`;
        await this.extractDojo(game,ply,"history",signal); await saveJSON(this.stateFile,this.state); return;
      }
      if (lane === "history") { this.status = "complete"; this.current = ""; return false; }
      // ユーザーの棋譜が無い時は詰将棋の作成（管理者）を優先する。プロ棋士の棋譜は量が膨大なので
      // 50回に1回だけ進め、作成が無い時（無効・未対応）は従来どおり進める（ユーザー判断 2026-11-21: 10回に1回から下げた。
      // 計算全体の1〜2%程度の見込みで、重要度が低いため）。
      this.idleTurns = (this.idleTurns || 0) + 1;
      if (this.idleTurns % PRO_EVERY === 0) { if (await this.processPro(signal)) return; if (await compose()) return; }
      else { if (await compose()) return; if (await this.processPro(signal)) return; }
      this.status = "complete"; this.current = ""; return;
    }
    const { game, key, job } = target;
    this.state.jobs[key] = job;
    this.status = "running"; this.error = "";
    this.current = `${game.blackName} 対 ${game.whiteName} · ${job.ply}手目`;
    const before = game.positions[job.ply], after = game.positions[job.ply + 1];
    const ownSide = playerSide(game, name);
    const turn = before.sfen.split(/\s+/)[1] === "w" ? "white" : "black";
    if (job.phase === "next") {
      if (after?.moveUsi && turn === ownSide) {
        for (const [ply, position] of [[job.ply, before], [job.ply + 1, after]]) {
          if (!job.analyses[ply]) {
            signal.throwIfAborted();
            try {
              job.analyses[ply] = position.analysis?.score && position.analysis?.pv?.length && sameNextMoveAnalysisSettings(position.analysis.problemAnalysis, analysisSettings) ? position.analysis : await this.analyze(position.sfen, analysisSettings, signal);
            } catch (error) {
              if (error.code !== "INSUFFICIENT_ANALYSIS") throw error;
              job.insufficient = true; this.state.insufficient = (this.state.insufficient || 0) + 1; job.phase = "tsume";
              await saveJSON(this.stateFile, this.state); return;
            }
            await saveJSON(this.stateFile, this.state);
          }
        }
        signal.throwIfAborted();
        // Re-read before saving: a deleted game must never produce new problems.
        const current = await readJSON(this.historyFile, []);
        if (current.some(g => g.id === game.id && !g.deletedAt)) {
          const positions = game.positions.map((p, i) => ({ ...p, analysis: job.analyses[i] }));
          const rows = [];
          for (const candidate of buildKifuProblems([{ ...game, positions }], { playerName: name, plyStart: job.ply, plyEnd: job.ply })) {
            const verified = await verifyKifuProblem(candidate, analysisSettings, (sfen, settings) => {
              signal.throwIfAborted(); return this.analyze(sfen, settings, signal);
            }, this.proveMate ? (sfen, options) => this.proveMate(sfen, options, signal) : undefined);
            if (verified.insufficient) { job.insufficient = true; this.state.insufficient = (this.state.insufficient || 0) + 1; }
            if (verified.problem) rows.push(this.ownerId ? {...verified.problem,ownerId:this.ownerId} : verified.problem);
          }
          signal.throwIfAborted();
          const latest = await readJSON(this.historyFile, []);
          if (!latest.some(g => g.id === game.id && !g.deletedAt)) rows.length = 0;
          if (rows.length) { const saved = await readJSON(this.problemsFile, []); const ids = new Set(saved.filter(p => p.extractionVersion === NEXT_MOVE_RULE_VERSION).map(p => p.id)); await mergeSharedNextProblems(this.problemsFile, rows.filter(row => !ids.has(row.id))); this.state.next += rows.filter(row => !ids.has(row.id)).length; }
        }
      }
      job.phase = "tsume";
    } else {
      signal.throwIfAborted();
      if (job.phase === "tsume") {
        this.state.tsume += await this.extract(game, job.ply, signal);
        job.phase = "dojo"; await saveJSON(this.stateFile,this.state);
      }
      await this.extractDojo(game,job.ply,"history",signal);
      if (job.ply + 1 === game.positions.length) await this.complete?.(game, analysisSettings, job.insufficient, ownSide);
      job.ply += 1; job.phase = "next"; this.state.processed += 1;
      // Only neighboring analyses are needed when resuming.
      for (const ply of Object.keys(job.analyses)) if (Number(ply) < job.ply) delete job.analyses[ply];
    }
    await saveJSON(this.stateFile, this.state);
  }
}
