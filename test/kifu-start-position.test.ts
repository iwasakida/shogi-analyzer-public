import assert from "node:assert/strict";
import { test } from "node:test";
import { kifuStartPosition } from "../lib/kifu-start-position";
const game=(last:number,captures:number[]=[])=>Array.from({length:last+1},(_,ply)=>{
  const count=40-captures.filter(at=>at<=ply).length;
  const rows=Array.from({length:9},(_,rank)=>{const n=Math.max(0,Math.min(9,count-rank*9));return "p".repeat(n)+(n<9?String(9-n):"");});
  return {sfen:`${rows.join("/")} b - ${ply+1}`};
});
test("序盤の角交換は避け、継続する駒取りの直前を選ぶ",()=>{
  assert.equal(kifuStartPosition(game(96,[5,6,40,43,46])),39);
  assert.equal(kifuStartPosition(game(96,[5,6])),38);
  assert.equal(kifuStartPosition(game(96,[25,40,55])),38);
});
test("長い棋譜や短い棋譜でも存在する局面を選ぶ",()=>{
  assert.equal(kifuStartPosition([]),0);
  assert.equal(kifuStartPosition(game(0)),0);
  assert.equal(kifuStartPosition(game(10)),5);
  assert.equal(kifuStartPosition(game(200)),60);
});
