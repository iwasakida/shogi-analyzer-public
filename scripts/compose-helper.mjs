// 詰将棋の作成ヘルパー（作成を分担するMacで常駐させる）。docs/cluster.md を参照。
// このMacが操作されていない間だけ、本体（CLUSTER_PRIMARY_URL）から1回分の候補づくりを借りて実行し、結果を返す。
// 作品の保存・解析ソフトでの検証は本体が行うので、このMacのデータは使わず、書き換えもしない。
// 実行するコードは本体から受け取り（.cluster/bundles/<版>/）、このフォルダの node_modules を使う。
//
// 設定（環境変数、またはこのフォルダの .env.local）:
//   CLUSTER_PRIMARY_URL   本体のURL（tailnet内のアドレス。例 http://shogi-host:3000）。Funnelの公開URLは使えない
//   CLUSTER_TOKEN         本体と同じ合言葉（32文字以上）
//   CLUSTER_NODE_NAME     このMacの名前（省略時はホスト名）
//   CLUSTER_IDLE_MINUTES  何分操作が無ければ始めるか（既定5。操作が始まったら即中断）
//   CLUSTER_ON_BATTERY=1  電池駆動中も作成する（既定は電源接続中だけ）
//   CLUSTER_KEEP_AWAKE=0  作成中もMacの自動スリープを止めない（既定は作成中だけ止める。蓋を閉じた時のスリープは止められない）
import nextEnv from "@next/env";
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { safeBundlePath } from "../lib/cluster-compose.mjs";
import { macIdleMilliseconds } from "../lib/idle-analysis.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
nextEnv.loadEnvConfig(root);
const execute = promisify(execFile);
const primary = String(process.env.CLUSTER_PRIMARY_URL || "").replace(/\/+$/, "");
const token = process.env.CLUSTER_TOKEN || "";
const node = (process.env.CLUSTER_NODE_NAME || hostname()).slice(0, 80);
const idleMs = Math.max(0, Number(process.env.CLUSTER_IDLE_MINUTES ?? 5) || 0) * 60_000;
const onBattery = process.env.CLUSTER_ON_BATTERY === "1";
const keepAwake = process.env.CLUSTER_KEEP_AWAKE !== "0";
const respectBusy = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/.test(primary);
const HEARTBEAT_MS = 20_000, WATCH_MS = 3_000, WAIT_MS = 30_000, BACKOFF_MS = 120_000;
if (!primary || token.length < 32) { console.error("[Helper] CLUSTER_PRIMARY_URL と CLUSTER_TOKEN（32文字以上）を設定してください。"); process.exit(78); }

const log = (message) => console.log(`${new Date().toISOString()} [Helper] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function call(path, body, { signal, method = body === undefined ? "GET" : "POST" } = {}) {
  const response = await fetch(`${primary}${path}`, { method, signal: signal ?? AbortSignal.timeout(60_000),
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => ({}));
  if (response.status === 410) return { gone: true };
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${data.error || ""}`.trim());
  return data;
}

/** このMacで作成してよいか（操作されていない・電源接続中）。理由の文字列か、空文字（よい） */
async function blockedReason() {
  const idle = await macIdleMilliseconds();
  if (idle < idleMs) return `操作中（未操作${Math.floor(idle / 1000)}秒）`;
  if (!onBattery) {
    const { stdout } = await execute("/usr/bin/pmset", ["-g", "ps"], { timeout: 3000 });
    if (!/AC Power/.test(stdout)) return "電池駆動中";
  }
  return "";
}

// 作成中は自動スリープを止める（ノートのMacは未操作のまま数分で眠り、作成が止まるため）。
// caffeinate -i はシステムの自動スリープだけを止め、画面は通常どおり消える。-w でこのプロセスが終われば自動で外れる。
let awake = null;
function holdAwake(on) {
  if (!keepAwake || Boolean(awake) === on) return;
  if (on) {
    awake = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
    awake.on("error", (error) => { log(`スリープ防止を使えません: ${error.message}`); awake = null; });
    awake.on("exit", () => { awake = null; });
  } else { awake.kill(); awake = null; }
}

let loaded = null; // { hash, runGenerateWorker, versions }
async function loadBundle(hash) {
  if (loaded?.hash === hash) return loaded;
  const directory = join(root, ".cluster", "bundles", hash);
  const marker = join(directory, ".complete");
  if (!(await readFile(marker, "utf8").catch(() => ""))) {
    const bundle = await call("/api/cluster/compose/bundle");
    if (bundle.hash !== hash) throw new Error(`本体のコードの版が変わりました（${bundle.hash}）`);
    const temp = `${directory}.tmp-${process.pid}`;
    await rm(temp, { recursive: true, force: true });
    for (const file of bundle.files) {
      if (!safeBundlePath(file.path)) throw new Error(`不正なファイル名: ${file.path}`);
      await mkdir(dirname(join(temp, file.path)), { recursive: true });
      await writeFile(join(temp, file.path), file.content);
    }
    await writeFile(join(temp, ".complete"), new Date().toISOString());
    await rm(directory, { recursive: true, force: true });
    await mkdir(dirname(directory), { recursive: true });
    await rename(temp, directory);
    log(`本体のコード ${hash} を受け取りました（${bundle.files.length}ファイル）`);
  }
  const idle = await import(pathToFileURL(join(directory, "lib", "tsume-compose-idle.mjs")).href);
  const pipeline = await import(pathToFileURL(join(directory, "lib", "tsume-compose-pipeline.mjs")).href);
  const verify = await import(pathToFileURL(join(directory, "lib", "tsume-compose-verify.mjs")).href);
  loaded = { hash, runGenerateWorker: idle.runGenerateWorker, versions: { pipeline: pipeline.PIPELINE_VERSION, strategy: pipeline.STRATEGY_VERSION, verify: verify.COMPOSE_VERIFY_VERSION } };
  return loaded;
}

let codeHash = "", active = "";
async function round() {
  const reason = await blockedReason();
  if (reason) { holdAwake(false); return WAIT_MS; }
  if (!codeHash) codeHash = (await call("/api/cluster/status")).codeHash;
  const bundle = await loadBundle(codeHash);
  const lease = await call("/api/cluster/compose/lease", { node, codeHash, versions: bundle.versions, respectBusy });
  if (lease.status === "code-mismatch") { codeHash = lease.codeHash; return 0; }
  if (lease.status !== "ok") { holdAwake(false); if (lease.status !== "none" && lease.status !== "busy") log(`貸し出しなし: ${lease.status}`); return BACKOFF_MS; }
  log(`${lease.ply}手詰${lease.seed ? "の素材" : "の候補"}を作成（${lease.input.seconds}秒）`);
  const controller = new AbortController(), started = Date.now();
  active = lease.lease;
  holdAwake(true);
  let stopReason = "";
  const stop = (why) => { if (!stopReason) { stopReason = why; controller.abort(); } };
  const heartbeat = setInterval(() => {
    call("/api/cluster/compose/checkpoint", { lease: lease.lease, node, respectBusy, part: {} })
      .then((result) => { if (result.gone) stop("本体が貸し出しを取り消しました"); else if (result.stop) stop("本体の指示で中断"); })
      .catch((error) => stop(`本体に届きません: ${error.message}`));
  }, HEARTBEAT_MS);
  const watch = setInterval(() => { blockedReason().then((why) => { if (why) stop(why); }).catch((error) => stop(error.message)); }, WATCH_MS);
  try {
    const checkpoint = async (part) => {
      const result = await call("/api/cluster/compose/checkpoint", { lease: lease.lease, node, respectBusy, part });
      if (result.gone) throw new Error("本体が貸し出しを取り消しました");
    };
    const result = await bundle.runGenerateWorker(lease.input, controller.signal, checkpoint);
    const done = await call("/api/cluster/compose/complete", { lease: lease.lease, node, result: { candidates: result.candidates, stats: result.stats, work: result.work, error: result.error || null } });
    log(done.gone ? "完了しましたが本体が貸し出しを取り消していました" : `完了: 候補${result.candidates.length}件（採用${done.accepted}件）・${Math.round((Date.now() - started) / 1000)}秒`);
    return 0;
  } catch (error) {
    log(`中断: ${stopReason || error.message}`);
    await call("/api/cluster/compose/release", { lease: lease.lease, node }).catch(() => {});
    holdAwake(false);
    return stopReason.startsWith("操作中") || stopReason === "電池駆動中" ? WAIT_MS : BACKOFF_MS;
  } finally { active = ""; clearInterval(heartbeat); clearInterval(watch); }
}

log(`開始: 本体 ${primary}・名前 ${node}${respectBusy ? "（本体と同じMac）" : ""}`);
let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => {
  stopping = true; log(`${signal} で終了`);
  // 作成中なら本体へ手数を返してから終わる（返さないと貸し出しの期限まで本体がその手数を作らない）
  const release = active ? call("/api/cluster/compose/release", { lease: active, node }, { signal: AbortSignal.timeout(3000) }).catch(() => {}) : Promise.resolve();
  void release.finally(() => process.exit(0));
});
while (!stopping) {
  let wait;
  try { wait = await round(); }
  catch (error) { log(`待機: ${error.message}`); codeHash = ""; wait = BACKOFF_MS; holdAwake(false); }
  if (wait) await sleep(wait);
}
