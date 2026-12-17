import test from "node:test";
import assert from "node:assert/strict";
import { parsePosition } from "../lib/tsume-solver.mjs";
import { practicalEngineMate, withoutDefenderHandFor } from "../lib/tsume-practical-mate.mjs";

// 後手が攻方の3手詰（実戦の局面）。玉方（先手）の持駒は S2N
const SFEN = "l7l/1R3ggk1/p1p1pp1pp/3pn1p2/9/P3g1PSP/G1PPB1KB1/5LsS1/5+r1NL w S2N5p 1";
const PV = ["3h4g+", "4h4g", "4i4g"];
const BARE = "l7l/1R3ggk1/p1p1pp1pp/3pn1p2/9/P3g1PSP/G1PPB1KB1/5LsS1/5+r1NL w 5p 1";

/** 局面と手数の上限ごとに決めた答えを返す偽のエンジン */
const fakeEngine = (answers) => {
  const calls = [];
  const check = (sfen, { maxLen }) => { calls.push([sfen, maxLen]); return answers(sfen, maxLen) || { status: "timeout", pv: [] }; };
  return Object.assign(check, { calls });
};

test("玉方の持駒だけを取り除く（先手番・後手番）", () => {
  assert.equal(withoutDefenderHandFor(SFEN), BARE);
  assert.equal(withoutDefenderHandFor("4k4/9/9/9/9/9/9/9/4K4 b 2G3Pr2s 1"), "4k4/9/9/9/9/9/9/9/4K4 b 2G3P 1");
  assert.equal(withoutDefenderHandFor("4k4/9/9/9/9/9/9/9/4K4 b r 1"), "4k4/9/9/9/9/9/9/9/4K4 b - 1");
});

test("持駒なしで短い詰みが無ければ、エンジンの手数で確定する", () => {
  const engine = fakeEngine((sfen, maxLen) => sfen === SFEN ? { status: "mate", pv: PV }
    : sfen === BARE && maxLen === 21 ? { status: "mate", pv: PV } : sfen === BARE && maxLen === 1 ? { status: "nomate", pv: [] } : null);
  assert.deepEqual(practicalEngineMate(parsePosition(SFEN), { mateCheck: engine, maxPly: 21 }), { status: "mate", distance: 3, pv: PV });
});

test("持駒なしでもっと短く詰むなら、手数が決まらないので解図器に任せる", () => {
  const engine = fakeEngine((sfen) => sfen === SFEN ? { status: "mate", pv: PV } : { status: "mate", pv: ["4b4a"] });
  assert.equal(practicalEngineMate(parsePosition(SFEN), { mateCheck: engine, maxPly: 21 }), null);
});

test("持駒なしで上限内に詰まなければ不詰と確定する", () => {
  const engine = fakeEngine((sfen) => sfen === BARE ? { status: "nomate", pv: [] } : null);
  assert.deepEqual(practicalEngineMate(parsePosition(SFEN), { mateCheck: engine, maxPly: 21 }), { status: "nomate" });
});

test("時間切れや手順の誤りは採らない", () => {
  const timeout = fakeEngine((sfen) => sfen === BARE ? { status: "mate", pv: PV } : null);
  assert.equal(practicalEngineMate(parsePosition(SFEN), { mateCheck: timeout, maxPly: 21 }), null);
  const wrong = fakeEngine((sfen, maxLen) => sfen === SFEN ? { status: "mate", pv: ["3h4g", "4h4g", "4i4g"] } : maxLen === 1 ? { status: "nomate", pv: [] } : { status: "mate", pv: PV });
  assert.equal(practicalEngineMate(parsePosition(SFEN), { mateCheck: wrong, maxPly: 21 }), null);
});

test("王手の無い局面と、エンジンが無いときはエンジンを使わない", () => {
  const engine = fakeEngine(() => ({ status: "mate", pv: PV }));
  assert.deepEqual(practicalEngineMate(parsePosition("lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1"), { mateCheck: engine, maxPly: 21 }), { status: "nomate" });
  assert.equal(engine.calls.length, 0);
  assert.equal(practicalEngineMate(parsePosition(SFEN), { mateCheck: null, maxPly: 21 }), null);
});
