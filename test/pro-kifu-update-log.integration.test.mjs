import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {readProKifuUpdateLog} from '../lib/pro-kifu-update-log.mjs';
test('daily records are restricted to owner admin and tolerate damaged log lines',async t=>{
 const {dir,form,request,origin}=await startServer(t,{prepare:dir=>{
  mkdirSync(join(dir,'logs'));
  const month=new Date(Date.now()+9*3600000).toISOString().slice(0,7);
  writeFileSync(join(dir,'logs',`pro-kifu-update-${month}.jsonl`),JSON.stringify({event:'finished',date:'2026-10-18',status:'partial',added:2,failures:[{url:'https://shogidb2.com/games/test',reason:'Export timeout'}]})+'\n{broken\n');
 }});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const alice=await form('/register',{id:'alice',name:'アリス',password:'Owner-secret',passphrase:'fixture-invite-code'});
 assert.equal((await fetch(origin+'/api/pro-kifu/updates')).status,401);
 assert.equal((await request(alice,'/api/pro-kifu/updates')).status,403);
 assert.equal((await request(owner,'/api/pro-kifu/updates','POST',{})).status,405);
 const response=await request(owner,'/api/pro-kifu/updates');assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.events[0].added,2);assert.equal(result.invalidLines,1);assert.equal(result.state,null);
 const historical=await readProKifuUpdateLog(dir,new Date('2020-01-01'));assert.deepEqual(historical.events,[]);
});
