import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { analyzeLong, scoreLong } from "../lib/tsume-compose-long.mjs";
import { analyzeThreePly, problemFromSfen } from "../lib/tsume-compose.mjs";
import { inspectComposition, verifyComposition, confirmWithSolver } from "../lib/tsume-compose-verify.mjs";
import { listLegalMoves, solveTsumeIterative } from "../lib/tsume-solver.mjs";

const sfen = "4r2n1/8k/6P1p/7PB/9/9/9/9/K8 b Prb4g4s3n4l14p 1";
const pv = ["1d2c", "1b2b", "2c3b+", "2b1a", "P*1b", "1a1b", "2d2c+", "1b1a", "2c2b"];

test("5手以上の最終手別解は1点減点し、2通りとも詰みとして扱う", () => {
  const result = analyzeLong(Position.newBySFEN(sfen), 9);
  assert.equal(result.ok, true);
  assert.equal(result.finalAlternatives, 2);
  assert.deepEqual(result.finalMoves.sort(), ["2c2b", "3b2b"]);
  const score = scoreLong(problemFromSfen(sfen), result);
  assert.equal(score.points["最終手の別解"], -1);
  assert.ok(score.tags.includes("最終手の別解"));
  assert.equal(score.score, scoreLong(problemFromSfen(sfen), { ...result, finalAlternatives: 1 }).score - 1);
  for (const final of result.finalMoves) {
    const p = Position.newBySFEN(sfen);
    for (const usi of [...pv.slice(0, -1), final]) assert.ok(p.doMove(p.createMoveByUSI(usi)));
    assert.equal(p.checked, true);
    assert.equal(listLegalMoves(p).length, 0, "画面の正解判定と同じ終局条件");
  }
});

test("同じ最終局面でも1手詰と3手詰の別解は従来どおり不採択", () => {
  const p = Position.newBySFEN(sfen);
  for (const usi of pv.slice(0, 6)) p.doMove(p.createMoveByUSI(usi));
  assert.equal(analyzeThreePly(p).reason, "alternative-final-move");
  for (const usi of pv.slice(6, 8)) p.doMove(p.createMoveByUSI(usi));
  assert.equal(analyzeLong(p, 1).reason, "alternative-first-move");
});

test("検証は別の最終手を解答に指定しても受け付け、最終手を余詰と誤認しない", async () => {
  const alternate = [...pv.slice(0, -1), "3b2b"];
  const cleanSfen = "7n1/8k/6P1p/7PB/9/9/9/9/K8 b P2rb4g4s3n4l14p 1";
  const internal = inspectComposition({ sfen: cleanSfen, solution: alternate, ply: 9 });
  assert.equal(internal.ok, true, internal.reason);
  const result = await verifyComposition({ sfen: cleanSfen, solution: alternate, ply: 9 }, {
    inspect: async () => internal,
    engineSolve: async ({ sfen, maxPly }) => solveTsumeIterative(sfen, { maxPly, timeoutMs: 10000, nodeLimit: 1000000 }),
    confirm: async (input) => confirmWithSolver(input),
  });
  assert.equal(result.status, "checked", JSON.stringify({ failures: result.failures, pending: result.pending }));
  assert.equal(result.internal.quality.points["最終手の別解"], -1);
});

test("初手の意外性は安全な大駒成りを減点し、取られる成りと詰め分けを区別する", () => {
  const opening = (sfen) => {
    const result = analyzeLong(Position.newBySFEN(sfen), 5);
    assert.equal(result.ok, true);
    return scoreLong(problemFromSfen(sfen), result).firstMoveEvidence;
  };
  const safe = opening("6p2/2G1k4/9/5P3/3R5/9/9/9/K8 b 2Sr2b3g2s4n4l16p 1");
  assert.deepEqual(safe, { score: -2, reason: "safe-major-promotion", move: "6e6b+" });
  const capturable = opening("2p2k3/9/9/2N1R4/4S4/9/9/9/K8 b RG2b3g3s3n4l17p 1");
  assert.deepEqual(capturable, { score: 0, reason: "no-confirmed-feature", move: "5d5b+" });
  const different = opening("9/7gk/6+B2/8p/9/9/9/9/K8 b 2GS2rbg3s4n4l17p 1");
  assert.deepEqual(different, { score: 2, reason: "different-continuation", move: "S*2c",
    alternative: "S*1c", reply: "1b1c", continuation: "2c2b" });
  const sacrifice = opening("6s2/7lk/6G1p/9/6g2/9/9/9/K8 b BSN2rb2g2s3n3l17p 1");
  assert.deepEqual(sacrifice, { score: 1, reason: "sacrifice-prepares-check", move: "N*2d",
    setupPly: 1, tryMove: "B*2c", refutation: "2b2c" });
});
