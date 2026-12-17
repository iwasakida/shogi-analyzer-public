import test from "node:test";
import assert from "node:assert/strict";
import { chooseBlunder, blunderRate, BLUNDER_LEVELS } from "../lib/pc-blunder.mjs";

const cand = (multipv, value, move, type = "cp") => ({ multipv, score: { type, value }, pv: [move] });
const base = [cand(1, 100, "7g7f"), cand(2, 20, "2g2f"), cand(3, -300, "5i5h")];
const run = (over = {}, n = 400) => {
  let hits = 0;
  for (let i = 0; i < n; i += 1) if (chooseBlunder({ candidates: base, level: 3, ply: 40 + i * 2, gameId: "g", blunderPlies: [], ...over })) hits += 1;
  return hits;
};

test("level 0 never blunders", () => assert.equal(run({ level: 0 }), 0));
test("no eligible candidate -> best move", () => {
  const only = [cand(1, 500, "a"), cand(2, -400, "b")];
  for (let i = 0; i < 100; i += 1) assert.equal(chooseBlunder({ candidates: only, level: 3, ply: 40 + i, gameId: "g" }), null);
});
test("never picks outside width, mate, or floor", () => {
  const cs = [cand(1, 100, "a"), cand(2, 0, "b", "mate"), cand(3, -700, "c")];
  for (let i = 0; i < 100; i += 1) assert.equal(chooseBlunder({ candidates: cs, level: 3, ply: 40 + i, gameId: "g" }), null);
  for (let i = 0; i < 200; i += 1) {
    const m = chooseBlunder({ candidates: base, level: 3, ply: 40 + i, gameId: "g" });
    assert.ok(m === null || m === "2g2f" || m === "5i5h");
  }
});
test("best mate or lost position -> best move", () => {
  assert.equal(chooseBlunder({ candidates: [cand(1, 5, "a", "mate"), cand(2, 0, "b")], level: 3, ply: 40, gameId: "g" }), null);
  assert.equal(blunderRate(3, -900), 0);
});
test("cooldown blocks", () => {
  for (let i = 0; i < 100; i += 1) {
    const ply = 40 + i * 2;
    assert.equal(chooseBlunder({ candidates: base, level: 3, ply, gameId: "g", blunderPlies: [ply - 2] }), null);
  }
});
test("deterministic per game and ply", () => {
  const a = chooseBlunder({ candidates: base, level: 3, ply: 50, gameId: "x" });
  assert.equal(a, chooseBlunder({ candidates: base, level: 3, ply: 50, gameId: "x" }));
});
test("rate roughly matches preset when eligible", () => {
  const near = BLUNDER_LEVELS[3].rate * 400;
  const hits = run({}, 400);
  assert.ok(hits > near * 0.6 && hits < near * 1.4, `hits=${hits}`);
});
test("opening halves width", () => {
  const narrow = [cand(1, 100, "a"), cand(2, -300, "b")]; // loss 400 ok at width 500, not at 250
  for (let i = 0; i < 100; i += 1) assert.equal(chooseBlunder({ candidates: narrow, level: 3, ply: 4, gameId: "g" }), null);
});
