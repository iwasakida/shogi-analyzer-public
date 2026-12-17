import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile,writeFile,mkdir } from "node:fs/promises";
import { join,resolve } from "node:path";
import { WebSocket } from "ws";
import { startServer } from "./helpers/server.mjs";
import { validateMatePv, parsePosition, listLegalMoves } from "../lib/tsume-solver.mjs";

const root="lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function clients(t,server) {
  const a=await server.form("/login",{id:"owner",password:"Owner-secret"});
  const b=await server.form("/register",{id:"parallel-b",name:"二人目",password:"Owner-secret",passphrase:"fixture-invite-code"});
  const sockets=[];
  t.after(()=>sockets.forEach(({ws})=>ws.terminate()));
  const until=async(predicate,label,timeout=20_000)=>{
    const end=Date.now()+timeout;
    while(Date.now()<end){const result=predicate();if(result)return result;await sleep(25);}
    throw Error(label+"\n"+server.logs().slice(-4500));
  };
  const open=async user=>{
    const ws=new WebSocket(server.origin.replace(/^http/,"ws")+"/ws?sessionId=same-session",{origin:server.origin,headers:{cookie:user.cookie}});
    const connection={ws,messages:[]};sockets.push(connection);
    ws.on("message",raw=>connection.messages.push(JSON.parse(raw)));await once(ws,"open");return connection;
  };
  const send=(client,body)=>client.ws.send(JSON.stringify(body));
  const analyze=(client,id,purpose="normal",sfen=root,durationMs=20_000,multiPv=1)=>send(client,{type:"analyze",sfen,multiPv,durationMs,context:{purpose,requestId:id,analysisSessionId:id}});
  const output=(client,id)=>until(()=>client.messages.find(m=>m.type==="analysis"&&m.requestId===id&&m.pv?.length),"analysis "+id);
  return {a,b,open,send,analyze,output,until};
}

test("two authenticated users search independently, stop/reconnect safely, and switch engines together",{timeout:60_000},async t=>{
  const old={...process.env};
  const fixture=resolve("test/fixtures/concurrent-engine.mjs");
  let trace;
  const server=await startServer(t,{engine:true,prepare:async dir=>{
    trace=join(dir,"engine-trace.jsonl");
    process.env.USI_ENGINE_PATH=process.execPath;
    process.env.USI_ENGINE_ARGS=JSON.stringify([fixture,trace,"before"]);
    process.env.USI_ENGINE_OPTIONS='{"Threads":4,"USI_Hash":1024,"MultiPV":1}';
    await mkdir(join(dir,"eval"));await writeFile(join(dir,"eval/nn.bin"),"fixture");await writeFile(join(dir,"eval/progress.bin"),"fixture");
    const profile=(name,mode="ok")=>({path:process.execPath,args:[fixture,trace,name,mode],options:{Threads:4,USI_Hash:1024,MultiPV:1,EvalDir:join(dir,"eval")}});
    await writeFile(join(dir,"engine-profiles.json"),JSON.stringify({tsuyou11mini:profile("after"),tsuyou11micro:profile("broken","fail")}));
  }});
  t.after(()=>{for(const key of ["USI_ENGINE_PATH","USI_ENGINE_ARGS","USI_ENGINE_OPTIONS"])if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];});
  const {a,b,open,send,analyze,output,until}=await clients(t,server);
  let ca=await open(a),cb=await open(b);
  analyze(ca,"short-settings","normal",root,1000,2);
  analyze(cb,"long-settings","research",root,3000,5);
  for(const [client,id,count,duration] of [[ca,"short-settings",2,1000],[cb,"long-settings",5,3000]]) {
    await until(()=>client.messages.some(m=>m.type==="analysis"&&m.requestId===id&&m.candidates?.length===count&&m.multiPv===count&&m.durationMs===duration),"independent duration and MultiPV "+id);
  }
  await until(()=>ca.messages.some(m=>m.type==="bestmove"&&m.requestId==="short-settings"),"shorter setting finishes first");
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  await until(()=>cb.messages.some(m=>m.type==="status"&&m.requestId==="long-settings"&&m.limitReached),"longer setting reaches its own deadline");
  const priorTrace=(await readFile(trace,"utf8")).trim().split("\n").map(JSON.parse);
  analyze(ca,"collision","normal");analyze(cb,"collision","research",root.replace(" b "," w "));
  const [pa,pb]=await Promise.all([output(ca,"collision"),output(cb,"collision")]);
  assert.notEqual(Math.abs(pa.score.value),Math.abs(pb.score.value),"independent OS processes even for identical request IDs");
  assert.equal(pa.sfen,root);assert.equal(pb.sfen,root.replace(" b "," w "));
  for(const [user,sfen] of [[a,root],[b,root.replace(" b "," w ")]]) {
    const info=(await server.data(user,"/api/engine-info")).engine;
    assert.equal(info.analyzing,true);assert.equal(info.options.Threads,2);assert.equal(info.options.USI_Hash,512);
    assert.equal(info.activeSfen,null);assert.deepEqual(info.receivedPv,[]);
  }
  const third=await server.form("/register",{id:"parallel-c",name:"三人目",password:"Owner-secret",passphrase:"fixture-invite-code"});
  const cc=await open(third);analyze(cc,"third");
  await until(()=>cc.messages.some(m=>m.code==="ENGINE_CAPACITY"),"third user capacity message");
  const capacity=await server.request(third,"/api/tsume/solve","POST",{generation:"capacity",requestId:"capacity",sfen:"3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1",purpose:"answer",stream:true,force:true,timeoutMs:3000});
  const capacityLines=(await capacity.text()).trim().split("\n").map(JSON.parse);
  assert.equal(capacityLines.at(-1).result.failure.code,"ENGINE_CAPACITY");
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true);
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  send(ca,{type:"stop"});
  await until(()=>ca.messages.some(m=>m.type==="status"&&m.message==="解析停止"),"stop a");
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  analyze(ca,"next","next-move-question",root,1000);
  await output(ca,"next");
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  await until(()=>ca.messages.some(m=>m.type==="bestmove"&&m.requestId==="next"),"next move completes");
  ca.ws.close();await once(ca.ws,"close");ca=await open(a);
  analyze(ca,"reconnect","research");
  await output(ca,"reconnect");
  let records=(await readFile(trace,"utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(new Set(records.map(row=>row.pid)).size,2,"reconnect reuses the user's process");
  assert.equal(records.filter(row=>row.line==="stop"&&row.pid===Math.abs(pb.score.value)).length,priorTrace.filter(row=>row.line==="stop"&&row.pid===Math.abs(pb.score.value)).length,"a never stops b");
  assert.equal((await server.request(a,"/api/engine-selection","POST",{id:"tsuyou11micro"})).status,503);
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true);
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  const closedA=once(ca.ws,"close"),closedB=once(cb.ws,"close");
  assert.equal((await server.request(a,"/api/engine-selection","POST",{id:"tsuyou11mini"})).status,200);
  assert.equal((await closedA)[0],1012);assert.equal((await closedB)[0],1012);
  ca=await open(a);cb=await open(b);analyze(ca,"new-a");analyze(cb,"new-b","research");
  const after=await Promise.all([output(ca,"new-a"),output(cb,"new-b")]);
  assert(after.every(m=>m.engineName==="after"));assert.notEqual(after[0].score.value,after[1].score.value);
  records=(await readFile(trace,"utf8")).trim().split("\n").map(JSON.parse);
  const pids=[...new Set(records.map(row=>row.pid))];
  t.after(()=>until(()=>pids.every(pid=>{try{process.kill(pid,0);return false;}catch(error){return error.code==="ESRCH";}}),"shutdown leaves no engine processes",5000));
});

test("a stalled readyok after stopping an earlier search preserves the latest request",{timeout:25_000},async t=>{
  const timeout=process.env.USI_OUTPUT_TIMEOUT_MS;
  t.after(()=>{
    if(timeout===undefined)delete process.env.USI_OUTPUT_TIMEOUT_MS;
    else process.env.USI_OUTPUT_TIMEOUT_MS=timeout;
  });
  process.env.USI_OUTPUT_TIMEOUT_MS="5000";
  const server=await startServer(t,{engine:true,prepare:async dir=>{
    const evalDir=join(dir,"eval");
    await mkdir(evalDir);
    await Promise.all(["nn.bin","progress.bin"].map(file=>writeFile(join(evalDir,file),"fixture")));
    const profile={path:process.execPath,args:[resolve("test/fixtures/concurrent-engine.mjs"),join(dir,"engine-trace.jsonl"),"stalled ready","hang-ready"],options:{MultiPV:1,EvalDir:evalDir}};
    await writeFile(join(dir,"engine-profiles.json"),JSON.stringify({tsuyou11micro:profile}));
    await writeFile(join(dir,"engine-selection.json"),JSON.stringify({id:"tsuyou11micro"}));
  }});
  const {a,open,analyze,output}=await clients(t,server);
  const client=await open(a);
  analyze(client,"question","next-move-question",root,15_000);
  const question=await output(client,"question");
  analyze(client,"first-handoff");
  const whiteRoot=root.replace(" b "," w ");
  analyze(client,"latest-handoff","normal",whiteRoot);
  const latest=await output(client,"latest-handoff");
  assert.equal(latest.sfen,whiteRoot);
  assert.notEqual(Math.abs(latest.score.value),Math.abs(question.score.value),"the stalled process was replaced");
  assert.match(server.logs(),/waitingFor=readyok/);
  assert(!client.messages.some(message=>message.requestId==="first-handoff"&&message.type==="analysis"));
});

test("real USI: tsume answer/cancel for one user does not interrupt the other's research",{skip:process.env.TEST_ENGINE!=="1",timeout:90_000},async t=>{
  const server=await startServer(t,{engine:true,prepare:async dir=>{
    for(const file of ["engine-profiles.json","engine-selection.json"])await writeFile(join(dir,file),await readFile(join(".data",file)));
  }});
  const {a,b,open,send,analyze,output,until}=await clients(t,server);
  const ca=await open(a),cb=await open(b);
  analyze(ca,"real-a","research",root,60_000);analyze(cb,"real-b","normal",root,60_000);
  await Promise.all([output(ca,"real-a"),output(cb,"real-b")]);
  send(cb,{type:"stop"});
  const cases=JSON.parse(await readFile(new URL("./fixtures/tsume-defense.json",import.meta.url),"utf8"));
  const entry=cases[2];
  const response=await server.request(b,"/api/tsume/solve","POST",{generation:"same",requestId:"same",sfen:entry.sfen,initialSfen:entry.sfen,attacker:entry.attacker,maxPly:entry.ply,targetPly:entry.ply,playedPly:0,purpose:"hint",force:true,timeoutMs:100,nodeLimit:1000,autoRetry:false,allowEngineFallback:true,totalBudgetMs:20_000});
  const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));assert.equal(result.status,"mate",JSON.stringify(result));
  assert(result.attempts.some(attempt=>attempt.source==="usi"));
  assert.equal(validateMatePv(entry.sfen,result.pv,{attacker:entry.attacker,maxPly:entry.ply}).valid,true);
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true);
  assert(!ca.messages.some(m=>m.requestId==="real-a"&&m.type==="bestmove"));
  await server.request(b,"/api/tsume/cancel","POST",{generation:"same"});
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true);
  analyze(cb,"after-tsume","research");await output(cb,"after-tsume");
  const before=ca.messages.length;await until(()=>ca.messages.length>before,"research continues emitting");
  const stream=async(user,id)=>{
    const response=await server.request(user,"/api/tsume/solve","POST",{generation:"parallel-same",requestId:id,sfen:entry.sfen,initialSfen:entry.sfen,attacker:entry.attacker,maxPly:entry.ply,purpose:"answer",force:true,stream:true,timeoutMs:5000});
    assert.equal(response.status,200);
    return response;
  };
  const [ra,rb]=await Promise.all([stream(a,"simul-a"),stream(b,"simul-b")]);
  await until(()=>["owner:simul-a",`${b.id}:simul-b`].every(id=>server.logs().split("\n").some(line=>line.includes('"event":"usi-queue-start"')&&line.includes(`"requestId":"${id}"`))),"both tsume engines acquired");
  await server.request(a,"/api/tsume/cancel","POST",{generation:"parallel-same"});
  const [ta,tb]=await Promise.all([ra.text(),rb.text()]);
  const final=text=>text.trim().split("\n").map(JSON.parse).filter(row=>row.type==="result").at(-1).result;
  assert.equal(final(ta).failure?.code,"ABORTED");
  assert.notEqual(final(tb).failure?.code,"ABORTED");
  assert(final(tb).pv.length,"the other user's answer survives an identical-generation cancellation");
  const position=parsePosition(entry.sfen);
  for(const usi of final(tb).pv){const move=listLegalMoves(position).find(move=>move.usi===usi);assert(move,usi);position.doMove(move);}
});
