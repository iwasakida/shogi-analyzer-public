import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InitialPositionSFEN, Position } from "tsshogi";
import { DOJO_RULE_VERSION, endgamePlies, dojoCandidate, verifyDojoCandidate, saveDojoCandidate, readDojoCandidates, drawDojoCandidate } from "../lib/endgame-dojo.mjs";
const initial = InitialPositionSFEN.STANDARD;
const analysis = (white = false) => ({candidates:["7g7f","2g2f","9g9f"].map((usi,i) => ({pv:[white ? usi.replace(/g/g,"c").replace(/f/g,"d") : usi],score:{type:"cp",value:[1500,700,0][i]*(white ? -1 : 1)}}))});
test("qualification uses the user's side and rejects forced wins, losses, bounds and incomplete/duplicate candidates", () => {
  assert.equal(dojoCandidate(initial,analysis()).score,1500);
  assert.equal(dojoCandidate(initial.replace(" b "," w "),analysis(true)).side,"white");
  for (const mutate of [a=>a.candidates.pop(),a=>a.candidates[2].score.value=-1,a=>a.candidates[1].score.type="mate",a=>a.candidates[0].score.value=2001,a=>a.candidates[0].score.value=999,a=>a.candidates[2].score.bound="lowerbound",a=>a.candidates[2].pv=a.candidates[0].pv,a=>a.candidates[2].pv=["bad"]]) {
    const a=analysis();mutate(a);assert.equal(dojoCandidate(initial,a),null);
  }
  assert.equal(dojoCandidate("invalid",analysis()),null);
  assert.equal(dojoCandidate("4k4/4R4/9/9/9/9/9/9/4K4 w - 1",analysis()),null);
});
test("endgame starts at 70 plies only after a promotion or two non-pawn captures", () => {
  const root = "4k4/9/5R3/9/9/9/9/9/4K4 b - 1";
  const board=Position.newBySFEN(root),move=board.createMoveByUSI("4c4b+");assert(board.isValidMove(move));board.doMove(move);
  const positions=Array.from({length:70},()=>({sfen:root}));
  positions[69]={sfen:board.sfen,moveUsi:move.usi};
  const next=board.createMoveByUSI("5a6a");assert(board.isValidMove(next));board.doMove(next);positions.push({sfen:board.sfen,moveUsi:next.usi});
  assert.deepEqual(endgamePlies(positions),[70]);
  assert.deepEqual(endgamePlies(Array.from({length:90},()=>({sfen:initial}))),[]);
  const captureRoot="4k4/1n7/1s7/9/1R7/9/9/9/4K4 b - 1",captureBoard=Position.newBySFEN(captureRoot);
  const captured=Array.from({length:68},()=>({sfen:captureRoot}));
  for(const usi of ["8e8c","5a6a","8c8b"]) { const move=captureBoard.createMoveByUSI(usi);assert(captureBoard.isValidMove(move));captureBoard.doMove(move);captured.push({sfen:captureBoard.sfen,moveUsi:usi}); }
  assert.deepEqual(endgamePlies(captured),[70]);
});
test("a longer search must independently keep all conditions; abort prevents acceptance", async () => {
  let calls=[];
  assert.equal((await verifyDojoCandidate(initial,async(_,settings)=>{calls.push(settings);return analysis();},new AbortController().signal)).score,1500);
  assert.deepEqual(calls.map(s=>[s.durationMs,s.multiPv]),[[3000,3],[15000,3]]);
  let count=0;assert.equal(await verifyDojoCandidate(initial,async()=>{const a=analysis();if(++count===2)a.candidates[2].score.value=-100;return a;},new AbortController().signal),null);
  const control=new AbortController();await assert.rejects(verifyDojoCandidate(initial,async()=>{control.abort();return analysis();},control.signal),{name:"AbortError"});
});
test("concurrent saves deduplicate positions ignoring move number, and draw hides source/answers",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"dojo-"));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,"dojo.json"),row=dojoCandidate(initial,analysis());
  assert.deepEqual(await Promise.all([saveDojoCandidate(file,row,{type:"history",id:"private"}),saveDojoCandidate(file,{...row,sfen:initial.replace(/ 1$/," 77")},{type:"pro",id:"pro"})]),[true,false]);
  const rows=await readDojoCandidates(file);assert.equal(rows.length,1);
  assert.deepEqual(Object.keys(drawDojoCandidate(rows).position).sort(),["id","sfen","side"]);
  assert.equal(drawDojoCandidate([...rows,{...rows[0],id:"other"}],rows[0].id,()=>0).position.id,"other");
  assert.equal(JSON.parse(await readFile(file,"utf8"))[0].source.id,"private");
});

test("random draw prefers eligible pro problems, avoids the previous pro when possible, and preserves total count", () => {
  const base={...dojoCandidate(initial,analysis()),ruleVersion:DOJO_RULE_VERSION};
  const history={...base,id:"history",source:{type:"history"}};
  const pro1={...base,id:"pro1",source:{type:"pro"}};
  const pro2={...base,id:"pro2",source:{type:"pro"}};
  const rows=[history,pro1,pro2];
  assert.equal(drawDojoCandidate(rows,"",()=>0).position.id,"pro1");
  assert.equal(drawDojoCandidate(rows,"",()=>0.99).position.id,"pro2");
  assert.equal(drawDojoCandidate(rows,"pro1",()=>0).position.id,"pro2");
  assert.equal(drawDojoCandidate(rows,"pro2",()=>0.99).position.id,"pro1");
  assert.equal(drawDojoCandidate(rows).count,3);
  assert.equal(drawDojoCandidate([history,pro1],"pro1").position.id,"history");
  assert.equal(drawDojoCandidate([history,{...pro1,ruleVersion:-1}]).position.id,"history");
  assert.equal(drawDojoCandidate([history,{...pro1,score:0}]).position.id,"history");
  assert.equal(drawDojoCandidate([history]).position.id,"history");
  assert.equal(drawDojoCandidate([]).position,null);
});

test("draw follows unseen pro, unseen history, seen pro, seen history in that order", () => {
 const base={...dojoCandidate(initial,analysis()),ruleVersion:DOJO_RULE_VERSION};
 const rows=[{...base,id:"seen-history",source:{type:"history"}},{...base,id:"seen-pro",source:{type:"pro"}},{...base,id:"new-history",source:{type:"history"}},{...base,id:"new-pro",source:{type:"pro"}}];
 const seen=new Set(["seen-history","seen-pro"]);
 for(const expected of ["new-pro","new-history","seen-pro"]) {
  assert.equal(drawDojoCandidate(rows,"",()=>0,seen).position.id,expected);
  seen.add(expected);
 }
 assert.equal(drawDojoCandidate(rows.filter(r=>r.source.type!=="pro"),"",()=>0,seen).position.id,"seen-history");
 const twoPro=[rows[1],{...rows[1],id:"another-pro"}];
 assert.equal(drawDojoCandidate(twoPro,"seen-pro",()=>0,new Set(["seen-pro","another-pro"])).position.id,"another-pro");
});

test("source and loss filters select only matching positions",()=>{
 const base={...dojoCandidate(initial,analysis()),ruleVersion:DOJO_RULE_VERSION};
 const rows=[{...base,id:"own",source:{type:"history",id:"mine"}},{...base,id:"other",source:{type:"history",id:"theirs"}},{...base,id:"pro",source:{type:"pro"}}];
 const ownIds=new Set(["mine"]),lost=new Set(["own","pro"]),seen=new Set(["own"]);
 assert.equal(drawDojoCandidate(rows,"",()=>0,seen,{source:"own",ownIds,progress:"lost",lost}).position.id,"own");
 assert.equal(drawDojoCandidate(rows,"",()=>0,seen,{source:"pro",ownIds,progress:"lost",lost}).position.id,"pro");
 assert.equal(drawDojoCandidate(rows,"",()=>0,seen,{source:"own",ownIds:new Set(),progress:"all"}).count,0);
 assert.equal(drawDojoCandidate(rows,"own",()=>0,seen,{progress:"all"}).position.id,"own");
 assert.equal(drawDojoCandidate(rows,"",()=>0,seen,{progress:"unseen"}).count,2);
 assert.equal(drawDojoCandidate(rows,"",()=>0,new Set(rows.map(row=>row.id)),{progress:"unseen"}).position,null);
});
