// 複数人で使うときのデータの帰属（2026-11-28。docs/reports/multi-user-audit-2026-11-28.md）
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scryptSync } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import Database from "better-sqlite3";
import { createTsumeStore, TSUME_ORPHAN_OWNER } from "../lib/tsume-store.mjs";
import { assignTsumeOwners } from "../lib/tsume-owners.mjs";
import { mergeAnswers, mergeGames, mergeUserRecord } from "../lib/user-records.mjs";
import { createUserAccounts } from "../lib/user-accounts.mjs";
import { createAccessAuth, clientAddress } from "../lib/access-auth.mjs";
import { existsSync, readdirSync } from "node:fs";
import { startServer } from "./helpers/server.mjs";

const one = "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
const other = "4k4/9/4P4/9/9/9/9/9/4K4 b G 1";

test("実戦詰将棋を共通で出題し、元棋譜と挑戦記録は利用者ごとに扱う", () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-owner-"));
  const db = join(dir, "tsume.sqlite");
  const alice = createTsumeStore(db, { progressFile: join(dir, "a.sqlite"), viewerId: "alice", restoreSharedProblems: false });
  const bob = createTsumeStore(db, { progressFile: join(dir, "b.sqlite"), viewerId: "bob", restoreSharedProblems: false });
  const owned = alice.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", sourceId: "alice-game", sourcePly: 35, sourceName: "アリスの対局", blackName: "アリス", whiteName: "相手", solution: ["R*5b"], verifiedStatus: "verified", ownerId: "alice" });
  const bobProblem = bob.upsertProblem({ sfen: other, matePly: 1, sourceType: "history", sourceId: "bob-other", solution: ["G*5b"], verifiedStatus: "verified", ownerId: "bob" });
  const guestView = bob.get(owned.id);
  assert.deepEqual([guestView.sourceId, guestView.sourcePly, guestView.blackName, guestView.whiteName], [null, null, "", ""]);
  assert.equal(guestView.sfen, one);
  assert.equal(alice.get(owned.id)?.blackName, "アリス");
  assert.equal(alice.list({ source: "practical" }).length, 2);
  assert.equal(bob.stats().availability["1"].practical.all, 2);
  assert.equal(alice.stats().availability["1"].practical.all, 2);
  const index = bob.index({ source: "practical" });
  assert.equal(index.total, 2);
  assert.equal(index.items.find(item => item.id === owned.id).sourceName, "実戦の局面");
  assert.equal(bob.random({ source: "practical", exclude: bobProblem.id }).id, owned.id);
  assert.equal(bob.updateProgress(owned.id, { status: "wrong", attempt: true, practiceAttempt: { id: "attempt", status: "wrong", outcome: "wrong" } }).status, "wrong");
  assert.equal(alice.get(owned.id).status, "unattempted");
  assert.equal(bob.practiceReportDetails("Asia/Tokyo").review[0].sourceName, "実戦の局面");
  assert.deepEqual(alice.exportData().problems.map((row) => row.id), [owned.id]);
  assert.deepEqual(bob.exportData().problems.map((row) => row.id), [bobProblem.id]);
  bob.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", sourceId: "bob-game", blackName: "ボブ", ownerId: "bob", verifiedStatus: "verified" });
  assert.equal(alice.get(owned.id)?.sourceId, "alice-game");
  assert.equal(bob.get(owned.id)?.sourceId, null);
  bob.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", sourceId: "pro-game", blackName: "プロ", verifiedStatus: "verified" });
  assert.equal(bob.get(owned.id)?.blackName, "プロ");
  assert.equal(alice.get(owned.id)?.sourceId, "pro-game");
  alice.close(); bob.close();
});

test("既存の実戦詰将棋に持ち主を付ける（プロ棋譜は共有、持ち主が分からないものはだれにも出さない）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-assign-"));
  const file = join(dir, "tsume.sqlite");
  const store = createTsumeStore(file);
  for (const [sfen, sourceId] of [[one, "mine"], [other, "pro-1"], ["4k4/9/9/4P4/9/9/9/9/4K4 b GG 1", "gone"]]) store.upsertProblem({ sfen, matePly: 1, sourceType: "history", sourceId, verifiedStatus: "verified" });
  store.close();
  writeFileSync(join(dir, "pro-kifu.json"), JSON.stringify([{ id: "pro-1" }]));
  mkdirSync(join(dir, "users", "u2"), { recursive: true });
  writeFileSync(join(dir, "users", "u2", "kifu-history-v2.json"), JSON.stringify([{ id: "mine" }]));
  const result = await assignTsumeOwners({ tsumeFile: file, dataRoot: dir, users: [{ id: "owner" }, { id: "u2" }] });
  assert.deepEqual(result, { checked: 3, shared: 1, owned: 1, orphan: 1 });
  const rows = new Database(file, { readonly: true }).prepare("SELECT source_id,owner_id FROM tsume_problems ORDER BY source_id").all();
  assert.deepEqual(rows, [{ source_id: "gone", owner_id: TSUME_ORPHAN_OWNER }, { source_id: "mine", owner_id: "u2" }, { source_id: "pro-1", owner_id: null }]);
});

test("端末ごとの記録を合わせる: 解答は新しいほう、対局は手数が多いほう", () => {
  assert.deepEqual(mergeAnswers({ a: { status: "incorrect", at: "2026-11-01" } }, { a: { status: "correct", at: "2026-11-02" }, b: { status: "correct", at: "2026-11-01" } }),
    { a: { status: "correct", at: "2026-11-02" }, b: { status: "correct", at: "2026-11-01" } });
  const merged = mergeGames({ version: 1, games: [{ id: "g1", moves: [1], startedAt: "2026-11-01" }] }, { version: 1, games: [{ id: "g1", moves: [1, 2], result: "勝ち", startedAt: "2026-11-01" }, { id: "g2", moves: [], startedAt: "2026-11-03" }] });
  assert.deepEqual(merged.games.map((game) => [game.id, game.moves.length]), [["g2", 0], ["g1", 2]]);
  const deleted=mergeGames(merged,{version:1,games:[],deletedIds:["g1"]},{version:1,games:[{id:"g1",moves:[1,2,3],result:"勝ち"}]});
  assert.deepEqual(deleted.games.map(game=>game.id),["g2"]);
  assert.deepEqual(deleted.deletedIds,["g1"]);
  assert.throws(() => mergeUserRecord("unknown", {}));
  assert.deepEqual(mergeUserRecord("hisshi-history", null, "broken", [1]), {});
});

test("ログインはサービスを再起動しても続き、管理者がパスワードを決め直すとその人のログインが切れる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sessions-"));
  const salt = "b".repeat(32);
  const owner = { username: "owner", passwordHash: `${salt}:${scryptSync("owner-password", salt, 64).toString("hex")}` };
  const start = async () => {
    const accounts = createUserAccounts(join(dir, "users.sqlite"), owner);
    const auth = createAccessAuth({ accounts, registrationPassphrase: "invite" });
    const server = createServer(async (req, res) => { if (!await auth.handle(req, res)) res.end("ok"); });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    return { accounts, origin, close: async () => { const closed = once(server, "close"); server.close(); server.closeAllConnections(); await closed; accounts.close(); } };
  };
  let app = await start();
  const post = (path, values, cookie = "") => fetch(app.origin + path, { method: "POST", redirect: "manual", headers: { origin: app.origin, cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values) });
  const user = app.accounts.add({ username: "Member", name: "Member", password: "member-password" });
  assert.throws(() => app.accounts.add({ username: "member", name: "x", password: "member-password" }), /登録済み/, "大文字・小文字だけ違う名前は登録できない");
  const login = await post("/login", { id: "member", password: "member-password" });
  assert.equal(login.status, 303, "大文字・小文字が違ってもログインできる");
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const ownerCookie = (await post("/login", { id: "owner", password: "owner-password" })).headers.get("set-cookie").split(";")[0];
  await app.close();
  app = await start();
  assert.equal((await fetch(app.origin + "/api/account", { headers: { cookie } })).status, 200, "再起動してもログインしたまま");
  const reset = await post("/accounts", { action: "reset", username: "Member", password: "new-password-1" }, ownerCookie);
  assert.equal(reset.status, 200);
  assert.equal((await fetch(app.origin + "/api/account", { headers: { cookie } })).status, 401, "決め直したらその人のログインは切れる");
  const relogin = await post("/login", { id: "Member", password: "new-password-1" });
  assert.equal(relogin.status, 303);
  assert.equal((await post("/accounts", { action: "reset", username: "owner", password: "member-chosen" }, relogin.headers.get("set-cookie").split(";")[0])).status, 403, "管理者でない人は決め直せない");
  assert.ok(user.id);
  await app.close();
});

test("APIは個人の記録を分け、実戦詰将棋を共通で出題する", { timeout: 60_000 }, async (t) => {
  const { dir, form, request, data } = await startServer(t);
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const guest = await form("/register", { id: "records-user", name: "記録", password: "Owner-secret", passphrase: "fixture-invite-code" });
  const saved = await (await request(guest, "/api/user-records/hisshi-history", "POST", { value: { p1: { status: "correct", at: "2026-11-28T00:00:00Z" } } })).json();
  assert.equal(saved.value.p1.status, "correct");
  // 別の端末からの記録と合わさる
  await request(guest, "/api/user-records/hisshi-history", "POST", { value: { p2: { status: "incorrect", at: "2026-11-28T00:00:01Z" } } });
  assert.deepEqual(Object.keys((await data(guest, "/api/user-records/hisshi-history")).value).sort(), ["p1", "p2"]);
  assert.deepEqual((await data(owner, "/api/user-records/hisshi-history")).value, {}, "ほかの人の記録は見えない");
  assert.equal((await request(guest, "/api/user-records/unknown")).status, 404);
  const puzzleDb = createTsumeStore(join(dir, "tsume.sqlite"));
  const privateProblem = puzzleDb.upsertProblem({ sfen: one, matePly: 1, sourceType: "history", sourceId: "owner-game", sourceName: "元棋譜の名前", ownerId: owner.id, verifiedStatus: "verified" });
  puzzleDb.close();
  for (const account of [owner, guest]) {
    const counts = await data(account, "/api/tsume/providers");
    assert.equal(counts.counts.availability["1"].practical.all, 1);
    assert.equal((await data(account, "/api/tsume/problem-index?source=practical")).total, 1);
    assert.equal((await data(account, "/api/tsume/random?source=practical&matePly=1")).id, privateProblem.id);
  }
  const problem = await data(guest, `/api/tsume/problems/${privateProblem.id}`);
  assert.equal(problem.sourceId, null);
  assert.equal(problem.sourceName, "実戦の局面");
});

test("Funnel などこのMacの中継を通った要求だけ、X-Forwarded-For の最後の値をアクセス元にする", () => {
  const req = (remoteAddress, forwarded) => ({ socket: { remoteAddress }, headers: forwarded ? { "x-forwarded-for": forwarded } : {} });
  assert.equal(clientAddress(req("127.0.0.1", "203.0.113.5")), "203.0.113.5");
  assert.equal(clientAddress(req("::1", "1.1.1.1, 198.51.100.7")), "198.51.100.7", "偽れる先頭ではなく中継が付けた最後の値");
  assert.equal(clientAddress(req("100.64.0.9", "203.0.113.5")), "100.64.0.9", "外から直接来た要求の申告は使わない");
  assert.equal(clientAddress(req("127.0.0.1")), "127.0.0.1");
});

test("退会するとログインできなくなり、データは退会済みの置き場へ移る。管理者は退会できない", { timeout: 60_000 }, async (t) => {
  const { dir, form, request, origin } = await startServer(t);
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const guest = await form("/register", { id: "leaving", name: "leaving", password: "Leaving-secret", passphrase: "fixture-invite-code" });
  assert.equal((await request(guest, "/api/kifu-history-v2", "POST", { id: "g1", text: "先手：退会する人\n後手：相手\n" })).status, 200);
  await request(guest, "/api/user-records/koushu-history", "POST", { value: { k1: { status: "correct", at: "2026-11-28" } } });
  assert.ok(existsSync(join(dir, "users", guest.id)));
  assert.equal((await request(guest, "/api/account/delete", "POST", { password: "Leaving-secret", confirm: "たいかい" })).status, 400);
  assert.equal((await request(guest, "/api/account/delete", "POST", { password: "wrong-password", confirm: "退会" })).status, 400);
  assert.equal((await request(owner, "/api/account/delete", "POST", { password: "Owner-secret", confirm: "退会" })).status, 403, "管理者は退会できない");
  const deleted = await request(guest, "/api/account/delete", "POST", { password: "Leaving-secret", confirm: "退会" });
  assert.equal(deleted.status, 200);
  assert.equal((await fetch(origin + "/api/account", { headers: { cookie: guest.cookie } })).status, 401);
  assert.equal(existsSync(join(dir, "users", guest.id)), false);
  assert.equal(readdirSync(join(dir, "deleted-users")).filter((name) => name.startsWith(guest.id)).length, 1);
  const login = await fetch(origin + "/login", { method: "POST", redirect: "manual", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ id: "leaving", password: "Leaving-secret" }) });
  assert.equal(login.status, 401);
  // 同じ名前で登録し直すと、空の状態から始まる
  const again = await form("/register", { id: "leaving", name: "leaving", password: "Leaving-secret", passphrase: "fixture-invite-code" });
  assert.notEqual(again.id, guest.id);
  assert.deepEqual(await (await request(again, "/api/kifu-history-v2")).json(), []);
  assert.deepEqual((await (await request(again, "/api/user-records/koushu-history")).json()).value, {});
});
