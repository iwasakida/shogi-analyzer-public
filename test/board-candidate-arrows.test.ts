import assert from "node:assert/strict";
import { test } from "node:test";
import { candidateArrowLayout } from "../lib/board-candidate-arrows";

test("longer rook and bishop arrows are painted before shorter ones", () => {
  for (const moves of [["2d2g", "2d2i", "2d2h"], ["4a6c+", "4a7d+", "4a8e+"]]) {
    const arrows = candidateArrowLayout(moves, false);
    assert.deepEqual(arrows.map(a => a.index), moves[0].startsWith("2") ? [1, 2, 0] : [2, 1, 0]);
    assert.ok(arrows.every(a => a.start![0] === arrows[0].start![0] && a.start![1] === arrows[0].start![1]));
  }
});
test("orientation mirrors endpoints without shifting the arrows", () => {
  const moves = ["4a6c+", "4a7d+", "4a8e+"];
  const normal = candidateArrowLayout(moves, false), flipped = candidateArrowLayout(moves, true);
  normal.forEach((a, i) => {
    assert.equal(flipped[i].index, a.index);
    assert.deepEqual(flipped[i].end, a.end.map(v => 90 - v));
    assert.deepEqual(flipped[i].start, a.start!.map(v => 90 - v));
  });
});
test("equal length moves put the best candidate in front", () => {
  const arrows = candidateArrowLayout(["2d2g", "2d2g+", "7g7d"], false);
  assert.deepEqual(arrows.map(a => a.index), [2, 1, 0]);
  assert.deepEqual(arrows[1].end, arrows[2].end);
});
test("drops, missing candidates and invalid moves preserve rank", () => {
  const arrows = candidateArrowLayout(["P*5e", undefined, "R*5e"], false, [30, 100]);
  assert.deepEqual(arrows.map(a => a.index), [0, 2]);
  assert.deepEqual(arrows[0].start, [30, 100]);
  assert.equal(arrows[1].start, null);
  assert.deepEqual(candidateArrowLayout(["bogus"], false), []);
});

test("all hint drops start at their own hand pieces in either orientation", () => {
 for (const flipped of [false,true]) {
  const origins = [[12,105],[25,105],null];
  const arrows=candidateArrowLayout(["P*5e","S*3g","7g7f"],flipped,null,origins);
  assert.deepEqual(arrows.find(a=>a.index===0)!.start,origins[0]);
  assert.deepEqual(arrows.find(a=>a.index===1)!.start,origins[1]);
  assert.deepEqual(arrows.find(a=>a.index===1)!.end,flipped?[25,25]:[65,65]);
  assert.deepEqual(arrows.find(a=>a.index===2)!.start,flipped?[65,25]:[25,65]);
 }
});
