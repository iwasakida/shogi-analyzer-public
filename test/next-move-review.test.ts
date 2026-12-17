import test from 'node:test';
import assert from 'node:assert/strict';
import { Position } from 'tsshogi';
import { nextMoveReviewPositions } from '../lib/next-move-review';
test('後手の回答局面を引き継ぎ、出題局面へ戻って検討できる',()=>{
 const sfen='ln5+Pl/3S5/p2p1k1+Np/1r2gppp1/3nb4/6P+BP/PP1PP4/2GS5/LrP1KG2L w G2S2Pn2p 98';
 const p=Position.newBySFEN(sfen)!;p.doMove(p.createMoveByUSI('N*7f')!);
 const answerSfen=p.getSFEN(99);
 const rows=nextMoveReviewPositions(sfen,'N*7f',answerSfen);
 assert.equal(rows[0].sfen,sfen);assert.equal(rows[1].sfen,answerSfen);
 assert.equal(rows[1].moveUsi,'N*7f');assert.equal(rows[1].last,'76');
 assert.throws(()=>nextMoveReviewPositions(sfen,'N*7f',sfen));
 assert.throws(()=>nextMoveReviewPositions(sfen,'N*9a',answerSfen));
});
test('先手の回答も局面と指し手を引き継ぐ',()=>{
 const p=new Position();
 const sfen=p.getSFEN(1);
 p.doMove(p.createMoveByUSI('7g7f')!);
 const rows=nextMoveReviewPositions(sfen,'7g7f',p.getSFEN(2));
 assert.equal(rows[1].moveUsi,'7g7f');
 assert.equal(rows[1].last,'76');
 assert.equal(rows[1].sfen,p.getSFEN(2));
});

test('読み筋の盤面を合法手だけで再現し、元の局面を変更しない',async()=>{
 const {nextMoveVariationPositions}=await import('../lib/next-move-review');
 const initial=new Position().sfen;
 const moves=['7g7f','3c3d','8h2b+','3a2b'];
 const rows=nextMoveVariationPositions(initial,[...moves,'invalid']);
 assert.equal(rows.length,5);assert.equal(rows[0].sfen,initial);
 const p=Position.newBySFEN(initial)!;
 for(let i=0;i<moves.length;i++){p.doMove(p.createMoveByUSI(moves[i])!);assert.equal(rows[i+1].sfen,p.getSFEN(i+2));assert.equal(rows[i+1].moveUsi,moves[i]);}
 assert.equal(nextMoveVariationPositions(initial,['9a9b']).length,1);
});
