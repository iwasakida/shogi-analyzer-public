// 予備機で、本体のデータの複製（scripts/standby-sync.sh）を定期実行する常駐設定。docs/cluster.md を参照。
//   node scripts/install-standby-sync.mjs [分]      登録（既定30分ごと）
//   node scripts/install-standby-sync.mjs --remove  登録を外す
import { execFileSync } from "node:child_process";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") throw new Error("この常駐設定はmacOS専用です。");
const root = fileURLToPath(new URL("../", import.meta.url));
const label = "local.cluster-standby-sync";
const file = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const domain = `gui/${process.getuid()}`;
const loaded = () => { try { execFileSync("/bin/launchctl", ["print", `${domain}/${label}`], { stdio: "ignore" }); return true; } catch { return false; } };
const stop = () => { if (loaded()) try { execFileSync("/bin/launchctl", ["bootout", `${domain}/${label}`], { stdio: "pipe" }); } catch {} };
if (process.argv.includes("--remove")) { stop(); await rm(file, { force: true }); console.log(`複製の定期実行を外しました: ${label}`); process.exit(0); }

const config = process.env.CLUSTER_STANDBY_CONFIG || join(homedir(), ".config", "cluster-standby.env");
if (!(await stat(config).catch(() => null))) throw new Error(`先に ${config} を作成してください（docs/cluster.md）。`);
const minutes = Math.max(5, Number(process.argv[2]) || 30);
const log = join(homedir(), "StandbyReplica", "standby-sync.log");
const xml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[character]));
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>/bin/zsh</string><string>${xml(join(root, "scripts", "standby-sync.sh"))}</string></array>
<key>EnvironmentVariables</key><dict><key>CLUSTER_STANDBY_CONFIG</key><string>${xml(config)}</string><key>PATH</key><string>/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>StartInterval</key><integer>${minutes * 60}</integer>
<key>RunAtLoad</key><true/>
<key>Nice</key><integer>10</integer>
<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`;
await mkdir(dirname(file), { recursive: true });
await mkdir(dirname(log), { recursive: true });
stop();
await writeFile(file, plist, { mode: 0o600 });
execFileSync("/usr/bin/plutil", ["-lint", file], { stdio: "inherit" });
try { execFileSync("/bin/launchctl", ["enable", `${domain}/${label}`], { stdio: "pipe" }); } catch {}
execFileSync("/bin/launchctl", ["bootstrap", domain, file], { stdio: "inherit" });
console.log(`複製を${minutes}分ごとに実行します: ${label}\nログ: ${log}`);
