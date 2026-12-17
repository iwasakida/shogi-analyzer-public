import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reportStages } from "../scripts/report-tsume-compose.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { saveComposedProblem } from "../lib/tsume-compose-records.mjs";
import { TsumeComposeIdle } from "../lib/tsume-compose-idle.mjs";
import { planRescore, planReview, pointsKey, QUALITY_REVIEW_VERSION, qualityReviewVersionFor, REVIEW_VERSION } from "../lib/tsume-compose-review.mjs";
import { COMPOSE_VERIFY_VERSION, ruleVersionFor } from "../lib/tsume-compose-verify.mjs";
import { analyzeThreePly, buildPosition, problemFromSfen, scoreProblem } from "../lib/tsume-compose.mjs";

// 収録第1問（新ルール前の形）と、同じ詰み筋で3二香→歩・持駒金→銀にした形
const original = { sfen: "6skl/6l2/7B1/6N2/7N1/9/9/9/K8 b G2rb3g3s2n2l18p 1", solution: ["2e1c", "1a1c", "G*1b"] };
const weakened = { sfen: "6skl/6p2/7B1/6N2/7N1/9/9/9/K8 b S2rb4g2s2n3l17p 1", solution: ["2e1c", "1a1c", "S*1b"] };
const checked = { status: "checked", verifyVersion: "test", ruleVersion: "test", failures: [], pending: [] };

const setup = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tsume-review-")), store = createTsumeStore(join(dir, "tsume.sqlite"));
  t.after(() => store.close());
  const old = saveComposedProblem(store, { ...original, ply: 3, score: 5, tags: ["捨て駒", "空き王手"], origin: "idle", verification: checked });
  store.updateComposeRecord(old.id, { createdAt: "2026-11-01T00:00:00.000Z" });
  store.updateProgress(old.id, { status: "correct", attempt: true, elapsedMs: 12000 });
  const calls = [];
  const idle = (verify) => new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, verify: async (item) => { calls.push(item.sfen); return verify(item); } });
  return { store, old, calls, idle };
};
const plan = (result) => async () => result;
const label = () => {};

test("records the selected review, an incomplete result and cancellation", async (t) => {
  const { idle, old } = setup(t);
  const runner = idle(() => checked);
  await runner.setSettings({ enabled: true });
  runner.staleProblem = () => null;
  runner.review = (problem, signal, label) => TsumeComposeIdle.prototype.review.call(runner, problem, signal, label,
    plan({ ok: false, incomplete: true, reason: "node-limit" }));
  assert.equal(await runner.step(), true);
  const controller = new AbortController();
  runner.reviewDue = () => true;
  runner.review = async () => { controller.abort(); controller.signal.throwIfAborted(); };
  await assert.rejects(runner.step(controller.signal), { name: "AbortError" });
  const report = await reportStages(join(runner.stateFile, "..", "stages"));
  assert.deepEqual(report.review.decisions, { selected: 2 });
  assert.deepEqual(report.review.outcomes, { incomplete: 1, aborted: 1 });
  assert.equal(report.review.unfinishedAtEnd, 0);
  assert.equal(Object.values(report.groups).reduce((sum, group) => sum + (group.stages["review-start"] || 0), 0), 2);
  assert.equal(runner.store.get(old.id).conditions.compose.review.reason, "node-limit");
});

test("置き換えの判定: 採点の内訳が全項目同じときだけ弱い駒にし、新しい採点を返す", () => {
  const planned = planReview({ sfen: original.sfen, ply: 3 });
  assert.equal(planned.ok, true);
  const points = (sfen) => { const problem = problemFromSfen(sfen); return pointsKey(scoreProblem(problem, analyzeThreePly(buildPosition(problem))).points); };
  if (planned.replaced) {
    assert.notEqual(planned.sfen, original.sfen);
    assert.equal(points(planned.sfen), points(original.sfen));
  } else assert.equal(planned.sfen, original.sfen);
  assert.equal(typeof planned.score, "number");
});

test("置き換えられる作品は、置き換えた局面が合格なら新しい作品として保存し、挑戦記録を引き継いで元を外す", async (t) => {
  const { store, old, calls, idle } = setup(t);
  const outcome = await idle(() => checked).review(store.get(old.id), null, label, plan({ ok: true, replaced: true, ...weakened, score: 7, points: { 初手の意外性: 3 }, tags: ["捨て駒"] }));
  assert.equal(outcome, "replaced");
  assert.deepEqual(calls, [weakened.sfen], "置き換えた局面を検証する");
  const before = store.get(old.id), after = store.get(before.conditions.compose.review.replacedBy);
  assert.equal(before.verifiedStatus, "rejected"); assert.equal(before.verificationReason, "review-replaced");
  assert.equal(after.verifiedStatus, "verified"); assert.equal(after.sfen, weakened.sfen);
  assert.equal(after.conditions.score, 7); assert.deepEqual(after.conditions.points, { 初手の意外性: 3 });
  assert.deepEqual(after.conditions.tags, ["捨て駒", "空き王手"]);
  assert.equal(after.conditions.compose.replaces, old.id);
  assert.equal(after.status, "correct"); assert.equal(after.attempts, 1);
});

test("置き換えた局面と同じ作品が既にあれば不採択（検証しない）", async (t) => {
  const { store, old, calls, idle } = setup(t);
  saveComposedProblem(store, { ...weakened, ply: 3, score: 5, origin: "idle", verification: checked });
  const outcome = await idle(() => checked).review(store.get(old.id), null, label, plan({ ok: true, replaced: true, ...weakened, score: 7, points: {}, tags: [] }));
  assert.equal(outcome, "duplicate"); assert.deepEqual(calls, []);
  assert.equal(store.get(old.id).verificationReason, "review-duplicate");
});

test("置き換えた局面が不合格なら不採択。置き換えられない作品は新しい採点で検証し、合格なら点を付け直して残す", async (t) => {
  const { store, old, idle } = setup(t);
  const failed = { ...checked, status: "failed", failures: ["no-technique"] };
  assert.equal(await idle(() => failed).review(store.get(old.id), null, label, plan({ ok: true, replaced: true, ...weakened, score: 7, points: {}, tags: [] })), "rejected");
  assert.equal(store.get(old.id).verificationReason, "review-failed");

  const other = setup(t);
  assert.equal(await other.idle(() => checked).review(other.store.get(other.old.id), null, label, plan({ ok: true, replaced: false, ...original, score: 9, points: { 盤面の形: 1 }, tags: ["左右対称"] })), "rescored");
  const kept = other.store.get(other.old.id);
  assert.equal(kept.verifiedStatus, "verified"); assert.equal(kept.sfen, original.sfen);
  assert.equal(kept.conditions.score, 9); assert.deepEqual(kept.conditions.points, { 盤面の形: 1 });
  assert.equal(kept.conditions.compose.review.version, REVIEW_VERSION);
});

test("確かめられないときは作品をそのまま残し、2回まではやり直す", async (t) => {
  const { store, old, idle } = setup(t);
  const composer = idle(() => ({ ...checked, status: "incomplete", pending: ["engine-timeout"] }));
  await composer.loaded;
  const replacement = plan({ ok: true, replaced: false, ...original, score: 5, points: {}, tags: [] });
  assert.equal(await composer.review(store.get(old.id), null, label, replacement), "incomplete");
  assert.equal(store.get(old.id).verifiedStatus, "verified");
  assert.equal(composer.nextReview()?.id, old.id, "1回目の未完了はやり直す");
  await composer.review(store.get(old.id), null, label, replacement);
  assert.equal(composer.nextReview()?.id, old.id, "2回確かめられなければ置き換えの見直しはやめ、良問の採点の見直しに回す");
  assert.equal(composer.reviewKind, "quality");
});

test("旧基準と良問の採点で2回ずつ未完了になったら次の作品へ進む", async (t) => {
  const { store, old, idle } = setup(t);
  const composer = idle(() => checked);
  await composer.loaded;
  const incomplete = plan({ ok: false, incomplete: true, reason: "node-limit" });
  for (const kind of ["legacy", "legacy", "quality", "quality"]) {
    const problem = composer.nextReview();
    assert.equal(problem.id, old.id);
    assert.equal(composer.reviewKind, kind);
    const method = kind === "legacy" ? "review" : "qualityReview";
    assert.equal(await composer[method](problem, null, label, incomplete), "incomplete");
  }
  const { reviews } = store.get(old.id).conditions.compose;
  assert.equal(reviews[REVIEW_VERSION].attempts, 2);
  assert.equal(reviews[qualityReviewVersionFor(3)].attempts, 2);
  assert.equal(composer.nextReview(), null);
  const next = saveComposedProblem(store, { ...weakened, ply: 3, origin: "idle", verification: checked });
  store.updateComposeRecord(next.id, { createdAt: "2026-11-22T00:00:00.000Z" });
  assert.equal(composer.nextReview()?.id, next.id);
});

test("時間は作成5割・見直し5割に配る。新ルール前の作品は置き換えの見直し、それ以外は良問の採点の見直し", async (t) => {
  const { store, old, idle } = setup(t);
  const composer = idle(() => checked); await composer.loaded;
  assert.equal(composer.reviewDue(), true);
  composer.addTime("compose", 50_000); composer.addTime("review", 51_000);
  assert.equal(composer.reviewDue(), false);
  composer.addTime("compose", 10_000);
  assert.equal(composer.reviewDue(), true);
  assert.equal(composer.nextReview()?.id, old.id); assert.equal(composer.reviewKind, "legacy");
  store.updateComposeRecord(old.id, { createdAt: "2026-11-21T00:00:00.000Z" });
  assert.equal(composer.nextReview()?.id, old.id); assert.equal(composer.reviewKind, "quality");
  store.updateComposeRecord(old.id, { review: { version: qualityReviewVersionFor(3), outcome: "kept" } });
  assert.equal(composer.nextReview(), null, "良問の採点で見直した作品は見直さない");
});

test("良問の採点の見直し: 最低点に届かない作品は出題から外し、再検証でも戻さない。届けば点を付け直して残す", async (t) => {
  const { store, old, idle } = setup(t);
  store.updateComposeRecord(old.id, { createdAt: "2026-11-25T00:00:00.000Z" });
  const composer = idle(() => checked); await composer.loaded;
  assert.equal(await composer.qualityReview(store.get(old.id), null, label, plan({ ok: true, drop: "low-score", score: 3, points: { 意外性: 3 }, tags: [] })), "dropped");
  const dropped = store.get(old.id);
  assert.equal(dropped.verifiedStatus, "rejected"); assert.equal(dropped.verificationReason, "review-low-quality");
  assert.equal(dropped.conditions.compose.review.reason, "low-score"); assert.equal(dropped.conditions.compose.review.previousScore, 5);
  assert.notEqual(composer.staleProblem()?.id, old.id);
  assert.equal(composer.state.qualityDropTally["3:low-score"], 1);

  const other = setup(t);
  const keeper = other.idle(() => checked); await keeper.loaded;
  assert.equal(await keeper.qualityReview(other.store.get(other.old.id), null, label, plan({ ok: true, drop: null, score: 11, points: { 玉方の誘導: 2 }, tags: ["退路封鎖"] })), "kept");
  const kept = other.store.get(other.old.id);
  assert.equal(kept.verifiedStatus, "verified"); assert.equal(kept.conditions.score, 11);
  assert.ok(kept.conditions.tags.includes("退路封鎖") && kept.conditions.tags.includes("捨て駒"));
  assert.equal(kept.conditions.compose.review.version, qualityReviewVersionFor(3));

  const third = setup(t);
  const unsure = third.idle(() => checked); await unsure.loaded;
  assert.equal(await unsure.qualityReview(third.store.get(third.old.id), null, label, plan({ ok: false, reason: "timeout", incomplete: true })), "incomplete");
  assert.equal(third.store.get(third.old.id).verifiedStatus, "verified", "確かめられないときは残す");
});

test("良問の採点: 1手詰は作品選びの条件だけ、3手以上は新しい採点と最低点で判定する", () => {
  const easy = planRescore({ sfen: "4k4/9/4P4/9/9/9/9/9/K8 b G2r2b3g4s4n4l17p 1", solution: ["G*5b"], ply: 1 });
  assert.equal(easy.ok, true); assert.equal(easy.drop, "one-ply-easy", "玉に接して金を打つだけの1手詰は外す");
  const three = planRescore({ ...original, ply: 3 });
  assert.equal(three.ok, true);
  assert.equal(typeof three.score, "number");
  assert.ok("drop" in three);
});

test("採点刷新で旧版の5手詰をバックグラウンドで再採点し、1手詰の見直しは繰り返さない", async (t) => {
  const { store, old, calls, idle } = setup(t);
  const verification = ply => ({ ...checked, verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(ply) });
  store.recordComposeVerification(old.id, verification(3));
  store.updateComposeRecord(old.id, { review: { version: qualityReviewVersionFor(3), outcome: "kept" } });
  const onePly = saveComposedProblem(store, { sfen: "4k4/9/4P4/9/9/9/9/9/K8 b G2r2b3g4s4n4l17p 1",
    solution: ["G*5b"], ply: 1, score: 5, origin: "idle", verification: verification(1) });
  store.updateComposeRecord(onePly.id, { review: { version: qualityReviewVersionFor(1), outcome: "kept" } });
  const solution = ["2e2d", "2c2b", "B*1a", "1b1a", "2d2c"];
  const work = saveComposedProblem(store, { sfen: "4R4/7Bg/6pk1/7b1/7G1/9/7R1/9/K8 b 2g4s4n4l17p 1",
    solution, ply: 5, score: 8, origin: "idle", verification: verification(5) });
  store.updateComposeRecord(work.id, { review: { version: "2026-12-10.1", outcome: "kept" } });
  store.updateProgress(work.id, { status: "correct", attempt: true });
  const composer = idle(() => checked);
  await composer.setSettings({ enabled: true });
  assert.equal(composer.nextReview()?.id, work.id);
  assert.equal(await composer.step(), true);
  const reviewed = store.get(work.id);
  assert.equal(reviewed.conditions.points["初手の意外性"], -4);
  assert.equal(reviewed.conditions.firstMoveEvidence.reason, "opening-capture");
  assert.equal(reviewed.conditions.compose.review.version, QUALITY_REVIEW_VERSION);
  assert.equal(reviewed.status, "correct");
  assert.deepEqual(reviewed.solution, solution);
  assert.deepEqual(calls, []);
  assert.equal(composer.nextReview(), null);
});

test("見直しで外した作品は、元の局面の検証が合格のままでも再検証で出題に戻さない", async (t) => {
  const { store, old, idle } = setup(t);
  const composer = idle(() => checked); await composer.loaded;
  await composer.review(store.get(old.id), null, label, plan({ ok: true, replaced: true, ...weakened, score: 7, points: {}, tags: [] }));
  assert.equal(store.get(old.id).verifiedStatus, "rejected");
  assert.notEqual(composer.staleProblem()?.id, old.id);
});

test("置き換えない作品は、前回の検証が今の版で合格していれば検証し直さずに点を付け直す", async (t) => {
  const { store, old, calls, idle } = setup(t);
  const { COMPOSE_VERIFY_VERSION, ruleVersionFor } = await import("../lib/tsume-compose-verify.mjs");
  store.recordComposeVerification(old.id, { ...checked, verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), ply: 3, source: "test" });
  const outcome = await idle(() => checked).review(store.get(old.id), null, label, plan({ ok: true, replaced: false, ...original, score: 9, points: { 盤面の形: 1 }, tags: [] }));
  assert.equal(outcome, "rescored"); assert.deepEqual(calls, [], "検証しない");
  const kept = store.get(old.id);
  assert.equal(kept.verifiedStatus, "verified"); assert.equal(kept.conditions.score, 9);
  assert.equal(kept.conditions.compose.review.reusedVerification, true);
});
