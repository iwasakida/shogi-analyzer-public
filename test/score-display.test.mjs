import test from "node:test";
import assert from "node:assert/strict";
import { formatEngineScore, formatMateScore, invertEngineScore } from "../lib/score-display.mjs";

test("黒視点のmate値を詰まされる側の日本語へ変換する", () => {
  assert.equal(formatMateScore(-2), "先手詰み 2");
  assert.equal(formatMateScore(2), "後手詰み 2");
  assert.equal(formatEngineScore({ type: "mate", value: -7 }), "先手詰み 7");
  assert.equal(formatEngineScore({ type: "cp", value: 2583 }), "+2583");
});

test("視点の反転は評価値と上下限の両方を反転する",()=>{
  assert.deepEqual(invertEngineScore({type:"cp",value:978,bound:"lowerbound"}),{type:"cp",value:-978,bound:"upperbound"});
  assert.deepEqual(invertEngineScore({type:"cp",value:-100,bound:"upperbound"}),{type:"cp",value:100,bound:"lowerbound"});
  assert.deepEqual(invertEngineScore({type:"mate",value:3}),{type:"mate",value:-3});
});
