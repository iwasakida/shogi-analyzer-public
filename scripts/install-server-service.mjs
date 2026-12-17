import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

if (process.platform !== "darwin") throw new Error("この常駐設定はmacOS専用です。");
if (Number(process.versions.node.split(".")[0]) !== 24) throw new Error("Node.js 24 が必要です。プロジェクト内で nvm use を実行してからやり直してください。");
try {
  const Database = createRequire(import.meta.url)("better-sqlite3");
  const db = new Database(":memory:"); db.close();
} catch (error) {
  throw new Error("Node.js 24 用のデータベース部品を読み込めません。npm rebuild better-sqlite3 を実行してください。", {cause:error});
}
const root = fileURLToPath(new URL("../", import.meta.url));
const label = "local.shogi-analyzer";
const file = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
const logs = join(root, ".data");
const xml = value => String(value).replace(/[&<>"']/g, character => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[character]));
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>${xml(join(root,"server.mjs"))}</string></array>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>EnvironmentVariables</key><dict><key>NODE_ENV</key><string>production</string><key>PATH</key><string>${xml(dirname(process.execPath))}:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>10</integer>
<key>ExitTimeOut</key><integer>10</integer>
<key>StandardOutPath</key><string>${xml(join(logs,"server-service.log"))}</string>
<key>StandardErrorPath</key><string>${xml(join(logs,"server-service-error.log"))}</string>
</dict></plist>
`;
await mkdir(dirname(file), {recursive:true});
await mkdir(logs, {recursive:true});
const domain = `gui/${process.getuid()}`;
const loaded = (() => { try { execFileSync("/bin/launchctl",["print",`${domain}/${label}`],{stdio:"ignore"}); return true; } catch { return false; } })();
const previous = await readFile(file, "utf8").catch(error => { if (error.code === "ENOENT") return null; throw error; });
if (loaded && previous === plist) {
  execFileSync("/bin/launchctl",["kickstart","-k",`${domain}/${label}`],{stdio:"inherit"});
} else {
  await writeFile(file, plist, {mode:0o600});
  execFileSync("/usr/bin/plutil", ["-lint",file], {stdio:"inherit"});
  const isLoaded = () => { try { execFileSync("/bin/launchctl",["print",`${domain}/${label}`],{stdio:"ignore"}); return true; } catch { return false; } };
  const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
  // 古いサービスが完全に止まるまで待つ（止まり切る前に登録すると「Bootstrap failed: 5」になる）
  if (loaded) {
    try { execFileSync("/bin/launchctl",["bootout",`${domain}/${label}`],{stdio:"pipe"}); } catch {}
    for (let i=0; i<40 && isLoaded(); i++) await sleep(500);
  }
  const bootstrap = async () => {
    // 無効化されたままだと登録できないので、毎回有効にしておく
    try { execFileSync("/bin/launchctl",["enable",`${domain}/${label}`],{stdio:"pipe"}); } catch {}
    for (let attempt=0; ; attempt++) {
      try { execFileSync("/bin/launchctl",["bootstrap",domain,file],{stdio:"pipe"}); return; }
      catch (error) {
        // 別経路で既に登録済みなら、再起動だけで足りる
        if (isLoaded()) { execFileSync("/bin/launchctl",["kickstart","-k",`${domain}/${label}`],{stdio:"inherit"}); return; }
        if (attempt === 59) { error.message += `\n${String(error.stderr || "").trim()}`; throw error; }
        await sleep(500);
      }
    }
  };
  try { await bootstrap(); }
  catch (error) {
    if (previous !== null) {
      await writeFile(file, previous, {mode:0o600});
      if (loaded) await bootstrap().catch(() => {});
    }
    throw error;
  }
}
console.log(`常駐サービスを登録しました: ${label}\nログ: ${logs}/server-service.log`);
