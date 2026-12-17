import assert from "node:assert/strict";
import { test } from "node:test";
import { Color, InitialPositionSFEN, PieceType, Position, Square } from "tsshogi";
import { editPcPosition } from "../lib/pc-position-edit";
const piece=(sfen:string,key:string)=>Position.newBySFEN(sfen)!.board.at(new Square(Number(key[0]),Number(key[1])));
test("自由設定では両側の駒を任意に移動し、占有マスでは入れ替える",()=>{
  const s=editPcPosition(InitialPositionSFEN.STANDARD,"33","move","35");
  assert.equal(piece(s,"33"),null);assert.equal(piece(s,"35")?.color,Color.WHITE);
  const swap=editPcPosition(s,"35","move","88");
  assert.equal(piece(swap,"35")?.type,PieceType.BISHOP);
  assert.equal(piece(swap,"88")?.color,Color.WHITE);
});
test("成りの切り替えと向きの反転は互いに独立する",()=>{
  const s=editPcPosition(InitialPositionSFEN.STANDARD,"77","promote");
  assert.equal(piece(s,"77")?.type,PieceType.PROM_PAWN);
  const reversed=editPcPosition(s,"77","flip");
  assert.equal(piece(reversed,"77")?.type,PieceType.PROM_PAWN);
  assert.equal(piece(reversed,"77")?.color,Color.WHITE);
  assert.equal(piece(editPcPosition(reversed,"77","promote"),"77")?.type,PieceType.PAWN);
  assert.equal(editPcPosition(InitialPositionSFEN.STANDARD,"59","promote"),InitialPositionSFEN.STANDARD);
});
test("成駒を駒台へ移すと不成の持ち駒になり、両側の駒台から戻せる",()=>{
  let s=editPcPosition(InitialPositionSFEN.STANDARD,"77","promote");
  s=editPcPosition(s,"77","move","hand:white");
  assert.equal(piece(s,"77"),null);assert.equal(Position.newBySFEN(s)!.whiteHand.count(PieceType.PAWN),1);
  s=editPcPosition(s,"hand:white:pawn","move","55");
  assert.equal(piece(s,"55")?.type,PieceType.PAWN);assert.equal(piece(s,"55")?.color,Color.WHITE);
  assert.equal(Position.newBySFEN(s)!.whiteHand.count(PieceType.PAWN),0);
  assert.throws(()=>editPcPosition(s,"59","move","hand:black"),/玉/);
  const hand=editPcPosition(s,"55","move","hand:black");
  assert.throws(()=>editPcPosition(hand,"hand:black:pawn","move","59"),/空いて/);
});
