import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {startServer} from './helpers/server.mjs';
import {parsePosition,applyUsiMove} from '../lib/tsume-solver.mjs';

// Opt-in: uses locally installed official models, never the production server or records.
test('real tsuyou mini/micro return legal MultiPV on both sides, with live switching',{skip:process.env.TEST_TSUYOU!=='1',timeout:90_000},async t=>{
  const profiles=JSON.parse(await readFile('.data/engine-profiles.json','utf8'));
  for(const profile of Object.values(profiles))profile.options={...profile.options,Threads:2,Hash:64,USI_Hash:64};
  const server=await startServer(t,{engine:true,prepare:dir=>writeFile(dir+'/engine-profiles.json',JSON.stringify(profiles))});
  const {origin,form,request,data}=server,admin=await form('/login',{id:'owner',password:'Owner-secret'});
  const start='lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
  const white=applyUsiMove(parsePosition(start),'7g7f').sfen;
  for(const id of ['tsuyou11mini','tsuyou11micro','current']){
    const response=await request(admin,'/api/engine-selection','POST',{id});assert.equal(response.status,200,await response.text());
    const info=await data(admin,'/api/engine-info');assert.equal(info.engine.profileId,id);assert.equal(info.engine.connected,true);
    const selection=await data(admin,'/api/engine-selection');
    assert.match(selection.profiles.find(p=>p.id===id).label,id==='current'?/やねうら王.*水匠5/:/やねうら王 9\.80git.*つようら王11/);
    const ws=new WebSocket(origin.replace('http','ws')+'/ws?sessionId=real-tsuyou',{origin,headers:{cookie:admin.cookie}});await once(ws,'open');
    try{
      for(const [index,sfen] of [start,white].entries()){
        const requestId=`${id}-${index}`;
        const result=new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>reject(Error(server.logs().slice(-2000))),15_000);
          const listener=raw=>{const message=JSON.parse(raw);if(message.type==='analysis'&&message.requestId===requestId&&message.candidates?.length===3){clearTimeout(timer);ws.off('message',listener);resolve(message);}};
          ws.on('message',listener);
        });
        ws.send(JSON.stringify({type:'analyze',sfen,multiPv:3,durationMs:1500,context:{requestId,analysisSessionId:requestId,purpose:'normal'}}));
        const analysis=await result;assert.equal(analysis.sfen,sfen);
        for(const candidate of analysis.candidates){let position=parsePosition(sfen);assert(candidate.pv.length);for(const usi of candidate.pv){position=applyUsiMove(position,usi);assert(position,`illegal PV ${usi}`);}}
        ws.send(JSON.stringify({type:'stop'}));
      }
    }finally{ws.terminate();}
    console.log(id,'app MultiPV and live switch verified');
  }
});
