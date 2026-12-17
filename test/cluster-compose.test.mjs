import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPOSE_VERIFY_VERSION, ruleVersionFor } from "../lib/tsume-compose-verify.mjs";
import { PIPELINE_VERSION, STRATEGY_VERSION } from "../lib/tsume-compose-pipeline.mjs";
import { TsumeComposeIdle, REMOTE_LEASE_TTL_MS } from "../lib/tsume-compose-idle.mjs";
import { clusterTokenMatches, collectComposeBundle, handleClusterRequest, safeBundlePath } from "../lib/cluster-compose.mjs";
import { sendJsonResponse } from "../lib/json-response.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";

const source = { sfen: "6skl/6p2/7B1/6N2/7N1/9/9/9/K8 b S2rb4g2s2n3l17p 1", solution: ["2e1c", "1a1c", "S*1b"] };
const versions = { pipeline: PIPELINE_VERSION, strategy: STRATEGY_VERSION, verify: COMPOSE_VERIFY_VERSION };
const checked = { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] };
const setup = async (t, options = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "cluster-compose-"));
  const store = createTsumeStore(join(dir, "tsume.sqlite"));
  t.after(() => store.close());
  const generated = [], verified = [];
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store,
    generate: async (input) => { generated.push(input.ply); return { candidates: [] }; },
    verify: async (item) => { verified.push(item.sfen); return checked; }, ...options });
  await idle.setSettings({ enabled: true, plies: [3, 5] });
  // 候補の選別（手筋・駒数など）は別のテストで確かめる。ここでは貸し出しの流れだけを見る
  idle.usableCandidates = async (candidates) => candidates;
  return { idle, store, generated, verified };
};

test("作成ヘルパー: 貸し出し中の手数は本体が作らず、ヘルパーの候補は本体が検証して保存する", async (t) => {
  const { idle, store, generated, verified } = await setup(t);
  const lease = await idle.leaseRemote({ node: "air", versions });
  assert.equal(lease.status, "ok");
  assert.ok([3, 5].includes(lease.ply));
  assert.equal(lease.input.ply, lease.ply);
  const other = lease.ply === 3 ? 5 : 3;
  // 本体はもう一方の手数だけを作る
  assert.equal(await idle.step(), true);
  assert.deepEqual(generated, [other]);
  // 同じ手数を二重に貸し出さない
  const second = await idle.leaseRemote({ node: "mini-helper", versions });
  assert.equal(second.status, "ok"); assert.equal(second.ply, other);
  assert.equal((await idle.leaseRemote({ node: "third", versions })).status, "none");
  assert.equal(idle.releaseRemote(second.lease, "mini-helper"), true);

  const done = await idle.completeRemote(lease.lease, "air", { candidates: [{ sfen: source.sfen, solution: source.solution, matePly: lease.ply, score: 10 }], stats: { tries: 3 } });
  assert.deepEqual(done, { ply: lease.ply, accepted: 1 });
  assert.equal(idle.readyPly(), lease.ply);
  assert.equal(idle.state.roundLog.at(-1).remote, "air");
  // 次の回はヘルパーの候補の検証（新たな作成はしない）
  generated.length = 0;
  assert.equal(await idle.step(), true);
  assert.deepEqual(generated, []);
  assert.deepEqual(verified, [source.sfen]);
  assert.equal(store.get(idle.state.last.saved).verifiedStatus, "verified");
  assert.equal(idle.readyPly(), null);
  // 終わった貸し出しには応じない
  assert.equal(await idle.completeRemote(lease.lease, "air", {}), null);
  assert.equal(await idle.remoteCheckpoint(lease.lease, "air", {}), null);
});

test("作成ヘルパー: 連絡が途絶えた貸し出しは期限で取り消し、途中経過は残す", async (t) => {
  const { idle } = await setup(t);
  const now = Date.now();
  const lease = await idle.leaseRemote({ node: "air", versions }, now);
  const result = await idle.remoteCheckpoint(lease.lease, "air", { candidates: [{ sfen: source.sfen, solution: source.solution, matePly: lease.ply }], events: [] }, now + 10_000);
  assert.deepEqual(result, { stop: false });
  assert.equal(idle.state.pendingCandidates[lease.ply].length, 1);
  assert.equal(idle.state.pendingCandidates[lease.ply][0].remote, "air");
  assert.ok(idle.leasedPlies(now + 10_000 + REMOTE_LEASE_TTL_MS - 1).has(lease.ply), "連絡で期限が延びる");
  assert.equal(idle.leasedPlies(now + 10_000 + REMOTE_LEASE_TTL_MS).size, 0);
  assert.equal(await idle.remoteCheckpoint(lease.lease, "air", {}, now + 10_000 + REMOTE_LEASE_TTL_MS), null);
  assert.equal(idle.state.pendingCandidates[lease.ply].length, 1, "届いた候補は残る");
  // 名前が違うヘルパーからの連絡は受け付けない
  const again = await idle.leaseRemote({ node: "air", versions });
  assert.equal(await idle.remoteCheckpoint(again.lease, "intruder", {}), null);
});

test("作成ヘルパー: 版の違い・無効時・検証待ちが多い手数は貸し出さない", async (t) => {
  const { idle } = await setup(t);
  assert.equal((await idle.leaseRemote({ node: "air", versions: { ...versions, pipeline: "old" } })).status, "version-mismatch");
  const version = `${ruleVersionFor(3)}:${COMPOSE_VERIFY_VERSION}`;
  idle.state.pendingCandidates = { 3: Array.from({ length: 5 }, (_, i) => ({ item: { sfen: source.sfen.replace("17p", `${17 - i}p`), solution: source.solution }, version })) };
  const lease = await idle.leaseRemote({ node: "air", versions });
  assert.equal(lease.ply, 5);
  idle.releaseRemote(lease.lease, "air");
  await idle.setSettings({ enabled: false });
  assert.equal((await idle.leaseRemote({ node: "air", versions })).status, "disabled");
});

test("作成ヘルパーの時間は本体の長手数の時間配分に数えない", async (t) => {
  const { idle } = await setup(t);
  idle.state.roundLog = [{ ply: 11, strategy: STRATEGY_VERSION, totalMs: 1000 }, { ply: 3, strategy: STRATEGY_VERSION, totalMs: 1000 }, { ply: 11, strategy: STRATEGY_VERSION, remote: "air", totalMs: 100_000 }];
  assert.equal(idle.longShare(), 0.5);
});

test("品質を確認した1手詰が3,000問に達したら止まり、見直しで減ったら再開する", async (t) => {
  const one = { sfen: "4k1Gb1/2+R6/9/9/9/9/9/9/K8 b Nrb3g4s3n4l18p 1", solution: ["N*6c"], score: 8 };
  const { idle, store } = await setup(t, {
    generate: async () => ({ candidates: [one] }),
    verify: async () => ({ ...checked, ruleVersion: ruleVersionFor(1) }),
  });
  await idle.setSettings({ plies: [1] });
  const count = store.verifiedOnePlyCount;
  store.verifiedOnePlyCount = (versions) => 2999 + count(versions);
  assert.equal(await idle.step(), true);
  assert.equal(store.verifiedComposedCounts().get(1), 1, "3,000問目は保存する");
  assert.equal(idle.onePlyAtLimit(), true);
  const version = `${ruleVersionFor(1)}:${COMPOSE_VERIFY_VERSION}`;
  idle.state.pendingCandidates[1] = [{ item: one, version, remote: "air" }];
  assert.equal(await idle.step(), false, "受け取った1手詰の候補も検証に回さない");
  assert.equal((await idle.leaseRemote({ node: "air", versions })).status, "none");

  const id = idle.state.last.saved;
  store.recordComposeVerification(id, { ...checked, ruleVersion: ruleVersionFor(1), status: "incomplete", pending: ["timeout"] });
  assert.equal(store.get(id).verifiedStatus, "verified");
  assert.equal(idle.onePlyAtLimit(), false, "出題中でも現行の検証が未完了なら数えない");
  store.recordComposeVerification(id, { ...checked, ruleVersion: ruleVersionFor(1) });
  assert.equal(idle.onePlyAtLimit(), true);
  store.excludeComposeProblem(id, "review-low-quality");

  const restarted = new TsumeComposeIdle({ stateFile: idle.stateFile, store });
  await restarted.loaded;
  assert.equal(restarted.onePlyAtLimit(), false);
  assert.equal((await restarted.leaseRemote({ node: "air", versions })).ply, 1);
});

test("作成ヘルパー: 1手詰が上限に達したら貸し出し中の作成も止める", async (t) => {
  const { idle, store } = await setup(t);
  await idle.setSettings({ plies: [1] });
  let count = 2999;
  store.verifiedOnePlyCount = () => count;
  const lease = await idle.leaseRemote({ node: "air", versions });
  assert.equal(lease.ply, 1);
  count = 3000;
  assert.equal((await idle.leaseRemote({ node: "mini-helper", versions })).status, "none");
  assert.equal(await idle.remoteCheckpoint(lease.lease, "air"), null);
});

test("配布コード: 作成に使うファイルだけを集め、内容で版が決まる", () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const bundle = collectComposeBundle(root);
  const paths = bundle.files.map((file) => file.path);
  assert.ok(paths.includes("lib/tsume-compose-idle.mjs"));
  assert.ok(paths.includes("workers/tsume-compose-generate-worker.mjs"));
  assert.ok(paths.every((path) => safeBundlePath(path)), paths.join(","));
  assert.equal(collectComposeBundle(root).hash, bundle.hash);
  for (const bad of ["../x.mjs", "/etc/x.mjs", "lib/../../x.mjs", "node_modules/a.mjs", "lib/a.json"]) assert.equal(safeBundlePath(bad), false, bad);
});

test("合言葉: 32文字未満は無効、Funnel経由は拒否", async (t) => {
  const token = "x".repeat(40);
  assert.equal(clusterTokenMatches(`Bearer ${token}`, token), true);
  assert.equal(clusterTokenMatches(`Bearer ${token}y`, token), false);
  assert.equal(clusterTokenMatches("Bearer short", "short"), false);
  const { idle } = await setup(t);
  const bundle = { hash: "abc", files: [] };
  const server = createServer((req, res) => { req.setEncoding("utf8"); const url = new URL(req.url, "http://localhost");
    void handleClusterRequest(req, res, url, { token, role: "primary", bundle, send: sendJsonResponse, composeIdle: () => idle, busy: () => false }); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  assert.equal((await fetch(`${base}/api/cluster/status`)).status, 401);
  assert.equal((await fetch(`${base}/api/cluster/status`, { headers: { ...auth, "x-forwarded-for": "1.2.3.4" } })).status, 404);
  const status = await (await fetch(`${base}/api/cluster/status`, { headers: auth })).json();
  assert.equal(status.codeHash, "abc"); assert.equal(status.compose.enabled, true);
  const post = (path, body) => fetch(`${base}/api/cluster/compose/${path}`, { method: "POST", headers: auth, body: JSON.stringify(body) });
  assert.equal((await (await post("lease", { node: "air", codeHash: "old", versions })).json()).status, "code-mismatch");
  const lease = await (await post("lease", { node: "air", codeHash: "abc", versions })).json();
  assert.equal(lease.status, "ok");
  assert.equal((await post("checkpoint", { lease: lease.lease, node: "air", part: {} })).status, 200);
  const done = await (await post("complete", { lease: lease.lease, node: "air", result: { candidates: [] } })).json();
  assert.equal(done.status, "ok");
  assert.equal((await post("checkpoint", { lease: lease.lease, node: "air", part: {} })).status, 410);
});
