// 詰将棋の作成ヘルパー（scripts/compose-helper.mjs）をこのMacの常駐サービスとして登録する。docs/cluster.md を参照。
//   node scripts/install-compose-helper.mjs            登録（登録済みなら設定を更新して再起動）
//   node scripts/install-compose-helper.mjs --remove   停止して登録を外す
// 設定は .env.local の CLUSTER_PRIMARY_URL と CLUSTER_TOKEN を使う（このスクリプトはplistへ合言葉を書かない）。
import nextEnv from "@next/env";
import { execFileSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") throw new Error("この常駐設定はmacOS専用です。");
if (Number(process.versions.node.split(".")[0]) !== 24) throw new Error("Node.js 24 が必要です。プロジェクト内で nvm use を実行してからやり直してください。");
const root = fileURLToPath(new URL("../", import.meta.url));
nextEnv.loadEnvConfig(root);
const label = "local.shogi-compose-helper";
const file = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const domain = `gui/${process.getuid()}`;
const loaded = () => { try { execFileSync("/bin/launchctl", ["print", `${domain}/${label}`], { stdio: "ignore" }); return true; } catch { return false; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stop = async () => {
  if (!loaded()) return;
  try { execFileSync("/bin/launchctl", ["bootout", `${domain}/${label}`], { stdio: "pipe" }); } catch {}
  for (let i = 0; i < 40 && loaded(); i += 1) await sleep(500);
};

if (process.argv.includes("--remove")) {
  await stop();
  await rm(file, { force: true });
  console.log(`作成ヘルパーを停止し、登録を外しました: ${label}`);
  process.exit(0);
}
if (!process.env.CLUSTER_PRIMARY_URL || (process.env.CLUSTER_TOKEN || "").length < 32) throw new Error(".env.local に CLUSTER_PRIMARY_URL と CLUSTER_TOKEN（32文字以上）を設定してください。");
const status = await fetch(`${process.env.CLUSTER_PRIMARY_URL.replace(/\/+$/, "")}/api/cluster/status`, { headers: { authorization: `Bearer ${process.env.CLUSTER_TOKEN}` }, signal: AbortSignal.timeout(10_000) })
  .then(async (response) => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
  .catch((error) => { console.warn(`注意: 本体 ${process.env.CLUSTER_PRIMARY_URL} に接続できません（${error.message}）。登録は続け、つながり次第作成を始めます。`); return null; });
if (status) console.log(`本体に接続しました: ${status.node}（コード ${status.codeHash}）`);

const logs = join(root, ".data");
const xml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
// Nice: 他のアプリより優先度を下げる。ProcessType=Background は Apple シリコンで省電力コアだけに制限されるので使わない
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(join(root, "scripts", "compose-helper.mjs"))}</string></array>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>EnvironmentVariables</key><dict><key>NODE_ENV</key><string>production</string><key>PATH</key><string>${xml(dirname(process.execPath))}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>30</integer>
<key>Nice</key><integer>10</integer>
<key>StandardOutPath</key><string>${xml(join(logs, "compose-helper.log"))}</string>
<key>StandardErrorPath</key><string>${xml(join(logs, "compose-helper.log"))}</string>
</dict></plist>
`;
await mkdir(dirname(file), { recursive: true });
await mkdir(logs, { recursive: true });
await stop();
await writeFile(file, plist, { mode: 0o600 });
execFileSync("/usr/bin/plutil", ["-lint", file], { stdio: "inherit" });
try { execFileSync("/bin/launchctl", ["enable", `${domain}/${label}`], { stdio: "pipe" }); } catch {}
for (let attempt = 0; ; attempt += 1) {
  try { execFileSync("/bin/launchctl", ["bootstrap", domain, file], { stdio: "pipe" }); break; }
  catch (error) { if (loaded()) break; if (attempt === 59) throw error; await sleep(500); }
}
console.log(`作成ヘルパーを登録しました: ${label}\nログ: ${join(logs, "compose-helper.log")}`);
