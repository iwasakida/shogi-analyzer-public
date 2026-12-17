import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Color,Square,handPieceTypes} from 'tsshogi';
import {validateHisshi,verifyHisshi,verifyHisshiIntroduction,createHisshiVerifier,minimizeHisshi,canonicalHisshi,withRemainingDefenderHand} from '../lib/hisshi.mjs';
import {parsePosition,applyUsiMove,listLegalMoves,solveTsume} from '../lib/tsume-solver.mjs';
const dataset=JSON.parse(fs.readFileSync(new URL('../data/hisshi.json',import.meta.url)));
const budget={maxPly:7,timeoutMs:10000,nodeLimit:500000};
function assertMateLine(position,line){
 for(const usi of line){const side=position.color;position=applyUsiMove(position,usi);assert.ok(position,usi);if(side===Color.BLACK)assert.ok(position.checked);}
 assert.equal(position.color,Color.WHITE);assert.ok(position.checked);assert.equal(listLegalMoves(position).length,0);
}
function assertQuietProof(sfen,proof){
 const after=applyUsiMove(parsePosition(sfen),proof.correct[0]);assert.equal(after.checked,false);
 const saved=proof.answers[proof.correct[0]];
 assert.deepEqual(saved.branches.map(x=>x.move).sort(),listLegalMoves(after).map(m=>m.usi).sort());
 for(const branch of saved.branches)assertMateLine(applyUsiMove(after,branch.move),branch.pv);
}
test('every published problem is unique, has no unresolved answers and every defense is proved',()=>{
 const seen=new Set();assert.equal(dataset.handRule,"remaining-all");assert.ok(dataset.problems.length>=2);
 for(const p of dataset.problems){
  assert.equal(p.handRule,"remaining-all");assert.equal(p.sfen,withRemainingDefenderHand(p.sfen));
  const key=canonicalHisshi(p.sfen);assert.ok(!seen.has(key));seen.add(key);
  const r=(p.kind==='hisshi-introduction'?verifyHisshiIntroduction:verifyHisshi)(p.sfen,p.budget||budget);
  assert.equal(r.status,'accepted',p.id);assert.deepEqual(r.correct,p.proof.correct);
  const position=parsePosition(p.sfen);
  assert.ok([...Square.all].filter(square=>position.board.at(square)).length>=4);
  assert.ok(handPieceTypes.filter(type=>position.hand(Color.WHITE).count(type)>0).length>=2);
  assert.deepEqual(Object.keys(r.answers).sort(),Object.keys(p.proof.answers).sort());
  for(const [move,answer] of Object.entries(r.answers))assert.equal(answer.status,p.proof.answers[move].status,move);
  if(p.kind!=='hisshi-introduction'){assertQuietProof(p.sfen,p.proof);continue;}
  const after=applyUsiMove(position,r.correct[0]);assert.equal(after.checked,true);
  const branches=p.proof.answers[r.correct[0]].branches;
  assert.ok(branches.some(branch=>branch.hisshi));
  assert.deepEqual(branches.map(branch=>branch.move).sort(),listLegalMoves(after).map(move=>move.usi).sort());
  for(const branch of branches){
   const child=applyUsiMove(after,branch.move);
   if(branch.hisshi){const checked=verifyHisshi(child.sfen,p.budget);assert.equal(checked.status,'accepted');assert.deepEqual(checked.correct,branch.hisshi.correct);assertQuietProof(child.sfen,branch.hisshi);}
   else assertMateLine(child,branch.pv);
  }
 }
});
test('user pair connects by the gold sacrifice and its example defenses stop short mating threats',()=>{
 const [first,second]=dataset.problems.filter(p=>p.source==='ユーザー作成');assert.ok(first&&second);
 const threat=applyUsiMove(parsePosition(first.sfen),'S*3b');
 const attackAgain=parsePosition(threat.sfen.replace(' w ',' b '));
 assertMateLine(attackAgain.clone(),['3b2c+']);
 assertMateLine(attackAgain.clone(),['4a3a','2b1b','3b2a']);
 assert.deepEqual(first.proof.correct,['S*3b']);assert.deepEqual(second.proof.correct,['G*2b']);
 const recapture=applyUsiMove(applyUsiMove(parsePosition(second.sfen),'G*2b'),'1b2b');
 assert.equal(recapture.sfen.split(' ').slice(0,3).join(' '),first.sfen.split(' ').slice(0,3).join(' '));
 for(const line of second.refutations){let p=parsePosition(second.sfen);for(const usi of line){p=applyUsiMove(p,usi);assert.ok(p);}
  const result=solveTsume(p,{allowMissingAttackerKing:true,attacker:Color.BLACK,maxPly:5,timeoutMs:2000,nodeLimit:200000});
  assert.equal(result.status,'nomate',line.join(' '));assert.equal(result.complete,true);
 }
 assert.equal(verifyHisshiIntroduction(second.sfen,{maxPly:1,maxPlyLadder:[1],timeoutMs:1,totalMs:1,nodeLimit:1}).status,'pending');
});
test('resource/depth bounds remain pending, never become a false refutation',()=>{
 const p={sfen:"8k/9/9/8G/9/9/9/9/9 b S 1",proof:verifyHisshi("8k/9/9/8G/9/9/9/9/9 b S 1",budget)};assert.equal(verifyHisshi(p.sfen,{nodeLimit:1,maxPly:1}).status,'pending');
 const root=parsePosition(p.sfen);const short=createHisshiVerifier({maxPly:1,timeoutMs:10000});const r=short.answer(root,p.proof.correct[0]);assert.ok(['correct','pending'].includes(r.status));
});
test('checking moves are off-topic and alternative hisshi moves are all recognized',()=>{
 const p=parsePosition('8k/9/9/7G1/9/9/9/9/9 b G 1');const r=verifyHisshi(p.sfen,budget);assert.equal(r.status,'rejected');assert.ok(r.correct.length>1);
 const checking=listLegalMoves(p,true)[0];assert.equal(createHisshiVerifier().answer(p,checking.usi).status,'off-topic');
});
test('normal solver still requires two kings; explicit hisshi setting enables the missing attacker king',()=>{
 const p=parsePosition('8k/9/7G1/9/9/9/9/9/9 b G 1');assert.equal(solveTsume(p).reason,'invalid-position');assert.equal(solveTsume(p,{allowMissingAttackerKing:true,maxPly:3}).status,'mate');
});
test('invalid counts, double pawns, stranded pieces and checked defender are rejected',()=>{
 for(const sfen of ['8k/9/9/9/9/9/9/9/9 b 5G 1','8k/8P/8P/9/9/9/9/9/9 b G 1','P7k/9/9/9/9/9/9/9/9 b G 1','8k/8G/9/9/9/9/9/9/9 b G 1'])assert.throws(()=>validateHisshi(sfen));
});
test('minimization preserves the unique solution and never transfers removed pieces to defender',()=>{
 const p={sfen:"8k/9/9/8G/9/9/9/9/9 b S 1",proof:verifyHisshi("8k/9/9/8G/9/9/9/9/9 b S 1",budget)};const result=minimizeHisshi(p.sfen,budget);assert.equal(result.proof.status,'accepted');assert.deepEqual(result.proof.correct,p.proof.correct);
 const root=parsePosition(result.sfen);assert.equal(root.whiteHand.count('gold'),0);
 for(const square of Square.all){if(!root.board.at(square)||root.board.at(square).type==='king')continue;const copy=root.clone();copy.board.remove(square);const proof=verifyHisshi(copy.sfen,budget);assert.ok(proof.status!=='accepted'||proof.correct[0]!==result.proof.correct[0]);}
});

test('remaining hand counts board pieces (including promoted ones) and attacker hand, with no extra king',()=>{
 const sfen=withRemainingDefenderHand('8k/9/7+S1/9/9/9/9/9/9 b GS 1');
 const p=validateHisshi(sfen);
 assert.equal(p.whiteHand.count('silver'),2);assert.equal(p.whiteHand.count('gold'),3);
 assert.equal(p.whiteHand.count('pawn'),18);assert.equal(p.whiteHand.count('rook'),2);
 assert.equal(withRemainingDefenderHand(sfen),sfen);
});
test('old specified-hand proofs are retained for review but never published as remaining-all proofs',()=>{
 for(const p of dataset.pending||[]){assert.notEqual(p.proof.status,'accepted');assert.equal(p.sfen,withRemainingDefenderHand(p.sfen));assert.ok(p.previousSfen);assert.ok(p.previousProof);}
});

test('効率化した検証: 旧版で保留だった局面を段階探索で確定し、手数上限・統計を返す', () => {
  const started = Date.now();
  const result = verifyHisshi('8k/6s2/8p/8G/9/9/9/9/9 b S2r2b3g2s4n4l17p 1', { timeoutMs: 5000, totalMs: 10000, nodeLimit: 2000000, maxPly: 7, maxPlyLadder: [7, 11] });
  assert.equal(result.status, 'rejected');
  assert.equal(result.correct.length, 0);
  assert.ok(result.stats.nodes > 0 && result.stats.mateCalls > 0);
  assert.ok(Date.now() - started < 5000);
});

test('introduction rejects positions with an immediate mate instead of publishing them as hisshi',()=>{
 const sfen=withRemainingDefenderHand('8k/9/7G1/9/9/9/9/9/9 b G 1');
 assert.equal(verifyHisshiIntroduction(sfen,budget).reason,'initial-mate');
});
