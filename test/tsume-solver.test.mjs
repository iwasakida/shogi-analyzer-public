import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {Color, Square, handPieceTypes} from "tsshogi";
import { applyUsiMove, isTsumeMate, isUselessInterposition, listLegalMoves, normalizePositionKey, parsePosition, selectDefenderOutcome, solveTsume, solveTsumeDefense, solveTsumeIterative, validateMatePv } from "../lib/tsume-solver.mjs";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/tsume-positions.json", import.meta.url)));

const listLegalMovesExhaustive = (position) => {
  const moves = new Set(), add = (move) => { if (move && position.isValidMove(move)) { const next=position.clone(); if(next.doMove(move)&&!next.board.isChecked(position.color))moves.add(move.usi); } };
  for (const from of Square.all) {
    const piece = position.board.at(from); if (!piece || piece.color !== position.color) continue;
    for (const to of Square.all) { const move = position.createMove(from,to); add(move); if (move) add(move.withPromote()); }
  }
  const hand = position.hand(position.color);
  for (const pieceType of handPieceTypes) if (hand.count(pieceType) > 0) for (const to of Square.all) add(position.createMove(pieceType,to));
  return [...moves].sort();
};

test("駒種別の高速合法手生成は81マス総当たりと一致する", () => {
  for (const entry of Object.values(fixture)) {
    if (!entry.sfen) continue;
    const position = parsePosition(entry.sfen);
    assert.deepEqual(listLegalMoves(position).map((move) => move.usi), listLegalMovesExhaustive(position), entry.sfen);
    const first = listLegalMoves(position)[0];
    if (first) { position.doMove(first); assert.deepEqual(listLegalMoves(position).map((move) => move.usi), listLegalMovesExhaustive(position), `${entry.sfen} after ${first.usi}`); }
  }
});

test("攻方の候補手を王手だけに絞り、盤上移動・駒打ち・成を含めて検証する", () => {
  for (const [entry, expected] of [[fixture.onePly, "R*5b"], [fixture.multiple, "7f6h+"]]) {
    const position = parsePosition(entry.sfen);
    const checks = listLegalMoves(position, true);
    assert.ok(checks.length);
    assert.ok(checks.length < listLegalMoves(position).length);
    assert.ok(checks.some((move) => typeof move.from === "string"), "駒打ちを含む");
    assert.ok(checks.some((move) => move.usi === expected), expected);
    for (const move of checks) {
      const next = position.clone();
      assert.equal(next.doMove(move), true, move.usi);
      assert.equal(next.checked, true, move.usi);
    }
  }
});

test("成りだけが王手になる移動は不成を候補から除外し、元局面を変更しない", () => {
  const position = parsePosition("4k4/5S3/9/9/9/9/9/9/4K4 b - 1");
  const before = position.sfen, legal = listLegalMoves(position).map((move) => move.usi), checks = listLegalMoves(position, true).map((move) => move.usi);
  assert.ok(legal.includes("4b4a"));
  assert.ok(legal.includes("4b4a+"));
  assert.ok(!checks.includes("4b4a"));
  assert.ok(checks.includes("4b4a+"));
  assert.equal(position.sfen, before);
});

for (const [name, distance] of [["onePly", 1], ["threePly", 3], ["fivePly", 5]]) test(`既知の${distance}手詰: ${name}`, () => {
  const result = solveTsume(fixture[name].sfen, { maxPly: distance, timeoutMs: 5000, nodeLimit: 500000 });
  assert.equal(result.status, "mate"); assert.equal(result.distance, distance); assert.deepEqual(result.pv, fixture[name].pv || [fixture[name].userMove]);
  if(name==="fivePly") assert.equal(result.pv[1],fixture.fivePly.defense);
});

test("攻め方の主手順でも、選んだ王手下の全応手を検証済みとして返す", () => {
  const result = solveTsumeIterative(fixture.threePly.sfen, { maxPly: 3, timeoutMs: 5000, nodeLimit: 500000 });
  assert.equal(result.status, "mate"); assert.equal(result.complete, true); assert.equal(result.allRepliesComplete, true);
  assert.ok(result.verifiedBranches > 0);
});

test("保存PVと異なる複数の王手も詰みを維持すれば正解", () => {
  const root = parsePosition(fixture.multiple.sfen), attacker = root.color;
  for (const usi of fixture.multiple.correct) {
    const next = root.clone(), move = next.createMoveByUSI(usi); assert.ok(move && next.isValidMove(move)); next.doMove(move); assert.equal(next.checked, true);
    assert.equal(solveTsume(next, { attacker, maxPly: 2, timeoutMs: 3000 }).status, "mate");
  }
});

test("王手でも詰みを逃す手はnomate、玉方は逃れを最優先", () => {
  const root = parsePosition(fixture.threePly.sfen), attacker = root.color, move = root.createMoveByUSI("2g1g"); assert.ok(move); root.doMove(move); assert.equal(root.checked, true);
  assert.equal(solveTsume(root, { attacker, maxPly: 2, timeoutMs: 3000 }).status, "nomate");
});

test("玉方応手は短い詰みではなく最大distanceを選ぶ", () => {
  const result = selectDefenderOutcome([
    { move:"1a1b", status:"mate", distance:3, pv:["1a1b"] },
    { move:"2a2b", status:"mate", distance:5, pv:["2a2b"] },
    { move:"3a3b", status:"mate", distance:7, pv:["3a3b"] },
  ]);
  assert.equal(result.status, "mate");
  assert.equal(result.distance, 7);
  assert.equal(result.pv[0], "3a3b");
  assert.equal(result.complete, true);
  assert.equal(result.distanceExact, true);
});

test("玉方応手に詰み回避手があればdistanceより優先する", () => {
  const result = selectDefenderOutcome([
    { move:"1a1b", status:"mate", distance:3, pv:["1a1b"] },
    { move:"2a2b", status:"nomate", pv:["2a2b"] },
    { move:"3a3b", status:"mate", distance:5, pv:["3a3b"] },
  ]);
  assert.equal(result.status, "nomate");
  assert.equal(result.pv[0], "2a2b");
  assert.equal(result.selection, "escape");
});

test("応手探索は証明済みの逃げを見つけた時点で残り分岐を待たない", () => {
  const current="ln6l/2+B1g1g2/p1p1pkn2/3+r2Nsp/6P2/4P3P/PpP+r1P3/Ks3pS2/LsG3GNL b B4P2p 1";
  const result=solveTsumeDefense(current,{attacker:Color.WHITE,maxPly:8,timeoutMs:5000,nodeLimit:100000,
    knownRootMoves:[{move:"7i8i",status:"nomate",pv:["7i8i"],complete:true,distanceExact:true,depthLimited:false}]});
  assert.equal(result.status,"nomate");
  assert.deepEqual(result.pv,["7i8i"]);
  assert.equal(result.allRepliesComplete,false);
  assert.deepEqual(result.rootMoves.map((reply)=>reply.move),["7i8i"]);
});

test("玉方応手にunknownが残れば最長抵抗を確定しない", () => {
  const result = selectDefenderOutcome([
    { move:"1a1b", status:"mate", distance:5, pv:["1a1b"] },
    { move:"2a2b", status:"unknown", pv:["2a2b"], reason:"timeout" },
    { move:"3a3b", status:"mate", distance:7, pv:["3a3b"] },
  ]);
  assert.equal(result.status, "unknown");
  assert.equal(result.complete, false);
  assert.equal(result.provisionalMove, "3a3b");
  assert.equal(result.selection, "time-budget-candidate");
});

test("#5ca975の再試行は完了済み応手を再探索せず、未確定枝だけで詰み回避を確定する",()=>{
  const afterWrongAttack="l3k3l/1rsPgg+R2/2b1pN3/p1Np4p/1ppS1p3/2P3P2/PPN2P2P/2G1K1S2/+b7L w GSL3Pnp 1";
  const result=solveTsume(afterWrongAttack,{attacker:Color.BLACK,maxPly:6,timeoutMs:5000,nodeLimit:1_500_000,knownRootMoves:[
    {move:"4b4c",status:"mate",distance:2,pv:["4b4c","G*4a"],nodes:500,complete:true,timeout:false,nodeLimit:false},
  ]});
  assert.equal(result.status,"nomate");assert.equal(result.complete,true);assert.equal(result.pv[0],"5b4c");
  assert.deepEqual(result.rootMoves.map((reply)=>reply.move),["4b4c","5b4c"]);
  assert.equal(result.rootMoves.find((reply)=>reply.move==="4b4c").reused,true);
});

test("同じ最大distanceの応手はUSI順で決定的に選ぶ", () => {
  const replies = [
    { move:"4a4b", status:"mate", distance:7, pv:["4a4b"] },
    { move:"3a3b", status:"mate", distance:7, pv:["3a3b"] },
  ];
  const first = selectDefenderOutcome(replies), second = selectDefenderOutcome([...replies].reverse());
  assert.equal(first.pv[0], "3a3b");
  assert.equal(second.pv[0], "3a3b");
  assert.equal(first.bestMoveCount, 2);
});

test("玉方は最長手数を優先し、同手数なら攻め方の持ち駒が少ない応手を選ぶ", () => {
  const replies = [
    { move:"1a1b", status:"mate", distance:7, remainingHandPieces:2, pv:["1a1b"] },
    { move:"2a2b", status:"mate", distance:7, remainingHandPieces:0, pv:["2a2b"] },
    { move:"3a3b", status:"mate", distance:5, remainingHandPieces:0, pv:["3a3b"] },
  ];
  for (const order of [replies, [...replies].reverse()]) {
    const result = selectDefenderOutcome(order);
    assert.equal(result.pv[0], "2a2b");
    assert.equal(result.distance, 7);
    assert.equal(result.remainingHandPieces, 0);
    assert.equal(result.bestMoveCount, 1);
  }
});

test("問題 #2407ab はtargetPly 5に対し△5四玉で全体5手目まで抵抗する", () => {
  const initialSfen = "l2+R4l/4pgg2/1+Bp2kn2/p2ps1ppp/3B1P3/PpP2pP1P/1P2S1N2/3GG2R1/4K3L b N2P2snlp 1";
  const targetPly = 5, playedPly = 1, remainingTargetPly = targetPly - playedPly;
  const afterAttack = parsePosition(initialSfen), attack = afterAttack.createMoveByUSI("6e5d");
  assert.ok(attack && afterAttack.isValidMove(attack));
  afterAttack.doMove(attack);
  assert.equal(afterAttack.sfen, "l2+R4l/4pgg2/1+Bp2kn2/p2pB1ppp/5P3/PpP2pP1P/1P2S1N2/3GG2R1/4K3L w SN2P2snlp 1");

  const result = solveTsume(afterAttack, { attacker:Color.BLACK, maxPly:remainingTargetPly, timeoutMs:15000, nodeLimit:500000 });
  assert.equal(result.status, "mate");
  assert.equal(result.complete, true);
  assert.equal(result.distanceExact, true);
  assert.equal(result.distance, 4);
  assert.equal(result.pv[0], "4c5d");
  assert.equal(playedPly + result.distance, targetPly);
  assert.deepEqual(Object.fromEntries(result.rootMoves.map((reply) => [reply.move, reply.distance])), { "4c5c":2, "4c5d":4 });
  assert.equal(playedPly + result.rootMoves.find((reply) => reply.move === "4c5c").distance, 3);
  assert.equal(playedPly + result.rootMoves.find((reply) => reply.move === "4c5d").distance, 5);

});

test("問題 #733f22 は同じ最長手数なら持ち駒が少ない玉方応手を選ぶ",()=>{
  const initial="l6k1/4+R+B1g1/p4pnp1/1GNp2p1p/2+r6/1P4P2/P1+pPSP3/Sp2G4/2GKL4 b B2S2N2L4Pp 1";
  const afterAttack=applyUsiMove(parsePosition(initial),"4b4c");assert(afterAttack);
  assert.equal(afterAttack.color,Color.WHITE);assert.equal(afterAttack.checked,true);
  assert.deepEqual(listLegalMoves(afterAttack).map((move)=>move.usi),["2a1a","2a1b","2a3a","2b3b"]);
  const result=solveTsume(afterAttack,{attacker:Color.BLACK,maxPly:6,timeoutMs:20000,nodeLimit:400000});
  assert.equal(result.status,"mate");assert.equal(result.complete,true);assert.equal(result.distance,6);assert.equal(result.pv[0],"2a1b");
  assert.deepEqual(Object.fromEntries(result.rootMoves.map((reply)=>[reply.move,reply.distance])),{"2a1a":6,"2a1b":6,"2a3a":2,"2b3b":4});
  assert.equal(result.rootMoves.find((reply)=>reply.move==="2a1a").remainingHandPieces,12);
  assert.equal(result.rootMoves.find((reply)=>reply.move==="2a1b").remainingHandPieces,11);
  assert.equal(validateMatePv(afterAttack,result.pv,{attacker:Color.BLACK,maxPly:6}).valid,true);
  const defense=solveTsumeDefense(afterAttack,{attacker:Color.BLACK,maxPly:6,timeoutMs:20000,nodeLimit:400000});
  assert.equal(defense.pv[0],"2a1b");
  assert.equal(defense.remainingHandPieces,11);
});

test("問題 #19c085 は別手順の5手目後も合法応手が残る",()=>{
  const position=parsePosition("lnS4nl/kS1G5/1ppp+R2p1/p1r3p2/8p/3P1BP2/PPNKp1N1P/1S4S2/L2G4L b G3Pbg2p 1");
  for(const usi of ["G*9c","8a9c","8b8a","9b8a","6b7b"]){const move=position.createMoveByUSI(usi);assert.ok(move&&position.isValidMove(move),usi);assert.equal(position.doMove(move),true);}
  assert.equal(position.sfen,"lkS4nl/2G6/nppp+R2p1/p1r3p2/8p/3P1BP2/PPNKp1N1P/1S4S2/L2G4L w 3Pb2gs2p 1");
  assert.deepEqual(listLegalMoves(position).map((move)=>move.usi),["8a7b","8a9b"]);

});

test("問題 #19c085 の解答は攻方最短・玉方最長のミニマックス手順を選ぶ",()=>{
  const sfen="lnS4nl/kS1G5/1ppp+R2p1/p1r3p2/8p/3P1BP2/PPNKp1N1P/1S4S2/L2G4L b G3Pbg2p 1";
  const result=solveTsumeIterative(sfen,{maxPly:5,timeoutMs:5000,nodeLimit:500000});
  assert.equal(result.status,"mate");assert.equal(result.distance,5);assert.deepEqual(result.pv,["8b9a+","9b9c","7a8b","9c8b","G*9b"]);
  const sameKing=parsePosition(sfen);for(const usi of ["8b9a+","9b9a"]){const move=sameKing.createMoveByUSI(usi);assert.ok(move&&sameKing.isValidMove(move));sameKing.doMove(move);}
  const short=solveTsumeIterative(sameKing,{attacker:Color.BLACK,maxPly:3,timeoutMs:5000,nodeLimit:500000});
  assert.equal(short.distance,1);assert.deepEqual(short.pv,["G*8b"]);
});

test("5手以内に詰まない玉方応手があれば攻め方の着手はnomate", () => {
  const initialSfen = "l2+R4l/4pgg2/1+Bp2kn2/p2ps1ppp/3B1P3/PpP2pP1P/1P2S1N2/3GG2R1/4K3L b N2P2snlp 1";
  const afterAttack = parsePosition(initialSfen), attack = afterAttack.createMoveByUSI("6a6c");
  assert.ok(attack && afterAttack.isValidMove(attack));
  afterAttack.doMove(attack);
  const result = solveTsume(afterAttack, { attacker:Color.BLACK, maxPly:4, timeoutMs:15000, nodeLimit:500000 });
  assert.equal(result.status, "nomate");
  assert.equal(result.selection, "escape");
  assert.equal(result.pv[0], "4b5c");
  assert.ok(result.rootMoves.some((reply) => reply.status === "nomate"));
  assert.ok(result.rootMoves.some((reply) => reply.status === "mate" && reply.distance === 2));
});

test("盤上の応手・持ち駒の合駒も全て比較し同距離なら持ち駒が少ない手を選ぶ", () => {
  const position = parsePosition(fixture.threePly.sfen), attack = position.createMoveByUSI(fixture.threePly.userMove);
  assert.ok(attack && position.isValidMove(attack)); position.doMove(attack);
  const result = solveTsume(position, { attacker:Color.WHITE, maxPly:2, timeoutMs:5000, nodeLimit:500000 });
  assert.equal(result.status, "mate");
  assert.equal(result.bestMoveCount, 1);
  assert.equal(result.pv[0], "1f1e");
  assert.deepEqual(result.rootMoves.map((reply) => reply.move), ["1f1e", "N*2f", "S*2f"]);
  assert.ok(result.rootMoves.every((reply) => reply.distance === 2));
  assert.deepEqual(result.rootMoves.map((reply) => reply.remainingHandPieces), [2,3,3]);
});

test("問題 #3fbe8b は内部ソルバーとUSIの各PVを5手詰として検証できる",()=>{
  const sfen="lnk6/2g5+R/pG1b3p1/2p2p3/N6Pp/PpP3p1P/3PS4/2K3P2/LN1S5 b RBGS2L2Pgsn3p 1";
  const result=solveTsume(sfen,{attacker:Color.BLACK,maxPly:5,timeoutMs:25000,nodeLimit:50000,stopAtFirstMate:true});
  assert.equal(result.status,"mate");assert.equal(result.distance,5);assert.equal(result.pv.length,5);
  assert.equal(validateMatePv(sfen,result.pv,{attacker:Color.BLACK,maxPly:5}).valid,true);
  const usiPv=["G*6a","7a6a","8c7b","6c7b","G*6b"];
  assert.equal(validateMatePv(sfen,usiPv,{attacker:Color.BLACK,maxPly:5}).valid,true);
  assert.equal(validateMatePv(sfen,usiPv.slice(0,4),{attacker:Color.BLACK,maxPly:5}).valid,false);
});

test("探索上限はnomateではなくunknown", () => {
  const result = solveTsume(fixture.fivePly.sfen, { maxPly: 5, timeoutMs: 5000, nodeLimit: 1 });
  assert.equal(result.status, "unknown"); assert.equal(result.reason, "node-limit"); assert.equal(result.nodeLimit, true);
});

test("timeoutはnomateではなくunknown", (t) => {
  let now=0;t.mock.method(Date,"now",()=>now++);
  const result = solveTsume(fixture.fivePly.sfen, { maxPly: 5, timeoutMs: 1, nodeLimit: 500000 });
  assert.equal(result.status, "unknown"); assert.match(result.reason, /timeout|incomplete/);
});

test("短い反復深化がunknownなら最短手数を確定しない", () => {
  const result = solveTsumeIterative(fixture.fivePly.sfen, { maxPly: 5, timeoutMs: 5000, nodeLimit: 1 });
  assert.equal(result.status, "unknown"); assert.equal(result.exact, false); assert.match(result.reason, /^shorter-/);
});

test("後手番を保持し、手数番号だけを除いて重複キー化", () => {
  assert.equal(parsePosition(fixture.threePly.sfen).color, Color.WHITE);
  assert.equal(normalizePositionKey(fixture.threePly.sfen), normalizePositionKey(fixture.threePly.sfen.replace(/ 108$/, " 999")));
});

test("探索手数の上限で詰みが見つからなくても、逃れの確定応手にしない",()=>{
 const sfen="l7l/9/1r3p3/4+B1ppp/P3PN3/LP5kP/1G1SBP2G/1K7/1N2G3L w G3Pr3s2n6p 1";
 const result=solveTsumeDefense(sfen,{attacker:"black",maxPly:2,timeoutMs:5000,nodeLimit:400000});
 assert.equal(result.status,"unknown");
 assert.equal(result.complete,false);
 assert.equal(result.reason,"depth-limit");
});

test("探索の再開用メモに時間切れ・中断の判定を残さない",()=>{
 const searchMemo=new Map();let calls=0;
 const result=solveTsumeIterative(fixture.multiple.sfen,{maxPly:7,timeoutMs:10000,nodeLimit:400000,searchMemo,shouldCancel:()=>++calls>100});
 assert.equal(result.status,"unknown");
 assert.ok(searchMemo.size>0);
 assert.ok([...searchMemo.values()].every(entry=>entry.status!=="unknown"));
});

test("#cfdaf7の3局面は規定手数内の逃れを証明し、最長未確定のエラーにしない",()=>{
 const initial="8l/P1pr5/Kl1sp1g1p/5p1s1/3G3kP/1P1PPP1p1/3S1N1P1/2G6/1N6+n w BGL2Prbsnl4p 1";
 for(const moves of [["B*7a"],["R*9d"],["R*9d","9c8c","9d9c"]]){
  const position=parsePosition(initial);for(const usi of moves)assert.ok(position.doMove(position.createMoveByUSI(usi)));
  const result=solveTsumeDefense(position,{attacker:Color.WHITE,maxPly:12,escapeWithinPly:9-moves.length,timeoutMs:10000,nodeLimit:400000});
  assert.equal(result.selection,"bounded-escape");assert.equal(result.status,"nomate");assert.equal(result.complete,true);
  assert.equal(result.exactWithinLimit,true);assert.equal(result.survivesPly,9-moves.length);
  assert.equal(result.distanceExact,false);assert.equal(result.allRepliesComplete,false);
  assert.ok(listLegalMoves(position).some(move=>move.usi===result.pv[0]));
  position.doMove(position.createMoveByUSI(result.pv[0]));
  const proof=solveTsume(position,{attacker:Color.WHITE,maxPly:8-moves.length,stopAtFirstMate:true,timeoutMs:10000,nodeLimit:400000});
  assert.equal(proof.status,"nomate");assert.equal(proof.complete,true);
 }
});

test("規定手数内の詰みが保たれていれば全応手を比較して最長を選ぶ",()=>{
 const position=parsePosition("8l/P1pr5/Kl1sp1g1p/5p1s1/3G3kP/1P1PPP1p1/3S1N1P1/2G6/1N6+n w BGL2Prbsnl4p 1");
 position.doMove(position.createMoveByUSI("N*8a"));
 const result=solveTsumeDefense(position,{attacker:Color.WHITE,maxPly:12,escapeWithinPly:8,timeoutMs:10000,nodeLimit:400000});
 assert.equal(result.status,"mate");assert.equal(result.selection,"longest-resistance");
 assert.equal(result.allRepliesComplete,true);assert.equal(result.distance,8);assert.equal(result.pv[0],"9c8c");
 assert.deepEqual(result.rootMoves.map(reply=>reply.distance),[6,8,2]);
});

test("メモから復元した終端の不詰を深さ不足に変えない",()=>{
 const position="8k/9/9/9/9/9/9/9/K8 b - 1",searchMemo=new Map();
 const first=solveTsume(position,{maxPly:3,searchMemo});
 assert.equal(first.status,"nomate");assert.equal(first.depthLimited,false);
 const second=solveTsume(position,{maxPly:3,searchMemo});
 assert.equal(second.depthLimited,false);assert.equal(second.nodes,1);
 const chosen=selectDefenderOutcome([
  {move:"a",status:"nomate",pv:["a"],complete:true,depthLimited:true},
  {move:"b",status:"nomate",pv:["b"],complete:true,depthLimited:false},
 ]);
 assert.equal(chosen.depthLimited,false);assert.deepEqual(chosen.pv,["b"]);
});

// 無駄合（2026-11-27 ユーザー判断）: 玉方は無駄合をせず、手数にも数えない。
// ▲2三角（2二の角が引く）で2六の香の空き王手。2二〜2五への合駒は香に取られるだけで、取った駒も使わずに詰む。
test("無駄合しか応手がない王手は1手詰（無駄合は手数に数えない）", () => {
  const sfen = "6pk1/6lBp/9/9/9/7L1/9/9/K8 b S2rb4g3s4n2l16p 1";
  const solved = solveTsumeIterative(sfen, { maxPly: 3, timeoutMs: 10_000 });
  assert.equal(solved.status, "mate");
  assert.equal(solved.distance, 1);
  assert.deepEqual(solved.pv, ["2b3c"]);
  const after = applyUsiMove(parsePosition(sfen), "2b3c");
  assert.ok(listLegalMoves(after).length > 0, "合駒は合法手としては残る");
  assert.equal(isTsumeMate(after), true);
  assert.equal(validateMatePv(sfen, ["2b3c"], { maxPly: 1 }).valid, true);
});

test("取り返せる合駒は無駄合ではない", () => {
  // 1三の玉方の銀が2二に利いているので、2二の合駒を香で取っても銀で取り返せる
  const sfen = "6pk1/6lBp/8s/9/9/7L1/9/9/K8 b S2rb4g2s4n2l16p 1";
  const after = applyUsiMove(parsePosition(sfen), "2b3c");
  assert.equal(isTsumeMate(after), false);
  const drop = after.createMoveByUSI("P*2b");
  assert.equal(isUselessInterposition(after, drop, "black", (next) => isTsumeMate(next, "black") ? "mate" : "nomate"), false);
});

test("#9be605は7手目の詰みを2通り認め、飛成あとの5二金は有効な合駒", () => {
  const sfen = "8R/7R1/5k1B1/9/5B1G1/9/9/9/K8 b 3g4s4n4l18p 1";
  const prefix = ["2c3b+","4c5b","3b4b","5b6b","4b6d","G*3b"];
  for (const lastMove of ["4e6c+","6d6c"]) {
    assert.equal(validateMatePv(sfen,[...prefix,lastMove],{attacker:"black",maxPly:7}).valid,true);
  }
  const seventh=applyUsiMove(prefix.reduce(applyUsiMove,parsePosition(sfen)),"2b3b+");
  assert.equal(isTsumeMate(seventh),false);
  const capture=applyUsiMove(applyUsiMove(seventh,"G*5b"),"3b5b");
  assert.ok(applyUsiMove(capture,"6b5b"),"玉方は5二の竜を玉で取り返せる");
  assert.equal(validateMatePv(sfen,[...prefix,"2b3b+","G*5b","6d6c"],{attacker:"black",maxPly:9}).valid,true);
});

test("王手された局面の合駒の升は、81升に打ってみる方法と同じ", () => {
  const position = applyUsiMove(parsePosition("6pk1/6lBp/9/9/9/7L1/9/9/K8 b S2rb4g3s4n2l16p 1"), "2b3c");
  const squares = [...new Set(listLegalMoves(position).filter((move) => typeof move.from === "string").map((move) => move.to.usi))].sort();
  assert.deepEqual(squares, ["2b", "2c", "2d", "2e"]);
});
