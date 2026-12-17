import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "./helpers/server.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";

const source = JSON.parse(readFileSync(new URL("../data/tsume-composed-3.json", import.meta.url), "utf8")).problems[0];

test("作品作成は管理者だけが使え、自作の登録は検証記録つきで保存される", { timeout: 120_000 }, async (t) => {
  let historyProblem;
  const { request, data, form } = await startServer(t, { prepare(dir) {
    const store = createTsumeStore(join(dir, "tsume.sqlite"));
    historyProblem = store.upsertProblem({ sfen: source.sfen, matePly: 3, sourceType: "history", verifiedStatus: "verified", solution: source.solution });
    store.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const guest = await form("/register", { id: "compose-user", name: "作品ユーザー", password: "Owner-secret", passphrase: "fixture-invite-code" });
  for (const [path, method] of [["/api/tsume/compose", "GET"], ["/api/tsume/compose-idle", "GET"], ["/api/tsume/compose-manual", "POST"], ["/api/tsume/compose-batch", "POST"], ["/api/tsume/compose-failures", "POST"]]) {
    assert.equal((await request(guest, path, method, method === "POST" ? {} : undefined)).status, 403, path);
  }
  const idle = await data(owner, "/api/tsume/compose-idle");
  assert.equal(idle.enabled, false); assert.deepEqual(idle.plies, [1, 3, 5, 7, 9, 11, 13]); assert.equal(idle.maxPending, undefined);
  assert.equal((await (await request(owner, "/api/tsume/compose-idle", "POST", { enabled: true, plies: [3] })).json()).enabled, true);
  // 解析ソフトなしのテストサーバー: 内部判定は通るが、照合できないので未完了として保存し出題しない
  const sfen = source.sfen.replace(/^((?:[^/]*\/){4})7N1/, "$1p6N1").replace("18p", "17p");
  const saved = await request(owner, "/api/tsume/compose-manual", "POST", { sfen, ply: 3 });
  assert.equal(saved.status, 201);
  const body = await saved.json();
  assert.equal(body.verification.status, "failed"); assert.ok(body.verification.failures.includes("unnecessary-piece"));
  assert.equal(body.problem.conditions.compose.origin, "manual"); assert.equal(body.problem.conditions.compose.latest.status, "failed");
  const history = await data(owner, `/api/tsume/compose-verifications/${body.problem.id}`);
  assert.equal(history.verifications.length, 1); assert.ok(history.verifications[0].verification.ruleVersion);
  assert.equal((await request(owner, `/api/tsume/compose-verifications/${historyProblem.id}`)).status, 404);
  assert.equal((await request(guest, `/api/tsume/compose-verifications/${body.problem.id}`)).status, 403);
  const deleted = await (await request(owner, "/api/tsume/compose-failures", "POST", { action: "delete" })).json();
  assert.ok(deleted.count >= 1);
  assert.equal((await request(owner, `/api/tsume/compose-verifications/${body.problem.id}`)).status, 404);
});
