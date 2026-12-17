import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { handleTsumeApi } from "../lib/tsume-api.mjs";
import { isCompleteTsumeResult } from "../lib/tsume-playback.mjs";

const sfen="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
async function solve(body, store, engine) {
  const req=Readable.from([JSON.stringify({generation:"fixture",requestId:"fixture",problemId:"fixture",playedPly:0,attacker:"black",sfen,maxPly:1,targetPly:1,...body})]); req.method="POST";
  const events=[];
  const res={writeHead(status){assert.equal(status,200);},write(line){events.push(JSON.parse(line));},end(line){events.push(JSON.parse(line));}};
  await handleTsumeApi(req,res,new URL("http://localhost/api/tsume/solve"),{store,engineFallback:engine,
    service:{solve:()=>assert.fail("display cache must not invoke proof search")},extraction:{},publicImport:{}});
  return events;
}

test("latest display PV survives DB reopen, stays separate from proofs and respects engine key",()=>{
  const filename=join(mkdtempSync(join(tmpdir(),"tsume-live-")),"db.sqlite");
  let store=createTsumeStore(filename);
  const proof={status:"mate",pv:["R*5b"],distance:1,nodes:9,complete:true,exact:true,distanceExact:true,allRepliesComplete:true,selection:"shortest-mate"};
  store.putCache(sfen,1,proof,"black",true,"iterative-shortest");
  store.putLiveAnalysis(sfen,1,"black","engine-a",{...proof,depth:10});
  store.putLiveAnalysis(sfen,1,"black","engine-a",{status:"unknown",pv:["R*5b"],nodes:50,depth:20});
  store.close();store=createTsumeStore(filename);
  try {
    const saved=store.getLiveAnalysis(sfen,1,"black","engine-a");
    assert.equal(saved.depth,20);assert.equal(saved.status,"unknown");assert.equal(saved.complete,false);
    assert.equal(isCompleteTsumeResult(saved),false);
    assert.equal(store.getCache(sfen,1,"black",true,"iterative-shortest").complete,true);
    assert.equal(store.getLiveAnalysis(sfen,1,"black","engine-b"),null);
    assert.equal(store.getLiveAnalysis(sfen,1,"black","engine-a","practice-3000"),null);
  } finally {store.close();}
});

test("background saves updates, reopening answer/hint reuses SQLite without engine work",async()=>{
  const filename=join(mkdtempSync(join(tmpdir(),"tsume-live-api-")),"db.sqlite");
  let store=createTsumeStore(filename),searches=0;
  const engine={diagnostics:()=>({engineName:"fixture-engine"}),solveTsumeFallback:async({onUpdate})=>{
    searches++;onUpdate({pv:["R*5b"],nodes:10,depth:5});onUpdate({pv:["R*5b"],nodes:50,depth:15});return {pv:["R*5b"],nodes:50,depth:15};
  }};
  await solve({purpose:"background-answer",stream:true},store,engine);
  store.close();store=createTsumeStore(filename);
  try {
    const answer=await solve({purpose:"answer",stream:true,generation:"reopened",requestId:"reopened"},store,engine);
    assert.equal(answer[0].result.source,"cache");assert.equal(answer[0].result.depth,15);
    assert.equal(answer.at(-1).result.generation,"reopened");assert.equal(answer.at(-1).result.complete,false);
    const hint=await solve({purpose:"hint",engineOnly:true,useStoredSolution:true},store,engine);
    assert.deepEqual(hint[0].pv,["R*5b"]);assert.equal(hint[0].source,"cache");assert.equal(searches,1);
    assert.equal(store.getCache(sfen,1,"black",true,"iterative-shortest"),null);
    await solve({purpose:"background-answer",stream:true},store,engine);
    assert.equal(searches,2,"background refresh continues after publishing cached result");
  } finally {store.close();}
});

test("unproven partial line remains display data, and invalid engine PV cannot overwrite it",async()=>{
  const filename=join(mkdtempSync(join(tmpdir(),"tsume-live-partial-")),"db.sqlite"),store=createTsumeStore(filename);
  const initial="l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1Pn/P2P2P1K/B2S3gP/4G4/L1R5L w S3N5Pp 108";
  const body={sfen:initial,initialSfen:initial,attacker:"white",maxPly:3,targetPly:3,purpose:"background-answer",stream:true};
  const engine={solveTsumeFallback:async({onUpdate})=>{onUpdate({pv:["4e3f"],depth:10});onUpdate({pv:["1a1b"],depth:20});return {pv:[]};}};
  try {
    await solve(body,store,engine);
    const answer=await solve({...body,purpose:"answer"},store,engine);
    assert.deepEqual(answer.at(-1).result.pv,["4e3f"]);assert.equal(answer.at(-1).result.status,"unknown");
    assert.equal(answer.at(-1).result.complete,false);
  } finally {store.close();}
});

test("practice responses persist without becoming proofs and honor thinking-time settings",async()=>{
  const store=createTsumeStore(join(mkdtempSync(join(tmpdir(),"tsume-practice-cache-")),"db.sqlite"));
  const current="B6gl/R6+N1/k2gp4/p1p1sN+S2/1R7/1PP1P1G1p/P1NP1P2P/2GS5/L2K4L w SN7Pbl 1";
  let searches=0;
  const engine={solveTsumeFallback:async()=>{searches++;return {status:"practice",pv:["9c9b"],nodes:123};}};
  const body={sfen:current,attacker:"black",maxPly:1,targetPly:5,playedPly:5,purpose:"defense",training:true,timeoutMs:3000};
  try {
    await solve(body,store,engine);
    const second=await solve({...body,requestId:"second"},store,engine);
    assert.equal(second[0].status,"practice");assert.equal(second[0].complete,false);assert.equal(second[0].source,"cache");assert.equal(searches,1);
    await solve({...body,timeoutMs:5000},store,engine);assert.equal(searches,2);
  } finally {store.close();}
});

test("practice cache uses the engine for the requested board after a fallback", async () => {
  const store=createTsumeStore(":memory:");
  const current="B6gl/R6+N1/k2gp4/p1p1sN+S2/1R7/1PP1P1G1p/P1NP1P2P/2GS5/L2K4L w SN7Pbl 1";
  const body={sfen:current,attacker:"black",maxPly:1,targetPly:5,playedPly:5,purpose:"defense",training:true,timeoutMs:3000};
  let selected="mini", searches=0;
  const engine={
    diagnostics:(position)=>({ profileId:position?.board.findKing("black") ? selected : "mini" }),
    solveTsumeFallback:async()=>{searches++;return {status:"practice",pv:["9c9b"],engineName:selected};},
  };
  try {
    await solve(body,store,engine);
    selected="legacy";
    const [afterSwitch]=await solve(body,store,engine);
    assert.equal(afterSwitch.engineName,"legacy");
    const [repeated]=await solve(body,store,engine);
    assert.equal(repeated.source,"cache");
    assert.equal(repeated.engineName,"legacy");
    assert.equal(searches,2);
  } finally { store.close(); }
});
