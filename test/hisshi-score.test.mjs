import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { scoreHisshi, scoreHisshiIntroduction, hisshiAcceptable, HISSHI_MIN_SCORE } from "../lib/hisshi-score.mjs";
import { introductionCandidates } from "../lib/hisshi-compose.mjs";

const data = JSON.parse(readFileSync(new URL("../data/hisshi.json", import.meta.url), "utf8"));
const byId = (id) => data.problems.find((problem) => problem.id === id);

test("同梱の1手必死はすべて採点でき、狙いのタグが付く", () => {
  for (const problem of data.problems.filter((item) => item.kind !== "hisshi-introduction")) {
    const scored = scoreHisshi(problem.sfen, problem.proof);
    assert.equal(typeof scored.score, "number");
    assert.ok(Array.isArray(scored.tags));
    assert.equal(scored.score, Object.values(scored.points).reduce((sum, value) => sum + value, 0));
  }
  assert.equal(HISSHI_MIN_SCORE, 2);
});

test("1手必死の点: 腹銀の形と紛れ（詰めろだが受けのある手）", () => {
  // ユーザー作成の▲3二銀（玉の横の銀）。受けのある詰めろが3手ある
  const problem = byId("hisshi-a4d29e9440b5"), scored = scoreHisshi(problem.sfen, problem.proof);
  assert.ok(scored.tags.includes("腹銀"), scored.tags.join(","));
  assert.equal(scored.features.decoys, 3);
  assert.equal(scored.points["紛れ（詰めろだが受けのある手）"], 1);
});

test("送りの手筋の逆算: 1手必死から、ユーザー作成の3手問題（▲2二金打）の局面ができる", () => {
  const source = byId("hisshi-a4d29e9440b5"), introduction = byId("hisshi-d0331a0fabbd");
  const candidates = introductionCandidates(source.sfen);
  const gold = candidates.find((candidate) => candidate.move === "G*2b");
  assert.ok(gold, candidates.map((candidate) => candidate.move).join(","));
  assert.equal(gold.sfen.split(" ").slice(0, 3).join(" "), introduction.sfen.split(" ").slice(0, 3).join(" "));
  // どの候補も、玉の升に持駒を打つ王手
  for (const candidate of candidates) assert.match(candidate.move, /^[GSRBLNP]\*2b$/);
  const scored = scoreHisshiIntroduction(introduction.sfen, introduction.proof, { sfen: source.sfen, proof: source.proof });
  assert.equal(scored.points["送りの手筋"], 3);
  assert.ok(scored.tags.includes("3手必至"));
  assert.equal(scored.score, 3 + scoreHisshi(source.sfen, source.proof).score);
});

test("採用の条件: 学びになる狙いがあれば2点から、二つの詰めろだけなら4点から採る", () => {
  assert.equal(hisshiAcceptable({ score: 2, tags: ["二つの詰めろ", "捨て駒"] }), true);
  assert.equal(hisshiAcceptable({ score: 3, tags: ["二つの詰めろ", "紛れ", "簡素な配置"] }), false);
  assert.equal(hisshiAcceptable({ score: 4, tags: ["二つの詰めろ", "紛れ"] }), true);
  assert.equal(hisshiAcceptable({ score: 1, tags: ["挟撃"] }), false, "最低点に届かなければ狙いがあっても採らない");
  assert.equal(hisshiAcceptable(null), false);
});

test("3手必至の採点: 採らなかった1手必死の採点をそのまま使える", () => {
  const inner = { score: 2, points: { 紛れ: 2 }, tags: ["二つの詰めろ", "紛れ"], features: {} };
  const scored = scoreHisshiIntroduction("x", { correct: ["G*2b"] }, { score: inner });
  assert.equal(scored.score, 5);
  assert.ok(scored.tags.includes("送りの手筋") && scored.tags.includes("紛れ"));
  assert.equal(hisshiAcceptable(scored), true);
});
