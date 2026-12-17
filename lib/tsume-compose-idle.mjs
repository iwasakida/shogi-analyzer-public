// Macが操作されていない時間の作品作成（管理者のみ）。未操作時の解析（idle-analysis.mjs）の他の処理が
// 終わった後に1回ずつ呼ばれる。量より質: 1回で候補を作り、上位の候補だけを厳しく検証し、
// 合格したものをそのまま出題する。人が1問ずつ確認しなくて済むよう、保存済みの作品も
// 条件・検証の版が古いものから1問ずつ自動で再検証し、合格は出題、不合格は出題停止にする。
import { PIPELINE_VERSION, STRATEGY_VERSION } from "./tsume-compose-pipeline.mjs";
import { createMateWorker } from "./tsume-mate-engine-sync.mjs";
import { cpus } from "node:os";
import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { canonicalKey, problemFromSfen } from "./tsume-compose.mjs";
import { forceComposeActive } from "./force-compose.mjs";
import { createRng } from "./tsume-compose.mjs";
import { COMPOSE_PLIES, COMPOSE_VERIFY_VERSION, isCurrentRuleVersion, lineOnlyRetry, minimumPieces, ruleVersionFor, ruleVersionsFor, runInspectWorker, scoreVersionFor } from "./tsume-compose-verify.mjs";
import { qualityReviewVersionFor, qualityFloor, REVIEW_BEFORE, REVIEW_VERSION } from "./tsume-compose-review.mjs";
import { MULTI_PLY_EASY_SCORE, ONE_PLY_HARD_SCORE, ONE_PLY_KIND_CAPS, multiPlyKindFull, multiPlyKinds, multiPlyQuality, onePlyDifficulty, onePlyKind, onePlyKindFull, onePlyStrayPieces, rankByTechniques } from "./tsume-compose-techniques.mjs";
import { findComposedDuplicate, findComposedSimilar, indexComposedPositions, listComposedProblems, mirrorMove, saveComposedProblem } from "./tsume-compose-records.mjs";

// 夜間に回す前提で、時間をかけて候補を多く作り、上位を多めに検証する（量より質）。
const DEFAULTS = { enabled: false, plies: [1, 3, 5, 7, 9, 11, 13], seconds: 300, verifyPerRound: 5, settingsVersion: 3 };
const RETRY_MS = 24 * 60 * 60 * 1000;
// 作成した候補の出題前の検証は、未完了（時間切れなど）が VERIFY_RETRIES 回続いたら捨てる（不合格と同じく二度と検証しない）。
// 2026-11-23: 13手詰の1件が engine-timeout を6回（1回約9.6分）くり返した。時間を延ばしても確かめられない候補は公開されない。
const VERIFY_RETRIES = 3;
// 作成ヘルパー（別のMac）への貸し出しの有効時間。ヘルパーは20秒ごとに連絡し、途絶えたら本体が手数を取り戻す。
export const REMOTE_LEASE_TTL_MS = 90_000;
import { collectPracticalSeeds } from "./tsume-compose-seeds.mjs";
const SHAPED_FINISH_TAGS = new Set(["簡素な詰め上がり", "一色詰", "単騎詰", "盤上駒で詰み", "伏線回収", "引き・離れ手", "ライン開通", "打歩詰打開"]);
// 解析ソフトの停止・時間切れなど、時間をおけば確かめられる未完了
const RETRYABLE = new Set(["piece-analysis-incomplete", "engine-line-mismatch", "node-limit", "internal-node-limit", "solver-timeout", "engine-unavailable", "engine-timeout", "engine-conflict", "timeout", "worker-error", "error"]);

/** priority にある元局面を、並びを保ったまま先頭へ */
// priority は元の配列（1段）か、元の配列の配列（先の段ほど先に回す）。各段の中は order の並び（乱数の並び）のまま。
export function prioritizeSources(order, priority = []) {
  const tiers = priority.length && Array.isArray(priority[0]) ? priority : [priority];
  const rank = new Map();
  tiers.forEach((tier, index) => { for (const source of tier) if (!rank.has(source)) rank.set(source, index); });
  if (!rank.size) return [...order];
  const tierOf = (source) => rank.get(source) ?? tiers.length;
  return order.map((source, index) => ({ source, index })).sort((a, b) => tierOf(a.source) - tierOf(b.source) || a.index - b.index).map(({ source }) => source);
}

export function runGenerateWorker(input, signal, onCheckpoint = () => {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Paused", "AbortError")); return; }
    let cores;
    try { cores = Number(execFileSync("sysctl", ["-n", "hw.ncpu"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })); }
    catch { cores = cpus().length; }
    const count = input.ply >= 7 && input.work?.version === PIPELINE_VERSION && input.work.shards?.length
      ? Math.min(4, input.work.shards.length) : Math.max(1, Math.min(cores - 1, 4));
    const workers = [], results = Array(count), snapshots = Array(count);
    const shards = input.work?.version === PIPELINE_VERSION && input.work.shards?.length === count ? input.work.shards : Array(count).fill(null);
    let persistence = Promise.resolve();
    const aggregate = () => {
      const stats = {}, found = new Map();
      for (const part of snapshots.filter(Boolean)) {
        for (const [name, value] of Object.entries(part.stats || {})) stats[name] = (stats[name] || 0) + value;
        for (const item of part.candidates || []) found.set(item.key, item);
      }
      return { candidates: [...found.values()], stats, work: { version: PIPELINE_VERSION, shards: shards.map((saved, i) => snapshots[i]?.work || saved) } };
    };
    const sourceOrder = [...new Set(input.sources || [])], rng = createRng(input.seed);
    for (let i = sourceOrder.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [sourceOrder[i], sourceOrder[j]] = [sourceOrder[j], sourceOrder[i]];
    }
    // 詰め上がりの形の加点がある作品を元にした逆算を先に回す（趣向モードの作品を長手数へ伸ばす、ユーザー判断 2026-11-22）
    sourceOrder.splice(0, sourceOrder.length, ...prioritizeSources(sourceOrder, input.prioritySources));
    sourceOrder.reverse();
    let finished = 0, settled = false;
    const stop = (error) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      void Promise.allSettled(workers.map((worker) => worker.terminate())).then(() => persistence).then(() => reject(error), reject);
    };
    const abort = () => stop(new DOMException("Paused", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    try {
      for (let i = 0; i < count; i += 1) {
        const shardFor = source => { let hash = 0; for (const ch of canonicalKey(problemFromSfen(source))) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0; return hash % count; };
        const sources = sourceOrder.filter((source, index) => (input.ply >= 7 ? shardFor(source) : index % count) === i).reverse();
        const worker = createMateWorker(new URL("../workers/tsume-compose-generate-worker.mjs", import.meta.url), {
          workerData: { ...input, pipelineVersion: PIPELINE_VERSION, work: shards[i], sources, orderedSources: true, seed: (input.seed + i * 0x9e3779b9) >>> 0 },
        });
        workers.push(worker);
        worker.on("message", (result) => {
          if (settled) return;
          if (result.error && snapshots[i]) result = { ...snapshots[i], ...result, candidates: snapshots[i].candidates || [], checkpoint: false };
          snapshots[i] = result;
          if (result.checkpoint) {
            const snapshot = structuredClone({ ...aggregate(), events: result.events || [] });
            persistence = persistence.then(() => onCheckpoint(snapshot));
            persistence.catch(stop);
            return;
          }
          results[i] = result;
          void worker.terminate();
          if (++finished !== count) return;
          settled = true;
          signal?.removeEventListener("abort", abort);
          const stats = {}, found = new Map();
          for (const part of results) {
            for (const [name, value] of Object.entries(part.stats || {})) stats[name] = (stats[name] || 0) + value;
            for (const item of part.candidates || []) if (!found.has(item.key)) found.set(item.key, item);
          }
          void persistence.then(() => resolve({ work: input.ply >= 7 ? aggregate().work : undefined, candidates: [...found.values()].sort((a, b) => Number(b.score || 0) - Number(a.score || 0)).slice(0, input.ply >= 7 ? undefined : input.limit ?? 20), stats,
            error: results.find((part) => part.error)?.error }), reject);
        });
        worker.once("error", stop);
        worker.once("exit", (code) => { if (!results[i] && !settled) stop(new Error(`generate worker exited (${code})`)); });
      }
      if (signal?.aborted) abort();
    } catch (error) { stop(error); }
  });
}

const BARREN_ROUNDS = 12, RECHECK_BATCH = 10, STARVE_ROUNDS = 10;
// 再検証（recheck）が長時間続いて見直しや新規作成を飢餓させないための時間比率上限（2026-12-14）。
export const RECHECK_MAX_SHARE = 0.25;
const RECHECK_WARMUP_MS = 60_000;
const ONE_PLY_COMPOSE_LIMIT = 3000;
// 既存作品の見直し（lib/tsume-compose-review.mjs）に使う時間の割合。残りを新しい作品の作成に使う。
// 2026-11-28 から5割（ユーザー方針「時間の5割を新しい採点基準での採点に」。それまでは3割）。見直す作品が無い間は全部を作成に使う。
// 時間は古い分ほど軽く数える（REVIEW_TIME_DECAY）。
// 時間切れなどで確かめられなかった作品は REVIEW_RETRIES 回までやり直し、それでも駄目ならそのまま残す。
const REVIEW_SHARE = 0.5, REVIEW_TIME_DECAY = 0.995, REVIEW_RETRIES = 2;
const REVIEW_CLOSED = new Set(["replaced", "duplicate", "rejected", "dropped"]);
function reviewFor(problem, version) {
  const compose = problem.conditions?.compose;
  return compose?.reviews?.[version] ?? (compose?.review?.version === version ? compose.review : null);
}
// 手数の釣り合い: 価値 = 1時間あたりの保存数 ÷ (出題数 + BALANCE_OFFSET)。出題0問の手数が無限大にならないための加算。
// 逆算元の残りが LOW_SOURCES 件以下、または直近の消費ペースで LOW_SOURCE_ROUNDS 回分以下になったら種づくりを候補にする。
const BALANCE_OFFSET = 10, LOW_SOURCES = 20, LOW_SOURCE_ROUNDS = 10, YIELD_DECAY = 0.99;
// 手数選択に使う実績は直近 RECENT_ROUNDS 回（その手数の回が RECENT_MIN 回以上あるとき）。累計だと、逆算元が尽きて
// 保存が出なくなった手数が過去の実績で選ばれ続ける（2026-11-16: 9手詰が12時間で20問、累計では最上位のまま）。
const RECENT_ROUNDS = 30, RECENT_MIN = 5;
// 直近の実績は、いまの作成方式（STRATEGY_VERSION）の回だけで数える。方式を変えると逆算元を調べ直すため、
// 前の方式で元を使い切っていた回が残ると、その手数が低く見積もられて回らない（11-18〜19: proof-4 で9手の元は536件中34件しか
// 調べていないのに、proof-3 の空回り12回のせいで探索の回しか回らなかった）。
// strategy を記録する前の回は、proof-4 と同時に記録し始めた sourcesDone の有無で proof-4 の回と見なす。
const roundStrategy = (round) => round.strategy ?? (round.sourcesDone !== undefined ? "proof-4" : undefined);
const currentRound = (round) => roundStrategy(round) === STRATEGY_VERSION;
// 時間の配分（ユーザー方針 2026-11-19）: 長い手数（LONG_PLY 手以上）に LONG_SHARE、短い手数（1〜7手）に残りを使う。
// 種づくりの回は長い手数のための回なので、短い手数を回していても長い手数の時間に数える。
const LONG_PLY = 9, LONG_SHARE = 0.8;
const isLongRound = (round) => round.ply >= LONG_PLY || Boolean(round.seed);
// 1時間あたりの保存数の事前値: 保存0.5問を平均1回分の時間で足す。回の数が分からないときだけ0.1時間を使う
// （以前の1時間では、直近の回の合計が0.1時間台の3〜7手詰の速さが約10分の1に見積もられ、配分が13手に偏った）。
const PRIOR_SAVED = 0.5, PRIOR_HOURS = 0.1;
export class TsumeComposeIdle {
  constructor({ stateFile, store, verify, generate = runGenerateWorker }) {
    Object.assign(this, { stateFile, store, verify, generate });
    this.skip = new Set(); // 合格でも出題に戻せなかった作品（同じ処理を繰り返さない）
    this.state = { ...DEFAULTS, rounds: 0, generated: 0, verified: 0, saved: 0, failed: 0, incomplete: 0, rechecked: 0, retired: 0, next: 0, last: null };
    this.loaded = readFile(stateFile, "utf8").then((text) => { const saved = JSON.parse(text);
      delete saved.onePlyCompleted;
      // 設定の版が古い保存値は、手数・作成時間・検証件数を現在の既定に更新する。
      this.state = { ...this.state, ...saved, ...(saved.settingsVersion === DEFAULTS.settingsVersion ? {} : { plies: DEFAULTS.plies, seconds: DEFAULTS.seconds, verifyPerRound: DEFAULTS.verifyPerRound, settingsVersion: DEFAULTS.settingsVersion }) }; }).catch(() => {});
  }
  /** 検証で不合格になった局面（鏡像を同一視した正規化キー）。再び候補に出ても検証に回さない。再起動後も残す。 */
  rejectedFile() { return join(dirname(this.stateFile), `rejected-keys-${ruleVersionFor(3)}-${ruleVersionFor(5)}-${COMPOSE_VERIFY_VERSION}.txt`); }
  async rejectedKeys() {
    if (!this.rejected) this.rejected = readFile(this.rejectedFile(), "utf8").then((text) => new Set(text.split("\n").filter(Boolean))).catch(() => new Set());
    return this.rejected;
  }
  async reject(item) {
    const key = this.candidateKey(item); if (!key) return;
    const set = await this.rejectedKeys(); if (set.has(key)) return;
    set.add(key);
    await mkdir(dirname(this.stateFile), { recursive: true });
    await appendFile(this.rejectedFile(), `${key}\n`);
  }
  candidateKey(item) { try { return item.key || canonicalKey(problemFromSfen(item.sfen)); } catch { return null; } }
  async save() {
    await mkdir(dirname(this.stateFile), { recursive: true });
    const temp = `${this.stateFile}.${randomUUID()}.tmp`;
    await writeFile(temp, JSON.stringify(this.state)); await rename(temp, this.stateFile);
  }
  async recordStages(events) {
    if (!events.length) return;
    const directory = join(dirname(this.stateFile), "stages");
    await mkdir(directory, { recursive: true });
    await appendFile(join(directory, `${new Date().toISOString().slice(0, 10)}.jsonl`), events.map(event => JSON.stringify({ pipelineVersion: PIPELINE_VERSION, strategyVersion: STRATEGY_VERSION, ...event })).join("\n") + "\n");
  }
  /** 再検証が必要な作品（検証なし・版が古い・時間をおけば確かめられる未完了）を1件返す */
  staleProblem(now = Date.now()) {
    return listComposedProblems(this.store).find((problem) => {
      if (problem.verificationReason === "removed-from-composed" || this.skip.has(problem.id)) return false;
      // 見直し（置き換え・重複・不採択）で外した作品は、再検証で出題に戻さない。元の局面の検証が合格のままでも外したまま
      if (REVIEW_CLOSED.has(problem.conditions?.compose?.review?.outcome) || String(problem.verificationReason || "").startsWith("review-")) return false;
      const latest = problem.conditions?.compose?.latest;
      if (!latest || latest.verifyVersion !== COMPOSE_VERIFY_VERSION || !isCurrentRuleVersion(problem.matePly, latest.ruleVersion)) return true;
      if (latest.status === "checked") return problem.verifiedStatus !== "verified";
      return latest.status === "incomplete" && (latest.pending || []).some((item) => RETRYABLE.has(item)) && now - Date.parse(latest.checkedAt || 0) > RETRY_MS;
    }) || null;
  }
  getState() {
    const { pendingCandidates = {}, generationWork = {}, ...state } = this.state;
    return { ...state, pendingCounts: Object.fromEntries(Object.entries(pendingCandidates).map(([ply, items]) => [ply, items.length])), generationHeldCounts: Object.fromEntries(Object.entries(generationWork).map(([ply, work]) => [ply, (work.shards || []).reduce((n, shard) => n + (shard?.pending || []).filter(entry => entry.held).length, 0)])), generationPendingCounts: Object.fromEntries(Object.entries(generationWork).map(([ply, work]) => [ply, (work.shards || []).reduce((n, shard) => n + (shard?.pending?.length || 0), 0)])), materialCounts: Object.fromEntries(Object.entries(generationWork).map(([ply, work]) => [ply, (work.shards || []).reduce((n, shard) => n + (shard?.materials?.length || 0), 0)])), running: Boolean(this.current), current: this.current || "" };
  }
  async setSettings(input = {}) {
    await this.loaded;
    if (input.enabled !== undefined) this.state.enabled = input.enabled === true;
    if (Array.isArray(input.plies)) {
      const plies = [...new Set(input.plies.map(Number))].filter((ply) => COMPOSE_PLIES.includes(ply)).sort((a, b) => a - b);
      if (!plies.length) throw Object.assign(new Error("手数を1つ以上選んでください"), { status: 400 });
      this.state.plies = plies;
    }
    if (input.seconds !== undefined) {
      const seconds = Number(input.seconds);
      if (!Number.isInteger(seconds) || seconds < 10 || seconds > 600) throw Object.assign(new Error("作成時間は10〜600秒にしてください"), { status: 400 });
      this.state.seconds = seconds;
    }
    await this.save();
    return this.getState();
  }
  onePlyAtLimit() {
    const ruleVersion = ruleVersionFor(1), ruleVersions = ruleVersionsFor(1), verifyVersion = COMPOSE_VERIFY_VERSION, qualityReviewVersion = qualityReviewVersionFor(1);
    const count = this.store.verifiedOnePlyCount?.({ ruleVersion, ruleVersions, verifyVersion, qualityReviewVersion })
      ?? listComposedProblems(this.store, { matePly: 1 }).filter(problem => {
        const latest = problem.conditions?.compose?.latest;
        return problem.verifiedStatus === "verified" && latest?.status === "checked"
          && isCurrentRuleVersion(1, latest.ruleVersion) && latest.verifyVersion === verifyVersion
          && !latest.pending?.length && reviewFor(problem, qualityReviewVersion)?.outcome === "kept";
      }).length;
    if (count < ONE_PLY_COMPOSE_LIMIT) return false;
    for (const [id, lease] of this.remoteLeases || []) if (lease.ply === 1) this.remoteLeases.delete(id);
    return true;
  }
  /**
   * 次に回す手数。3手以上は手数が延びるほど出題数が少なくなるように、出題用の作成を配分する。
   * 順序を整えた後は時間の配分で組を決める: 直近の回の時間のうち長い手数（9手以上と種づくり）が LONG_SHARE 未満なら長い手数の組、
   * そうでなければ短い手数（1〜7手）の組から選ぶ。片方の組に回せる手数が無ければもう片方。
   * 組の中では、各手数の価値「1時間あたりの保存数 ÷ (出題数 + BALANCE_OFFSET)」が最も高い手数を選ぶ
   * （組の中の出題数の対数和を最も増やす手。釣り合うと組の中の手数にほぼ同じ時間が配られる）。
   * 長い手数の逆算元が少なくなったら、2手短い手数の「種づくり」（出題せず素材だけを作る）も候補にし、
   * 素材1件から長い手数が何問できたかの実績で評価する。
   */
  shortestPly(exclude = new Set()) {
    // 候補が1件も作れなかった手数（1手詰など）は、しばらく後回しにする。そうしないと毎回同じ手数が選ばれ続け、他の手数が作れない。
    // exclude: 別のMac（作成ヘルパー）が作成中の手数など、この回に選ばない手数。作成途中の素材（generationWork）を同時に書き換えないため。
    const barren = this.state.barren || {};
    const open = this.state.plies.filter((ply) => !exclude.has(ply));
    if (!open.length) { this.seedPlies = new Set(); return null; }
    const usable = open.filter((ply) => this.state.rounds - (barren[ply] ?? -Infinity) >= BARREN_ROUNDS);
    const base = usable.length ? usable : open;
    const counts = this.store.verifiedComposedCounts?.() ?? new Map();
    // 1手詰の優先度には難しい形の件数を使う。
    counts.delete(1);
    const count = (ply) => {
      if (!counts.has(ply)) {
        const verified = listComposedProblems(this.store, { matePly: ply }).filter((problem) => problem.verifiedStatus === "verified");
        // 1手詰は難しい形だけを数える（易しい形は増やさない方針のため）。
        counts.set(ply, ply === 1 ? verified.filter((problem) => this.hardOnePly(problem)).length : verified.length);
      }
      return counts.get(ply);
    };
    // 逆算元をすべて調べ終え、持ち越した候補も無い9手以上は、元（2手短い作品・素材）が増えるまで回さない。
    // 作成記録（11-18）では、元を使い切った9手の回は乱択生成だけになり、1.5時間で保存1問（11手は同じ時間で約6問）だった。
    // 元がまだ1つも無い手数は、乱択生成が唯一の供給源なので対象外。
    const dry = (ply) => ply >= 9 && this.sourceStatus(ply).total > 0 && this.exhausted(ply) && !this.hasPending(ply);
    const flowing = base.filter((ply) => !dry(ply)), available = flowing.length ? flowing : base;
    const ordered = this.state.plies.filter((ply) => ply >= 3).sort((a, b) => a - b);
    const shorter = new Map(ordered.slice(1).map((ply, i) => [ply, ordered[i]]));
    const hasRoom = (ply) => !shorter.has(ply) || count(ply) + 1 < count(shorter.get(ply));
    const targets = new Map();
    let needed = 0;
    for (const ply of [...ordered].reverse()) {
      const target = Math.max(needed, count(ply));
      targets.set(ply, target);
      needed = target + 1;
    }
    const withRoom = available.filter(hasRoom), pool = withRoom.length ? withRoom : available;
    const stats = this.state.byPly || {}, lastRun = this.state.lastRun || {};
    // しばらく回っていない手数は探索のため1回回す。手数が多いほど間隔を広げ、探索の回が全体の2割程度に収まるようにする。
    const starveAfter = Math.max(STARVE_ROUNDS, 5 * pool.length);
    const starved = pool.filter((ply) => this.state.rounds - (lastRun[ply] ?? -Infinity) >= starveAfter).sort((a, b) => (lastRun[a] ?? -Infinity) - (lastRun[b] ?? -Infinity));
    if (starved.length) { this.seedPlies = new Set(); return starved[0]; }
    const behind = withRoom.filter((ply) => count(ply) < targets.get(ply))
      .sort((a, b) => count(a) / targets.get(a) - count(b) / targets.get(b));
    if (behind.length) { this.seedPlies = new Set(); return behind[0]; }
    // 長い手数の逆算元が少なくなったら、その手数に出題の余地がある間に素材を補う。
    const feeds = ordered.filter((ply) => ply >= 9 && hasRoom(ply) && available.includes(ply - 2) && this.lowOnSources(ply)).map((ply) => ply - 2);
    // 事前値として「その手数の平均1回分の時間で PRIOR_SAVED 問」を足して見積もる（回の数が分からなければ PRIOR_HOURS 時間）。
    // 固定の時間を足すと、1回が十数秒の1・5手詰は直近の回の合計が0.02〜0.07時間しかなく、速さが半分〜7分の1に見積もられ、
    // 短い手数の時間の6割が3手詰に偏った（11-19〜20）。1回分なら、直近5回以上あれば手数によらず偏りは2割以内。
    const own = (ply) => {
      const recent = (this.state.roundLog || []).filter((round) => round.ply === ply && !round.seed && currentRound(round)).slice(-RECENT_ROUNDS);
      const sum = recent.length >= RECENT_MIN ? { saved: recent.reduce((n, round) => n + (round.saved || 0), 0), ms: recent.reduce((n, round) => n + (round.totalMs || 0), 0), rounds: recent.length } : stats[ply];
      const hours = (sum?.ms ?? 0) / 3_600_000, rounds = sum?.rounds ?? 0;
      return ((sum?.saved ?? 0) + PRIOR_SAVED) / (hours + (rounds > 0 && hours > 0 ? hours / rounds : PRIOR_HOURS));
    };
    const options = [...pool.map((ply) => ({ ply, feed: false, long: ply >= LONG_PLY, value: own(ply) / (count(ply) + BALANCE_OFFSET) })),
      ...feeds.map((ply) => ({ ply, feed: true, long: true, value: this.feedRate(ply + 2) / (count(ply + 2) + BALANCE_OFFSET) }))];
    const long = this.longShare() < LONG_SHARE;
    const group = options.filter((option) => option.long === long);
    const best = (group.length ? group : options).sort((a, b) => b.value - a.value || Number(b.feed) - Number(a.feed) || a.ply - b.ply)[0];
    this.seedPlies = new Set(best.feed ? [best.ply] : []);
    return best.ply;
  }
  /** 直近の回（いまの作成方式、記録に残る最大200回）の時間のうち、長い手数と種づくりに使った割合。記録が無ければ0 */
  longShare() {
    // 作成ヘルパー（別のMac）の回はこのMacの時間ではないので数えない。数えると長い手数の割合が埋まり、
    // ヘルパーが作った長い手数の候補をこのMacで検証する回が回らなくなる。
    const rounds = (this.state.roundLog || []).filter((round) => currentRound(round) && !round.remote);
    const total = rounds.reduce((n, round) => n + (round.totalMs || 0), 0);
    return total ? rounds.filter(isLongRound).reduce((n, round) => n + (round.totalMs || 0), 0) / total : 0;
  }
  /** その手数の逆算元の数と、調べ終えた数 */
  sourceStatus(ply) {
    const work = this.state.generationWork?.[ply], sources = this.sources(ply);
    if (work?.version !== PIPELINE_VERSION) return { total: sources.length, done: 0 };
    const finished = new Set((work.shards || []).flatMap((shard) => Object.entries(shard?.cursors || {}).filter(([, cursor]) => cursor.done).map(([key]) => key)));
    const done = sources.filter((sfen) => { try { return finished.has(canonicalKey(problemFromSfen(sfen))); } catch { return true; } }).length;
    return { total: sources.length, done };
  }
  /** その手数の逆算元をすべて調べ終えたか（元が無い場合も含む）。調べ終えていれば、新しい元が増えるまで逆算からは候補が出ない。 */
  exhausted(ply) {
    const { total, done } = this.sourceStatus(ply);
    return done >= total;
  }
  /** 逆算元の残りが少ないか: 残りが LOW_SOURCES 件以下、または直近の消費ペースで LOW_SOURCE_ROUNDS 回分以下 */
  lowOnSources(ply) {
    const { total, done } = this.sourceStatus(ply);
    if (!total) return true;
    const recent = (this.state.roundLog || []).filter((round) => round.ply === ply && !round.seed && currentRound(round) && round.sourcesDone !== undefined).slice(-RECENT_ROUNDS);
    const perRound = recent.length ? recent.reduce((n, round) => n + round.sourcesDone, 0) / recent.length : 0;
    return total - done <= Math.max(LOW_SOURCES, LOW_SOURCE_ROUNDS * perRound);
  }
  /**
   * 種づくりの価値（ply 手詰の1時間あたりの保存の見込み）= 2手短い手数の種づくりで1時間にできる素材数 × 逆算元1件あたりの ply 手詰の保存数。
   * 実績が無いうちは控えめな事前値（素材10件/時、元1件あたり0.05問。元1件あたりは11-17〜18の9・11手の実績に近い値）で見積もる。
   */
  feedRate(ply) {
    const made = this.state.seedStats?.[ply - 2] || {}, used = this.state.sourceYield?.[ply] || {};
    const materialsPerHour = ((made.materials || 0) + 1) / ((made.ms || 0) / 3_600_000 + 0.1);
    const savesPerSource = ((used.saved || 0) + 0.5) / ((used.sourcesDone || 0) + 10);
    return materialsPerHour * savesPerSource;
  }
  /** 作成途中の作業の量（調べ終えた逆算元の数・素材の数）。1回の前後で比べて、種づくりの効果を測る */
  workCounts(ply) {
    const work = this.state.generationWork?.[ply];
    if (work?.version !== PIPELINE_VERSION) return { done: 0, materials: 0 };
    const shards = work.shards || [];
    return { done: shards.reduce((n, shard) => n + Object.values(shard?.cursors || {}).filter((cursor) => cursor.done).length, 0),
      materials: shards.reduce((n, shard) => n + (shard?.materials?.length || 0), 0) };
  }
  /** 作成途中の候補（解析の持ち越し・検証待ち）が残っているか */
  hasPending(ply) {
    const work = this.state.generationWork?.[ply];
    if (work?.version === PIPELINE_VERSION && (work.shards || []).some((shard) => shard?.pending?.length)) return true;
    const version = `${ruleVersionFor(ply)}:${COMPOSE_VERIFY_VERSION}`;
    return (this.state.pendingCandidates?.[ply] || []).some((entry) => entry.version === version);
  }
  /** 1手詰が「難しい形」か（結果は問題IDごとに覚える） */
  hardOnePly(problem) {
    const cache = (this.hardCache ||= new Map());
    if (!cache.has(problem.id)) cache.set(problem.id, onePlyDifficulty(problem.sfen, problem.solution) >= ONE_PLY_HARD_SCORE);
    return cache.get(problem.id);
  }
  sources(ply) {
    if (ply <= 3) return [];
    const work = this.state.generationWork?.[ply - 2];
    const materials = work?.version === PIPELINE_VERSION ? (work.shards || []).flatMap(shard => shard?.materials || []) : [];
    const published = listComposedProblems(this.store, { matePly: ply - 2 }).filter((problem) => problem.verifiedStatus === "verified");
    // 3手目以降が元の手順と同じ作品がもう出題中なら、その元から作る候補は兄弟作として最終確認の前に落ちる（sameContinuation）。
    // そうした元は逆算しない（2026-11-24、一晩のログ: 1日約100〜150分を使っていた）。鏡像の手順も同じと見なす。
    const taken = new Set();
    if (ply >= 7) for (const problem of listComposedProblems(this.store, { matePly: ply }).filter((item) => item.verifiedStatus === "verified")) {
      const tail = (problem.solution || []).slice(2);
      if (tail.length) { taken.add(tail.join(" ")); taken.add(tail.map(mirrorMove).join(" ")); }
    }
    const open = (item) => !item.solution?.length || !taken.has(item.solution.join(" "));
    return [...new Set([...published.filter(open).map((problem) => problem.sfen), ...materials.filter(open).map((item) => item.sfen)])];
  }
  /**
   * 逆算元を回す順（段）。9手以上は詰め上がりの形の加点がある作品を先に回す。11手以上は、次に出題中の作品、最後に素材
   * （最終確認は通ったが出題していない候補）を回す（2026-11-24、一晩のログ: 1問あたりの逆算時間は出題中の作品から11手4.9分・
   * 13手7.8分、素材から20分・15分。9手は素材のほうが速い（1.7分対5.9分）ので混ぜたまま）。
   */
  sourceTiers(ply) {
    const shaped = this.shapedSources(ply);
    if (ply < 11) return shaped;
    return [shaped, listComposedProblems(this.store, { matePly: ply - 2 }).filter((problem) => problem.verifiedStatus === "verified").map((problem) => problem.sfen)];
  }
  /**
   * 逆算の元のうち、詰め上がりの形の加点（簡素な詰め上がり・一色詰・単騎詰）がある出題中の作品。逆算は詰め上がりを変えないので、
   * これを先に伸ばすと長手数でも形のよい作品が出る。詰め上がりから設計する作成（7・9手）を11手以上へ伸ばす代わり（一から伸ばすと
   * 1手→3手は速い（約0.15秒・成功55%）が、7手→9手で行き詰まりが多く、11手まで一から作るのは割に合わない）。
   */
  shapedSources(ply) {
    if (ply < 7) return [];
    return listComposedProblems(this.store, { matePly: ply - 2 }).filter((problem) => problem.verifiedStatus === "verified"
      && (problem.conditions?.tags || []).some((tag) => SHAPED_FINISH_TAGS.has(tag))).map((problem) => problem.sfen);
  }
  practicalSeeds(ply) {
    if (ply !== 3 && ply !== 5) return [];
    return collectPracticalSeeds(this.store, { ply, limit: 40 });
  }
  /** 作成・見直し・再検証に使った時間（古い分ほど軽く数える） */
  addTime(kind, ms) {
    const split = (this.state.timeSplit ||= { compose: 0, review: 0, recheck: 0 });
    split.compose = (split.compose || 0) * REVIEW_TIME_DECAY;
    split.review = (split.review || 0) * REVIEW_TIME_DECAY;
    split.recheck = (split.recheck || 0) * REVIEW_TIME_DECAY;
    split[kind] = (split[kind] || 0) + ms;
  }
  /** 見直しの番か: 作成と見直しの合計に対する見直し時間の割合が REVIEW_SHARE 未満 */
  reviewDue() {
    const { compose = 0, review = 0 } = this.state.timeSplit || {};
    return review / Math.max(1, compose + review) < REVIEW_SHARE;
  }
  /** 再検証の番か: 連続件数が RECHECK_BATCH 未満で、かつ再検証の累積時間比率が RECHECK_MAX_SHARE 未満 */
  recheckDue() {
    if ((this.rechecksInRow ?? 0) >= RECHECK_BATCH) return false;
    const { compose = 0, review = 0, recheck = 0 } = this.state.timeSplit || {};
    const baseline = Math.max(compose + review, RECHECK_WARMUP_MS);
    return recheck / (baseline + recheck) < RECHECK_MAX_SHARE;
  }
  /**
   * 次に見直す作品。短い手数（速い）から。
   * 1. 新ルール（11-20）より前に保存し、まだ見直していない作品（置き換えの見直し。2026-11-21 版）
   * 2. まだ良問の採点で見直していない出題中の作品（2026-11-28 版。qualityReview）
   */
  nextReview() {
    const finished = (problem, version) => {
      const review = reviewFor(problem, version);
      return Boolean(review && (review.outcome !== "incomplete" || (review.attempts || 0) >= REVIEW_RETRIES));
    };
    const order = (a, b) => a.matePly - b.matePly || String(a.id).localeCompare(String(b.id));
    const shown = listComposedProblems(this.store).filter((problem) => problem.verifiedStatus === "verified" && !this.skip.has(problem.id));
    const legacy = shown.filter((problem) => String(problem.conditions?.compose?.createdAt || problem.createdAt || "") < REVIEW_BEFORE
      && !finished(problem, REVIEW_VERSION) && !finished(problem, qualityReviewVersionFor(problem.matePly))).sort(order)[0];
    if (legacy) { this.reviewKind = "legacy"; return legacy; }
    this.reviewKind = "quality";
    return shown.filter((problem) => !finished(problem, qualityReviewVersionFor(problem.matePly))).sort(order)[0] || null;
  }
  /**
   * 良問の採点による見直し（2026-11-28。方針は lib/tsume-compose-review.mjs の planRescore）。
   * 新しい採点で点を付け直し、作品選びの条件か手数ごとの最低点に届かなければ出題から外す（消さない）。
   */
  async qualityReview(problem, signal, label, plan = (input) => runInspectWorker({ ...input, mode: "rescore" }, { signal, timeoutMs: input.ply >= 9 ? 300_000 : 120_000 })) {
    label(`詰将棋の作成 · ${problem.matePly}手詰の作品を新しい採点で見直し中`);
    const version = qualityReviewVersionFor(problem.matePly);
    const previous = reviewFor(problem, version);
    const mark = (outcome, extra = {}) => {
      const attempts = outcome === "incomplete" ? (previous?.attempts || 0) + 1 : undefined;
      this.store.updateComposeRecord(problem.id, { review: { version, outcome, at: new Date().toISOString(), previousScore: problem.conditions?.score ?? null, ...(attempts ? { attempts } : {}), ...extra } });
      (this.state.qualityReviewed ||= {})[outcome] = (this.state.qualityReviewed[outcome] || 0) + 1;
      if (outcome === "dropped") { const key = `${problem.matePly}:${extra.reason}`; (this.state.qualityDropTally ||= {})[key] = (this.state.qualityDropTally[key] || 0) + 1; }
      this.state.last = { at: new Date().toISOString(), review: problem.id, ply: problem.matePly, outcome, ...extra };
      return outcome;
    };
    const planned = await plan({ sfen: problem.sfen, solution: problem.solution, ply: problem.matePly });
    signal?.throwIfAborted();
    if (!planned.ok) return planned.incomplete ? mark("incomplete", { reason: planned.reason }) : mark("unscored", { reason: planned.reason });
    const rescored = planned.score !== undefined ? { score: planned.score, points: planned.points,
      ...(planned.firstMoveEvidence ? { firstMoveEvidence: planned.firstMoveEvidence, scoreVersion: planned.scoreVersion } : {}),
      tags: [...new Set([...(planned.tags || []), ...(problem.conditions?.tags || [])])] } : null;
    return this.store.transaction(() => {
      if (rescored) this.store.updateComposedConditions(problem.id, rescored);
      if (planned.drop) {
        this.store.excludeComposeProblem(problem.id, "review-low-quality");
        return mark("dropped", { reason: planned.drop, ...(rescored ? { score: rescored.score } : {}) });
      }
      return mark("kept", rescored ? { score: rescored.score } : {});
    });
  }
  /**
   * 既存作品1件の見直し（方針は lib/tsume-compose-review.mjs）。置き換えられるなら置き換えた局面を、
   * そうでなければ元の局面を、新しい採点・条件で検証して、残すか外すかを決める。
   */
  async review(problem, signal, label, plan = (input) => runInspectWorker({ ...input, mode: "review" }, { timeoutMs: input.ply >= 9 ? 600_000 : 240_000 })) {
    label(`詰将棋の作成 · ${problem.matePly}手詰の作品を新しい条件で見直し中`);
    const previous = reviewFor(problem, REVIEW_VERSION);
    const mark = (outcome, extra = {}) => {
      const attempts = outcome === "incomplete" ? (previous?.attempts || 0) + 1 : undefined;
      this.store.updateComposeRecord(problem.id, { review: { version: REVIEW_VERSION, outcome, at: new Date().toISOString(), ...(attempts ? { attempts } : {}), ...extra } });
      (this.state.reviewed ||= {})[outcome] = (this.state.reviewed[outcome] || 0) + 1;
      this.state.last = { at: new Date().toISOString(), review: problem.id, ply: problem.matePly, outcome, ...extra };
      return outcome;
    };
    const planned = await plan({ sfen: problem.sfen, ply: problem.matePly });
    signal?.throwIfAborted();
    if (!planned.ok) {
      if (planned.incomplete) return mark("incomplete", { reason: planned.reason });
      this.store.excludeComposeProblem(problem.id, "review-failed"); return mark("rejected", { reason: planned.reason });
    }
    const target = planned.replaced ? { sfen: planned.sfen, solution: planned.solution } : { sfen: problem.sfen, solution: problem.solution };
    if (planned.replaced) {
      const duplicate = findComposedDuplicate(this.store, planned.sfen);
      if (duplicate && duplicate.id !== problem.id) { this.store.excludeComposeProblem(problem.id, "review-duplicate"); return mark("duplicate", { duplicate: duplicate.id }); }
    }
    // 置き換えない作品は、前回の検証が今の版（検証・条件）で合格していれば使い回す。新しく加わった条件（弱い駒にできるか）は
    // 見直しの計画（planReview）で確かめ済みで、局面も手順も変わらないため、検証し直しても同じ結果になる（ユーザー判断 2026-11-21）。
    const latest = problem.conditions?.compose?.latest;
    const reused = !planned.replaced && latest?.status === "checked" && !(latest.pending || []).length
      && latest.verifyVersion === COMPOSE_VERIFY_VERSION && isCurrentRuleVersion(problem.matePly, latest.ruleVersion);
    if (reused) {
      this.store.updateComposedConditions(problem.id, { score: planned.score, points: planned.points, tags: [...new Set([...(planned.tags || []), ...(problem.conditions?.tags || [])])] });
      return mark("rescored", { score: planned.score, reusedVerification: true });
    }
    const verification = await this.verify({ ...target, ply: problem.matePly, approvals: problem.conditions?.compose?.approvals || {} }, { signal });
    signal?.throwIfAborted();
    if (verification.status === "incomplete") return mark("incomplete", { pending: verification.pending || [] });
    if (verification.status !== "checked") {
      if (!planned.replaced) this.store.recordComposeVerification(problem.id, { ...verification, source: "idle-review" });
      this.store.excludeComposeProblem(problem.id, "review-failed");
      return mark("rejected", { failures: verification.failures || [], replaced: planned.replaced });
    }
    const tags = [...new Set([...(planned.tags || []), ...(problem.conditions?.tags || [])])];
    if (!planned.replaced) {
      this.store.recordComposeVerification(problem.id, { ...verification, source: "idle-review" });
      this.store.updateComposedConditions(problem.id, { score: planned.score, points: planned.points, tags });
      return mark("rescored", { score: planned.score });
    }
    // 置き換え: 新しい作品として保存し、挑戦記録を引き継いで、元の作品を出題から外す
    const saved = saveComposedProblem(this.store, { sfen: planned.sfen, solution: planned.solution, ply: problem.matePly, score: planned.score, tags, origin: "review", verification, approvals: problem.conditions?.compose?.approvals || {} });
    this.store.updateComposedConditions(saved.id, { points: planned.points });
    this.store.updateComposeRecord(saved.id, { replaces: problem.id, review: { version: REVIEW_VERSION, outcome: "replacement", at: new Date().toISOString() } });
    this.store.copyProgress(problem.id, saved.id);
    this.store.excludeComposeProblem(problem.id, "review-replaced");
    return mark("replaced", { replacedBy: saved.id, score: planned.score });
  }
  /** 保存済みの作品1件を現在の条件で再検証し、合格なら出題、不合格なら出題停止にする */
  async recheck(problem, signal, label) {
    label(`詰将棋の作成 · ${problem.matePly}手詰の作品を再検証中`);
    const latest = problem.conditions?.compose?.latest;
    let status = latest?.status;
    if (!(status === "checked" && latest.verifyVersion === COMPOSE_VERIFY_VERSION && isCurrentRuleVersion(problem.matePly, latest.ruleVersion))) {
      const verification = await this.verify({ sfen: problem.sfen, solution: problem.solution, ply: problem.matePly, approvals: problem.conditions?.compose?.approvals || {} }, { signal });
      signal?.throwIfAborted();
      this.store.recordComposeVerification(problem.id, { ...verification, source: "idle-recheck" });
      status = verification.status;
    }
    if (status === "checked" && problem.verifiedStatus !== "verified" && !this.store.restoreComposeProblem(problem.id)) this.skip.add(problem.id);
    if (status === "failed" && problem.verifiedStatus === "verified") { this.store.excludeComposeProblem(problem.id, "verification-failed"); this.state.retired += 1; }
    this.state.rechecked += 1;
    this.state.last = { at: new Date().toISOString(), recheck: problem.id, ply: problem.matePly, status };
    await this.save();
  }
  async usableCandidates(candidates, ply) {
    if (!candidates.length) return [];
    const rejected = await this.rejectedKeys();
    const existing = listComposedProblems(this.store);
    const positions = indexComposedPositions(existing);
    // 中合・限定合・打歩詰めなど詰将棋ならではの手筋がある候補を、点の高い順に検証する。
    const exclusions = {};
    const exclude = reason => { exclusions[reason] = (exclusions[reason] || 0) + 1; return false; };
    const usable = rankByTechniques(candidates).filter(item => {
      if (rejected.has(this.candidateKey(item))) return exclude("previously-failed");
      if (item.condition7Review || item.condition15Review) return exclude("review-required");
      if (Number(item.pieces || 0) < minimumPieces(ply)) return exclude("too-few-pieces");
      // 手数ごとの最低点（新しい採点。見直しと同じ基準。2026-11-28）
      if ((ply < 5 || item.scoreVersion === scoreVersionFor(ply)) && item.score !== undefined && Number(item.score) < qualityFloor(ply)) return exclude("low-score");
      if (findComposedDuplicate(this.store, item.sfen, positions)) return exclude("duplicate");
      if (findComposedSimilar(this.store, item.sfen, undefined, existing, item.solution)) return exclude("similar");
      return true;
    });
    // 3手詰以上は手筋のある候補だけを検証する（手筋が無い回は何も保存しない）。1手詰は変化がないため採点順。
    if (ply === 1) {
      // 種類（両王手・桂打ち・成りなど）ごとの比率の上限を超える候補は検証しない（2026-11-24、両王手が作品の54%になったため）。
      const counts = new Map();
      let total = 0;
      for (const problem of existing) if (problem.matePly === 1 && problem.verifiedStatus === "verified") {
        const cache = (this.kindCache ||= new Map());
        if (!cache.has(problem.id)) cache.set(problem.id, onePlyKind(problem.sfen, problem.solution));
        const kind = cache.get(problem.id);
        counts.set(kind, (counts.get(kind) ?? 0) + 1); total += 1;
      }
      // 紛れの少ない易しい形（両王手・駒の少ない盤面・玉に接して打つだけなど）は作らない。採点（onePlyDifficulty）の高い順に検証する。
      const hard = new Map(usable.map((item) => [item, onePlyDifficulty(item.sfen, item.solution)]));
      const picked = usable.filter((item) => {
        if (hard.get(item) < ONE_PLY_HARD_SCORE) return exclude("one-ply-easy");
        if (onePlyStrayPieces(item.sfen, item.solution) !== 0) return exclude("one-ply-stray"); // 玉から遠い余計な駒がある形も作らない
        if (onePlyKindFull(onePlyKind(item.sfen, item.solution), counts, total)) return exclude("one-ply-kind-cap");
        return true;
      });
      usable.splice(0, usable.length, ...picked.sort((a, b) => hard.get(b) - hard.get(a)));
    }
    let selected = ply >= 3 ? usable.filter(item => item.techniqueScore > 0 || exclude("no-technique")) : usable;
    // 3手詰以上: 紛れの幅（王手できる升・正解と違う升へのもっともらしい王手）の採点が低い易しい作品と、
    // 種類（両王手・最終手の打った駒）ごとの比率の上限を超える作品は検証しない（2026-11-24。11・13手詰は 2026-11-25 から:
    // 1日の新作の採点の中央値が11手 2.0・13手 −0.5、13手は17問中7問が両王手だった）。手筋の点が同じなら採点の高い順。
    if (ply >= 3) {
      const counts = new Map(), cache = (this.multiKindCache ||= new Map());
      let total = 0;
      for (const problem of existing) if (problem.matePly === ply && problem.verifiedStatus === "verified") {
        if (!cache.has(problem.id)) cache.set(problem.id, multiPlyKinds(problem.sfen, problem.solution));
        for (const kind of cache.get(problem.id)) counts.set(kind, (counts.get(kind) ?? 0) + 1);
        total += 1;
      }
      const quality = new Map(selected.map((item) => [item, multiPlyQuality(item.sfen, item.solution)]));
      selected = selected.filter((item) => {
        if (quality.get(item).score < MULTI_PLY_EASY_SCORE) return exclude("multi-ply-easy");
        if (multiPlyKindFull(quality.get(item).kinds, counts, total)) return exclude("multi-ply-kind-cap");
        return true;
      }).sort((a, b) => (b.techniqueScore ?? 0) - (a.techniqueScore ?? 0) || quality.get(b).score - quality.get(a).score);
    }
    if (candidates.length) await this.recordStages([{ at: new Date().toISOString(), stage: "quality-selection", ply, input: candidates.length, eligible: selected.length, exclusions }]);
    return selected;
  }
  /**
   * 作成ワーカーに渡す、作る段階で候補を落とすための情報（2026-11-25、1日の作成記録で5手詰の候補400のうち376が
   * 既存作品と同じ・似ているとして検証前に外れ、1手詰の新作99問がすべて持駒を打つ詰みに偏ったため）。
   *   similarTo: 同じ手数の出題中の作品（似すぎた候補を落とす。手数が違えば似ていると判定されないので同じ手数だけ渡す）
   *   knownKeys: 同じ手数の作品（不採択を含む）の正規化キー（同じ局面を作り直さない。1〜5手詰）
   *   skipKinds: 1手詰で比率の上限に達した種類（onePlyKind）
   */
  workerFilters(ply, seed = false) {
    if (ply >= 7 && seed) return {};
    const problems = listComposedProblems(this.store).filter((problem) => problem.matePly === ply);
    const similarTo = problems.filter((problem) => problem.verifiedStatus === "verified").map(({ sfen, solution }) => ({ sfen, solution }));
    if (ply >= 7) return { similarTo };
    const keys = (this.keyCache ||= new Map());
    const knownKeys = problems.map((problem) => {
      if (!keys.has(problem.id)) { try { keys.set(problem.id, canonicalKey(problemFromSfen(problem.sfen))); } catch { keys.set(problem.id, null); } }
      return keys.get(problem.id);
    }).filter(Boolean);
    if (ply !== 1) return { similarTo, knownKeys };
    const counts = new Map(), kinds = (this.kindCache ||= new Map());
    for (const problem of problems.filter((item) => item.verifiedStatus === "verified")) {
      if (!kinds.has(problem.id)) kinds.set(problem.id, onePlyKind(problem.sfen, problem.solution));
      counts.set(kinds.get(problem.id), (counts.get(kinds.get(problem.id)) ?? 0) + 1);
    }
    const skipKinds = Object.keys(ONE_PLY_KIND_CAPS).filter((kind) => onePlyKindFull(kind, counts, similarTo.length));
    return { similarTo, knownKeys, skipKinds };
  }
  /** 1回分の作成と検証。処理したら true、何もしなければ false。onLabel で進行状況を伝える。 */
  async step(signal, onLabel = () => {}) {
    await this.loaded;
    signal?.throwIfAborted();
    if (!this.state.enabled && !forceComposeActive()) return false;
    const label = (text) => { this.current = text; onLabel(text); };
    // 再検証が大量に残っていても見直し（5割）や新規作成（5割）を飢餓させないよう、
    // 連続件数上限（RECHECK_BATCH）と時間比率上限（RECHECK_MAX_SHARE）の両方を守る。
    const runRecheck = async (target) => {
      const started = Date.now();
      try { await this.recheck(target, signal, label); return true; }
      finally {
        this.current = "";
        const ended = Date.now(), ms = Math.max(0, ended - started);
        this.addTime("recheck", ms);
        await this.recordStages([{ stage: "recheck-time", at: new Date(ended).toISOString(), startedAt: new Date(started).toISOString(), ply: target.matePly, ms }]);
        await this.save();
      }
    };
    const stale = this.recheckDue() ? this.staleProblem() : null;
    this.rechecksInRow = stale ? (this.rechecksInRow ?? 0) + 1 : 0;
    if (stale) return runRecheck(stale);
    const due = this.reviewDue(), reviewing = due ? this.nextReview() : null;
    await this.recordStages([{ stage: "review-decision", at: new Date().toISOString(), due, nextReview: due ? reviewing?.id ?? null : undefined,
      targetShare: REVIEW_SHARE, timeSplit: { ...this.state.timeSplit }, ...(reviewing ? { ply: reviewing.matePly, kind: this.reviewKind } : {}) }]);
    if (reviewing) {
      const started = Date.now(), startedAt = new Date(started).toISOString(), reviewId = randomUUID();
      const details = { reviewId, problemId: reviewing.id, ply: reviewing.matePly, kind: this.reviewKind,
        reviewVersion: this.reviewKind === "quality" ? qualityReviewVersionFor(reviewing.matePly) : REVIEW_VERSION };
      await this.recordStages([{ ...details, stage: "review-start", at: startedAt }]);
      let outcome, errorName;
      try {
        outcome = details.kind === "legacy" ? await this.review(reviewing, signal, label) : await this.qualityReview(reviewing, signal, label);
        return true;
      } catch (error) {
        outcome = signal?.aborted || error?.name === "AbortError" ? "aborted" : "error";
        errorName = error?.name;
        throw error;
      } finally {
        const ended = Date.now(), ms = ended - started;
        this.addTime("review", ms);
        this.current = "";
        await this.recordStages([{ ...details, stage: "review-end", at: new Date(ended).toISOString(), startedAt, ms, outcome, errorName,
          ...(this.state.last?.review === reviewing.id && this.state.last?.at >= startedAt ? { reason: this.state.last.reason, pending: this.state.last.pending } : {}) }]);
        await this.save();
      }
    }
    // 作成ヘルパーが作成中の手数は選ばない。ヘルパーが作った未検証の候補があれば、その手数の検証を先に行う。
    const onePlyAtLimit = this.onePlyAtLimit();
    const leased = this.leasedPlies();
    if (onePlyAtLimit) leased.add(1);
    const ready = this.readyPly(leased);
    const ply = ready ?? this.shortestPly(leased);
    if (ply === null) {
      // 見直しも作成可能な手数も無いときだけ、時間上限を超えて残っている再検証があれば進める
      const fallbackStale = this.staleProblem();
      if (fallbackStale) return runRecheck(fallbackStale);
      return false;
    }
    if (ready !== null) this.seedPlies = new Set();
    // 種づくりの回: 候補は作成途中の素材（generationWork）にだけ残し、出題用の選別・検証・保存はしない。
    const seed = this.seedPlies?.has(ply) === true;
    this.currentPly = ply;
    const startedAt = Date.now();
    let completed = false;
    try {
      label(seed ? `詰将棋の作成 · ${ply + 2}手詰の元になる${ply}手詰の素材を作成中` : `詰将棋の作成 · ${ply}手詰の候補を作成中`);
      const before = this.workCounts(ply);
      const carry = true;
      const pending = (this.state.pendingCandidates ||= {});
      const version = `${ruleVersionFor(ply)}:${COMPOSE_VERIFY_VERSION}`;
      const pool = carry ? (pending[ply] || []).filter((entry) => entry.version === version) : [];
      const delayed = pool.filter((entry) => entry.retryAt > Date.now());
      let usable = seed ? [] : await this.usableCandidates(pool.filter((entry) => !(entry.retryAt > Date.now())).map((entry) => entry.item), ply);
      const reused = usable.length;
      // やり直しの候補だけが残っているときも新しい候補を作る（2026-11-23: 13手詰の1件が毎回時間切れで、13手の回が
      // その検証だけで終わり、一晩新しい候補を作らなかった）。やり直しの候補は新しい候補の後に検証する。
      const retryKeys = new Set(pool.filter((entry) => entry.attempts).map((entry) => this.candidateKey(entry.item)));
      const retrying = usable.filter((item) => retryKeys.has(this.candidateKey(item)));
      let candidates = [], error, generationStats = {};
      if (usable.length === retrying.length) {
        const checkpoint = (part) => this.applyGenerationPart(ply, seed, part);
        let work;
        ({ candidates = [], error, stats: generationStats = {}, work } = await this.generate({ ply, seconds: this.state.seconds, seed: Math.floor(Math.random() * 2 ** 31), sources: this.sources(ply), practicalSeeds: this.practicalSeeds(ply), prioritySources: this.sourceTiers(ply), work: this.state.generationWork?.[ply], limit: ply === 3 || ply === 5 ? 100 : 20,
          // 7手以上（逆算の作成工程）は、出題中の作品と似すぎた候補を詰みの最終確認の前に落とす（種づくりの回は素材なので落とさない）
          ...this.workerFilters(ply, seed) }, signal, checkpoint));
        if (work) (this.state.generationWork ||= {})[ply] = work;
        signal?.throwIfAborted();
        const waiting = new Set(delayed.map((entry) => this.candidateKey(entry.item)));
        for (const item of retrying) waiting.add(this.candidateKey(item));
        usable = seed ? [] : [...await this.usableCandidates(candidates.filter((item) => !waiting.has(this.candidateKey(item))), ply), ...retrying];
        if (!seed) await this.recordStages([{ at: new Date().toISOString(), stage: "publication-selection", ply, input: candidates.length, eligible: usable.length, excluded: candidates.length - usable.length }]);
      }
      // 鏡像を含む重複をまとめ、検証より先に保存する。中断・再起動でも未検証の候補を失わない。
      const seen = new Set();
      usable = usable.filter((item) => { const key = this.candidateKey(item); if (seen.has(key)) return false; seen.add(key); return true; });
      if (carry && !seed) {
        pending[ply] = [...usable.map((item) => ({ ...pool.find(entry => this.candidateKey(entry.item) === this.candidateKey(item)), item, version })), ...delayed].slice(0, ply >= 7 ? undefined : 100);
        await this.save();
      }
      const complete = async (item, verification) => {
        if (!carry) return;
        const key = this.candidateKey(item);
        const attempts = (pending[ply].find(entry => this.candidateKey(entry.item) === key)?.attempts || 0) + 1;
        pending[ply] = pending[ply].filter((entry) => this.candidateKey(entry.item) !== key);
        if (verification.status === "incomplete" && attempts >= VERIFY_RETRIES) { await this.reject(item); await this.save(); return; }
        if (verification.status === "incomplete" && (verification.pending || []).some((reason) => RETRYABLE.has(reason))) {
          // 本手順の照合だけが合わなかった結果は持ち越し、次回は照合だけをやり直す（lineOnlyRetry）
          const previous = { ...verification, sfen: item.sfen, solution: item.solution };
          pending[ply].push({ item, version, attempts, retryAt: Date.now() + (ply >= 7 ? Math.min(RETRY_MS, attempts * 60_000) : RETRY_MS),
            ...(lineOnlyRetry(previous, { sfen: item.sfen, solution: item.solution, ply }) ? { previous } : {}) });
        }
        await this.save();
      };
      signal?.throwIfAborted();
      const chosen = usable.slice(0, this.state.verifyPerRound);
      if (!candidates.length && !reused && !(this.state.generationWork?.[ply]?.shards || []).some(shard => shard?.pending?.length)) this.state.barren = { ...this.state.barren, [ply]: this.state.rounds };
      else if (this.state.barren?.[ply] !== undefined) { const { [ply]: _, ...rest } = this.state.barren; this.state.barren = rest; }
      const generatedMs = Date.now() - startedAt;
      const result = { at: new Date().toISOString(), ply, ...(seed ? { seed: true } : {}), candidates: candidates.length, reused, generationStats, generatedMs, verified: 0, saved: null, failures: [], error: error || null };
      for (const [index, item] of chosen.entries()) {
        label(`詰将棋の作成 · ${ply}手詰の候補を検証中（${index + 1}/${chosen.length}）`);
        const verificationStarted = Date.now();
        const entry = pending[ply]?.find(entry => this.candidateKey(entry.item) === this.candidateKey(item));
        const attempts = entry?.attempts || 0;
        const scale = ply >= 7 ? Math.min(8, 2 ** Math.min(attempts, 3)) : 1;
        const verification = await this.verify({ sfen: item.sfen, solution: item.solution, ply }, { signal, nodeLimit: 300_000 * scale, lineTimeoutMs: 20_000 * scale, pieceTimeoutMs: 2000 * scale, ...(entry?.previous ? { previous: entry.previous } : {}) });
        await this.recordStages([{ at: new Date().toISOString(), stage: "publication-verification", ply, key: this.candidateKey(item), status: verification.status, ms: Date.now() - verificationStarted, failures: verification.failures || [], pending: verification.pending || [] }]);
        signal?.throwIfAborted();
        result.verified += 1; this.state.verified += 1;
        if (verification.status === "failed") await this.reject(item); // 不合格は二度と検証しない（時間をおけば確かめられる未完了は除く）
        if (verification.status !== "checked") { this.state[verification.status === "failed" ? "failed" : "incomplete"] += 1; result.failures.push(...(verification.failures || []), ...(verification.pending || []));
          // 不合格の理由を手数別に集計する（どの条件で候補が落ちるかを見て、作り方を改善するため）
          const tally = (this.state.failTally ||= {});
          for (const reason of new Set([...(verification.failures || []), ...(verification.pending || [])])) { const key = `${ply}:${reason}`; tally[key] = (tally[key] || 0) + 1; }
          await complete(item, verification);
          continue; }
        if (findComposedDuplicate(this.store, item.sfen)) { await complete(item, verification); continue; }
        const finalScore = verification.internal?.quality?.score ?? item.score;
        // 検証で付いた点が手数ごとの最低点に届かなければ保存しない（見直しで外す作品を新しく作らない）
        if (finalScore !== undefined && Number(finalScore) < qualityFloor(ply)) { result.failures.push("low-score"); await this.reject(item); await complete(item, verification); continue; }
        if (ply === 1 && this.onePlyAtLimit()) break;
        signal?.throwIfAborted();
        const saved = saveComposedProblem(this.store, { sfen: item.sfen, solution: item.solution, ply, attackerKing: item.attackerKing, score: finalScore, tags: [...new Set([...(item.tags || []), ...(item.techniques || [])])],
          origin: "idle", sourceId: `idle-${randomUUID()}`, verification });
        // 新しい採点で付けた作品なので、良問の採点による見直しは済んだものとする
        this.store.updateComposeRecord(saved.id, { review: { version: qualityReviewVersionFor(ply), outcome: "kept", at: new Date().toISOString(), atSave: true } });
        this.state.saved += 1; result.saved = saved.id;
        if (ply === 1) this.onePlyAtLimit();
        await complete(item, verification);
        break;
      }
      // 手数別の所要時間と成果を残す（作成効率の測定用）。直近200ラウンドだけ保持する。
      result.totalMs = Date.now() - startedAt;
      const after = this.workCounts(ply), sourcesDone = Math.max(0, after.done - before.done), materials = Math.max(0, after.materials - before.materials);
      this.state.roundLog = [...(this.state.roundLog || []).slice(-199), { at: result.at, ply, strategy: STRATEGY_VERSION, ...(seed ? { seed: true } : {}), candidates: candidates.length, reused, generationStats, usable: chosen.length, verified: result.verified, saved: result.saved ? 1 : 0, generatedMs, totalMs: result.totalMs, sourcesDone, materials }];
      // 種づくりの評価用の実績（古い回ほど軽くする）: 種づくりの回の素材数・時間と、逆算元1件あたりの保存数。
      const decay = (entry, add) => Object.fromEntries(Object.entries(add).map(([key, value]) => [key, (entry?.[key] || 0) * YIELD_DECAY + value]));
      if (seed) this.state.seedStats = { ...this.state.seedStats, [ply]: decay(this.state.seedStats?.[ply], { materials, ms: result.totalMs }) };
      else if (sourcesDone || result.saved) this.state.sourceYield = { ...this.state.sourceYield, [ply]: decay(this.state.sourceYield?.[ply], { saved: result.saved ? 1 : 0, sourcesDone }) };
      // 種づくりの回は保存を目的としないので、その手数の実績（保存数／時間）には数えない。
      if (!seed) {
        const totals = (this.state.byPly ||= {}); const t = (totals[ply] ||= { rounds: 0, ms: 0, candidates: 0, verified: 0, saved: 0 });
        t.rounds += 1; t.ms += result.totalMs; t.candidates += candidates.length; t.verified += result.verified; t.saved += result.saved ? 1 : 0;
      }
      this.state.lastRun = { ...this.state.lastRun, [ply]: this.state.rounds };
      this.state.rounds += 1; this.state.generated += candidates.length; this.state.next += 1; this.state.last = result;
      this.addTime("compose", result.totalMs || 0);
      await this.save();
      await this.recordStages([{ ...result, stage: "round-summary", ruleVersion: ruleVersionFor(ply), verifyVersion: COMPOSE_VERIFY_VERSION }]);
      completed = true;
      return true;
    } finally {
      this.current = ""; this.currentPly = null;
      const ended = Date.now();
      await this.recordStages([{ stage: "compose-time", at: new Date(ended).toISOString(), startedAt: new Date(startedAt).toISOString(), ply,
        ms: ended - startedAt, outcome: completed ? "completed" : signal?.aborted ? "aborted" : "error" }]);
    }
  }

  /** 作成の途中経過（作業の状態・独立検証まで済んだ候補・工程の記録）を保存する。このMacの作成と作成ヘルパーで共通。 */
  async applyGenerationPart(ply, seed, part, extra = {}) {
    if (part.work) (this.state.generationWork ||= {})[ply] = part.work;
    // 完了した独立検証の結果も、ワーカー中断より先に持ち越す。
    const version = `${ruleVersionFor(ply)}:${COMPOSE_VERIFY_VERSION}`;
    const pending = (this.state.pendingCandidates ||= {});
    const old = pending[ply] || [], keys = new Set(old.map(entry => this.candidateKey(entry.item)));
    if (!seed) pending[ply] = [...old, ...(part.candidates || []).filter(item => !keys.has(this.candidateKey(item))).map(item => ({ item, version, ...extra }))];
    await this.save();
    await this.recordStages(part.events || []);
  }

  // ---- 作成ヘルパー（別のMacで候補づくりだけを行う） ----
  // 候補づくり（逆算・独立検証）はCPUだけを使い、作品の保存（SQLite）や解析ソフトでの検証はこのMac（本体）で行う。
  // 本体は手数ごとに貸し出し（lease）を記録し、貸し出し中の手数は自分で作成しない。ヘルパーからの連絡が
  // REMOTE_LEASE_TTL_MS 途絶えたら貸し出しを取り消す（スリープ・回線断・利用再開）。途中経過は届いた分だけ残る。
  /** 期限切れの貸し出しを消し、貸し出し中の手数を返す */
  leasedPlies(now = Date.now()) {
    const leases = (this.remoteLeases ||= new Map());
    for (const [id, lease] of leases) if (lease.expiresAt <= now) leases.delete(id);
    return new Set([...leases.values()].map((lease) => lease.ply));
  }
  /** ヘルパーが作った候補のうち、まだ一度も検証していない候補（時間待ちでない）がある手数。無ければ null */
  readyPly(exclude = new Set(), now = Date.now()) {
    const pending = this.state.pendingCandidates || {};
    for (const ply of this.state.plies) {
      if (exclude.has(ply)) continue;
      const version = `${ruleVersionFor(ply)}:${COMPOSE_VERIFY_VERSION}`;
      if ((pending[ply] || []).some((entry) => entry.remote && !entry.attempts && entry.version === version && !(entry.retryAt > now))) return ply;
    }
    return null;
  }
  /** 一度も検証していない持ち越し候補の数（ヘルパーに同じ手数をさらに作らせるかの判断に使う） */
  freshPending(ply, now = Date.now()) {
    const version = `${ruleVersionFor(ply)}:${COMPOSE_VERIFY_VERSION}`;
    return (this.state.pendingCandidates?.[ply] || []).filter((entry) => entry.version === version && !entry.attempts && !(entry.retryAt > now)).length;
  }
  remoteStatus(now = Date.now()) {
    this.leasedPlies(now);
    return [...(this.remoteLeases || new Map()).values()].map(({ id, node, ply, seed, startedAt, expiresAt, checkpoints }) => ({ id, node, ply, seed, startedAt: new Date(startedAt).toISOString(), expiresInMs: expiresAt - now, checkpoints }));
  }
  /**
   * ヘルパーへ1回分の候補づくりを貸し出す。返り値 status: "ok"（input を渡す）・"disabled"・"version-mismatch"・"none"（回せる手数が無い）。
   * versions はヘルパー側の作成方式の版。違うと作業の状態（generationWork）を壊すので貸し出さない。
   */
  async leaseRemote({ node, versions = {} } = {}, now = Date.now()) {
    await this.loaded;
    if (!this.state.enabled && !forceComposeActive()) return { status: "disabled" };
    const expected = { pipeline: PIPELINE_VERSION, strategy: STRATEGY_VERSION, verify: COMPOSE_VERIFY_VERSION };
    if (versions.pipeline !== expected.pipeline || versions.strategy !== expected.strategy || versions.verify !== expected.verify) return { status: "version-mismatch", expected };
    const onePlyAtLimit = this.onePlyAtLimit();
    const name = String(node || "").slice(0, 80) || "helper";
    // 同じヘルパーの古い貸し出し（再起動などで放置されたもの）は取り消す
    for (const [id, lease] of this.remoteLeases || []) if (lease.node === name) this.remoteLeases.delete(id);
    const exclude = this.leasedPlies(now);
    if (onePlyAtLimit) exclude.add(1);
    if (this.currentPly !== null && this.currentPly !== undefined) exclude.add(this.currentPly);
    // 検証待ちの候補が1回分以上ある手数は、さらに作らず本体の検証を待つ
    for (const ply of this.state.plies) if (this.freshPending(ply, now) >= this.state.verifyPerRound) exclude.add(ply);
    const localSeeds = this.seedPlies;
    const ply = this.shortestPly(exclude);
    const seed = ply !== null && this.seedPlies.has(ply);
    this.seedPlies = localSeeds;
    if (ply === null) return { status: "none" };
    const id = randomUUID();
    this.remoteLeases.set(id, { id, node: name, ply, seed, startedAt: now, expiresAt: now + REMOTE_LEASE_TTL_MS, checkpoints: 0 });
    const input = { ply, seconds: this.state.seconds, seed: Math.floor(Math.random() * 2 ** 31), sources: this.sources(ply), practicalSeeds: this.practicalSeeds(ply), prioritySources: this.sourceTiers(ply), work: this.state.generationWork?.[ply], limit: ply === 3 || ply === 5 ? 100 : 20,
      ...this.workerFilters(ply, seed) };
    return { status: "ok", lease: id, ply, seed, ttlMs: REMOTE_LEASE_TTL_MS, input };
  }
  remoteLease(id, node, now = Date.now()) {
    this.leasedPlies(now);
    const lease = this.remoteLeases?.get(id);
    return lease && lease.node === String(node || "").slice(0, 80) ? lease : null;
  }
  /** 途中経過・生存連絡。stop が true ならヘルパーは中断する（作成が無効になったなど）。貸し出しが無ければ null */
  async remoteCheckpoint(id, node, part = {}, now = Date.now()) {
    const lease = this.remoteLease(id, node, now);
    if (!lease) return null;
    lease.expiresAt = now + REMOTE_LEASE_TTL_MS;
    if (part.work || part.candidates?.length || part.events?.length) { lease.checkpoints += 1; await this.applyGenerationPart(lease.ply, lease.seed, part, { remote: lease.node }); }
    return { stop: !this.state.enabled && !forceComposeActive() };
  }
  /** ヘルパーの中断（利用再開など）。届いた途中経過は残し、手数を本体へ戻す */
  releaseRemote(id, node) {
    const lease = this.remoteLease(id, node);
    if (lease) this.remoteLeases.delete(id);
    return Boolean(lease);
  }
  /** ヘルパーの1回分の結果を受け取る。候補は検証待ちに足し、本体の次の回で検証・保存する */
  async completeRemote(id, node, result = {}, now = Date.now()) {
    const lease = this.remoteLease(id, node, now);
    if (!lease) return null;
    this.remoteLeases.delete(id);
    const { ply, seed } = lease;
    const candidates = Array.isArray(result.candidates) ? result.candidates : [];
    if (result.work) (this.state.generationWork ||= {})[ply] = result.work;
    let usable = [];
    if (!seed) {
      usable = await this.usableCandidates(candidates, ply);
      await this.applyGenerationPart(ply, false, { candidates: usable }, { remote: lease.node });
      if (ply < 7) this.state.pendingCandidates[ply] = this.state.pendingCandidates[ply].slice(0, 100);
    }
    const generatedMs = Math.max(0, now - lease.startedAt);
    if (!candidates.length && !(this.state.generationWork?.[ply]?.shards || []).some(shard => shard?.pending?.length)) this.state.barren = { ...this.state.barren, [ply]: this.state.rounds };
    // 手数選びの実績（1時間あたりの保存数）にはヘルパーの時間も入れる。保存は本体の検証の回に数える。長い手数の時間の割合には入れない（longShare）
    this.state.roundLog = [...(this.state.roundLog || []).slice(-199), { at: new Date(now).toISOString(), ply, strategy: STRATEGY_VERSION, remote: lease.node, ...(seed ? { seed: true } : {}), candidates: candidates.length, reused: 0, generationStats: result.stats || {}, usable: usable.length, verified: 0, saved: 0, generatedMs, totalMs: generatedMs }];
    this.state.lastRun = { ...this.state.lastRun, [ply]: this.state.rounds };
    this.state.generated += candidates.length;
    this.state.remoteRounds = (this.state.remoteRounds || 0) + 1;
    await this.save();
    await this.recordStages([{ at: new Date(now).toISOString(), stage: "remote-round", node: lease.node, ply, ...(seed ? { seed: true } : {}), candidates: candidates.length, eligible: usable.length, generatedMs, error: result.error || null }]);
    return { ply, accepted: usable.length };
  }
}
