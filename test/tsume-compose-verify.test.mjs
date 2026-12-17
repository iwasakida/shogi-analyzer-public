import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { COMPOSE_PLIES, COMPOSE_VERIFY_VERSION, inspectComposition, ruleVersionFor, verifyComposition } from "../lib/tsume-compose-verify.mjs";
import { normalizeComposedSfen, saveComposedProblem } from "../lib/tsume-compose-records.mjs";
import { TsumeComposeIdle } from "../lib/tsume-compose-idle.mjs";
import { TsumeComposeManager } from "../lib/tsume-compose-manager.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { handleTsumeApi } from "../lib/tsume-api.mjs";

// 収録第1問（6skl/6l2/7B1/6N2/7N1/... 持駒金）を最低限の効き駒にした形（3二香→歩、持駒金→銀。同じ詰み筋）。
const source = { sfen: "6skl/6p2/7B1/6N2/7N1/9/9/9/K8 b S2rb4g2s2n3l17p 1", solution: ["2e1c", "1a1c", "S*1b"] };
// 9五に玉方の歩を足す。外しても同じ作品なので不要駒。
const withExtraPawn = source.sfen.replace(/^((?:[^/]*\/){4})7N1/, "$1p6N1").replace("17p", "16p");
const inspect = async (input) => inspectComposition(input);
const goodEngine = (calls = []) => async ({ sfen, maxPly, timeoutMs }) => { calls.push({ sfen, maxPly, timeoutMs }); return { pv: sfen === source.sfen ? source.solution : [], engineName: "test-engine", engineVersion: "1" }; };
const tempStore = (t) => { const dir = mkdtempSync(join(tmpdir(), "tsume-compose-verify-")); const store = createTsumeStore(join(dir, "tsume.sqlite")); t.after(() => store.close()); return { dir, store }; };

test("不要駒: 外しても同じ手数の作品として成り立つ駒を検出する", () => {
  assert.notEqual(withExtraPawn, source.sfen);
  const clean = inspectComposition({ sfen: source.sfen, solution: source.solution, ply: 3 });
  assert.equal(clean.ok, true); assert.equal(clean.pieces.some((piece) => piece.holds), false);
  const extra = inspectComposition({ sfen: withExtraPawn, solution: source.solution, ply: 3 });
  assert.deepEqual(extra.pieces.filter((piece) => piece.holds).map((piece) => [piece.name, piece.piece]), [["9五", "p"]]);
});

test("不要駒のある作品は不合格。解析ソフトを使う前に内部判定で落とす", async () => {
  const calls = [];
  const result = await verifyComposition({ sfen: withExtraPawn, solution: source.solution, ply: 3 }, { engineSolve: goodEngine(calls), inspect });
  assert.equal(result.status, "failed"); assert.ok(result.failures.includes("unnecessary-piece"));
  assert.deepEqual(result.internal.unnecessaryPieces, [{ name: "9五", piece: "p", side: "defender" }]);
  assert.equal(calls.length, 0);
});

test("合格した作品には版・解析ソフト・各駒の照合結果が残る。駒ごとの解析は約2秒", async () => {
  const calls = [];
  const result = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 }, { engineSolve: goodEngine(calls), inspect });
  assert.equal(result.status, "checked"); assert.equal(result.verifyVersion, COMPOSE_VERIFY_VERSION); assert.ok(result.ruleVersion); assert.ok(result.checkedAt);
  assert.equal(result.engine.name, "test-engine"); assert.equal(result.lineValid, true);
  assert.ok(result.mainLine.probes > 0);
  assert.equal(calls[0].timeoutMs, 20_000); assert.ok(calls.slice(1).every((call) => call.timeoutMs === 2000 && call.maxPly <= 3));
});

test("解析ソフトの未接続・時間切れ・停止は不合格でなく未完了", async () => {
  const input = { sfen: source.sfen, solution: source.solution, ply: 3 };
  assert.deepEqual((await verifyComposition(input, { inspect })).pending, ["engine-unavailable"]);
  const timeout = await verifyComposition(input, { inspect, engineSolve: async () => { throw Object.assign(new Error("t"), { code: "TIMEOUT" }); } });
  assert.equal(timeout.status, "incomplete"); assert.ok(timeout.pending.includes("engine-timeout")); assert.deepEqual(timeout.failures, []);
  const stopped = await verifyComposition(input, { inspect, engineSolve: async () => { throw Object.assign(new Error("d"), { code: "ENGINE_DISCONNECTED" }); } });
  assert.equal(stopped.status, "incomplete"); assert.ok(stopped.pending.includes("engine-unavailable"));
  const slow = await verifyComposition(input, { inspect: async () => ({ ok: false, reason: "timeout", incomplete: true }), engineSolve: goodEngine() });
  assert.equal(slow.status, "incomplete");
});

test("内部判定が詰まないとした局面を解図器が詰むとしたら食い違いとして未完了", async () => {
  const fake = async () => ({ ok: true, reason: null, pv: source.solution, quality: { score: 1 }, pieceCount: 8, degradable: [],
    pieces: [{ square: "9,5", name: "9五", piece: "p", side: "defender", holds: false, reason: "no-mate-in-3", sfen: source.sfen, solver: { status: "mate", distance: 3 } }] });
  const result = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 }, { inspect: fake, engineSolve: goodEngine() });
  assert.equal(result.status, "incomplete"); assert.ok(result.pending.includes("engine-conflict")); assert.equal(result.pieces[0].conflict, true);
});

test("自作局面は先手番にそろえ、攻方玉がなければ隅に置く", () => {
  const noKing = source.sfen.replace("/K8 ", "/9 ");
  const normalized = normalizeComposedSfen(noKing.replace(" b ", " w "));
  assert.ok(normalized); assert.match(normalized.sfen, / b /); assert.match(normalized.sfen.split(" ")[0], /K/);
  assert.equal(normalizeComposedSfen("broken"), null);
});

test("作品1件に検証の要約を持たせ、履歴は別に残し、削除できる", (t) => {
  const { store } = tempStore(t);
  const verification = { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: "1.5.0", scoreVersion: "1.5.0", engine: { name: "e", version: "1" }, failures: [], pending: [], internal: { quality: { score: 9 } } };
  const saved = saveComposedProblem(store, { sfen: source.sfen, solution: source.solution, ply: 3, origin: "manual", sourceId: "manual-1", verification, hold: "awaiting-review" });
  assert.equal(saved.verifiedStatus, "rejected"); assert.equal(saved.verificationReason, "awaiting-review");
  assert.equal(saved.conditions.compose.origin, "manual"); assert.equal(saved.conditions.compose.latest.status, "checked"); assert.equal(saved.conditions.compose.latest.engine, "e");
  store.recordComposeVerification(saved.id, { ...verification, status: "failed", failures: ["unnecessary-piece"] });
  assert.equal(store.get(saved.id).conditions.compose.latest.status, "failed");
  assert.equal(store.get(saved.id).conditions.compose.origin, "manual");
  assert.equal(store.listComposeVerifications(saved.id).length, 2);
  assert.equal(store.deleteComposeProblem(saved.id), true); assert.equal(store.get(saved.id) ?? null, null);
  assert.equal(store.listComposeVerifications(saved.id).length, 0);
});

const api = async (route, body, options) => {
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)]); req.method = body === undefined ? "GET" : "POST";
  let status, payload; const res = { writeHead(value) { status = value; }, end(value) { payload = JSON.parse(value); } };
  await handleTsumeApi(req, res, new URL(`http://localhost/api/tsume/${route}`), options);
  return { status, body: payload };
};

test("自作の登録は検証結果つきで保存し、不合格なら出題しない。不合格はまとめて停止・削除できる", async (t) => {
  const { store } = tempStore(t);
  const options = { store, composeVerifier: (item) => verifyComposition(item, { engineSolve: goodEngine(), inspect }) };
  const bad = await api("compose-manual", { sfen: withExtraPawn, solution: source.solution.join(" "), ply: 3 }, options);
  assert.equal(bad.status, 201); assert.equal(bad.body.verification.status, "failed"); assert.equal(bad.body.problem.verificationReason, "verification-failed");
  assert.equal((await api("compose-manual", { sfen: withExtraPawn, ply: 3 }, options)).status, 409);
  const good = await api("compose-manual", { sfen: source.sfen, ply: 3 }, { ...options, composeVerifier: async () => ({ status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, failures: [], pending: [] }) });
  assert.equal(good.status, 201); assert.equal(store.get(good.body.problem.id).verifiedStatus, "verified");
  assert.deepEqual(good.body.problem.solution, []); // 解答を省くと内部判定の手順（ここでは検証の差し替えで空）を使う
  // 条件が変わって再検証で不合格になった、出題中の作品
  store.recordComposeVerification(good.body.problem.id, { status: "failed", failures: ["unnecessary-piece"], pending: [] });
  const excluded = await api("compose-failures", { action: "exclude" }, options);
  assert.equal(excluded.body.count, 1); assert.equal(store.get(good.body.problem.id).verificationReason, "verification-failed");
  const deleted = await api("compose-failures", { action: "delete" }, options);
  assert.equal(deleted.body.count, 2); assert.equal(store.get(bad.body.problem.id) ?? null, null);
  assert.equal((await api("compose-manual", { sfen: source.sfen, solution: "bad move", ply: 3 }, options)).status, 400);
});

test("全手数の一括再検証で不合格を出題停止し、合格・不合格・未完了を数える", async (t) => {
  const { dir, store } = tempStore(t);
  const verification = { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, failures: [], pending: [] };
  const first = saveComposedProblem(store, { sfen: source.sfen, solution: source.solution, ply: 3, origin: "manual", sourceId: "a", verification });
  const second = saveComposedProblem(store, { sfen: withExtraPawn, solution: source.solution, ply: 3, origin: "manual", sourceId: "b", verification });
  const compose = new TsumeComposeManager({ directory: join(dir, "compose") });
  const composeVerifier = async (item) => item.sfen === source.sfen ? { ...verification } : { ...verification, status: "failed", failures: ["unnecessary-piece"] };
  const started = await api("compose-batch", { ply: "all", onFail: "exclude" }, { store, compose, composeVerifier });
  assert.equal(started.status, 202);
  for (let i = 0; i < 100 && compose.getBatch().status === "running"; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
  const batch = compose.getBatch();
  assert.deepEqual([batch.status, batch.total, batch.checked, batch.failed, batch.incomplete], ["done", 2, 1, 1, 0]);
  assert.equal(store.get(first.id).verifiedStatus, "verified");
  assert.equal(store.get(second.id).verificationReason, "verification-failed");
});

test("未操作時の作成: 上位候補だけ検証し、合格はそのまま出題する", async (t) => {
  const { dir, store } = tempStore(t);
  const verified = [];
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store,
    generate: async ({ ply }) => ({ candidates: [
      { sfen: withExtraPawn, solution: source.solution, pieces: 9, score: 20 },
      { sfen: source.sfen, solution: source.solution, pieces: 8, score: 12, attackerKing: source.attackerKing },
      { sfen: source.sfen, solution: source.solution, pieces: 8, score: 30, condition15Review: true },
    ].map((item) => ({ ...item, matePly: ply })) }),
    verify: async (item) => { verified.push(item.sfen); return item.sfen === source.sfen ? { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] } : { status: "failed", failures: ["unnecessary-piece"], pending: [] }; } });
  assert.equal(await idle.step(), false);
  await idle.setSettings({ enabled: true, plies: [3] });
  assert.equal(await idle.step(), true);
  assert.deepEqual(verified, [withExtraPawn, source.sfen]);
  const state = idle.getState();
  assert.deepEqual([state.rounds, state.saved, state.failed], [1, 1, 1]);
  const saved = store.get(state.last.saved);
  assert.equal(saved.verifiedStatus, "verified"); assert.equal(saved.conditions.compose.origin, "idle");
  assert.equal(idle.staleProblem(), null, "現在の版で合格した作品は再検証しない");
  assert.equal((await new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store }).setSettings({})).enabled, true);
  await assert.rejects(idle.setSettings({ plies: [4] }), /手数/);
});

test("未操作時の再検証: 版が古い作品から1問ずつ確かめ、不合格は出題停止・合格は出題に戻す", async (t) => {
  const { dir, store } = tempStore(t);
  const old = { status: "checked", verifyVersion: "1.0.0", ruleVersion: "0", failures: [], pending: [] };
  const good = saveComposedProblem(store, { sfen: source.sfen, solution: source.solution, ply: 3, origin: "manual", sourceId: "a", verification: old, hold: "verification-failed" });
  const bad = saveComposedProblem(store, { sfen: withExtraPawn, solution: source.solution, ply: 3, origin: "manual", sourceId: "b", verification: old });
  let generated = 0;
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, generate: async () => { generated += 1; return { candidates: [] }; },
    verify: async (item) => item.sfen === source.sfen ? { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] }
      : { status: "failed", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: ["variation-same-length"], pending: [] } });
  await idle.setSettings({ enabled: true, plies: [3] });
  idle.state.timeSplit = { compose: 0, review: 1e12 }; // 良問の採点の見直し（5割）はこのテストの対象外
  assert.equal(await idle.step(), true); assert.equal(generated, 0, "再検証から始める");
  assert.equal(await idle.step(), true); assert.equal(generated, 0, "再検証は続けて行う");
  assert.equal(await idle.step(), true); assert.equal(generated, 1, "再検証が尽きたら新規作成");
  assert.equal(store.get(good.id).verifiedStatus, "verified");
  assert.equal(store.get(bad.id).verificationReason, "verification-failed");
  assert.deepEqual([idle.getState().rechecked, idle.getState().retired], [2, 1]);
  assert.equal(await idle.step(), true); assert.equal(generated, 2);
});

const okInspect = (pv) => async () => ({ ok: true, reason: null, pv, quality: { score: 1 }, pieceCount: 8, degradable: [], pieces: [] });

test("3手詰以上で手筋がなければ解析ソフトを使う前に不合格", async () => {
  const sfen = "8k/5SBgl/7Lg/8B/9/9/9/9/K8 b 2r2g3s4n2l18p 1";
  const pv = ["2c2b+", "1a2b", "G*2a"];
  let calls = 0;
  const result = await verifyComposition({ sfen, solution: pv, ply: 3 }, { inspect: okInspect(pv), engineSolve: async () => { calls++; return { pv }; } });
  assert.equal(result.status, "failed"); assert.equal(result.reason, "no-technique"); assert.deepEqual(result.failures, ["no-technique"]);
  assert.equal(calls, 0);
});

test("手筋のない旧作品は未操作時の再検証でも出題に戻さない", async (t) => {
  const { dir, store } = tempStore(t);
  const sfen = "8k/5SBgl/7Lg/8B/9/9/9/9/K8 b 2r2g3s4n2l18p 1";
  const pv = ["2c2b+", "1a2b", "G*2a"];
  const old = { status: "checked", verifyVersion: "2.1.0", ruleVersion: ruleVersionFor(3), failures: [], pending: [] };
  const saved = saveComposedProblem(store, { sfen, solution: pv, ply: 3, origin: "manual", sourceId: "plain", verification: old, hold: "verification-failed" });
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, generate: async () => ({ candidates: [] }),
    verify: (item) => verifyComposition(item, { inspect: okInspect(pv) }) });
  await idle.setSettings({ enabled: true, plies: [3] });
  assert.equal(await idle.step(), true);
  assert.equal(store.get(saved.id).verifiedStatus, "rejected");
  assert.deepEqual(store.get(saved.id).conditions.compose.latest.failures, ["no-technique"]);
});

test("逃れ: 解析ソフトが詰みを見つけない応手は解図器で確かめ、詰まなければ不合格", async () => {
  // 残り1手の確認は解図器が直接決める（解析ソフトを使わない）ので、解析ソフトの読み違いを試せる5手詰で確かめる
  const five = { sfen: "9/7sk/9/7R1/9/9/9/9/K8 b R2S2b4gs4n4l18p 1", solution: ["S*1c", "2b1c", "S*2a", "1b1a", "R*1b"] };
  const input = { sfen: five.sfen, solution: five.solution, ply: 5 };
  const calls = [];
  const engineSolve = async ({ sfen, maxPly }) => { calls.push(maxPly); return { pv: sfen === five.sfen ? five.solution : [] }; };
  const escaped = await verifyComposition(input, { inspect, engineSolve, confirm: async ({ mode }) => ({ status: mode === "solve" ? "nomate" : "nomate" }) });
  assert.equal(escaped.status, "failed"); assert.ok(escaped.failures.includes("engine-escape"));
  const fine = await verifyComposition(input, { inspect, engineSolve, confirm: async ({ mode }) => ({ status: mode === "solve" ? "mate" : "nomate" }) });
  assert.equal(fine.status, "checked"); assert.ok(fine.mainLine.probes > 0);
  const unsure = await verifyComposition(input, { inspect, engineSolve: async ({ sfen }) => ({ pv: sfen === five.sfen ? five.solution : ["dummy"] }), confirm: async () => ({ status: "unknown" }) });
  assert.notEqual(unsure.status, "failed");
  assert.ok(!calls.includes(1), "残り1手の確認は解析ソフトに聞かない（詰まないときに時間切れまで待つため）");
});

test("未操作時の作成: 保存実績の良い手数から作り、見た目が似た候補は検証しない", async (t) => {
  const { dir, store } = tempStore(t);
  const asked = [], verified = [];
  saveComposedProblem(store, { sfen: source.sfen, solution: source.solution, ply: 3, origin: "manual", sourceId: "seed", verification: { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] } });
  store.verifiedComposedCounts = () => new Map([[3, 2]]);
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store,
    generate: async ({ ply }) => { asked.push(ply); return { candidates: [{ sfen: source.sfen.replace(/ [bw] /, " w "), solution: source.solution, pieces: 9, score: 20, matePly: ply }, { sfen: withExtraPawn, solution: source.solution, pieces: 9, score: 10, matePly: ply }] }; },
    verify: async (item) => { verified.push(item.sfen); return { status: "failed", failures: ["x"], pending: [] }; } });
  await idle.setSettings({ enabled: true, plies: [3, 5] });
  idle.state.byPly = { 3: { rounds: 10, ms: 10 * 3_600_000, candidates: 0, verified: 0, saved: 0 }, 5: { rounds: 1, ms: 300_000, candidates: 9, verified: 1, saved: 1 } };
  idle.state.lastRun = { 3: 0, 5: 0 };
  idle.state.timeSplit = { compose: 0, review: 1e12 }; // 良問の採点の見直し（5割）はこのテストの対象外
  assert.equal(await idle.step(), true);
  assert.equal(asked[0], 5, "10時間で0問の3手より、実績のある5手から作る");
  assert.deepEqual(verified, [], "既存の作品とほぼ同じ見た目の候補は検証へ進めない");
});

test("1手詰も作成・検証できる", async () => {
  const one = { sfen: "4k1Gb1/2+R6/9/9/9/9/9/9/K8 b Nrb3g4s3n4l18p 1", solution: ["N*6c"] };
  const engine = async ({ sfen }) => ({ pv: sfen === one.sfen ? one.solution : [], engineName: "test-engine", engineVersion: "1" });
  const result = await verifyComposition({ ...one, ply: 1 }, { engineSolve: engine, inspect });
  assert.equal(result.status, "checked", JSON.stringify(result.failures));
  assert.deepEqual(result.internal.pv, one.solution);
  assert.ok(COMPOSE_PLIES.includes(1));
});

test("未操作時の作成: 3手詰以上は手筋のない候補を検証せず、既定は夜間向けに長く・多めに検証する", async (t) => {
  const { dir, store } = tempStore(t);
  const verified = [];
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store,
    generate: async ({ ply, seconds, limit }) => { verified.push(`gen:${ply}:${seconds}:${limit}`); return { candidates: [{ sfen: "8k/6G2/9/9/5B3/9/9/9/K8 b - 1", solution: ["4e3d"], pieces: 9, score: 5, matePly: ply }] }; },
    verify: async (item) => { verified.push(item.sfen); return { status: "failed", failures: ["x"], pending: [] }; } });
  await idle.setSettings({ enabled: true, plies: [3] });
  assert.equal(idle.getState().seconds, 300); assert.equal(idle.getState().verifyPerRound, 5);
  assert.equal(await idle.step(), true);
  assert.deepEqual(verified, ["gen:3:300:100"], "手筋のない候補は検証へ進めない");
  await idle.setSettings({ plies: [5] });
  assert.equal(await idle.step(), true);
  assert.deepEqual(verified, ["gen:3:300:100", "gen:5:300:100"]);
});

test("未操作時の作成: 実績の低い手数も一定ラウンドごとに1回は回す", async (t) => {
  const { dir, store } = tempStore(t);
  store.verifiedComposedCounts = () => new Map([[3, 2]]);
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, generate: async () => ({ candidates: [] }), verify: async () => ({}) });
  await idle.setSettings({ enabled: true, plies: [3, 9] });
  idle.state.byPly = { 3: { rounds: 5, ms: 1_000_000, saved: 5 }, 9: { rounds: 5, ms: 5 * 3_600_000, saved: 0 } };
  idle.state.rounds = 20; idle.state.lastRun = { 3: 19, 9: 5 };
  assert.equal(idle.shortestPly(), 9, "10ラウンド以上回っていない9手を探索のため回す");
  // 長い手数の時間が8割に届いていれば、短い手数（3手）を回す。
  const { STRATEGY_VERSION } = await import("../lib/tsume-compose-pipeline.mjs");
  idle.state.lastRun = { 3: 19, 9: 15 }; idle.state.roundLog = [{ ply: 9, saved: 0, totalMs: 300_000, strategy: STRATEGY_VERSION }];
  assert.equal(idle.shortestPly(), 3);
});

test("未操作時の作成: 検証で不合格になった局面は、再び候補に出ても検証しない（再起動後も）", async (t) => {
  const { dir, store } = tempStore(t);
  const verified = [];
  const make = () => new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store,
    generate: async ({ ply }) => ({ candidates: [{ sfen: "4pp3/2SSks3/9/4NS3/9/9/9/9/K8 b 2r2b4g3n4l16p 1", solution: ["6b6a"], pieces: 9, score: 5, techniqueScore: 3, matePly: ply }] }),
    verify: async (item) => { verified.push(item.sfen); return { status: verified.length === 1 ? "failed" : "incomplete", failures: ["x"], pending: [] }; } });
  const first = make();
  await first.setSettings({ enabled: true, plies: [1] });
  await first.step(); await first.step();
  assert.equal(verified.length, 1, "不合格の局面は同じ回の次のラウンドで検証されない");
  const second = make();
  await second.setSettings({ enabled: true, plies: [1] });
  await second.step();
  assert.equal(verified.length, 1, "再起動後も検証されない");
});

test("本手順の照合が時間不足で合わないときは、検証をやり直す前に4倍の時間でその場で照合し直す", async () => {
  const calls = [];
  const slowEngine = async ({ sfen, maxPly, timeoutMs }) => { calls.push({ sfen, maxPly, timeoutMs });
    return { pv: sfen === source.sfen && timeoutMs >= 80_000 ? source.solution : sfen === source.sfen && maxPly === 3 && calls.length === 1 ? [] : sfen === source.sfen ? source.solution : [], engineName: "test-engine", engineVersion: "1" }; };
  const result = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 }, { engineSolve: slowEngine, inspect });
  assert.equal(result.status, "checked"); assert.equal(result.lineValid, true);
  assert.deepEqual(calls.slice(0, 2).map((call) => call.timeoutMs), [20_000, 80_000]);
});

test("照合だけが合わなかった前回の結果があれば、やり直しでは照合だけを確かめる（不要駒・余詰めの確認は前回の結果を使う）", async () => {
  const neverEngine = async () => ({ pv: [], engineName: "test-engine", engineVersion: "1" });
  const first = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 }, { engineSolve: neverEngine, inspect });
  assert.equal(first.status, "incomplete"); assert.deepEqual(first.pending, ["engine-line-mismatch"]);
  const previous = { ...first, sfen: source.sfen, solution: source.solution };
  let inspected = 0; const calls = [];
  const retried = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 },
    { engineSolve: goodEngine(calls), inspect: async (input) => { inspected += 1; return inspectComposition(input); }, previous });
  assert.equal(retried.status, "checked"); assert.equal(retried.lineOnly, true); assert.equal(inspected, 0);
  assert.equal(calls.length, 1, "照合1回だけ"); assert.deepEqual(retried.pieces, first.pieces);
  // 別の局面や、ほかの未完了・不合格がある結果は使わない
  const other = await verifyComposition({ sfen: source.sfen, solution: source.solution, ply: 3 }, { engineSolve: goodEngine(), inspect, previous: { ...previous, pending: ["engine-line-mismatch", "piece-analysis-incomplete"] } });
  assert.notEqual(other.lineOnly, true);
});
