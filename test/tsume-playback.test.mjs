import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { listLegalMoves } from "../lib/tsume-solver.mjs";
import { getVerifiedTsumeSolution, hasVerifiedTsumeProof, savedTsumeResponse, forcedTsumeResponse } from "../lib/tsume-playback.mjs";

const black = { id:"tp_8f06eb5ada43325999eaef9b", sfen:"lr6l/k2+B+P2P1/b1GsSp3/p1pppP1G1/4P1pp1/2PP1+r2p/PP7/3G5/LNK2+n2L b GS2N2Ps 1", attacker:"black", matePly:11, solution:["S*8c","8a8c","7c8c","9b8c","R*7c","8c8b","G*8c","8b8a","6b6c","G*7b","7c7b+"], verifiedStatus:"provider-trusted" };
const white = { id:"tp_bca207cac5afee74e9935bfa", sfen:"ln1g1s+R1l/3k1B3/3p2n2/p3pp2p/2s3P2/2P3K1P/P1BPPP3/2s1+r4/L4g1NL w 2G6Psn 1", attacker:"white", matePly:9, solution:["N*2d","3f2g","S*3f","2g1g","5h4g","G*3g","4g3g","2i3g","G*2g"], verifiedStatus:"provider-trusted" };

function positionAfter(problem, moves) {
  const position = Position.newBySFEN(problem.sfen);
  for (const usi of moves) {
    const move = position.createMoveByUSI(usi);
    assert.ok(move && position.isValidMove(move), `${usi} should be legal`);
    assert.ok(position.doMove(move), `${usi} should apply`);
  }
  return position.sfen;
}

test("保存手順の応手は強制手だけ即時に返し、複数応手は最長比較へ回す", () => {
  for (const problem of [black, white]) {
    assert.equal(getVerifiedTsumeSolution(problem)?.length, problem.matePly);
    const verified = { ...problem, verifiedStatus:"verified" };
    const currentSfen = positionAfter(verified, [verified.solution[0]]);
    const response = savedTsumeResponse(verified, currentSfen, [verified.solution[0]]);
    if (listLegalMoves(Position.newBySFEN(currentSfen)).length !== 1) {
      assert.equal(response, null);
      continue;
    }
    assert.ok(response);
    assert.equal(response.move, problem.solution[1]);
    assert.deepEqual(response.moves, problem.solution.slice(0, 2));
    assert.equal(response.source, "stored-solution");
    assert.equal(positionAfter(problem, response.moves), response.sfen);
  }
});

test("保存手順は局面・履歴・検証状態が一致しなければ再利用しない", () => {
  const currentSfen = positionAfter(black, [black.solution[0]]);
  assert.equal(savedTsumeResponse(black, black.sfen, [black.solution[0]]), null);
  assert.equal(savedTsumeResponse(black, currentSfen, ["R*8c"]), null);
  assert.equal(savedTsumeResponse({ ...black, solution: black.solution.slice(0, 2) }, currentSfen, [black.solution[0]]), null);
  assert.equal(savedTsumeResponse({ ...black, verifiedStatus:"pending" }, currentSfen, [black.solution[0]]), null);
});

test("provider-trustedの再生用PVは独自の詰み証明完了とは数えない", () => {
  assert.equal(hasVerifiedTsumeProof(black), false);
  assert.equal(hasVerifiedTsumeProof({ ...black, verifiedStatus:"verified" }), true);
  assert.equal(savedTsumeResponse(black, positionAfter(black,[black.solution[0]]), [black.solution[0]]), null);
});


test("未検証・保存解答なしでも唯一の合法応手を即時に適用する", () => {
  for (const [attacker, sfen, expected] of [
    ["black", "lr6l/k2+B+P2P1/bSGsSp3/p1pppP1G1/4P1pp1/2PP1+r2p/PP7/3G5/LNK2+n2L w G2N2Ps 1", "8a8c"],
    ["white", "l2+N2knl/5g3/7pp/P2+R1pp2/1PP1p4/1g1pPPP1P/3PsSgsB/1p2+p+b2K/L6RL b Sg2n2p 1", "2i2g"],
  ]) {
    const problem = { ...black, sfen, attacker, solution: [], verifiedStatus: "pending" };
    const response = forcedTsumeResponse(problem, sfen, []);
    assert.equal(response?.move, expected);
    assert.deepEqual(response.moves, [expected]);
    assert.equal(response.sfen, positionAfter(problem, [expected]));
  }
});

test("複数の逃げ道・合駒、詰み、非王手、手番や局面の不一致は即時応手を返さない", () => {
  for (const [problem, moves] of [[black, black.solution.slice(0, 3)], [black, black.solution.slice(0, 9)], [white, white.solution.slice(0, 5)], [black, black.solution]]) {
    assert.equal(forcedTsumeResponse(problem, positionAfter(problem, moves), moves), null);
  }
  assert.equal(forcedTsumeResponse(black, black.sfen, []), null);
  const current = positionAfter(black, [black.solution[0]]);
  assert.equal(forcedTsumeResponse(black, current, []), null);
  assert.equal(forcedTsumeResponse({ ...black, attacker: "white" }, current, [black.solution[0]]), null);
});
