import test from "node:test";
import assert from "node:assert/strict";
import { hintMovesWithAnswer, nextMoveHintMoves } from "../lib/next-move-hint";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";

test("ヒントは正解を含む3手で、問題ごとに同じ並びになる", () => {
  const moves = hintMovesWithAnswer(START, "7g7f", ["2g2f", "5i5h"], "p1");
  assert.equal(moves.length, 3);
  assert.deepEqual([...moves].sort(), ["2g2f", "5i5h", "7g7f"]);
  assert.deepEqual(hintMovesWithAnswer(START, "7g7f", ["2g2f", "5i5h"], "p1"), moves);
});

test("合法でない手は除き、足りない分は合法手で補う", () => {
  const moves = hintMovesWithAnswer(START, "7g7f", ["7g7e", "7g7f"], "p2");
  assert.equal(moves.length, 3);
  assert.ok(moves.includes("7g7f"));
  assert.ok(!moves.includes("7g7e"));
  assert.equal(new Set(moves).size, 3);
});

test("正解が合法でなければヒントを出さない", () => {
  assert.deepEqual(hintMovesWithAnswer(START, "7g7e", [], "p3"), []);
});

test("棋譜からの問題は、最善手・実戦の手・100点を超えて悪い候補手を選ぶ", () => {
  const moves = nextMoveHintMoves({
    sfen: START, bestMove: "2g2f", playedMove: "9g9f", seed: "p4",
    candidates: [
      { move: "7g7f", score: { type: "cp", value: 50 } },
      { move: "2g2f", score: { type: "cp", value: 30 } },
      { move: "1g1f", score: { type: "cp", value: -200 } },
    ],
  });
  assert.deepEqual([...moves].sort(), ["1g1f", "7g7f", "9g9f"]);
});
