import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { attackerChecks, defenderReplies } from "../lib/tsume-compose.mjs";
import { MateSearch, analyzeLong } from "../lib/tsume-compose-long.mjs";

const SFEN = "5k3/5n1+p1/6S2/3N4+P/9/9/9/9/9 b GSN2r2b3g2sn4l16p 1";
const PV = ["S*5b", "4a3a", "N*2c", "2b2c", "G*3b"];

test("末端の早期打ち切りは全応手の有無と一致する（合駒を含む）", () => {
  let checked = 0, interpositions = 0;
  for (const sfen of [SFEN, "7k1/7B1/5gsR1/9/8B/9/9/9/9 b r3g3s4n4l18p 1"]) {
    const position = Position.newBySFEN(sfen);
    for (const move of attackerChecks(position)) {
      position.doMove(move, { ignoreValidation: true });
      const before = position.sfen, replies = defenderReplies(position);
      interpositions += replies.filter(reply => typeof reply.from === "string").length;
      assert.equal(new MateSearch().defend(position, 0), replies.length ? Infinity : 0);
      assert.equal(position.sfen, before);
      position.undoMove(move);
      checked += 1;
    }
  }
  assert.ok(checked > 0);
  assert.ok(interpositions > 0);
});

test("探索上限に達しても局面を復元し、同じ局面を再探索できる", () => {
  const position = Position.newBySFEN(SFEN);
  for (const nodeLimit of [1, 10, 100, 300, 313]) {
    const result = analyzeLong(position, 5, { nodeLimit });
    assert.equal(result.reason, "node-limit");
    assert.equal(position.sfen, SFEN);
  }
  const result = analyzeLong(position, 5);
  assert.equal(result.ok, true);
  assert.deepEqual(result.pv, PV);
  assert.equal(position.sfen, SFEN);
});

test("探索中の期限切れは不詰と区別し、盤面を復元する", (t) => {
  const position = Position.newBySFEN(SFEN);
  let now = 0;
  t.mock.method(Date, "now", () => ++now);
  const result = analyzeLong(position, 5, { deadline: 20 });
  assert.equal(result.reason, "timeout");
  assert.ok(result.nodes > 0);
  assert.equal(position.sfen, SFEN);
  const expired = analyzeLong(position, 5, { deadline: 1 });
  assert.equal(expired.reason, "timeout");
  assert.equal(expired.nodes, 0);
  assert.equal(analyzeLong(position, 5).ok, true);
});
