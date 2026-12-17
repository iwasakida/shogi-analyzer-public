import Database from "better-sqlite3";
import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { createTsumeStore } from "./tsume-store.mjs";

let problemWrites = Promise.resolve();
export function mergeSharedNextProblems(file, rows) {
  const result = problemWrites.catch(() => {}).then(async () => {
    let saved = [];
    try { saved = JSON.parse(await readFile(file, "utf8")); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (!Array.isArray(saved)) throw new Error("共有問題の保存形式が不正です。");
    const merged = [...new Map([...saved, ...rows].map(item => [item.id, item])).values()];
    await mkdir(dirname(file), { recursive:true });
    const temporary = `${file}.tmp-${randomUUID()}`;
    await writeFile(temporary, JSON.stringify(merged, null, 2));
    await rename(temporary, file);
    return merged;
  });
  problemWrites = result;
  return result;
}
const exists = async file => { try { await access(file); return true; } catch (error) { if(error.code === "ENOENT") return false; throw error; } };

// Migrate once per identity. Originals and consistent SQLite backups remain recoverable.
export async function migrateSharedPuzzles({ dataRoot, users, tsumeFile, nextProblemsFile }) {
  for (const user of users) {
    const dir = user.id === "owner" ? dataRoot : join(dataRoot, "users", user.id);
    const marker = join(dir, "shared-puzzles-v1.json");
    if (await exists(marker)) continue;
    const legacyTsume = user.id === "owner" ? tsumeFile : join(dir, "tsume.sqlite");
    const legacyNext = user.id === "owner" ? nextProblemsFile : join(dir, "next-move-problems.json");
    const backupDir = join(dataRoot, "migrations", `${new Date().toISOString().replaceAll(":", "-")}-shared-${user.id}`);
    await mkdir(backupDir, { recursive:true, mode:0o700 });
    for (const [index, file] of [...new Set([tsumeFile, legacyTsume])].entries()) {
      if (!await exists(file)) continue;
      const db = new Database(file, { readonly:true });
      try {
        const destination = join(backupDir, `tsume-${index}.sqlite`);
        await db.backup(destination);
        const check = new Database(destination, { readonly:true });
        try { if (check.pragma("integrity_check", { simple:true }) !== "ok") throw new Error("移行前バックアップを検証できませんでした。"); } finally { check.close(); }
      } finally { db.close(); }
    }
    for (const [index, file] of [...new Set([nextProblemsFile, legacyNext])].entries()) {
      if (await exists(file)) await writeFile(join(backupDir, `next-problems-${index}.json`), await readFile(file));
    }
    const hasLegacy = await exists(legacyTsume);
    const store = createTsumeStore(tsumeFile, { progressFile:join(dir, "tsume-progress.sqlite"), legacyProgressFile:hasLegacy ? legacyTsume : undefined });
    try {
      if (hasLegacy && legacyTsume !== tsumeFile) {
        const legacy = new Database(legacyTsume, { readonly:true });
        try {
          for (const r of legacy.prepare("SELECT * FROM tsume_problems").all()) store.upsertProblem({
            sfen:r.sfen, attacker:r.attacker, matePly:r.mate_ply, sourceType:r.source_type, sourceId:r.source_id,
            sourceName:r.source_name, sourcePly:r.source_ply, blackName:r.black_name, whiteName:r.white_name,
            providerId:r.provider_id, engineName:r.engine_name, engineVersion:r.engine_version,
            conditions:JSON.parse(r.conditions_json), solution:JSON.parse(r.solution_json), verifiedStatus:r.verified_status, createdAt:r.created_at,
          });
        } finally { legacy.close(); }
        const common = new Database(tsumeFile);
        try {
          common.prepare("ATTACH DATABASE ? AS legacy").run(legacyTsume);
          common.exec("INSERT OR IGNORE INTO tsume_cache SELECT * FROM legacy.tsume_cache; INSERT OR IGNORE INTO tsume_imports SELECT * FROM legacy.tsume_imports");
        } finally { common.close(); }
      }
    } finally { store.close(); }
    await mkdir(dir, { recursive:true });
    await writeFile(marker, JSON.stringify({ migratedAt:new Date().toISOString(), backupDir }));
  }
}

export async function migratePrivateNextProblems({ dataRoot, users, nextProblemsFile }) {
  const marker = join(dataRoot, "next-move-private-v1.json");
  if (await exists(marker)) return;
  const archive = join(dataRoot, "migrations", "next-move-private-v1", "shared.json");
  await mkdir(dirname(archive), { recursive:true, mode:0o700 });
  if (!await exists(archive)) {
    const original = await exists(nextProblemsFile) ? await readFile(nextProblemsFile) : Buffer.from("[]");
    await writeFile(archive, original, { flag:"wx", mode:0o600 });
  }
  const shared = JSON.parse(await readFile(archive, "utf8"));
  if (!Array.isArray(shared)) throw new Error("旧次の一手問題の保存形式が不正です。");
  const histories = new Map();
  for (const user of users) {
    const dir = user.id === "owner" ? dataRoot : join(dataRoot, "users", user.id);
    const historyFile = join(dir, "kifu-history-v2.json");
    const history = await exists(historyFile) ? JSON.parse(await readFile(historyFile, "utf8")) : [];
    if (!Array.isArray(history)) throw new Error("棋譜履歴の保存形式が不正です。");
    histories.set(user.id, new Set(history.map(game => game.id).filter(id => typeof id === "string" && id.length)));
  }
  const byOwner = new Map(users.map(user => [user.id, []]));
  let unassigned = 0;
  for (const row of shared) {
    const owners = typeof row.sourceId === "string" && row.sourceId ? users.filter(user => histories.get(user.id).has(row.sourceId)) : [];
    if (owners.length === 1) byOwner.get(owners[0].id).push({ ...row, ownerId:owners[0].id });
    else unassigned += 1;
  }
  for (const user of users) {
    const file = user.id === "owner" ? nextProblemsFile : join(dataRoot, "users", user.id, "next-move-problems.json");
    const local = user.id !== "owner" && await exists(file) ? JSON.parse(await readFile(file, "utf8")) : [];
    if (!Array.isArray(local)) throw new Error("個人の次の一手問題の保存形式が不正です。");
    const rows = [...new Map([...byOwner.get(user.id), ...local.map(row => ({...row,ownerId:user.id}))].map(row => [row.id,row])).values()];
    await mkdir(dirname(file), { recursive:true });
    const temporary = `${file}.tmp-${randomUUID()}`;
    await writeFile(temporary, JSON.stringify(rows, null, 2));
    await rename(temporary, file);
  }
  await writeFile(marker, JSON.stringify({ migratedAt:new Date().toISOString(), archive, assigned:[...byOwner].map(([id,rows])=>({id,count:rows.length})), unassigned }));
}
