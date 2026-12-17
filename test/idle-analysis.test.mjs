import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IdleAnalysis } from "../lib/idle-analysis.mjs";
import { IdleAnalysisOrder } from "../lib/idle-analysis-order.mjs";
const initial = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const after = "lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 2";
const game = {id:"game",blackName:"オーナー",whiteName:"opponent",positions:[{sfen:initial},{sfen:after,moveUsi:"7g7f"}]};
async function fixture(t, overrides={}) {
  const dir = await mkdtemp(join(tmpdir(),"idle-analysis-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const config = {stateFile:join(dir,"state.json"),historyFile:join(dir,"history.json"),settingsFile:join(dir,"settings.json"),problemsFile:join(dir,"problems.json"),playerName:"owner",ownerId:"owner",idle:async()=>300_001,busy:()=>false,extract:async()=>0,analyze:async(sfen,settings)=>({score:{type:"cp",value:sfen.includes("2P6")?-1000:100},pv:["2g2f"],bestMove:"2g2f",problemAnalysis:settings}),...overrides};
  await writeFile(config.historyFile,JSON.stringify([game,{...game,id:"deleted",deletedAt:1}]));
  const manager = new IdleAnalysis(config); clearInterval(manager.timer); await manager.loaded; await manager.setEnabled(true);
  t.after(()=>manager.close()); return {manager,config};
}
test("idle generation saves one problem, skips tombstones, and resumes after restart without duplicates",async t=>{
  let analyzed=0,extracted=0;
  const {manager,config}=await fixture(t,{analyze:async(sfen,settings)=>{analyzed++; return {score:{type:"cp",value:sfen.includes("2P6")?-1000:100},pv:["2g2f"],bestMove:"2g2f",problemAnalysis:settings};},extract:async()=>{extracted++;return 0;}});
  await manager.tick(); assert.equal(analyzed,5); assert.equal(manager.getState().next,1);
  const rows=JSON.parse(await readFile(config.problemsFile,"utf8")); assert.equal(rows.length,1);assert.equal(rows[0].ownerId,"owner");
  manager.close(); const resumed=new IdleAnalysis(config); clearInterval(resumed.timer);t.after(()=>resumed.close());await resumed.loaded;
  for(let i=0;i<5;i++)await resumed.tick();
  assert.equal(analyzed,5);assert.equal(extracted,2);assert.equal(resumed.getState().processed,2);assert.equal(resumed.getState().status,"complete");
  assert.equal(JSON.parse(await readFile(config.problemsFile,"utf8")).length,1);
});
test("active Mac or interactive engine prevents work",async t=>{
  let calls=0;
  const {manager}=await fixture(t,{idle:async()=>1000,analyze:async()=>{calls++;}});
  await manager.tick();assert.equal(calls,0);
  manager.idle=async()=>300_001;manager.busy=()=>true;await manager.tick();assert.equal(calls,0);assert.equal(manager.getState().status,"waiting");
});
test("admin toggle controls another user's background work",async t=>{
  let allowed=false,calls=0;
  const {manager}=await fixture(t,{ownerId:"test",enabledByAdmin:()=>allowed,analyze:async()=>{calls++;throw Object.assign(new Error("stop"),{code:"INSUFFICIENT_ANALYSIS"});}});
  await manager.tick();assert.equal(calls,0);
  allowed=true;await manager.tick();assert(calls>0);
  const before=calls;allowed=false;await manager.tick();assert.equal(calls,before);
});
test("polling aborts in-flight work without starting a second job, preserving partial results",async t=>{
  let calls=0;
  const {manager}=await fixture(t,{analyze:async(sfen,settings,signal)=>{
    calls++;if(calls===1)return {score:{type:"cp",value:100},pv:["2g2f"],bestMove:"2g2f",problemAnalysis:settings};
    return new Promise((resolve,reject)=>signal.addEventListener("abort",()=>reject(new DOMException("pause","AbortError")),{once:true}));
  }});
  const running=manager.tick();
  while(calls<2)await new Promise(resolve=>setTimeout(resolve,5));
  await manager.tick();await manager.tick();assert.equal(calls,2);assert.equal(manager.running,true);
  manager.idle=async()=>0;await manager.tick();await running;
  assert.equal(manager.running,false);assert.equal(manager.getState().processed,0);
  const job=Object.values(manager.state.jobs)[0];assert.ok(job.analyses[0]);assert.equal(job.analyses[1],undefined);
});
test("disabling persists across restart and does not analyze",async t=>{
  const {manager,config}=await fixture(t);await manager.setEnabled(false);manager.close();
  const resumed=new IdleAnalysis(config);clearInterval(resumed.timer);t.after(()=>resumed.close());await resumed.tick();
  assert.equal(resumed.getState().enabled,false);assert.equal(resumed.getState().status,"disabled");
});
test("older games without snapshots rebuild legal move positions", async()=>{
  const {idleGamePositions}=await import("../lib/idle-analysis.mjs");
  const positions=idleGamePositions({text:"先手：オーナー\n後手：相手\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n"});
  assert.equal(positions.length,3);assert.equal(positions[1].moveUsi,"7g7f");assert.equal(positions[2].moveUsi,"3c3d");
});
test("history tsume worker saves a verified mate once with the original source ply", async t=>{
  const { createMateWorker } = await import("../lib/tsume-mate-engine-sync.mjs");
  const {createTsumeStore}=await import("../lib/tsume-store.mjs");
  const dir=await mkdtemp(join(tmpdir(),"idle-tsume-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const dbFile=join(dir,"tsume.sqlite");
  const one={...game,positions:[{sfen:"3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1"}]};
  const run=()=>new Promise((resolve,reject)=>{
    const worker=createMateWorker(new URL("../workers/extract-history-worker.mjs",import.meta.url),{workerData:{game:one,dbFile,sourcePly:57,maxPly:3,timeoutMs:1000,nodeLimit:250000,problemLimit:1}});
    worker.on("message",m=>{if(m.type==="done")resolve(m);if(m.type==="error")reject(new Error(m.error));});worker.on("error",reject);
  });
  assert.equal((await run()).created,1);assert.equal((await run()).created,0);
  const store=createTsumeStore(dbFile);try { const rows=store.list({source:"history"});assert.equal(rows.length,1);assert.equal(rows[0].sourcePly,57);assert.equal(rows[0].verifiedStatus,"verified"); }finally{store.close();}
});
test("insufficient next-move results do not block later positions or get marked complete",async t=>{
  let finished;
  const {manager}=await fixture(t,{analyze:async()=>{throw Object.assign(new Error("missing PV"),{code:"INSUFFICIENT_ANALYSIS"});},complete:async(g,s,insufficient)=>{finished=insufficient;}});
  for(let i=0;i<5;i++)await manager.tick();
  assert.equal(manager.getState().status,"complete");assert.equal(manager.getState().processed,2);assert.equal(manager.getState().insufficient,1);assert.equal(finished,true);assert.equal(manager.getState().next,0);
});
test("completed histories receive dojo backfill without repeating next-move or tsume work",async t=>{
  const {Position}=await import("tsshogi"),{listLegalMoves}=await import("../lib/tsume-solver.mjs");
  const root="4k4/9/5R3/9/9/9/9/9/4K4 b - 1",board=Position.newBySFEN(root);
  board.doMove(board.createMoveByUSI("4c4b+"));const promoted=board.sfen;board.doMove(board.createMoveByUSI("5a6a"));
  const positions=Array.from({length:69},()=>({sfen:root}));positions.push({sfen:promoted,moveUsi:"4c4b+"},{sfen:board.sfen,moveUsi:"5a6a"});
  let searched=0;
  const {manager,config}=await fixture(t,{extract:async()=>{throw new Error("must not re-extract tsume");},analyze:async(sfen,settings)=>{
    searched++;assert.equal(settings.multiPv,3);return {candidates:listLegalMoves(Position.newBySFEN(sfen)).slice(0,3).map((move,i)=>({pv:[move.usi],score:{type:"cp",value:[1500,800,100][i]}}))};
  }});
  manager.dojoFile=join(config.stateFile,"..","dojo.json");
  const saved={...game,positions};await writeFile(config.historyFile,JSON.stringify([saved]));
  const prepared=manager.prepare(saved);manager.state.jobs[manager.historyKey(prepared,"owner",{durationMs:3000,multiPv:1})]={ply:positions.length,analyses:{},phase:"next"};
  assert.equal(await manager.hasPendingHistory(),true);await manager.tick();assert.equal(searched,2);
  assert.equal(manager.getState().dojo,1);assert.equal(await manager.hasPendingHistory(),false);await manager.tick();assert.equal(searched,2);
  assert.equal(JSON.parse(await readFile(manager.dojoFile,"utf8")).length,1);
});
test("pro kifu waits for user history priority, generates only shared tsume/dojo, and resumes",async t=>{
  let allowed=false,extracted=0;
  const {manager,config}=await fixture(t,{extract:async(g)=>{assert.equal(g.backgroundSource,"pro");extracted++;return 1;},analyze:async()=>{throw new Error("pro must never generate next move");}});
  await writeFile(config.historyFile,"[]");manager.proFile=join(config.stateFile,"..","pro.json");manager.canProcessPro=()=>allowed;
  await writeFile(manager.proFile,JSON.stringify([{id:"pro",blackName:"A",whiteName:"B",text:"先手：A\n後手：B\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n"}]));
  await manager.tick();assert.equal(extracted,0);allowed=true;await manager.tick();assert.equal(extracted,1);assert.equal(manager.getState().next,0);
  manager.close();const resumed=new IdleAnalysis({...config,proFile:manager.proFile,canProcessPro:()=>true});clearInterval(resumed.timer);t.after(()=>resumed.close());
  for(let i=0;i<3;i++)await resumed.tick();assert.equal(extracted,3);assert.equal(resumed.getState().proProcessed,3);assert.equal(resumed.getState().status,"complete");
});

test("three users drain other histories before owner and pro kifu, preserving saved progress",async t=>{
  const workspaces=new Map(),order=new IdleAnalysisOrder(workspaces,()=>0.99),runs=[];
  let foreground=false;
  for(const id of ["owner","alice","bob"]){
    const {manager,config}=await fixture(t,{
      ownerId:id,claim:()=>order.claim(id),release:()=>order.release(id),
      busy:()=>foreground||Boolean(order.owner&&order.owner!==id),extract:async()=>0,
    });
    if(id==="owner"){
      manager.proFile=join(config.stateFile,"..","pro.json");
      manager.canProcessPro=async()=>!(await Promise.all([...workspaces.values()].map(({idleAnalysis})=>idleAnalysis.hasPendingHistory()))).some(Boolean);
      await writeFile(manager.proFile,JSON.stringify([{id:"pro",blackName:"A",whiteName:"B",text:"先手：A\n後手：B\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n"}]));
    }
    const step=manager.step.bind(manager);
    manager.step=async signal=>{runs.push(id==="owner"&&!await manager.hasPendingHistory()?"pro":id);await step(signal);};
    workspaces.set(id,{idleAnalysis:manager,config});
  }
  const tick=()=>Promise.all([...workspaces.values()].map(({idleAnalysis})=>idleAnalysis.tick()));
  await tick();assert.deepEqual(runs,["bob"]);
  const saved=JSON.parse(await readFile(workspaces.get("bob").config.stateFile,"utf8"));
  foreground=true;await tick();assert.deepEqual(runs,["bob"]);assert.equal(order.owner,null);
  assert.deepEqual(JSON.parse(await readFile(workspaces.get("bob").config.stateFile,"utf8")),saved);
  foreground=false;
  for(let i=0;i<30&&workspaces.get("owner").idleAnalysis.state.proProcessed!==3;i++)await tick();
  assert.deepEqual([...new Set(runs)],["bob","alice","owner","pro"]);
  for(const {idleAnalysis}of workspaces.values())assert.equal(await idleAnalysis.hasPendingHistory(),false);
  assert.equal(workspaces.get("owner").idleAnalysis.state.proProcessed,3,JSON.stringify(workspaces.get("owner").idleAnalysis.getState()));
  assert.equal(order.owner,null);
});

test("pausing during asynchronous admission prevents analysis and releases the turn",async t=>{
  let allow,requested=false,calls=0,released=0;
  const {manager}=await fixture(t,{claim:()=>{requested=true;return new Promise(resolve=>{allow=resolve;});},release:()=>released++,analyze:async()=>{calls++;}});
  const running=manager.tick();
  while(!requested)await new Promise(resolve=>setTimeout(resolve,1));
  manager.pause();allow(true);await running;
  assert.equal(calls,0);assert.equal(released,1);assert.equal(manager.running,false);
});

test("without pending history, pro games run once every 50 composition turns",async t=>{
  let composed=0;
  const {manager,config}=await fixture(t,{composeStep:async()=>{composed++;return true;}});
  await writeFile(config.historyFile,"[]");
  manager.proFile=join(config.stateFile,"..","pro.json");manager.canProcessPro=()=>true;
  await writeFile(manager.proFile,JSON.stringify(Array.from({length:5},(_,i)=>({id:`pro${i}`,blackName:"A",whiteName:"B",text:"先手：A\n後手：B\n手数----指手---------消費時間--\n1 ７六歩(77)\n2 ３四歩(33)\n"}))));
  for(let i=0;i<50;i++){manager.retryAt=0;await manager.tick();}
  assert.equal(composed,49); assert.equal(manager.state.proProcessed,1);
});

test("restores terminal progress without repeating extraction and preserves jobs across aliases and settings",async t=>{
  const {manager,config}=await fixture(t,{
    analyze:async()=>assert.fail("finished games must not be analyzed"),
    extract:async()=>assert.fail("finished games must not be extracted"),
  });
  const settings = {seconds:3,durationMs:3000,multiPv:1};
  const completed = {...game,fingerprint:"complete"};
  const failed = {...game,id:"game:failed",fingerprint:"failed",blackName:"opponent",whiteName:"オーナー"};
  const deleted = {...game,id:"game:deleted",deletedAt:1};
  manager.progressFile=join(config.stateFile,"..","progress.json");
  manager.dojoFile=join(config.stateFile,"..","dojo.json");
  await writeFile(config.historyFile,JSON.stringify([completed,failed,deleted]));
  await writeFile(manager.progressFile,JSON.stringify({
    [completed.id]:{status:"completed",fingerprint:completed.fingerprint,analysisSettings:settings},
    [failed.id]:{status:"failed",fingerprint:failed.fingerprint,analysisSettings:settings},
  }));
  const deletedKey=manager.historyKey(manager.prepare(deleted),"owner",settings);
  manager.state.jobs[deletedKey]={ply:2};
  const legacyKey=`${completed.id}:${manager.prepare(completed).positionHash}:owner:3000:1:rules-v6`;
  manager.state.jobs[legacyKey]={ply:1,analyses:{},phase:"next"};
  assert.equal(await manager.hasPendingHistory(),false);
  await manager.tick();
  const jobs=JSON.parse(await readFile(config.stateFile,"utf8")).jobs;
  assert.equal(jobs[deletedKey],undefined);
  assert.equal(jobs[legacyKey].ply,1);
  for (const saved of [completed,failed]) {
    const key=manager.historyKey(manager.prepare(saved),"owner\n別名",settings);
    assert.equal(jobs[key].ply,2);
    assert.equal(jobs[key].insufficient,saved===failed);
  }
  const setPrefs=(playerName,seconds)=>writeFile(config.settingsFile,JSON.stringify({
    "shogi-settings":JSON.stringify({userPreferences:{playerName},nextMoveAnalysis:{seconds,multiPv:1}}),
  }));
  await setPrefs("owner\n別名",5);
  assert.ok((await manager.historyWork({restore:true})).target);
  assert.deepEqual(manager.state.jobs,jobs);
  await setPrefs("owner\n別名",3);
  assert.equal(await manager.hasPendingHistory(),false);
  await setPrefs("opponent",3);
  assert.equal(await manager.hasPendingHistory(),true);
});

test("progress for a different position, fingerprint or incomplete dojo leaves history pending",async t=>{
  const {manager,config}=await fixture(t);
  const settings = {seconds:3,durationMs:3000,multiPv:1};
  const saved = {...game,fingerprint:"current"};
  await writeFile(config.historyFile,JSON.stringify([saved]));
  manager.progressFile=join(config.stateFile,"..","progress.json");
  manager.dojoFile=join(config.stateFile,"..","dojo.json");
  const record = {status:"completed",fingerprint:saved.fingerprint,analysisSettings:settings};
  await writeFile(manager.progressFile,JSON.stringify({[saved.id]:{...record,fingerprint:"old"}}));
  assert.equal(await manager.hasPendingHistory(),true);
  await writeFile(manager.progressFile,JSON.stringify({[saved.id]:{...record,history:{side:"black",version:6,positionHash:"old"}}}));
  assert.equal(await manager.hasPendingHistory(),true);
  const [stored] = await manager.games(config.historyFile);
  const prepared = manager.prepare(stored);
  prepared.dojoPlies = [1];
  await writeFile(manager.progressFile,JSON.stringify({[saved.id]:record}));
  assert.equal(await manager.hasPendingHistory(),true);
  manager.state.dojoJobs = {[prepared.dojoKey]:[1]};
  assert.equal(await manager.hasPendingHistory(),false);
});
