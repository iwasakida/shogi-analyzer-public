import test from "node:test";
import assert from "node:assert/strict";
import { buildPosition, createRng, problemFromSfen } from "../lib/tsume-compose.mjs";
import { analyzeLong, scoreLong } from "../lib/tsume-compose-long.mjs";
import { prizeFeatures } from "../lib/tsume-compose-prize.mjs";
import { composedTooSimilar, relativeBoardSimilarity, relativeSignature } from "../lib/tsume-compose-records.mjs";
import { clearanceSacrificeTemplate, discoveredCheckTemplate, farDropTemplate, movingMateTemplate, puzzleLongCandidate } from "../lib/tsume-compose-motifs.mjs";
import { extractPracticalSeed } from "../lib/tsume-compose-seeds.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { RECHECK_MAX_SHARE, TsumeComposeIdle } from "../lib/tsume-compose-idle.mjs";
import { saveComposedProblem } from "../lib/tsume-compose-records.mjs";
import { COMPOSE_VERIFY_VERSION, isCurrentRuleVersion, ruleVersionFor, ruleVersionsFor, scoreVersionFor } from "../lib/tsume-compose-verify.mjs";
import { qualityReviewVersionFor } from "../lib/tsume-compose-review.mjs";

test("平行移動クローンを相対配置と相対手順で検出し、重複排除する", () => {
  const a = {
    sfen: "5ksbS/9/5SB2/6+R2/6+R2/9/9/9/K8 b 4gs4n4l18p 1",
    solution: ["3c4b+", "3a4b", "3d3a", "4b3a", "3e3a", "4a3a", "S*4b"],
  };
  const b = {
    sfen: "6kss/9/6SBS/7+R1/7+R1/9/9/9/K8 b b4g4n4l18p 1",
    solution: ["2c3b+", "2a3b", "2d2a", "3b2a", "2e2a", "3a2a", "S*3b"],
  };
  const c = {
    sfen: "3kss3/9/3SBS3/4+R4/4+R4/9/9/9/8K b b4g4n4l18p 1",
    solution: ["5c6b+", "5a6b", "5d5a", "6b5a", "5e5a", "6a5a", "S*6b"],
  };
  // b と c は完全に平行移動した同一構図
  assert.equal(relativeBoardSimilarity(b.sfen, c.sfen), 1);
  assert.equal(relativeSignature(b.sfen, b.solution), relativeSignature(c.sfen, c.solution));
  assert.equal(composedTooSimilar(b, c), true);
  // a と b も玉の周囲配置がほぼ同一だが駒種が少し違う（b は銀、a は角）ため類似度は 1 未満
  assert.ok(relativeBoardSimilarity(a.sfen, b.sfen) < 1);
});

test("大駒近接突撃連打は減点し、打ち換えを二重加点しない", () => {
  const sfen = "6kss/9/6SBS/7+R1/7+R1/9/9/9/K8 b b4g4n4l18p 1";
  const pv = ["2c3b+", "2a3b", "2d2a", "3b2a", "2e2a", "3a2a", "S*3b"];
  const prize = prizeFeatures(problemFromSfen(sfen), pv);
  assert.ok(prize.tags.includes("大駒突撃連打"));
  assert.ok(!prize.tags.includes("打ち換え"));
  assert.ok(prize.points.緩み <= -2);
});

test("盤上駒の移動収束・伏線回収・引き離れ手・ライン開通をパズル性として加点する", () => {
  // 2026年選手権初級戦第5問相当: G*5c 5d4d 2e5e 6c5e 3g2f（引き・盤上駒移動収束・伏線回収）
  const sfen = "9/9/3n2n2/4kSb2/7+R1/6S2/6B2/9/9 b Gr3g2s2n4l18p 1";
  const pv = ["G*5c", "5d4d", "2e5e", "6c5e", "3g2f"];
  const prize = prizeFeatures(problemFromSfen(sfen), pv);
  assert.ok(prize.tags.includes("盤上駒で詰み"));
  assert.ok(prize.tags.includes("伏線回収"));
  assert.ok(prize.points.収束 >= 3);

  // 2026年選手権初級戦第6問相当: 2f2e 2g3g 3d1d 1e1d 1g2f（空き王手によるライン開通＋盤上駒移動収束）
  const sfen2 = "9/6n2/9/6+R2/4r3k/7L1/6B+bS/8L/9 b 4g3s3n2l18p 1";
  const pv2 = ["2f2e", "2g3g", "3d1d", "1e1d", "1g2f"];
  const prize2 = prizeFeatures(problemFromSfen(sfen2), pv2);
  assert.ok(prize2.tags.includes("ライン開通"));
  assert.ok(prize2.tags.includes("盤上駒で詰み"));
  assert.ok(prize2.points.パズル性 >= 2);
});

test("初手駒取りは原則 -4 点で厳しく減点する", () => {
  const sfen = "4R4/7Bg/6pk1/7b1/7G1/9/7R1/9/K8 b 2g4s4n4l17p 1";
  const problem = problemFromSfen(sfen);
  const res = analyzeLong(buildPosition(problem), 5);
  assert.equal(res.ok, true);
  const scored = scoreLong(problem, res, sfen);
  assert.equal(scored.points["初手の意外性"], -4);
  assert.equal(scored.firstMoveEvidence.reason, "opening-capture");
});

test("パズル構造テンプレート4種と5手用候補が合法局面を生成できる", () => {
  const rng = createRng(20261213);
  for (const fn of [discoveredCheckTemplate, clearanceSacrificeTemplate, movingMateTemplate, farDropTemplate, puzzleLongCandidate]) {
    let valid = 0;
    for (let i = 0; i < 30; i += 1) {
      const cand = fn(rng, 5);
      if (cand && buildPosition(cand)) valid += 1;
    }
    assert.ok(valid >= 10, `${fn.name} valid=${valid}`);
  }
});

test("実戦詰将棋の局面から不要な遠方駒を除いたコンパクトなシードを抽出できる（後手番の反転を含む）", () => {
  // 先手番の混み合った実戦局面
  const blackSfen = "ln3k1+Pl/r8/1Ps+PpGssp/p1p3+rp1/3p2p2/P1P2P3/2N5P/1B4S2/LKG1G3L b RGSN2P 1";
  const seedB = extractPracticalSeed(blackSfen, ["G*4b", "4a3a", "G*3b"]);
  assert.ok(seedB);
  assert.ok(seedB.board.size <= 13);
  assert.ok(buildPosition(seedB));

  // 後手番の実戦局面も先手攻めに反転して抽出できる
  const whiteSfen = "l3g1gkl/2s4b1/p5n2/3p2p1p/2P2P3/1PR3P1P/PSSgP+pS2/8R/L+p1K3NL w rgsn2p 1";
  const seedW = extractPracticalSeed(whiteSfen, []);
  assert.ok(seedW);
  assert.ok(seedW.sfen.includes(" b "));
  assert.ok(buildPosition(seedW));
});

test("完全性ルール版（ruleVersionFor）は採点・生成版と分離し、1.7.1/1.8.1 と 2.0.0 の両方を再検証不要と認め、1手詰上限カウントも合算する", (t) => {
  assert.equal(ruleVersionFor(3), "1.7.1");
  assert.equal(ruleVersionFor(5), "1.8.1");
  assert.equal(scoreVersionFor(3), "2.0.0");
  assert.equal(isCurrentRuleVersion(3, "1.7.1"), true);
  assert.equal(isCurrentRuleVersion(3, "2.0.0"), true);
  assert.equal(isCurrentRuleVersion(5, "1.8.1"), true);
  assert.equal(isCurrentRuleVersion(5, "2.0.0"), true);
  assert.equal(isCurrentRuleVersion(3, "1.5.0"), false);

  const dir = mkdtempSync(join(tmpdir(), "rule-ver-"));
  const store = createTsumeStore(join(dir, "tsume.sqlite"));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

  const p1a = saveComposedProblem(store, {
    sfen: "4k1Gb1/2+R6/9/9/9/9/9/9/K8 b Nrb3g4s3n4l18p 1",
    solution: ["N*6c"], ply: 1, score: 6, origin: "idle",
    verification: { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(1), failures: [], pending: [] },
  });
  store.updateComposeRecord(p1a.id, { review: { version: qualityReviewVersionFor(1), outcome: "kept" } });
  const p1b = saveComposedProblem(store, {
    sfen: "3k1Gb2/1+R7/9/9/9/9/9/9/K8 b Nrb3g4s3n4l18p 1",
    solution: ["N*7c"], ply: 1, score: 6, origin: "idle",
    verification: { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: "2.0.0-one.3", failures: [], pending: [] },
  });
  store.updateComposeRecord(p1b.id, { review: { version: qualityReviewVersionFor(1), outcome: "kept" } });

  assert.equal(store.verifiedOnePlyCount({
    ruleVersion: ruleVersionFor(1),
    ruleVersions: ruleVersionsFor(1),
    verifyVersion: COMPOSE_VERIFY_VERSION,
    qualityReviewVersion: qualityReviewVersionFor(1),
  }), 2);

  const idle = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store, generate: async () => ({ candidates: [] }), verify: async () => ({ status: "checked" }) });
  assert.equal(idle.staleProblem(), null);
});

test("recheck が時間比率上限（RECHECK_MAX_SHARE）に達したら見直しと新規作成へ譲り、飢餓させない", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "recheck-cap-"));
  const store = createTsumeStore(join(dir, "tsume.sqlite"));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

  // 古いルール版の再検証対象を残す
  saveComposedProblem(store, {
    sfen: "9/9/5pS2/7n1/7k1/5+B1pp/9/9/K8 b B2r4g3s3n4l15p 1",
    solution: ["B*3f", "2d3f", "4f2d"], ply: 3, score: 12, origin: "idle",
    verification: { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: "1.0.0", failures: [], pending: [] },
  });
  let rechecked = 0, generated = 0;
  const idle = new TsumeComposeIdle({
    stateFile: join(dir, "idle.json"),
    store,
    generate: async () => { generated += 1; return { candidates: [] }; },
    verify: async () => { rechecked += 1; return { status: "checked", verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(3), failures: [], pending: [] }; },
  });
  await idle.setSettings({ enabled: true, plies: [3] });
  // recheck が既に上限比率（25%超）を使っている状態では、stale があっても新規作成へ進む
  idle.state.timeSplit = { compose: 50_000, review: 60_000, recheck: 40_000 };
  assert.equal(RECHECK_MAX_SHARE, 0.25);
  assert.equal(idle.recheckDue(), false);
  assert.equal(await idle.step(), true);
  assert.equal(rechecked, 0, "時間上限に達している間は再検証を割り込ませない");
  assert.equal(generated, 1, "新規作成ラウンドに到達する");
});
