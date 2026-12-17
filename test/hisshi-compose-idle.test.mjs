import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HisshiComposeIdle, loadHisshiProblems, visibleHisshiProblems } from "../lib/hisshi-compose-idle.mjs";

const fakeIntroduction = new URL("./fixtures/hisshi-introduction-fake-worker.mjs", import.meta.url);

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), "hisshi-idle-"));
  const baseFile = join(dir, "base.json"), composedFile = join(dir, "composed.json"), stateFile = join(dir, "state.json");
  writeFileSync(baseFile, JSON.stringify({ version: 1, problems: [{ id: "hisshi-base", sfen: "8k/9/9/9/9/9/9/9/9 b G 1", proof: { correct: ["G*1b"], answers: {} } }] }));
  return { dir, baseFile, composedFile, stateFile };
};

test("同梱の問題と作った問題をまとめる（同じIDは同梱を優先）", async () => {
  const files = setup();
  writeFileSync(files.composedFile, JSON.stringify({ problems: [{ id: "hisshi-base", sfen: "other" }, { id: "hisshi-new", sfen: "new" }] }));
  const all = await loadHisshiProblems(files);
  assert.deepEqual(all.problems.map((problem) => [problem.id, problem.sfen]), [["hisshi-base", "8k/9/9/9/9/9/9/9/9 b G 1"], ["hisshi-new", "new"]]);
});

test("1回分の作成で候補を重複判定して保存し、記録を残す", async () => {
  const files = setup();
  const idle = new HisshiComposeIdle({ ...files, workers: 2, roundSeconds: 5, minScore: -99, workerUrl: new URL("./fixtures/hisshi-compose-fake-worker.mjs", import.meta.url), introductionWorkerUrl: fakeIntroduction });
  const labels = [];
  assert.equal(await idle.step(null, (label) => labels.push(label)), true);
  const saved = JSON.parse(readFileSync(files.composedFile, "utf8"));
  assert.equal(saved.problems.length, 1, "同じ候補は1問だけ保存する");
  assert.equal(saved.problems[0].compose.origin, "idle");
  assert.equal(saved.problems[0].proof.correct[0], "3d2c");
  assert.match(labels[0], /必死問題の作成/);
  const state = JSON.parse(readFileSync(files.stateFile, "utf8"));
  assert.equal(state.rounds, 1); assert.equal(state.accepted, 1); assert.equal(state.duplicates, 3);
  const log = readFileSync(files.composedFile.replace(/\.json$/, ".compose-log.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.equal(log.at(-1).type, "summary");
  // 2回目は3手必至、3回目は手筋からの配置。既存の問題と重複するので増えない
  await idle.step(null);
  assert.equal(idle.state.last.mode, "introduction");
  await idle.step(null);
  assert.equal(JSON.parse(readFileSync(files.composedFile, "utf8")).problems.length, 1);
  assert.equal(idle.state.last.tactical, true);
});

test("止める指示で回を終え、無効なら作らない", async () => {
  const files = setup();
  const off = new HisshiComposeIdle({ ...files, enabled: () => false, workerUrl: new URL("./fixtures/hisshi-compose-fake-worker.mjs", import.meta.url) });
  assert.equal(await off.step(null), false);
  const idle = new HisshiComposeIdle({ ...files, workers: 1, roundSeconds: 60, workerUrl: new URL("../workers/hisshi-compose-worker.mjs", import.meta.url) });
  const controller = new AbortController();
  const running = idle.step(controller.signal);
  setTimeout(() => controller.abort(), 300);
  const started = Date.now();
  assert.equal(await running, true);
  assert.ok(Date.now() - started < 20_000, "止める指示で早く終わる");
  assert.equal(idle.state.last.aborted, true);
});

test("採点の最低点に届かない候補は保存しない", async () => {
  const files = setup();
  const idle = new HisshiComposeIdle({ ...files, workers: 1, roundSeconds: 5, minScore: 99, workerUrl: new URL("./fixtures/hisshi-compose-fake-worker.mjs", import.meta.url), introductionWorkerUrl: fakeIntroduction });
  await idle.step(null);
  assert.equal(idle.state.last.added, 0);
  assert.equal(idle.state.last.lowScore, 2, "同じ候補が2回届く");
  // 採らなかった候補は、3手必至の逆算の元として1件だけ残す
  const sourcesFile = join(files.dir, "introduction-sources.json");
  const spare = JSON.parse(readFileSync(sourcesFile, "utf8")).sources;
  assert.equal(spare.length, 1);
  assert.equal(spare[0].reason, "low-score");
  assert.ok(spare[0].score, "1手必死の採点を残す（3手必至の採点に使う）");
  // 次の3手必至の回で、同梱の問題と一緒に元として試し、試した元はファイルから外す
  await idle.step(null);
  assert.equal(idle.state.last.mode, "introduction");
  assert.ok(idle.state.introductionTried.includes(spare[0].id));
  assert.ok(idle.state.introductionTried.includes("hisshi-base"));
  assert.equal(JSON.parse(readFileSync(sourcesFile, "utf8")).sources.length, 0);
});

test("出題するのは、同梱の問題と、今の採用の条件を満たす作った問題だけ", async () => {
  const files = setup();
  const score = (value, tags) => ({ score: value, tags, points: {}, features: {} });
  writeFileSync(files.composedFile, JSON.stringify({ problems: [
    { id: "hisshi-lesson", sfen: "a", score: score(2, ["二つの詰めろ", "捨て駒"]) },
    { id: "hisshi-plain", sfen: "b", score: score(3, ["二つの詰めろ", "紛れ"]) },
  ] }));
  const all = await loadHisshiProblems(files);
  assert.equal(all.problems.length, 3, "重複判定と逆算には全部使う");
  assert.deepEqual(visibleHisshiProblems(all).map((problem) => problem.id), ["hisshi-base", "hisshi-lesson"]);
});
