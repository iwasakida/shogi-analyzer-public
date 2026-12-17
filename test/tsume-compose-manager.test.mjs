import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TsumeComposeManager } from "../lib/tsume-compose-manager.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { handleTsumeApi } from "../lib/tsume-api.mjs";

test("作成中のサーバー再起動は中断扱いになり候補を保持する", () => {
  const directory = mkdtempSync(join(tmpdir(), "tsume-compose-job-"));
  writeFileSync(join(directory, "compose-job.json"), JSON.stringify({ status: "running", candidates: [{ sfen: "example" }] }));
  const manager = new TsumeComposeManager({ directory });
  assert.equal(manager.getState().status, "interrupted");
  assert.equal(manager.getState().candidates[0].sfen, "example");
  assert.throws(() => manager.start({ ply: 2, seconds: 1 }));
  assert.equal(new TsumeComposeManager({ directory }).getState().status, "interrupted");
});

test("作成途中の候補をバックアップに含め、復元先の履歴として開ける", () => {
  const source = new TsumeComposeManager({ directory: mkdtempSync(join(tmpdir(), "tsume-compose-source-")) });
  source.state = { id: "12345678-1234-1234-1234-123456789abc", status: "running", ply: 3, candidates: [{ sfen: "sample" }] };
  const backup = source.exportData();
  const target = new TsumeComposeManager({ directory: mkdtempSync(join(tmpdir(), "tsume-compose-target-")) });
  target.importData(backup); target.importData(backup);
  assert.equal(target.listJobs().length, 1);
  const restored = target.selectJob(backup.jobs[0].id);
  assert.equal(restored.status, "interrupted"); assert.equal(restored.candidates[0].sfen, "sample");
  assert.throws(() => target.importData({ version: 1, jobs: [{ id: "../../bad", candidates: [] }] }));
});

test("一括再検証は確認済みと未完了を分けて保存する", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tsume-compose-batch-"));
  const manager = new TsumeComposeManager({ directory });
  manager.startBatch(3, [{ id: "a" }, { id: "b" }], async (item) => item.id === "a");
  for (let i = 0; i < 50 && manager.getBatch().status === "running"; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual([manager.getBatch().status, manager.getBatch().processed, manager.getBatch().checked, manager.getBatch().incomplete], ["done", 2, 1, 1]);
  assert.equal(new TsumeComposeManager({ directory }).getBatch().status, "done");
});

test("一括再検証の中止は処理中の1問後に止まり、残りに進まない", async () => {
  const manager = new TsumeComposeManager({ directory: mkdtempSync(join(tmpdir(), "tsume-compose-cancel-")) });
  let finish; const pending = new Promise(resolve => { finish = resolve; });
  const seen = []; manager.startBatch(3, [{ id: "a" }, { id: "b" }], async item => { seen.push(item.id); await pending; return true; });
  assert.equal(manager.cancelBatch().status, "cancelling"); finish();
  for (let i = 0; i < 50 && manager.getBatch().status !== "cancelled"; i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(manager.getBatch().status, "cancelled"); assert.deepEqual(seen, ["a"]); assert.equal(manager.getBatch().processed, 1);
});

for (const ply of [1,3]) test(`${ply}手詰の候補生成を開始し完了状態を保存する`, async () => {
  const directory = mkdtempSync(join(tmpdir(), "tsume-compose-job-"));
  const manager = new TsumeComposeManager({ directory });
  assert.equal(manager.start({ ply, seconds: 1 }).status, "running");
  await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error("timeout")), 15000); manager.child.once("exit", () => { clearTimeout(timer); resolve(); }); });
  assert.equal(manager.getState().status, "done");
  assert.equal(new TsumeComposeManager({ directory }).getState().status, "done");
});

test("解析と内部判定を通った候補だけを作品に保存する", async () => {
  const directory = mkdtempSync(join(tmpdir(), "tsume-compose-adopt-"));
  const compose = new TsumeComposeManager({ directory });
  // 収録第1問を最低限の効き駒にした形（3二香→歩、持駒金→銀。同じ詰み筋）
  const source = { ...JSON.parse(readFileSync(new URL("../data/tsume-composed-3.json", import.meta.url), "utf8")).problems[0], sfen: "6skl/6p2/7B1/6N2/7N1/9/9/9/K8 b S2rb4g2s2n3l17p 1", solution: ["2e1c", "1a1c", "S*1b"] };
  compose.state = { id: "job", status: "done", ply: 3, candidates: [{ ...source, condition7Review: false, condition15Review: false }] };
  const store = createTsumeStore(join(directory, "tsume.sqlite"));
  const engineFallback = { solveTsumeFallback: async () => ({ pv: source.solution, engineName: "test" }) };
  const call = async (route) => { const req = Readable.from([JSON.stringify({ jobId: "job", index: 0 })]); req.method = "POST"; let status, body; const res = { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } }; await handleTsumeApi(req, res, new URL(`http://localhost/api/tsume/${route}`), { compose, store, engineFallback }); return { status, body }; };
  assert.equal((await call("compose-adopt")).status, 409);
  const checked = await call("compose-check");
  assert.equal(checked.status, 200); assert.equal(checked.body.eligible, true);
  assert.equal(compose.recordCheck("old-job", 0, source.sfen, { eligible: true }), false);
  assert.equal(new TsumeComposeManager({ directory }).getState().checks[0].eligible, true);
  const adopted = await call("compose-adopt");
  assert.equal(adopted.status, 201); assert.equal(adopted.body.problem.sourceType, "composed");
  assert.equal(store.listComposeVerifications(adopted.body.problem.id).length, 1);
  assert.equal((await call("compose-adopt")).status, 409);
  store.close();
});
