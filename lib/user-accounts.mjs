import Database from "better-sqlite3";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

export const publicAccount = ({ id, username, name, role }) => ({ id, username, name, role });
export function passwordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}
export function passwordMatches(password, hash) {
  const [salt, digest] = String(hash).split(":");
  if (!/^[a-f0-9]{32}$/.test(salt || "") || !/^[a-f0-9]{128}$/.test(digest || "")) return false;
  return timingSafeEqual(scryptSync(password, salt, 64), Buffer.from(digest, "hex"));
}

export function createUserAccounts(filename, owner) {
  mkdirSync(dirname(filename), { recursive: true, mode:0o700 });
  const db = new Database(filename);
  chmodSync(filename, 0o600);
  db.pragma("journal_mode = WAL");
  db.exec("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL)");
  if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) {
    if (!owner?.username || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(owner.passwordHash || "")) throw new Error("初期ユーザーのIDとパスワードハッシュが必要です。");
    db.prepare("INSERT INTO users VALUES (?,?,?,?,?,?)").run("owner", owner.username, owner.username, "admin", owner.passwordHash, new Date().toISOString());
  }
  db.prepare("UPDATE users SET role='admin' WHERE id='owner'").run();
  // ログイン状態（2026-11-28）。以前はメモリーだけに持ち、サービスの再起動（npm run service:update）のたびに全員がログアウトされていた。
  // トークンそのものは保存せず、SHA-256 だけを保存する。
  db.exec("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)");
  db.exec("CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)");
  const tokenHash = (token) => createHash("sha256").update(String(token)).digest("hex");
  const sessions = {
    get(token) {
      if (!token) return null;
      const row = db.prepare("SELECT user_id,expires_at FROM sessions WHERE token_hash=?").get(tokenHash(token));
      return row ? { userId: row.user_id, expires: row.expires_at } : null;
    },
    set(token, { userId, expires }) { db.prepare("INSERT OR REPLACE INTO sessions VALUES (?,?,?)").run(tokenHash(token), userId, expires); },
    delete(token) { if (token) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash(token)); },
    deleteUser(userId, exceptToken = null) { db.prepare("DELETE FROM sessions WHERE user_id=? AND token_hash<>?").run(userId, exceptToken ? tokenHash(exceptToken) : ""); },
    purge(now = Date.now()) { db.prepare("DELETE FROM sessions WHERE expires_at<=?").run(now); },
  };
  return {
    // 大文字・小文字の違いだけのユーザー名は同じ人として扱う（完全に一致する人を優先）
    find: (username) => {
      const select = "SELECT id,username,name,role,password_hash AS passwordHash FROM users WHERE ";
      const exact = db.prepare(`${select}username=?`).get(username);
      if (exact) return exact;
      const loose = db.prepare(`${select}username=? COLLATE NOCASE`).all(username);
      return loose.length === 1 ? loose[0] : undefined;
    },
    sessions,
    get: (id) => db.prepare("SELECT id,username,name,role FROM users WHERE id=?").get(id),
    list: () => db.prepare("SELECT id,username,name,role FROM users ORDER BY created_at,id").all(),
    add({ username, name, password }) {
      if (typeof username !== "string" || !username.trim() || username.length > 64 || /[\s/\\\x00-\x1f]/u.test(username)) throw new Error("ユーザー名は空白・スラッシュを含めず1〜64文字にしてください。");
      if (typeof name !== "string" || !name.trim() || name.trim().length > 80) throw new Error("名前は1〜80文字にしてください。");
      if (typeof password !== "string" || password.length < 8 || password.length > 200) throw new Error("パスワードは8〜200文字にしてください。");
      if (db.prepare("SELECT 1 FROM users WHERE username=? COLLATE NOCASE").get(username)) throw new Error("このユーザー名は登録済みです。");
      const user = { id:randomUUID(), username, name:name.trim(), role:"user" };
      try { db.prepare("INSERT INTO users VALUES (?,?,?,?,?,?)").run(user.id, username, user.name, user.role, passwordHash(password), new Date().toISOString()); }
      catch (error) { if(error.code === "SQLITE_CONSTRAINT_UNIQUE") throw new Error("このユーザー名は登録済みです。"); throw error; }
      return user;
    },
    changePassword(id, currentPassword, newPassword) {
      if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 200) throw new Error("新しいパスワードは8〜200文字にしてください。");
      const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(id);
      if (!user || typeof currentPassword !== "string" || !currentPassword.length || currentPassword.length > 200 || !passwordMatches(currentPassword, user.password_hash)) return false;
      return db.prepare("UPDATE users SET password_hash=? WHERE id=? AND password_hash=?").run(passwordHash(newPassword), id, user.password_hash).changes === 1;
    },
    // 管理者がパスワードを決め直す（忘れたとき用）。その人のログインはすべて切る
    resetPassword(username, newPassword) {
      if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 200) throw new Error("パスワードは8〜200文字にしてください。");
      const user = db.prepare("SELECT id FROM users WHERE username=?").get(username);
      if (!user) throw new Error("そのユーザー名は登録されていません。");
      db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(passwordHash(newPassword), user.id);
      sessions.deleteUser(user.id);
      return user.id;
    },
    // 退会: アカウントとログイン状態を消す。管理者（owner）は消せない
    remove(id) {
      if (id === "owner") throw new Error("管理者は退会できません。");
      return db.transaction(() => { db.prepare("DELETE FROM sessions WHERE user_id=?").run(id); return db.prepare("DELETE FROM users WHERE id=?").run(id).changes === 1; })();
    },
    verifyPassword(id, password) {
      const user = db.prepare("SELECT password_hash FROM users WHERE id=?").get(id);
      return Boolean(user && typeof password === "string" && password.length && password.length <= 200 && passwordMatches(password, user.password_hash));
    },
    close: () => db.close(),
  };
}
