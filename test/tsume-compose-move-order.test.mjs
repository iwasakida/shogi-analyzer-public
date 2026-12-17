import assert from "node:assert/strict";
import test from "node:test";
import { buildPosition, problemFromSfen } from "../lib/tsume-compose.mjs";
import { MateSearch, moveOrderWitness } from "../lib/tsume-compose-long.mjs";

test("a defender drawn off a rank can no longer take the following check", () => {
  // Exercise the local tactic on a legal checking sequence, independently of the publication verifier.
  const problem = problemFromSfen("8k/6r2/9/9/9/9/9/9/9 b R2G 1");
  const line = ["R*3a", "3b3a", "G*2b", "1a2b", "G*2c"];
  const witness = moveOrderWitness(problem, line);
  assert.deepEqual(witness, { setupPly: 1, tryMove: "G*2b", refutation: "3b2b" });
  const early = buildPosition(problem);
  for (const usi of [witness.tryMove, witness.refutation]) {
    const move = early.createMoveByUSI(usi);
    assert.ok(early.isValidMove(move));
    early.doMove(move);
  }
  assert.equal(new MateSearch().attack(early, 3), Infinity);
});

test("a change of king square alone is not a move-order witness", () => {
  const problem = problemFromSfen("9/3pk1S2/9/1P1P5/9/9/9/9/K8 b RGSr2b3g2s4n4l15p 1");
  assert.equal(moveOrderWitness(problem, ["S*4c", "5b6a", "R*5a", "6a5a", "G*5b"]), null);
});
