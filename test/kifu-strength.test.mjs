import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Position } from "tsshogi";
import { KifuStrengthStore, measureKifuStrength, strengthTimeControl } from "../lib/kifu-strength.mjs";

const moves = ["7g7f", "3c3d", "2g2f", "8c8d"];
const initial = new Position();
const positions = [initial.getSFEN(1)];
for (const usi of moves) {
  assert(initial.doMove(initial.createMoveByUSI(usi)));
  positions.push(initial.getSFEN(positions.length + 1));
}
const history = {
  id: "legacy-complete", savedAt: 1, blackName: "先方", whiteName: "自分",
  text: "開始日時：2026/12/07 12:00:00\n持ち時間：３分切れ負け\nまで4手で後手の勝ち",
  positions: positions.map((sfen, index) => ({ sfen, moveUsi: moves[index - 1] })),
};

test("持ち時間の表記をそろえ、秒読みと加算を区別する", () => {
  assert.equal(strengthTimeControl("持ち時間：３分切れ負け").label, "3分切れ負け");
  assert.equal(strengthTimeControl("棋戦：将棋ウォーズ (3分切れ負け)").key, "180:切れ負け:");
  assert.equal(strengthTimeControl("持ち時間：１０分＋３０秒").label, "10分＋30秒");
  assert.equal(strengthTimeControl("持ち時間：5分+5秒追加").key, strengthTimeControl("持ち時間：5分+5秒加算").key);
  assert.notEqual(strengthTimeControl("持ち時間：10分＋30秒加算").key, strengthTimeControl("持ち時間：10分\n秒読み：30秒").key);
  assert.equal(strengthTimeControl("手数----指手---------消費時間--\n*持ち時間：10分").key, "unknown");
});

test("棋力集計は手番で評価値を反転し、最善手の評価の揺れを悪手にしない", () => {
  const rows = [0, -510, 0, 500, 0].map(value => ({ score: { type: "cp", value }, choices: 20, bestMove: "other" }));
  rows[2].bestMove = moves[2];
  const result = measureKifuStrength({ moves, positions }, rows);
  assert.deepEqual(result.black.phases[0].moves, 2);
  assert.deepEqual(result.black.phases[0].bad, 1);
  assert.deepEqual(result.white.phases[0].moves, 2);
  assert.deepEqual(result.white.phases[0].bad, 1);
  assert.deepEqual(result.white.punish, [0, 1]);
  assert.deepEqual(result.black.phaseQuality[0], { points: 100, moves: 2 });
  rows[0].choices = 1;
  assert.deepEqual(measureKifuStrength({ moves, positions }, rows).black.phases[0], { moves: 1, bad: 0, loss: 0 });
});

test("段階別の採点は小さな損失、詰みの見逃し、着手前からの詰みを区別する", () => {
  const rows = [1200, 1100, 1200, 1200, 1200].map(value => ({ score: { type: "cp", value }, choices: 20, bestMove: "other" }));
  rows[2].score = { type: "mate", value: 3 };
  rows[4].score = { type: "mate", value: 1 };
  const result = measureKifuStrength({ moves, positions }, rows);
  assert.deepEqual(result.black.phaseQuality[0], { points: 0, moves: 2 });
  assert.deepEqual(result.white.phaseQuality[0], { points: 0, moves: 2 });
  assert.equal(result.black.phases[0].bad, 0);
  rows[3].score = { type: "mate", value: 2 };
  assert.deepEqual(measureKifuStrength({ moves, positions }, rows).white.phaseQuality[0], { points: 0, moves: 1 });
});

test("同じ評価値損失でも序盤は中盤・終盤より減点が大きい", () => {
  const moves = Array.from({ length: 81 }, () => "played");
  const positions = Array.from({ length: moves.length }, (_, i) => i % 2 === 0 ? "board b" : "board w");
  const rows = Array.from({ length: moves.length + 1 }, (_, i) => ({
    score: { type: "cp", value: i % 2 === 0 ? 0 : -100 }, choices: 20, bestMove: "other",
  }));
  const { black, white } = measureKifuStrength({ moves, positions }, rows);
  for (const { phaseQuality } of [black, white]) {
    assert.deepEqual(phaseQuality.map(({ points, moves }) => points / moves), [0, 60, 60]);
  }
});

test("旧履歴の全局面を再解析し、途中停止、条件変更、削除を扱う", async t => {
  const dir = await mkdtemp(join(tmpdir(), "kifu-strength-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "kifu-strength.sqlite");
  let store = new KifuStrengthStore(file);
  t.after(() => store.close());
  let records = [history, { ...history, id: "deleted", deletedAt: 5 }];
  let calls = 0;
  const analyze = (sfen, { moves: played }) => {
    assert.equal(sfen, positions[played.length]);
    assert.deepEqual(played, moves.slice(0, played.length));
    calls += 1;
    return { score: { type: "cp", value: 0 }, pv: ["7g7f"] };
  };
  const signal = new AbortController().signal, refresh = async () => records;
  const report = (profile = "v1") => store.report(records, "自分", profile);
  assert.deepEqual(report().progress, { pending: 1, complete: 0, failed: 0 });
  await store.step(records, "v1", analyze, signal, refresh);
  store.close();
  store = new KifuStrengthStore(file);
  const controller = new AbortController();
  await assert.rejects(store.step(records, "v1", async () => {
    controller.abort(); return { score: { type: "cp", value: 0 }, pv: ["7g7f"] };
  }, controller.signal, refresh), { name: "AbortError" });
  assert.equal(report().samples[0].status, "pending");
  for (let index = 0; index < 4; index += 1) await store.step(records, "v1", analyze, signal, refresh);
  assert.equal(calls, 5);
  assert.equal(report().samples[0].status, "complete");
  assert.equal(report().samples[0].metrics.won, true);
  assert.equal(report().samples[0].metrics.phases[0].moves, 2);
  store.db.prepare("UPDATE kifu_strength_games SET metrics_version = 3, metrics = '{}'").run();
  assert.deepEqual(report().samples[0].metrics.phaseQuality[0], { points: 200, moves: 2 });
  assert.equal(store.db.prepare("SELECT count(*) AS count FROM kifu_strength_positions").get().count, 5);
  assert.equal(store.report(records, "自分\n先方", "v1").samples.length, 0);
  assert.equal(await store.step(records, "v1", analyze, signal, refresh), false);
  assert.equal(report("v2").samples[0].status, "pending");
  assert.equal(store.db.prepare("SELECT count(*) AS count FROM kifu_strength_positions").get().count, 0);
  await store.step(records, "v2", analyze, signal, refresh);
  records = [];
  assert.equal(report("v2").samples.length, 0);
  assert.equal(store.db.prepare("SELECT count(*) AS count FROM kifu_strength_positions").get().count, 0);
});
