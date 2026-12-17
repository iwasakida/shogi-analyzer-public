import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { createTsumeSolveSnapshot, rebuildTsumeSfen, resultMatchesTsumeSolveSnapshot, sameTsumeSolveSnapshot } from "../lib/tsume-analysis-snapshot.mjs";

const problem={id:"tp_c43a204529b713ac3464d0d2",sfen:"lns1b3l/b1k1+N4/2p1pp3/pp4p1p/2NS1P1g1/2R5P/PPN1P4/3G1KS2/L4G1+pL b RGS5p 1",attacker:"black",matePly:11};

test("#64d0d2の問題ID・SFEN・手番・持ち駒を一つの確定スナップショットにする",()=>{
  const snapshot=createTsumeSolveSnapshot(problem,problem.sfen,[]);
  assert.equal(snapshot.problemId,problem.id);
  assert.equal(snapshot.currentSfen,problem.sfen);
  assert.equal(snapshot.sideToMove,"black");
  assert.equal(snapshot.remainingTargetPly,11);
  assert.match(snapshot.currentSfen,/ b RGS5p 1$/);
});

test("別問題・不一致SFEN・手番ずれを解析前に拒否する",()=>{
  assert.throws(()=>createTsumeSolveSnapshot({...problem,id:""},problem.sfen,[]),(error)=>error.code==="INVALID_RESPONSE");
  assert.throws(()=>createTsumeSolveSnapshot(problem,problem.sfen.replace(" b "," w "),[]),(error)=>["INVALID_SFEN","TURN_MISMATCH"].includes(error.code));
  const current=createTsumeSolveSnapshot(problem,problem.sfen,[]);
  assert.equal(sameTsumeSolveSnapshot(current,{...current,problemId:"tp_other"}),false);
});

test("#f904ebはSFENから手番を決め、問題ID・SFEN・手数が一致する応答だけを採用する",()=>{
  const f904eb={id:"tp_f8d67373043b0c557ff904eb",sfen:"+R3pR2+B/5g3/p2pNk1P1/2pPL1sp1/1p3pb1p/2P1P4/PP3PpS1/3g1K3/LNg1+nS1GL b SNL2P 1",attacker:"black",matePly:5};
  const position=Position.newBySFEN(f904eb.sfen);
  for(const usi of ["4a4b+","4c4b","G*3c"]){const move=position.createMoveByUSI(usi);assert.ok(move&&position.isValidMove(move));assert.equal(position.doMove(move),true);}
  const snapshot=createTsumeSolveSnapshot(f904eb,position.sfen,["4a4b+","4c4b","G*3c"]);
  assert.equal(snapshot.sideToMove,"white");assert.equal(snapshot.playedPly,3);assert.equal(snapshot.remainingTargetPly,2);
  assert.equal(resultMatchesTsumeSolveSnapshot({problemId:f904eb.id,playedPly:3,currentSfen:position.sfen},snapshot),true);
  assert.equal(resultMatchesTsumeSolveSnapshot({problemId:f904eb.id,playedPly:1,currentSfen:position.sfen},snapshot),false);
  assert.equal(resultMatchesTsumeSolveSnapshot({problemId:"tp_other",playedPly:3,currentSfen:position.sfen},snapshot),false);
});

test("#5fa697は確定手順から手番を復元し、undo・restart・next後の古い応答を捨てる",()=>{
  const target={id:"tp_5bfcb3c9df44e826115fa697",sfen:"7gl/4R2+N1/2kgp4/p1p1sN+S2/7R1/1PP1P1G1p/P1NP1P2P/2GS5/L2K4L b BSN7Pbl 1",attacker:"black",matePly:5};
  const moves=["B*9a"];
  const rebuilt=rebuildTsumeSfen(target,moves);
  const pending=createTsumeSolveSnapshot(target,rebuilt,moves);
  const staleResult={problemId:target.id,playedPly:1,currentSfen:rebuilt};
  assert.equal(pending.sideToMove,"white");
  assert.equal(resultMatchesTsumeSolveSnapshot(staleResult,pending),true);
  for(const current of [
    createTsumeSolveSnapshot(target,target.sfen,[]), // 一手戻す・最初からは同じスナップショット
    createTsumeSolveSnapshot({...target,id:"tp_next"},target.sfen,[]), // 次の問題
  ]) assert.equal(resultMatchesTsumeSolveSnapshot(staleResult,current),false);
});
