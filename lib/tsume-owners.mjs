// 実戦詰将棋（source_type='history'）に持ち主を付ける（2026-11-28）。
// 以前は利用者の対局から作った詰将棋を全員で共有し、対局者名も見えていた。起動のたびに、持ち主のない実戦詰将棋だけを調べる。
//  - プロ棋譜の対局から作ったもの: 共有のまま（owner_id は NULL）
//  - だれか1人の棋譜履歴にある対局から作ったもの: その人のもの
//  - どちらでもない（対局が消された、複数の人にある）: TSUME_ORPHAN_OWNER（だれにも出さない）
import Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TSUME_ORPHAN_OWNER } from "./tsume-store.mjs";

const readIds = async (file) => {
  try {
    const rows = JSON.parse(await readFile(file, "utf8"));
    return new Set(Array.isArray(rows) ? rows.map((row) => row?.id).filter((id) => typeof id === "string" && id) : []);
  } catch (error) { if (error.code === "ENOENT") return new Set(); throw error; }
};

export async function assignTsumeOwners({ tsumeFile, dataRoot, users, userDir = (user) => user.id === "owner" ? dataRoot : join(dataRoot, "users", user.id) }) {
  const db = new Database(tsumeFile);
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tsume_problems'").get()) return { checked: 0 };
    const columns = new Set(db.prepare("PRAGMA table_info(tsume_problems)").all().map((column) => column.name));
    if (!columns.has("owner_id")) db.exec("ALTER TABLE tsume_problems ADD COLUMN owner_id TEXT");
    const rows = db.prepare("SELECT id,source_id FROM tsume_problems WHERE source_type='history' AND owner_id IS NULL").all();
    if (!rows.length) return { checked: 0 };
    const pro = await readIds(join(dataRoot, "pro-kifu.json"));
    const histories = await Promise.all(users.map(async (user) => [user.id, await readIds(join(userDir(user), "kifu-history-v2.json"))]));
    const update = db.prepare("UPDATE tsume_problems SET owner_id=? WHERE id=?");
    const result = { checked: rows.length, shared: 0, owned: 0, orphan: 0 };
    db.transaction(() => {
      for (const row of rows) {
        if (row.source_id && pro.has(row.source_id)) { result.shared += 1; continue; }
        const owners = row.source_id ? histories.filter(([, ids]) => ids.has(row.source_id)).map(([id]) => id) : [];
        if (owners.length === 1) { update.run(owners[0], row.id); result.owned += 1; }
        else { update.run(TSUME_ORPHAN_OWNER, row.id); result.orphan += 1; }
      }
    })();
    return result;
  } finally { db.close(); }
}
