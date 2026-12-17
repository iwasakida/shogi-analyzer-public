// 利用者の解析ソフトを別のMac（作成ヘルパーと同じAirなど）でSSH越しに動かす仕組み。docs/cluster.md を参照。
// USIは標準入出力だけでやり取りするので、ssh の標準入出力を解析ソフトの代わりにつなげば、
// 本体側のUsiEngineはそのまま使える。本体の席（ENGINE_LOCAL_SLOTS）が埋まった時だけ使い、
// 相手のMacが眠っている・つながらない時は使わない（定期的に確認し、失敗したらすぐ使用を止める）。
import { execFile } from "node:child_process";
import { basename, dirname, isAbsolute, posix, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";

const LOG_COOLDOWN_MS = 5 * 60_000;

const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
const positive = (value, fallback) => { const number = Math.floor(Number(value)); return Number.isFinite(number) && number > 0 ? number : fallback; };
const whole = (value, fallback) => { const number = Math.floor(Number(value)); return Number.isFinite(number) && number >= 0 ? number : fallback; };

/** 本体（このMac）と別のMacの席数と、1人あたりのスレッド数・ハッシュの上限。既定値は8GBのMac向け（2人・2スレッド・512MB） */
export function engineCapacity(env = process.env) {
  const remoteHost = String(env.ENGINE_REMOTE_SSH || "").trim();
  const remoteDir = String(env.ENGINE_REMOTE_DIR || "").trim();
  return {
    local: { slots: positive(env.ENGINE_LOCAL_SLOTS, 2), threads: positive(env.ENGINE_LOCAL_THREADS, 2), hash: positive(env.ENGINE_LOCAL_HASH_MB, 512) },
    remote: remoteHost && remoteDir
      ? { host: remoteHost, dir: remoteDir, slots: whole(env.ENGINE_REMOTE_SLOTS, 1), threads: positive(env.ENGINE_REMOTE_THREADS, 4), hash: positive(env.ENGINE_REMOTE_HASH_MB, 512) }
      : null,
  };
}

/** プロジェクト内の絶対パスを相手のMacのプロジェクトの同じ場所へ写す。プロジェクト外なら null */
export function remotePath(path, { projectDir, remoteDir }) {
  const local = isAbsolute(path) ? path : resolve(projectDir, path);
  const inside = relative(projectDir, local);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) return null;
  return posix.join(remoteDir, ...inside.split(/[\\/]/));
}

/** 解析ソフトの起動を ssh 越しにする（コマンドと引数）。プロジェクト外の解析ソフトは写せないので例外 */
export function remoteSpawn(profile, { host, projectDir, remoteDir }) {
  const engine = remotePath(profile.path, { projectDir, remoteDir });
  if (!engine) throw new Error(`解析ソフトがプロジェクト外にあるため別のMacで動かせません: ${profile.path}`);
  const command = `cd ${quote(dirname(engine))} && exec ./${quote(basename(engine))}${(profile.args || []).map((arg) => ` ${quote(arg)}`).join("")}`;
  return { command: "/usr/bin/ssh", args: [...sshOptions(), host, command] };
}

/** 相手のMac用の設定。プロジェクト内を指す絶対パスの設定値（EvalDir など）を相手側のパスへ写す */
export function remoteEngineOptions(options, { projectDir, remoteDir }) {
  return Object.fromEntries(Object.entries(options || {}).map(([name, value]) => {
    if (typeof value !== "string" || !isAbsolute(value)) return [name, value];
    return [name, remotePath(value, { projectDir, remoteDir }) ?? value];
  }));
}

export function sshOptions() {
  // BatchMode: パスワードを聞かない（鍵が無ければすぐ失敗）。ServerAlive: 相手が眠ったら30秒ほどで切断に気づく
  return ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=3"];
}

/** 相手のMacが使えるかを定期的に確かめる（眠っている・電源が切れている・鍵が無い場合は使わない） */
export class RemoteEngineHost {
  constructor({ host, probeMs = 60_000, retryMs = 15_000, probe } = {}) {
    Object.assign(this, { host, probeMs, retryMs, available: false, checkedAt: 0, lastError: "" });
    this.probeLogs = new Map();
    this.probe = probe || (() => new Promise((resolveProbe) => {
      execFile("/usr/bin/ssh", [...sshOptions(), host, "true"], { timeout: 10_000 }, (error) => resolveProbe(error ? (error.message.split("\n").find(Boolean) || "接続できません") : ""));
    }));
  }
  start() {
    if (this.timer) return;
    const run = async () => {
      const error = await this.probe().catch((cause) => cause.message);
      this.checkedAt = Date.now();
      if (Boolean(error) === this.available || (error && error !== this.lastError)) {
        this.logTransition(Boolean(error), error ? `使えません（${error}）` : "使えます");
      }
      this.available = !error; this.lastError = error;
      this.timer = setTimeout(run, this.available ? this.probeMs : this.retryMs);
      this.timer.unref?.();
    };
    this.timer = setTimeout(run, 0);
    this.timer.unref?.();
  }
  /** 解析ソフトが異常終了・起動失敗した時に呼ぶ。次の確認で戻るまで新しい利用者を割り当てない */
  markFailed(reason) {
    if (this.available) this.logTransition(true, `使用を止めます（${reason}）`);
    this.available = false; this.lastError = reason;
  }
  logTransition(failed, message) {
    const now = performance.now();
    const previous = this.probeLogs.get(failed);
    if (previous && now - previous.at < LOG_COOLDOWN_MS) { previous.suppressed++; return; }
    const summary = previous?.suppressed ? ` (suppressed ${previous.suppressed} similar events)` : "";
    console.error(`[RemoteEngine] ${this.host}: ${message}${summary}`);
    this.probeLogs.set(failed, { at: now, suppressed: 0 });
  }
  stop() { clearTimeout(this.timer); this.timer = null; }
  status() { return { host: this.host, available: this.available, checkedAt: this.checkedAt ? new Date(this.checkedAt).toISOString() : null, error: this.lastError || null }; }
}
