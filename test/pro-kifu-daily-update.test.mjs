import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProKifuDailyUpdater,proKifuDueDate} from '../lib/pro-kifu-daily-update.mjs';

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'daily-pro-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const library=join(root,'pro-kifu.json'),report=join(root,'import-report.json');
  await writeFile(library,JSON.stringify([{id:'original',text:'original kifu',blackName:'A',whiteName:'B',date:'2026-10-18'}]));
  const result=async(rejected=[],append=false)=>{
    if(append){const rows=JSON.parse(await readFile(library));rows.push({id:'new-'+rows.length,text:'new kifu '+rows.length,blackName:'A',whiteName:'B',date:'2026-10-19'});await writeFile(library,JSON.stringify(rows));}
    await writeFile(report,JSON.stringify({rejected}));
    return {report,tagging:{errors:{}}};
  };
  const events=async()=>{
    const files=await readdir(join(root,'logs'));
    return (await readFile(join(root,'logs',files[0]),'utf8')).trim().split('\n').map(JSON.parse);
  };
  return {root,library,result,events};
}
test('daily deadline is 22:30 JST, including month and year boundaries',()=>{
 assert.equal(proKifuDueDate(new Date('2026-10-19T13:29:59Z')),'2026-10-18');
 assert.equal(proKifuDueDate(new Date('2026-10-19T13:30:00Z')),'2026-10-19');
 assert.equal(proKifuDueDate(new Date('2026-12-31T15:00:00Z')),'2026-12-31');
});
test('catches up once after startup, persists across restart, and runs again at the next deadline',async(t)=>{
 const f=await fixture(t);let time=new Date('2026-10-19T13:29:00Z'),calls=0;
 const options={dataRoot:f.root,now:()=>time,runImport:async()=>{calls++;return f.result([],true);}};
 const first=createProKifuDailyUpdater(options);
 const summary=await first.check();assert.equal(summary.date,'2026-10-18');assert.equal(summary.added,1);assert.equal(summary.status,'success');
 await first.check();await createProKifuDailyUpdater(options).check();assert.equal(calls,1);
 time=new Date('2026-10-19T13:30:00Z');await first.check();assert.equal(calls,2);
 const rows=JSON.parse(await readFile(f.library));assert.equal(rows[0].text,'original kifu');assert.equal(rows.length,3);
 assert.equal((await f.events()).filter(x=>x.event==='finished').length,2);
});
test('retries communication failures once and counts additions across both attempts',async(t)=>{
 const f=await fixture(t);let calls=0;
 const job=createProKifuDailyUpdater({dataRoot:f.root,runImport:async()=>f.result(++calls===1?[{reason:'Export timeout'}]:[],true)});
 const summary=await job.check();assert.equal(calls,2);assert.equal(summary.added,2);assert.equal(summary.status,'success');
 assert.equal((await f.events()).filter(x=>x.event==='attempt').length,2);
});
test('normal exclusions do not retry; persistent network or script failures are logged and bounded',async(t)=>{
 for(const mode of ['expected','network','crash']){
  const f=await fixture(t);let calls=0;
  const options={dataRoot:f.root,runImport:async()=>{calls++;if(mode==='crash')throw Error('fetch failed');return f.result([{reason:mode==='expected'?'Future date':'Export timeout'}]);}};
  const summary=await createProKifuDailyUpdater(options).check();
  assert.equal(calls,mode==='expected'?1:2);assert.equal(summary.status,mode==='expected'?'success':mode==='network'?'partial':'failed');
  await createProKifuDailyUpdater(options).check();assert.equal(calls,mode==='expected'?1:2);
  assert.equal((await f.events()).at(-1).event,'finished');
 }
});
test('prevents overlap across updater instances and recovers a dead owner lock',async(t)=>{
 const f=await fixture(t);let release,entered;
 const began=new Promise(resolve=>entered=resolve);
 const one=createProKifuDailyUpdater({dataRoot:f.root,runImport:async()=>{entered();await new Promise(resolve=>release=resolve);return f.result();}});
 const running=one.check();await began;
 let secondCalls=0;
 await createProKifuDailyUpdater({dataRoot:f.root,runImport:async()=>{secondCalls++;return f.result();}}).check();assert.equal(secondCalls,0);
 release();await running;
 await rm(join(f.root,'pro-kifu-update-state.json'));
 await writeFile(join(f.root,'pro-kifu-update.lock'),JSON.stringify({pid:2147483647}));
 assert.equal((await createProKifuDailyUpdater({dataRoot:f.root,runImport:()=>f.result()}).check()).status,'success');
});
test('stopping interrupts retries and leaves the date available for startup recovery',async(t)=>{
 const f=await fixture(t);let release,entered;
 const began=new Promise(resolve=>entered=resolve);
 const job=createProKifuDailyUpdater({dataRoot:f.root,runImport:async()=>{entered();await new Promise(resolve=>release=resolve);return f.result([{reason:'Export timeout'}]);}});
 const running=job.check();await began;job.stop();release();assert.equal((await running).status,'interrupted');
 await assert.rejects(readFile(join(f.root,'pro-kifu-update-state.json')),error=>error.code==='ENOENT');
});
