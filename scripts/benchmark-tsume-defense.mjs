import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import Database from 'better-sqlite3';
import {startServer} from '../test/helpers/server.mjs';
import {parsePosition,applyUsiMove,listLegalMoves,validateMatePv} from '../lib/tsume-solver.mjs';

// Measure fixed fixtures by default. A supplied real problem is read-only; all analysis is isolated.
let cases=JSON.parse(readFileSync(new URL('../test/fixtures/tsume-defense.json',import.meta.url)));
if(process.argv[2]){
  if(!process.env.TSUME_BENCH_DB)throw new Error('Specify TSUME_BENCH_DB to read a real problem');
  const db=new Database(process.env.TSUME_BENCH_DB,{readonly:true});
  try{const row=db.prepare('SELECT id,sfen,attacker,mate_ply,solution_json FROM tsume_problems WHERE id LIKE ?').get('%'+process.argv[2]);assert(row,'Problem not found');cases=[{id:row.id,sfen:row.sfen,attacker:row.attacker,ply:row.mate_ply,pv:JSON.parse(row.solution_json)}];}finally{db.close();}
}
const cleanups=[];
try{
  const {form,request}=await startServer({after:fn=>cleanups.push(fn)},{engine:true});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'}),results=[];
  for(const entry of cases){
    const current=applyUsiMove(parsePosition(entry.sfen),entry.pv[0]);assert(current,'Illegal fixture move');
    const started=performance.now(),legal=listLegalMoves(current).map(move=>move.usi),generationMs=performance.now()-started;
    for(let run=0;run<2;run++){
      const id=`bench-${entry.id}-${run}`,start=performance.now();
      const response=await request(owner,'/api/tsume/solve','POST',{sfen:current.sfen,initialSfen:entry.sfen,attacker:entry.attacker,maxPly:entry.ply-1,targetPly:entry.ply,playedPly:1,purpose:'defense',requestId:id,generation:id,timeoutMs:1000,nodeLimit:400000,autoRetry:true,allowEngineFallback:true,totalBudgetMs:15000});
      const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));
      if(result.status==='mate')assert.equal(validateMatePv(current.sfen,result.pv,{attacker:entry.attacker,maxPly:entry.ply-1}).valid,true);
      results.push({id:entry.id,run,currentSfen:current.sfen,legal,generationMs,wallMs:performance.now()-start,result});
      console.log(JSON.stringify(results.at(-1)));
    }
  }
  writeFileSync(process.env.TSUME_BENCH_OUT||'/tmp/tsume-defense-benchmark.json',JSON.stringify(results,null,2));
}finally{for(const close of cleanups.reverse())await close();}
