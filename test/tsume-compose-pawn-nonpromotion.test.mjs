import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { analyzeTechniques, rankByTechniques } from "../lib/tsume-compose-techniques.mjs";
import { analyzeLong } from "../lib/tsume-compose-long.mjs";
import { solveTsumeIterative, validateMatePv } from "../lib/tsume-solver.mjs";

// 提供画像から再現。攻方玉は解図器用に9九へ追加。
const sfen = "4r2n1/8k/6P1p/7PB/9/9/9/9/K8 b Prb4g4s3n4l14p 1";
const solution = ["1d2c", "1b2b", "2c3b+", "2b1a", "P*1b", "1a1b", "2d2c+", "1b1a", "2c2b"];

test("画像の局面は9手詰、初手不成で歩打ちを合法にする", () => {
  const solved = solveTsumeIterative(sfen, { maxPly: 9, timeoutMs: 10000, nodeLimit: 1000000 });
  assert.equal(solved.status, "mate"); assert.equal(solved.distance, 9);
  for (const promote of [false, true]) {
    const p = Position.newBySFEN(sfen);
    p.doMove(p.createMoveByUSI(promote ? "1d2c+" : "1d2c"));
    p.doMove(p.createMoveByUSI("1b1a"));
    const pawn = p.createMoveByUSI("P*1b");
    assert.equal(p.isPawnDropMate(pawn), promote);
    assert.equal(p.isValidMove(pawn), !promote);
  }
  assert.equal(validateMatePv(sfen, solution, { maxPly: 9 }).valid, true);
  assert.equal(validateMatePv(sfen, [...solution.slice(0, -1), "3b2b"], { maxPly: 9 }).valid, true);
  assert.equal(analyzeLong(Position.newBySFEN(sfen), 9).ok, true, "5手以上の最終手の別解は許容する");
});

test("作意でない変化の打歩詰めを避ける不成にも加点する", () => {
  const result = analyzeTechniques(sfen, solution);
  assert.equal(result.points["打歩詰め回避の不成"], 3);
  assert.equal(result.points["不成"], 2);
  assert.equal(result.score, 7);
  assert.ok(rankByTechniques([{ sfen, solution }])[0].techniques.includes("打歩詰め回避の不成"));
});

test("歩を持たない・探索未確定の場合は因果関係の加点をしない", () => {
  assert.ok(!analyzeTechniques(sfen, solution, { nodeLimit: 1 }).tags.includes("打歩詰め回避の不成"));
  const noPawn = sfen.replace(" b P", " b ");
  assert.ok(!analyzeTechniques(noPawn, solution.slice(0, 3)).tags.includes("打歩詰め回避の不成"));
});
