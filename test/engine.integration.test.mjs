import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {WebSocket} from 'ws';
import {startServer} from './helpers/server.mjs';
import {validateMatePv} from '../lib/tsume-solver.mjs';

// Optional because it uses the configured Mac engine, never the production server or databases.
test('real USI: cold start, rebind/reconnect, stop, deadlines and queued hints',{skip:process.env.TEST_ENGINE!=='1',timeout:120_000},async(t)=>{
  const server=await startServer(t,{engine:true}),{origin,form,request,data}=server;
  const owner=await form('/login',{id:'owner',password:'Owner-secret'}),sockets=[];
  t.after(()=>sockets.forEach(ws=>ws.terminate()));
  const messages=new Map();
  const open=async id=>{
    const ws=new WebSocket(origin.replace(/^http/,'ws')+`/ws?sessionId=${id}`,{origin,headers:{cookie:owner.cookie}});
    sockets.push(ws);messages.set(ws,[]);ws.on('message',raw=>messages.get(ws).push(JSON.parse(raw)));
    await once(ws,'open');return ws;
  };
  const until=async(predicate,label,timeout=20_000)=>{
    const deadline=Date.now()+timeout;while(Date.now()<deadline){const result=predicate();if(result)return result;await new Promise(resolve=>setTimeout(resolve,20));}
    throw new Error(label+'\n'+server.logs().slice(-3000));
  };
  const wait=(ws,predicate,label)=>until(()=>messages.get(ws).find(predicate),label);
  const send=(ws,body)=>ws.send(JSON.stringify(body));
  const sfen='lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
  const analyze=(ws,id,purpose='research',extra={})=>send(ws,{type:'analyze',sfen,durationMs:1000,multiPv:1,context:{requestId:id,analysisSessionId:id,purpose,positionKey:sfen.split(' ').slice(0,3).join(' ')},...extra});
  const ws=await open('primary');
  assert.equal((await data(owner,'/api/engine-info')).engine.available,true,'Configure USI_ENGINE_PATH before running test:engine');
  send(ws,{type:'ping'});await wait(ws,m=>m.type==='pong','heartbeat');
  // Submit before waiting for readyok: the first request must survive engine startup.
  analyze(ws,'cold');const cold=await wait(ws,m=>m.type==='analysis'&&m.requestId==='cold'&&m.candidates?.length,'cold analysis');assert.equal(cold.sfen,sfen);
  send(ws,{type:'stop'});analyze(ws,'reimport');await wait(ws,m=>m.type==='analysis'&&m.requestId==='reimport'&&m.candidates?.length,'stop then analyze');
  analyze(ws,'same-board-first');analyze(ws,'same-board-latest');
  const latest=await wait(ws,m=>m.type==='analysis'&&m.requestId==='same-board-latest'&&m.candidates?.length,'rapid same-board requests');
  assert.equal(latest.sfen,sfen);
  const companion=await open('companion');analyze(companion,'companion');await wait(companion,m=>m.type==='analysis'&&m.analysisSessionId==='companion','same position, separate context');
  analyze(ws,'rebound');await wait(ws,m=>m.type==='analysis'&&m.analysisSessionId==='rebound','rebind context');
  ws.close();await once(ws,'close');
  const restored=await open('primary');send(restored,{type:'resume',sfen,analyzing:true,context:{requestId:'resume',analysisSessionId:'resume',purpose:'research'}});
  await wait(restored,m=>m.type==='analysis'&&m.requestId==='resume','resume');
  send(companion,{type:'stop'});await wait(companion,m=>m.type==='status'&&!m.analyzing,'stop companion search');
  analyze(restored,'deadline');const completed=await wait(restored,m=>m.type==='status'&&m.requestId==='deadline'&&m.limitReached,'research deadline');assert.equal(completed.timedOut,false);
  const depth=Math.max(...messages.get(restored).filter(m=>m.type==='analysis'&&m.requestId==='deadline').map(m=>m.depth));
  analyze(restored,'extended','research-extended',{durationMs:600_000,minimumDepth:depth});
  await wait(restored,m=>m.type==='analysis'&&m.requestId==='extended','extended candidate');
  assert(messages.get(restored).filter(m=>m.type==='analysis'&&m.requestId==='extended').every(m=>m.depth>=depth));
  send(restored,{type:'stop'});const stopped=await wait(restored,m=>m.type==='status'&&m.requestId==='extended'&&m.message==='解析停止','manual stop');assert.equal(stopped.timedOut,false);assert.equal(stopped.limitReached,false);
  analyze(restored,'short-extended','research-extended');await wait(restored,m=>m.type==='status'&&m.requestId==='short-extended'&&m.limitReached,'extended deadline');
  analyze(restored,'next-generation','next-move-generation',{durationMs:15_000});const next=await wait(restored,m=>m.type==='analysis'&&m.requestId==='next-generation'&&m.candidates?.length,'next move settings');assert.equal(next.sfen,sfen);
  send(restored,{type:'stop'});
  analyze(restored,'mated','normal',{sfen:'4k4/4G4/4K4/9/9/9/9/9/9 w - 1'});
  await wait(restored,m=>m.type==='bestmove'&&m.requestId==='mated'&&m.terminal==='checkmate','terminal board');
  await wait(restored,m=>m.type==='status'&&m.requestId==='mated'&&m.finished&&!m.analyzing,'terminal completes');
  const cases=JSON.parse(readFileSync(new URL('./fixtures/tsume-defense.json',import.meta.url)));
  const solve=async(entry,id,force=true)=>{
    const response=await request(owner,'/api/tsume/solve','POST',{generation:id,requestId:id,sfen:entry.sfen,initialSfen:entry.sfen,attacker:entry.attacker,maxPly:entry.ply,targetPly:entry.ply,playedPly:0,purpose:'hint',force,timeoutMs:100,nodeLimit:1000,autoRetry:false,allowEngineFallback:true,totalBudgetMs:15_000});
    const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;
  };
  analyze(restored,'normal-during-hints');
  const entries=[cases[4],cases[2]],results=await Promise.all(entries.map((entry,i)=>solve(entry,'queued-'+i)));
  results.forEach((result,i)=>{assert.equal(result.status,'mate');assert.equal(validateMatePv(entries[i].sfen,result.pv,{attacker:entries[i].attacker,maxPly:entries[i].ply}).valid,true);assert(result.attempts.some(attempt=>attempt.source==='usi'));});
  assert.deepEqual(results.map(result=>result.requestId),['queued-0','queued-1']);
  const reuse=await solve(cases[2],'reuse',false);assert.equal(reuse.status,'mate');assert.equal(validateMatePv(cases[2].sfen,reuse.pv,{attacker:cases[2].attacker,maxPly:7}).valid,true);
  const pending=solve(cases[4],'cancel');await until(()=>server.logs().split('\n').some(line=>line.includes('usi-queue-start')&&line.includes('"requestId":"owner:cancel"')),'USI acquires cancellation');
  assert.equal((await request(owner,'/api/tsume/cancel','POST',{generation:'cancel'})).status,200);
  const cancelled=await pending;assert.equal(cancelled.status,'unknown');assert.equal(cancelled.failure?.code,'ABORTED');
  assert.equal((await solve(cases[2],'after-cancel')).status,'mate');
});
