import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { TsumeComposeIdle } from "../lib/tsume-compose-idle.mjs";
import { findComposedDuplicate, indexComposedPositions } from "../lib/tsume-compose-records.mjs";
import { COMPOSE_VERIFY_VERSION, lineOnlyRetry, ruleVersionFor, scoreVersionFor } from "../lib/tsume-compose-verify.mjs";
import { MULTI_PLY_EASY_SCORE, multiPlyQuality, rankByTechniques } from "../lib/tsume-compose-techniques.mjs";
import { qualityFloor } from "../lib/tsume-compose-review.mjs";

const candidates = rankByTechniques(JSON.parse(readFileSync(new URL("../data/tsume-composed-3.json", import.meta.url))).problems).filter(item => item.techniqueScore > 0 && item.pieces >= 7 && item.score >= qualityFloor(3) && multiPlyQuality(item.sfen, item.solution).score >= MULTI_PLY_EASY_SCORE).slice(0, 10);
const checked = { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] };
function setup(t, generate, verify) {
  const dir = mkdtempSync(join(tmpdir(), "compose-carry-")), store = createTsumeStore(join(dir, "tsume.sqlite"));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const make = () => new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, generate, verify });
  return { make, dir, store };
}

test("候補の選別は作品一覧を一度だけ読み、左右反転の重複も見つける", async (t) => {
  const { make, store } = setup(t);
  const saved={sfen:"8k/9/9/9/9/9/9/9/K8 b G 1"};
  const mirrored="k8/9/9/9/9/9/9/9/8K b G 1";
  assert.equal(findComposedDuplicate({get:()=>null},mirrored,indexComposedPositions([saved])),saved);
  let lists=0;
  const list=store.list;
  store.list=(...args)=>{lists++;return list(...args);};
  const idle=make();
  const selected=await idle.usableCandidates(candidates.slice(0,2),3);
  assert.equal(selected.length,2);
  assert.equal(lists,1);
});

test("合格後の未検証候補を再起動後に使い、新規生成しない", async (t) => {
  let generated = 0, verified = 0;
  const { make } = setup(t, async () => { generated++; return { candidates }; }, async () => { verified++; return checked; });
  const first = make();
  await first.setSettings({ enabled: true, plies: [3] });
  await first.step();
  assert.equal(first.state.saved, 1);
  assert.equal(first.getState().pendingCounts[3], candidates.length - 1);
  const second = make();
  await second.loaded;
  await second.step();
  assert.equal(generated, 1);
  assert.equal(verified, 2);
  assert.equal(second.state.saved, 2);
  assert.equal(second.state.generated, candidates.length, "再利用を生成件数へ二重計上しない");
  assert.ok(second.state.last.reused > 0);
});

test("検証中の中断でも候補は保存され、再開時に再検証する", async (t) => {
  const controller = new AbortController();
  let generated = 0, calls = 0;
  const { make, dir } = setup(t, async () => { generated++; return { candidates: [candidates[0]] }; }, async () => {
    calls++;
    assert.equal(JSON.parse(readFileSync(join(dir, "idle.json"))).pendingCandidates[3].length, 1);
    if (calls === 1) controller.abort();
    return checked;
  });
  const first = make();
  await first.setSettings({ enabled: true, plies: [3] });
  await assert.rejects(first.step(controller.signal), { name: "AbortError" });
  const resumed = make(); await resumed.loaded; await resumed.step();
  assert.equal(generated, 1); assert.equal(calls, 2); assert.equal(resumed.state.saved, 1);
  assert.equal(resumed.getState().pendingCounts[3], 0);
});

test("未完了候補は24時間待ち、同じ候補の再生成でも即時再試行しない", async (t) => {
  let calls = 0;
  const { make } = setup(t, async () => ({ candidates: [candidates[0]] }), async () => { calls++; return { status: "incomplete", pending: ["engine-timeout"] }; });
  const idle = make(); await idle.setSettings({ enabled: true, plies: [3] });
  await idle.step(); await idle.step();
  assert.equal(calls, 1);
  assert.equal(idle.state.pendingCandidates[3].length, 1);
  idle.state.pendingCandidates[3][0].retryAt = Date.now() - 1;
  await idle.step(); assert.equal(calls, 2);
});

test("やり直しの候補だけでも新しい候補を作って先に検証し、未完了が3回続いた候補は捨てる", async (t) => {
  let generated = 0; const order = [];
  const { make } = setup(t, async () => { generated++; return { candidates: generated === 1 ? [candidates[0]] : [candidates[generated - 1]] }; }, async (item) => {
    order.push(item.sfen); return item.sfen === candidates[0].sfen ? { status: "incomplete", pending: ["engine-timeout"] } : { status: "failed", failures: ["no-mate"] };
  });
  const idle = make(); await idle.setSettings({ enabled: true, plies: [11] });
  idle.usableCandidates = async items => items;
  await idle.step();
  for (let round = 2; round <= 3; round += 1) {
    idle.state.pendingCandidates[11].find(entry => entry.item.sfen === candidates[0].sfen).retryAt = 0;
    await idle.step();
    assert.equal(generated, round, "やり直しの候補があっても作成する");
    assert.deepEqual(order.slice(-2), [candidates[round - 1].sfen, candidates[0].sfen], "新しい候補を先に検証する");
  }
  assert.equal(idle.getState().pendingCounts[11], 0, "3回目の未完了で捨てる");
  assert.ok((await idle.rejectedKeys()).size >= 1);
});

test("古い条件版の候補は破棄し、重複と不合格を持ち越さない", async (t) => {
  let generated = 0, calls = 0;
  const { make } = setup(t, async () => { generated++; return { candidates: [candidates[0], candidates[0]] }; }, async () => { calls++; return { status: "failed", failures: ["no-mate"] }; });
  const idle = make(); await idle.setSettings({ enabled: true, plies: [3] });
  idle.state.pendingCandidates = { 3: [{ item: candidates[1], version: "old" }] };
  await idle.step();
  assert.equal(generated, 1); assert.equal(calls, 1); assert.equal(idle.getState().pendingCounts[3], 0);
  await idle.step(); assert.equal(calls, 1);
});

test("長手数も検証待ちを持ち越し、再試行の探索予算を増やす", async (t) => {
  const budgets = [];
  const { make } = setup(t, async () => ({ candidates: [candidates[0]] }), async (_item, options) => {
    budgets.push(options.nodeLimit);
    return { status: 'incomplete', pending: ['node-limit'] };
  });
  const first = make(); await first.setSettings({ enabled: true, plies: [11] });
  // ここでは選別・将棋の正当性ではなく、長手数の待ち行列と予算を検証する。
  first.usableCandidates = async items => items;
  await first.step();
  assert.equal(first.state.pendingCandidates[11].length, 1);
  const second = make(); await second.loaded;
  second.usableCandidates = async items => items;
  second.state.pendingCandidates[11][0].retryAt = 0;
  await second.step();
  assert.deepEqual(budgets, [300_000, 600_000]);
});

test("作成途中のチェックポイントは中断前に保存され、出題せずに素材として使える", async (t) => {
  const { PIPELINE_VERSION, pipelineState } = await import('../lib/tsume-compose-pipeline.mjs');
  const controller = new AbortController();
  const { make } = setup(t, async (_input, _signal, checkpoint) => {
    const shard = pipelineState(); shard.materials = [{ ...candidates[0], matePly: 11 }];
    shard.pending = [{ item: candidates[1] }];
    await checkpoint({ work: { version: PIPELINE_VERSION, shards: [shard] }, events: [{ stage: 'test-checkpoint' }] });
    controller.abort(); throw new DOMException('Paused', 'AbortError');
  }, async () => { throw new Error('検証は呼ばれない'); });
  const first = make(); await first.setSettings({ enabled: true, plies: [11] });
  await assert.rejects(first.step(controller.signal), { name: 'AbortError' });
  const second = make(); await second.loaded;
  assert.deepEqual(second.sources(13), [candidates[0].sfen]);
  assert.equal(second.state.saved, 0);
  assert.equal(second.getState().generationPendingCounts[11], 1);
  second.state.generationWork[11].version = 'old';
  assert.deepEqual(second.sources(13), []);
});

test("手数は直近の実績で選び、累計で多くても保存が止まった手数を選び続けない", async (t) => {
  const { make } = setup(t, async () => ({ candidates: [] }), async () => { throw new Error('検証は呼ばれない'); });
  const idle = make();
  idle.store.list = ({ matePly, offset }) => matePly === 9 && !offset
    ? Array.from({ length: 2 }, (_, i) => ({ id: `p${i}`, matePly, sfen: candidates[0].sfen, verifiedStatus: "verified" }))
    : [];
  await idle.setSettings({ enabled: true, plies: [9, 11] });
  Object.assign(idle.state, { rounds: 100, lastRun: { 9: 99, 11: 99 }, byPly: { 9: { saved: 200, ms: 36_000_000 }, 11: { saved: 0, ms: 36_000_000 } } });
  assert.equal(idle.shortestPly(), 9);
  const { STRATEGY_VERSION } = await import('../lib/tsume-compose-pipeline.mjs');
  const rounds = [...Array.from({ length: 10 }, () => ({ ply: 9, saved: 0, totalMs: 300_000 })), ...Array.from({ length: 6 }, () => ({ ply: 11, saved: 1, totalMs: 300_000 }))];
  idle.state.roundLog = rounds.map(round => ({ ...round, strategy: STRATEGY_VERSION }));
  assert.equal(idle.shortestPly(), 11);
  // 前の作成方式の回は数えない（方式を変えると逆算元を調べ直すため、使い切っていた頃の実績は当てにならない）。
  idle.state.roundLog = rounds.map(round => ({ ...round, strategy: round.ply === 9 ? 'old' : STRATEGY_VERSION }));
  assert.equal(idle.shortestPly(), 9);
  // 種づくりの回は実績に数えない。
  idle.state.roundLog = rounds.map(round => ({ ...round, strategy: STRATEGY_VERSION, ...(round.ply === 11 ? { seed: true } : {}) }));
  assert.equal(idle.shortestPly(), 9);
});

test("種づくりは、長い手数の逆算元が少なくなったら素材1件あたりの実績で評価して回し、出題しない", async (t) => {
  const { PIPELINE_VERSION } = await import('../lib/tsume-compose-pipeline.mjs');
  const { canonicalKey, problemFromSfen } = await import('../lib/tsume-compose.mjs');
  const dir = mkdtempSync(join(tmpdir(), "compose-seed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seven = Array.from({ length: 300 }, (_, i) => ({ id: `p${i}`, matePly: 7, sfen: candidates[0].sfen, verifiedStatus: "verified" }));
  const store = { list: ({ matePly, offset }) => !offset && matePly === 7 ? seven : [], get: () => null };
  const generated = [];
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async () => { throw new Error('検証は呼ばれない'); },
    generate: async (input, _signal, checkpoint) => { generated.push(input.ply); await checkpoint({ candidates: [candidates[1]], events: [] }); return { candidates: [candidates[1]], stats: {} }; } });
  await idle.setSettings({ enabled: true, plies: [7, 9] });
  Object.assign(idle.state, { rounds: 100, lastRun: { 7: 99, 9: 99 } });
  const cursors = { [canonicalKey(problemFromSfen(candidates[0].sfen))]: { cursor: 3, done: false } };
  idle.state.generationWork = { 9: { version: PIPELINE_VERSION, shards: [{ cursors }] } };
  // 元の残りは少ないが、種づくりで素材がほとんどできない実績なら、9手詰をそのまま回す。
  idle.state.seedStats = { 7: { materials: 0, ms: 36_000_000 } };
  assert.equal(idle.lowOnSources(9), true);
  assert.equal(idle.shortestPly(), 9); assert.equal(idle.seedPlies.size, 0);
  // 素材がよくでき、元1件から9手詰がよく保存される実績なら、元を使い切る前でも種づくりを先に回す。
  idle.state.seedStats = { 7: { materials: 30, ms: 3_600_000 } }; idle.state.sourceYield = { 9: { saved: 5, sourcesDone: 10 } };
  assert.equal(idle.shortestPly(), 7); assert.deepEqual([...idle.seedPlies], [7]);
  Object.values(cursors)[0].done = true;
  assert.equal(idle.exhausted(9), true);
  assert.equal(idle.shortestPly(), 7); assert.deepEqual([...idle.seedPlies], [7]);
  await idle.step();
  assert.deepEqual(generated, [7]); assert.equal(idle.state.saved, 0);
  assert.equal((idle.state.pendingCandidates[7] || []).length, 0);
  assert.equal(idle.state.roundLog.at(-1).seed, true); assert.equal(idle.state.byPly?.[7], undefined);
});

test("手数は目標数で止めず、組の中では出題数の少ない手数ほど優先して釣り合わせる", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "compose-balance-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const problems = { 9: 1000, 11: 0 };
  const store = { list: ({ matePly, offset }) => offset ? [] : Array.from({ length: problems[matePly] || 0 }, (_, i) => ({ id: `p${matePly}-${i}`, matePly, sfen: candidates[0].sfen, verifiedStatus: "verified" })), get: () => null };
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async () => ({}), generate: async () => ({ candidates: [] }) });
  await idle.setSettings({ enabled: true, plies: [9, 11] });
  // 9手詰は1時間20問、11手詰は1時間2問。9手詰が1000問あれば、11手詰（0問）を回す。
  Object.assign(idle.state, { rounds: 100, lastRun: { 9: 99, 11: 99 }, byPly: { 9: { saved: 200, ms: 36_000_000 }, 11: { saved: 20, ms: 36_000_000 } } });
  assert.equal(idle.shortestPly(), 11);
  // 9手詰が少なければ、作りやすい9手詰を回す。
  problems[9] = 10;
  assert.equal(idle.shortestPly(), 9);
});

test("1回が短い手数でも、事前値に埋もれず実際の速さで見積もる", async (t) => {
  const { STRATEGY_VERSION } = await import('../lib/tsume-compose-pipeline.mjs');
  const dir = mkdtempSync(join(tmpdir(), "compose-prior-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const problems = { 3: 342, 5: 340 };
  const store = { list: ({ matePly, offset }) => offset ? [] : Array.from({ length: problems[matePly] || 0 }, (_, i) => ({ id: `p${matePly}-${i}`, matePly, sfen: candidates[0].sfen, verifiedStatus: "verified" })), get: () => null };
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async () => ({}), generate: async () => ({ candidates: [] }) });
  await idle.setSettings({ enabled: true, plies: [3, 5] });
  Object.assign(idle.state, { rounds: 100, lastRun: { 3: 99, 5: 99 } });
  // 5手詰は1回20秒で毎回保存（180問/時）、3手詰は1回47秒で毎回保存（77問/時）。出題数は同程度なので5手詰を回す。
  // 固定の0.1時間を足すと5手詰が43問/時に見積もられ、3手詰が選ばれていた。
  const round = (ply, seconds) => ({ ply, saved: 1, totalMs: seconds * 1000, strategy: STRATEGY_VERSION });
  idle.state.roundLog = [...Array.from({ length: 30 }, () => round(3, 47)), ...Array.from({ length: 5 }, () => round(5, 20))];
  assert.equal(idle.shortestPly(), 5);
});

test("出題数が手数順に減る間は、長い手数と種づくりに時間の8割を配る", async (t) => {
  const { STRATEGY_VERSION } = await import('../lib/tsume-compose-pipeline.mjs');
  const dir = mkdtempSync(join(tmpdir(), "compose-share-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const problems = { 5: 1002, 13: 1000 };
  const store = { list: ({ matePly, offset }) => offset ? [] : Array.from({ length: problems[matePly] || 0 }, (_, i) => ({ id: `p${matePly}-${i}`, matePly, sfen: candidates[0].sfen, verifiedStatus: "verified" })), get: () => null };
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async () => ({}), generate: async () => ({ candidates: [] }) });
  await idle.setSettings({ enabled: true, plies: [5, 13] });
  // 5手詰の保存効率のほうが高いが、長い手数の時間が足りないので13手詰を回す。
  Object.assign(idle.state, { rounds: 100, lastRun: { 5: 99, 13: 99 }, byPly: { 5: { saved: 300, ms: 36_000_000 }, 13: { saved: 10, ms: 36_000_000 } } });
  assert.equal(idle.longShare(), 0);
  assert.equal(idle.shortestPly(), 13);
  const round = (ply, minutes, extra = {}) => ({ ply, saved: 0, totalMs: minutes * 60_000, strategy: STRATEGY_VERSION, ...extra });
  // 長い手数が7割なら、まだ長い手数。
  idle.state.roundLog = [round(13, 70), round(5, 30)];
  assert.equal(idle.shortestPly(), 13);
  // 長い手数が8割に届いたら、短い手数。
  idle.state.roundLog = [round(13, 80), round(5, 20)];
  assert.equal(idle.shortestPly(), 5);
  // 種づくりの回は短い手数を回していても長い手数の時間に数える。前の作成方式の回は数えない。
  idle.state.roundLog = [round(13, 50), round(11, 30, { seed: true }), round(5, 20), round(5, 500, { strategy: 'old' })];
  assert.equal(idle.longShare(), 0.8);
  assert.equal(idle.shortestPly(), 5);
  // 長い手数に回せる手数が無ければ、短い手数を回す。
  await idle.setSettings({ plies: [5] }); idle.state.roundLog = [];
  assert.equal(idle.shortestPly(), 5);
});

test("出題数の逆転は短い手数の出題用作成を優先して直す", async (t) => {
  const { make } = setup(t, async () => ({ candidates: [] }), async () => ({}));
  const idle = make();
  const problems = { 3: 1215, 5: 258, 7: 375, 9: 740, 11: 688, 13: 535 };
  idle.store.list = ({ matePly, offset, limit }) => Array.from({
    length: Math.min(limit, Math.max(0, (problems[matePly] || 0) - offset)),
  }, (_, i) => ({ id: `p${matePly}-${offset + i}`, matePly, sfen: candidates[0].sfen, verifiedStatus: "verified" }));
  await idle.setSettings({ enabled: true, plies: [3, 5, 7, 9, 11, 13] });
  Object.assign(idle.state, { rounds: 100, lastRun: Object.fromEntries(idle.state.plies.map(ply => [ply, 99])) });
  assert.equal(idle.shortestPly(), 5);
  assert.equal(idle.shortestPly(new Set([5])), 13, "補充中の手数を別のMacに貸していても、作成を続ける");
  problems[5] = 377;
  assert.equal(idle.shortestPly(), 7);
  assert.equal(idle.seedPlies.size, 0, "7手の出題用に作成する");
  problems[5] = 742; problems[7] = 741;
  assert.equal(idle.shortestPly(), 13, "7手と同数になる9手を後回しにする");
});

test("逆算元を使い切った9手以上は、探索のための回も含めて回さず、持ち越し候補があれば回す", async (t) => {
  const { PIPELINE_VERSION } = await import('../lib/tsume-compose-pipeline.mjs');
  const { canonicalKey, problemFromSfen } = await import('../lib/tsume-compose.mjs');
  const dir = mkdtempSync(join(tmpdir(), "compose-dry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const seven = [{ id: "p7", matePly: 7, sfen: candidates[0].sfen, verifiedStatus: "verified" }];
  const store = { list: ({ matePly, offset }) => !offset && matePly === 7 ? seven : [], get: () => null };
  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async () => ({}), generate: async () => ({ candidates: [] }) });
  await idle.setSettings({ enabled: true, plies: [9, 11] });
  const shard = { cursors: { [canonicalKey(problemFromSfen(candidates[0].sfen))]: { cursor: 9, done: true } }, pending: [] };
  idle.state.generationWork = { 9: { version: PIPELINE_VERSION, shards: [shard] } };
  // 9手は長く回っていない（探索の回の対象）が、元を使い切っているので11手を回す。
  Object.assign(idle.state, { rounds: 100, lastRun: { 9: 50, 11: 99 } });
  assert.equal(idle.shortestPly(), 11);
  shard.pending = [{ item: candidates[1] }];
  assert.equal(idle.shortestPly(), 9, "持ち越した候補は仕上げに回す");
});

test("本手順の照合だけが合わなかった候補は、結果を持ち越して次回に照合だけをやり直させる", async (t) => {
  const seen = [];
  const { make } = setup(t, async () => ({ candidates: [candidates[0]] }), async (item, options) => {
    seen.push(options.previous || null);
    return { status: "incomplete", failures: [], pending: ["engine-line-mismatch"], verifyVersion: COMPOSE_VERIFY_VERSION,
      ruleVersion: ruleVersionFor(11), scoreVersion: scoreVersionFor(11), ply: 11,
      internal: { pv: item.solution }, pieces: [], mainLine: { cooks: [], escapes: [] } };
  });
  const first = make(); await first.setSettings({ enabled: true, plies: [11] });
  first.usableCandidates = async items => items;
  await first.step();
  const { previous } = first.state.pendingCandidates[11][0];
  assert.equal(previous.pending[0], "engine-line-mismatch");
  assert.equal(lineOnlyRetry({ ...previous, scoreVersion: ruleVersionFor(11) }, { ...candidates[0], ply: 11 }), false,
    "旧採点の候補は点を付け直す");
  const second = make(); await second.loaded;
  second.usableCandidates = async items => items;
  second.state.pendingCandidates[11][0].retryAt = 0;
  await second.step();
  assert.equal(seen[0], null);
  assert.equal(seen[1]?.sfen, candidates[0].sfen, "前回の結果を検証に渡す");
});
