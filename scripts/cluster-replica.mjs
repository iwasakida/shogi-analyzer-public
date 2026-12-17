// 予備機（standby）への複製と、本体が使えないときの切り替え。docs/cluster.md を参照。
//
//   node scripts/cluster-replica.mjs snapshot shogi=<.dataの場所> budget=<家計簿のdataの場所>
//     本体で実行（予備機の standby-sync.sh がSSHで呼ぶ）。SQLiteをオンラインバックアップで整合した状態に写し、
//     ~/Library/Caches/cluster-replica/<名前>/ に置く（動いているサービスは止めない）。
//
//   node scripts/cluster-replica.mjs promote --replica <複製の場所> shogi=<.dataの場所> budget=<家計簿のdataの場所> [--force]
//     予備機で実行。本体が応答しないことを確かめてから、複製をこのMacのデータの場所へ写す。
//     元のデータは <場所>.before-promote-<時刻> に退避する（消さない）。サービスの登録は別に行う。
import { createRequire } from "node:module";
import { cp, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

const Database = createRequire(import.meta.url)("better-sqlite3");
const [command, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((arg) => arg.startsWith("--") && !arg.includes("=")));
const option = (name) => { const index = rest.indexOf(name); return index >= 0 ? rest[index + 1] : undefined; };
const targets = rest.filter((arg) => /^[a-z][a-z0-9-]*=/.test(arg)).map((arg) => { const [name, ...path] = arg.split("="); return { name, path: resolve(path.join("=")) }; });
// backups・migrations の中は書き換えない保存済みのファイルなので、rsync でそのまま写す（standby-sync.sh）
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "backups", "migrations", "safety-backups", "pre-deploy"]);

async function* sqliteFiles(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".next")) yield* sqliteFiles(path); }
    else if (entry.isFile() && entry.name.endsWith(".sqlite")) yield path;
  }
}

async function snapshot() {
  if (!targets.length) throw new Error("写す場所を 名前=場所 で指定してください");
  const base = join(homedir(), "Library", "Caches", "cluster-replica");
  const report = {};
  for (const { name, path } of targets) {
    const out = join(base, name), temp = `${out}.tmp-${process.pid}`;
    await rm(temp, { recursive: true, force: true });
    let count = 0;
    for await (const file of sqliteFiles(path)) {
      const target = join(temp, relative(path, file));
      await mkdir(dirname(target), { recursive: true });
      const db = new Database(file, { readonly: true, fileMustExist: true });
      try { await db.backup(target); } finally { db.close(); }
      // 複製は1ファイルにまとめる（WALのままだと -wal/-shm が付き、古い -wal と組み合わさると壊れる）
      const copy = new Database(target);
      try {
        copy.pragma("journal_mode = DELETE");
        const result = copy.pragma("quick_check", { simple: true }); if (result !== "ok") throw new Error(`${file}: ${result}`);
      } finally { copy.close(); }
      count += 1;
    }
    await writeFile(join(temp, ".snapshot.json"), JSON.stringify({ at: new Date().toISOString(), source: path, files: count }));
    await rm(out, { recursive: true, force: true });
    await rename(temp, out);
    report[name] = count;
  }
  console.log(JSON.stringify({ at: new Date().toISOString(), snapshots: report }));
}

async function promote() {
  const replica = option("--replica");
  if (!replica || !targets.length) throw new Error("--replica <複製の場所> と 名前=このMacのデータの場所 を指定してください");
  const primary = option("--primary-url");
  if (primary && !flags.has("--force")) {
    const alive = await fetch(primary, { signal: AbortSignal.timeout(8000), redirect: "manual" }).then(() => true, () => false);
    // 両方のMacで同時に書き込むと、家計簿や棋譜の変更が片方に失われる。本体が生きている間は切り替えない。
    if (alive) throw new Error(`本体 ${primary} が応答しています。切り替えると二重に書き込まれるため中止しました（本体を確実に止めた場合だけ --force）。`);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  for (const { name, path } of targets) {
    const source = join(resolve(replica), name);
    const info = await stat(join(source, ".last-sync.json")).catch(() => null);
    if (!info) throw new Error(`${source} に複製がありません（standby-sync.sh を先に実行してください）`);
    const backup = `${path}.before-promote-${stamp}`;
    if (await stat(path).catch(() => null)) await rename(path, backup);
    await cp(source, path, { recursive: true });
    console.log(`${name}: ${source} → ${path}（元のデータは ${backup}）`);
  }
  console.log("複製を写しました。続けて各アプリの常駐サービスを登録し、Tailscale Funnel をこのMacで有効にしてください（docs/cluster.md）。");
}

if (command === "snapshot") await snapshot();
else if (command === "promote") await promote();
else { console.error("使い方: node scripts/cluster-replica.mjs snapshot|promote …（docs/cluster.md）"); process.exit(64); }
