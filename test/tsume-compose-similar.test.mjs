import test from "node:test";
import assert from "node:assert/strict";
import { composedTooSimilar, solutionSimilarity } from "../lib/tsume-compose-records.mjs";

const lance = { sfen: "7pk/7s1/9/6G1G/8L/9/9/9/K8 b S2r2b2g2s4n3l17p 1", solution: ["S*1b", "1a1b", "1d2c"] };
const rook = { sfen: "7pk/7s1/9/6G1G/8R/9/9/9/K8 b Sr2b2g2s4n4l17p 1", solution: ["S*1b", "1a1b", "1d2c"] };

test("香と飛だけが違う同じ問題は似すぎとみなす", () => assert.equal(composedTooSimilar(lance, rook), true));
test("解答手順が違えば解答手順の類似は低い", () => assert.ok(solutionSimilarity(lance.sfen, lance.solution, rook.sfen, ["G*1b", "1a1b", "1d2c"]) < 0.8));
test("手数が違えば解答手順の類似は 0", () => assert.equal(solutionSimilarity(lance.sfen, lance.solution, rook.sfen, ["S*1b"]), 0));
test("玉の位置を平行移動しただけの別配置は似すぎとみなさない", () => {
  const a = { sfen: "6k2/5p1gB/6N2/5N3/9/9/9/9/K8 b S2rb3g3s2n4l17p 1", solution: ["S*3b", "2b3b", "1b2a+"] };
  const b = { sfen: "3Sk4/3p1gG2/4N4/9/9/9/9/9/K8 b S2r2b2g2s3n4l17p 1", solution: ["S*5b", "4b5b", "3b4a"] };
  assert.equal(composedTooSimilar(a, b), false);
});

test("初手と2手目だけが違い、3手目以降が同じ手順の兄弟作は似すぎとみなす", async () => {
  const { sameContinuation } = await import("../lib/tsume-compose-records.mjs");
  const tail = ["2d1b+", "2a1b", "S*1c", "1b2a", "B*1b", "2a1a", "G*2a"];
  assert.equal(sameContinuation(["S*1b", "1c1b", ...tail], ["B*1b", "1a1b", ...tail]), true);
  // 左右反転も同じ
  assert.equal(sameContinuation(["S*1b", "1c1b", ...tail], ["B*9b", "9a9b", "8d9b+", "8a9b", "S*9c", "9b8a", "B*9b", "8a9a", "G*8a"]), true);
  assert.equal(sameContinuation(["S*1b", "1c1b", ...tail], ["S*1b", "1c1b", ...tail.slice(0, -1), "G*1b"]), false);
  assert.equal(sameContinuation(["G*5b", "6a5b", "S*4a"], ["G*4b", "6a5b", "S*4a"]), false);
});
