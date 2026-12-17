import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { problemFromSfen } from "../lib/tsume-compose.mjs";
import { prizeFeatures } from "../lib/tsume-compose-prize.mjs";

const classics = JSON.parse(readFileSync(new URL("../data/tsume-classics.json", import.meta.url), "utf8"));
const classic = (title, number) => classics.find((problem) => problem.title === title && problem.number === number);
const features = (problem) => prizeFeatures(problemFromSfen(problem.sfen), problem.solution);

test("良問の特徴: 古典の作品から、玉方の駒の誘導・打ち換え・退路封鎖・玉方の妙防を見つける", () => {
  const cases = [["象戯大矢数", 98, "玉方の駒の誘導"], ["象戯造物", 1, "打ち換え"], ["象戯造物", 4, "退路封鎖"], ["将棋智実", 50, "玉方の妙防"]];
  for (const [title, number, tag] of cases) {
    const problem = classic(title, number);
    assert.ok(problem, `${title}${number}`);
    assert.ok(features(problem).tags.includes(tag), `${title}${number}: ${tag}`);
  }
  assert.equal(features(classic("象戯大矢数", 98)).points.玉方の誘導, 3, "誘導 +2 と退路封鎖 +1");
});

test("良問の特徴: 3手以下は数えない", () => {
  const result = prizeFeatures(problemFromSfen("6skl/6l2/7B1/6N2/7N1/9/9/9/K8 b G2rb3g3s2n2l18p 1"), ["2e1c", "1a1c", "G*1b"]);
  assert.equal(Object.values(result.points).reduce((sum, value) => sum + value, 0), 0);
  assert.deepEqual(result.tags, []);
});

test("打ち換え: ５一の飛車を取らせて５二に金を打つ手順には加点しない", () => {
  const result = features({
    sfen: "9/3pk1S2/9/1P1P5/9/9/9/9/K8 b RGSr2b3g2s4n4l15p 1",
    solution: ["S*4c", "5b6a", "R*5a", "6a5a", "G*5b"],
  });
  assert.equal(result.points.主題, 0);
  assert.equal(result.points.簡素, 0);
  assert.ok(!result.tags.includes("打ち換え"));
});
