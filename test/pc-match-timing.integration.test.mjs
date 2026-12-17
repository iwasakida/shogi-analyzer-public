import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {startServer} from './helpers/server.mjs';
import {until} from './helpers/browser.mjs';

test('PC match interrupts evaluation and responds to a one-second request',{skip:process.env.TEST_ENGINE!=='1',timeout:30000},async t=>{
  const {origin,form}=await startServer(t,{engine:true});
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const ws=new WebSocket(origin.replace(/^http/,'ws')+'/ws?sessionId=pc-timing',{origin,headers:{cookie:user.cookie}});
  t.after(()=>ws.terminate());const messages=[];ws.on('message',raw=>messages.push(JSON.parse(raw)));await once(ws,'open');
  const sfen='lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
  const analyze=(id,purpose,durationMs)=>ws.send(JSON.stringify({type:'analyze',sfen,durationMs,multiPv:1,context:{purpose,requestId:id,analysisSessionId:id,positionKey:sfen}}));
  analyze('evaluation','pc-match-evaluation',10000);
  await until(()=>messages.some(m=>m.type==='analysis'&&m.requestId==='evaluation'),'evaluation starts',15000);
  const start=Date.now();analyze('match','pc-match',1000);
  await until(()=>messages.some(m=>m.type==='bestmove'&&m.requestId==='match'),'PC move',10000);
  assert(Date.now()-start<6000,`one-second move took ${Date.now()-start}ms`);
});
