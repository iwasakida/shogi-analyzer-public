// 未操作時の必死問題の作成（2026-11-27 ユーザー判断: Mac mini の空いたCPUで、詰将棋と同様に必死問題も作る）。
// 1回（ROUND_SECONDS 秒）ごとにワーカー（workers/hisshi-compose-worker.mjs）を WORKERS 本動かし、採れた候補を
// 既存の問題（同梱の data/hisshi.json と、これまでに作った分）と重複判定して、作った分のファイルに保存する。
// 作り方・成立条件・重複の基準は手動の scripts/compose-hisshi.mjs と同じ（docs/hisshi/compose.md）。
// 回ごとに、囲いの型からの配置・3手必至（送りの手筋の逆算）・手筋からの配置・3手必至を順に使う
// （同じ型だけだと約2時間で同じ形の再発見ばかりになったため）。
// 3手必至を2回に1回にしたのは、学びになる問題をCPU時間あたり他の約3倍作れるため（2026-11-28、docs/reports/compose-overnight-2026-11-28.md）。
// 採点（lib/hisshi-score.mjs）の hisshiAcceptable を満たさない問題は保存しない（2026-11-27・28、docs/hisshi/scoring.md）。
// 採らなかった1手必死（点が足りない・狙いが無い・既存と似ている）は、3手必至の逆算の元として残す（introduction-sources.json）。
import { createMateWorker } from "./tsume-mate-engine-sync.mjs";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { HISSHI_COMPOSE_VERSION, HISSHI_FINAL_BUDGET } from "./hisshi-compose.mjs";
import { canonicalHisshi, HISSHI_VERSION } from "./hisshi.mjs";
import { findHisshiSimilar, hisshiPattern } from "./hisshi-similar.mjs";
import { HISSHI_MIN_SCORE, hisshiAcceptable, scoreHisshi, scoreHisshiIntroduction } from "./hisshi-score.mjs";

export const HISSHI_IDLE_WORKERS = 4;
export const HISSHI_ROUND_SECONDS = 300;
/** 回ごとの作り方の順番 */
export const HISSHI_MODES = ["castle", "introduction", "tactical", "introduction"];
/** 逆算の元として残す、採らなかった1手必死の上限（新しい順に残す） */
const SPARE_SOURCES = 3000;

const readJSON = async (file, fallback) => { try { return JSON.parse(await readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return fallback; throw error; } };

const scoreCache = new Map();
/** 採点の無い1手必死の問題に採点を付ける（結果は覚えておく。ファイルは書き換えない） */
function withScore(problem) {
  if (problem.score || problem.kind === "hisshi-introduction" || problem.proof?.status !== "accepted") return problem;
  if (!scoreCache.has(problem.id)) { try { scoreCache.set(problem.id, scoreHisshi(problem.sfen, problem.proof)); } catch { scoreCache.set(problem.id, null); } }
  const score = scoreCache.get(problem.id);
  return score ? { ...problem, score } : problem;
}

/**
 * 出題する問題。作った問題のうち、今の採用の条件（hisshiAcceptable）を満たさないものは出さない（同梱の問題は出す）。
 * 2026-11-28 ユーザー判断「質の低い問題を落とすことが重要」。ファイルからは消さず、重複判定と3手必至の逆算には使う。
 */
export function visibleHisshiProblems(all) {
  const base = new Set(all.baseIds || []);
  return all.problems.filter((problem) => base.has(problem.id) || hisshiAcceptable(problem.score));
}

/** 同梱の問題と、未操作時に作った問題をまとめる（同じIDは同梱を優先） */
export async function loadHisshiProblems({ baseFile, composedFile }) {
  const base = await readJSON(baseFile, { problems: [] }), composed = await readJSON(composedFile, { problems: [] });
  const ids = new Set(base.problems.map((problem) => problem.id));
  return { ...base, baseIds: [...ids], problems: [...base.problems, ...(composed.problems || []).filter((problem) => !ids.has(problem.id))].map(withScore) };
}

export class HisshiComposeIdle {
  constructor({ baseFile, composedFile, stateFile, logFile = composedFile.replace(/\.json$/, ".compose-log.jsonl"), sourcesFile = join(dirname(stateFile), "introduction-sources.json"), workers = HISSHI_IDLE_WORKERS, roundSeconds = HISSHI_ROUND_SECONDS, enabled = () => true,
    workerUrl = new URL("../workers/hisshi-compose-worker.mjs", import.meta.url), introductionWorkerUrl = new URL("../workers/hisshi-introduction-worker.mjs", import.meta.url), minScore = HISSHI_MIN_SCORE }) {
    Object.assign(this, { baseFile, composedFile, stateFile, logFile, sourcesFile, workers, roundSeconds, enabled, workerUrl, introductionWorkerUrl, minScore });
    this.running = null; this.controller = null; this.current = "";
    this.loaded = readJSON(stateFile, {}).then((state) => { this.state = { rounds: 0, accepted: 0, duplicates: 0, cpuMs: 0, ...state }; });
  }
  getState() { return { ...this.state, running: Boolean(this.running), current: this.current, workers: this.workers, roundSeconds: this.roundSeconds }; }
  /** 実行中の回を止める（ユーザーの操作が始まったときなど） */
  abort() { this.controller?.abort(); }
  async log(record) { try { await mkdir(dirname(this.logFile), { recursive: true }); await appendFile(this.logFile, `${JSON.stringify({ at: new Date().toISOString(), version: HISSHI_COMPOSE_VERSION, ...record })}\n`); } catch {} }
  async saveComposed(problems) {
    await mkdir(dirname(this.composedFile), { recursive: true });
    const temp = `${this.composedFile}.${randomUUID()}.tmp`;
    await writeFile(temp, `${JSON.stringify({ version: HISSHI_VERSION, handRule: "remaining-all", problems }, null, 1)}\n`);
    await rename(temp, this.composedFile);
  }
  /** 採らなかった1手必死を逆算の元として残す（試した元は除く） */
  async saveSpareSources(spare, tried) {
    await mkdir(dirname(this.sourcesFile), { recursive: true });
    const temp = `${this.sourcesFile}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify({ sources: spare.filter((source) => !tried.has(source.id)).slice(-SPARE_SOURCES) }));
    await rename(temp, this.sourcesFile);
  }
  async saveState() {
    await mkdir(dirname(this.stateFile), { recursive: true });
    const temp = `${this.stateFile}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(this.state)); await rename(temp, this.stateFile);
  }
  /**
   * 1回分を作る。signal が止まれば途中で終わる（採れた分は保存済み）。作業したら true。
   * 同時に2回は動かさない（動いていれば、その回の終わりを待つ）。
   */
  step(signal, onLabel = () => {}) {
    if (this.running) return this.running;
    this.running = this.round(signal, onLabel).finally(() => { this.running = null; this.controller = null; this.current = ""; });
    return this.running;
  }
  async round(signal, onLabel) {
    await this.loaded;
    if (!this.enabled() || signal?.aborted) return false;
    const controller = new AbortController(); this.controller = controller;
    const stop = () => controller.abort();
    signal?.addEventListener("abort", stop, { once: true });
    const roundIndex = this.state.rounds, mode = HISSHI_MODES[roundIndex % HISSHI_MODES.length], tactical = mode === "tactical", started = Date.now();
    const seed = (Date.now() % 1e9) + roundIndex * 104729;
    const all = await loadHisshiProblems(this);
    const composed = [...((await readJSON(this.composedFile, { problems: [] })).problems || [])];
    const problems = [...all.problems];
    const known = problems.map(({ sfen, proof, kind }) => ({ sfen, proof, kind }));
    // 3手必至の回: まだ試していない1手必死の問題と、採らなかった1手必死を逆算の元にし、ワーカーに分ける
    const tried = new Set(this.state.introductionTried || []);
    const spare = [...((await readJSON(this.sourcesFile, { sources: [] })).sources || [])];
    const spareById = new Map(spare.map((source) => [source.id, source]));
    const sources = mode === "introduction" ? [...problems.filter((problem) => problem.kind !== "hisshi-introduction" && (problem.hisshiPly ?? 1) === 1),
      ...spare].filter((source) => !tried.has(source.id)).map(({ id, sfen }) => ({ id, sfen })) : [];
    if (mode === "introduction" && !sources.length) { this.state.rounds += 1; await this.saveState().catch(() => {}); signal?.removeEventListener("abort", stop); return this.round(signal, onLabel); }
    const byId = new Map(problems.map((problem) => [problem.id, problem]));
    const label = `必死問題の作成 · ${mode === "introduction" ? "3手必至（送りの手筋）" : tactical ? "手筋から" : "囲いの型から"}（${this.workers}並列）`;
    this.current = label; onLabel(label);
    let added = 0, duplicates = 0, lowScore = 0, finished = 0;
    const stats = new Map(), pool = [];
    const deadline = Date.now() + this.roundSeconds * 1000;
    let saving = Promise.resolve();
    const keep = (problem, reason) => {
      if (problem.kind === "hisshi-introduction" || spareById.has(problem.id) || tried.has(problem.id)) return;
      const source = { id: problem.id, sfen: problem.sfen, score: problem.score, reason, at: new Date().toISOString() };
      spare.push(source); spareById.set(source.id, source);
      saving = saving.then(() => this.saveSpareSources(spare, tried)).catch(() => {});
    };
    try {
      await new Promise((resolve) => {
        const done = () => { for (const worker of pool) void worker.terminate(); resolve(); };
        controller.signal.addEventListener("abort", done, { once: true });
        for (let i = 0; i < this.workers; i += 1) {
          const worker = mode === "introduction"
            ? createMateWorker(this.introductionWorkerUrl, { workerData: { sources: sources.filter((_, index) => index % this.workers === i), deadline } })
            : createMateWorker(this.workerUrl, { workerData: { seed: seed + i * 7919, deadline, known, tactical } });
          pool.push(worker);
          worker.on("message", (message) => {
            if (message.stats) stats.set(i, message.stats);
            if (message.done && ++finished === this.workers) done();
            if (message.pending) { void this.log({ type: "introduction-pending", ...message.pending }); return; }
            if (message.tried) { tried.add(message.tried); this.state.introductionTried = [...tried]; return; }
            if (!message.candidate) return;
            const { sfen, proof, removed, castle, target: from } = message.candidate;
            const introduction = message.candidate.kind === "hisshi-introduction";
            const id = `hisshi-${createHash("sha256").update(`${introduction ? "introduction:" : ""}${canonicalHisshi(sfen)}`).digest("hex").slice(0, 12)}`;
            let problem;
            if (introduction) {
              const source = byId.get(message.candidate.from) || spareById.get(message.candidate.from), branch = proof.answers[proof.correct[0]]?.branches?.find((item) => item.hisshi);
              const line = [proof.correct[0], branch?.move, ...(branch?.pv || [])].filter(Boolean);
              problem = { id, sfen, kind: "hisshi-introduction", hisshiPly: 3, handRule: "remaining-all", line,
                source: "独自配置の逆算（1手必死の問題に送りの捨て駒を足す）", version: HISSHI_VERSION, budget: { ...HISSHI_FINAL_BUDGET, introductionMs: 120_000 }, proof,
                score: scoreHisshiIntroduction(sfen, proof, source ? { sfen: source.sfen, proof: source.proof, score: source.proof ? null : source.score } : null),
                compose: { version: HISSHI_COMPOSE_VERSION, from: message.candidate.from, origin: "idle", mode, composedAt: new Date().toISOString(), mateEngine: message.candidate.mateEngine === true } };
            } else {
              problem = { id, sfen, kind: "hisshi", hisshiPly: 1, handRule: "remaining-all",
                source: tactical ? "独自配置の逆算（手筋の形から一手戻す）" : "独自配置の逆算（必死形から一手戻す）", version: HISSHI_VERSION, budget: HISSHI_FINAL_BUDGET, proof,
                score: scoreHisshi(sfen, proof),
                compose: { version: HISSHI_COMPOSE_VERSION, castle, removed, from, seed: message.candidate.seed, tactical, origin: "idle", mode, composedAt: new Date().toISOString(),
                  // 詰将棋専用エンジンの「7手以内に詰まない」の証明を使って検証した（解図器だけでは予算内に確定しないことがある）
                  mateEngine: message.candidate.mateEngine === true } };
            }
            if (!hisshiAcceptable(problem.score, this.minScore)) { lowScore += 1; keep(problem, "low-score"); void this.log({ type: "low-score", sfen, answer: proof.correct[0], score: problem.score.score, tags: problem.score.tags }); return; }
            const similar = findHisshiSimilar(problem, problems);
            if (similar) { duplicates += 1; keep(problem, "duplicate"); void this.log({ type: "duplicate", sfen, answer: proof.correct[0], similarTo: similar.id }); return; }
            problems.push(problem); composed.push(problem); added += 1;
            saving = saving.then(() => this.saveComposed(composed));
            void this.log({ type: "accepted", id: problem.id, sfen, answer: proof.correct[0], castle, removed, mode, score: problem.score.score, tags: problem.score.tags, ...(introduction ? {} : { pattern: hisshiPattern(problem).answer }) });
            for (const other of pool) other.postMessage({ accepted: { sfen, proof } });
          });
          worker.on("error", (error) => { void this.log({ type: "worker-error", message: String(error?.message || error) }); if (++finished === this.workers) done(); });
        }
      });
      await saving;
    } finally {
      signal?.removeEventListener("abort", stop);
      const times = {}, counts = {};
      for (const { times: t, counts: c } of stats.values()) {
        for (const [key, value] of Object.entries(t)) times[key] = Math.round((times[key] || 0) + value);
        for (const [key, value] of Object.entries(c)) counts[key] = (counts[key] || 0) + value;
      }
      const cpuMs = Object.values(times).reduce((sum, value) => sum + value, 0);
      Object.assign(this.state, { rounds: this.state.rounds + 1, accepted: this.state.accepted + added, duplicates: this.state.duplicates + duplicates, lowScore: (this.state.lowScore || 0) + lowScore, cpuMs: this.state.cpuMs + cpuMs,
        last: { at: new Date().toISOString(), mode, tactical, added, duplicates, lowScore, elapsedMs: Date.now() - started, aborted: controller.signal.aborted, total: problems.length } });
      await this.saveState().catch(() => {});
      if (mode === "introduction") await this.saveSpareSources(spare, tried).catch(() => {});
      await this.log({ type: "summary", origin: "idle", mode, tactical, workers: this.workers, elapsedMs: Date.now() - started, aborted: controller.signal.aborted, added, duplicates, lowScore, total: problems.length, times, counts });
    }
    return true;
  }
}
