import {execFile} from 'node:child_process';
import {appendFile,mkdir,open,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {readProKifu} from './pro-kifu.mjs';

export function proKifuDueDate(now) {
  const tokyo = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  if (tokyo.getUTCHours() * 60 + tokyo.getUTCMinutes() < 22 * 60 + 30) tokyo.setUTCDate(tokyo.getUTCDate() - 1);
  return tokyo.toISOString().slice(0,10);
}
const readJSON = async (file,fallback) => {
  try {return JSON.parse(await readFile(file,'utf8'));}
  catch(error) {if(error.code==='ENOENT')return fallback;throw error;}
};
const networkFailure = reason => /timeout|timedout|ETIMEDOUT|ECONN|fetch failed|connection closed|HTTP (?:429|5\d\d)/i.test(reason);
const expectedExclusion = reason => /^(?:Future date|Invalid date|Invalid or future date|Not an identified even-game professional match|Incomplete game)$/.test(reason);

export async function acquireProKifuUpdateLock(file,allowParent=false) {
  try {return await open(file,'wx');}
  catch(error) {if(error.code!=='EEXIST')throw error;}
  const owner=await readJSON(file,null);
  if(allowParent&&owner?.pid===process.ppid)return {inherited:true};
  if(!Number.isInteger(owner?.pid)||owner.pid<=0)throw Error('更新ロックが不正です。ログを確認してください。');
  try {process.kill(owner.pid,0);return null;}
  catch(error) {if(error.code!=='ESRCH')return null;}
  let recovery;
  try {recovery=await open(file+'.recovery','wx');}
  catch(error) {if(error.code==='EEXIST')return null;throw error;}
  try {
    const current=await readJSON(file,null);
    if(current) {
      try {process.kill(current.pid,0);return null;}
      catch(error) {if(error.code!=='ESRCH')return null;}
      await unlink(file);
    }
    try {return await open(file,'wx');}
    catch(error) {if(error.code==='EEXIST')return null;throw error;}
  } finally {await recovery.close();await unlink(file+'.recovery');}
}

export function createProKifuDailyUpdater({dataRoot,now=()=>new Date(),runImport}={}) {
  const root=resolve(dataRoot),library=join(root,'pro-kifu.json');
  const stateFile=join(root,'pro-kifu-update-state.json'),lockFile=join(root,'pro-kifu-update.lock');
  let timer=null,running=false,stopped=false,child=null;
  const log=async entry=>{
    const time=now().toISOString(),dir=join(root,'logs');
    await mkdir(dir,{recursive:true});
    await appendFile(join(dir,`pro-kifu-update-${time.slice(0,7)}.jsonl`),JSON.stringify({time,...entry})+'\n');
  };
  const execute=runImport||(()=>new Promise((resolveRun,rejectRun)=>{
    const script=fileURLToPath(new URL('../scripts/import-shogidb.mjs',import.meta.url));
    child=execFile(process.execPath,[script,library,'10'],{timeout:20*60*1000,maxBuffer:2*1024*1024,detached:process.platform!=='win32'},(error,stdout,stderr)=>{
      child=null;
      if(error)return rejectRun(Error((error.message+'\n'+stderr).slice(0,4000)));
      try {resolveRun(JSON.parse(stdout));} catch(error) {rejectRun(Error('取込結果の読込失敗: '+error.message));}
    });
  }));
  async function check() {
    if(running||stopped)return;
    running=true;
    let lock,date=proKifuDueDate(now());
    try {
      await mkdir(root,{recursive:true});
      lock=await acquireProKifuUpdateLock(lockFile);
      if(!lock)return;
      await lock.writeFile(JSON.stringify({pid:process.pid,date}));
      const state=await readJSON(stateFile,{});
      if(state.date>=date)return;
      const before=await readProKifu(library);
      await log({event:'started',date,before:before.length});
      let result=null,failures=[],errorMessage=null,attempts=0;
      for(let attempt=1;attempt<=2&&!stopped;attempt++) {
        attempts=attempt;
        try {
          result=await execute();
          const report=await readJSON(result.report,null);
          if(!report||!Array.isArray(report.rejected))throw Error('取込レポートがありません。');
          failures=report.rejected.filter(row=>!expectedExclusion(row.reason));
          errorMessage=null;
          await log({event:'attempt',date,attempt,...result,failures});
          if(!failures.some(row=>networkFailure(row.reason)))break;
        } catch(error) {
          errorMessage=error.message;
          await log({event:'attempt-failed',date,attempt,error:errorMessage});
        }
      }
      const after=await readProKifu(library),byId=new Map(after.map(row=>[row.id,row]));
      if(before.some(row=>byId.get(row.id)?.text!==row.text))throw Error('既存の棋譜原文が一致しません。バックアップを確認してください。');
      const latest=after.reduce((value,row)=>row.date>value?row.date:value,'');
      const taggingFailed=Object.keys(result?.tagging?.errors||{}).length>0;
      const status=stopped?'interrupted':errorMessage?'failed':failures.length||taggingFailed?'partial':'success';
      const summary={date,status,attempts,before:before.length,after:after.length,added:after.length-before.length,latest,report:result?.report||null,failures,error:errorMessage,finishedAt:now().toISOString()};
      await log({event:'finished',...summary});
      if(!stopped) {
        const temp=stateFile+'.tmp-'+randomUUID();
        await writeFile(temp,JSON.stringify(summary,null,2));
        await rename(temp,stateFile);
      }
      return summary;
    } catch(error) {
      await log({event:'scheduler-error',date,error:error.message}).catch(()=>{});
      console.error('[Pro Kifu Update]',error.message);
    } finally {
      if(lock) {await lock.close().catch(()=>{});await unlink(lockFile).catch(()=>{});}
      running=false;
    }
  }
  return {
    check,
    start() {if(timer||stopped)return;timer=setInterval(()=>void check(),60000);timer.unref();void check();},
    stop() {
      stopped=true;clearInterval(timer);timer=null;
      if(child)try {if(process.platform==='win32')child.kill('SIGTERM');else process.kill(-child.pid,'SIGTERM');} catch(error) {if(error.code!=='ESRCH')console.error('[Pro Kifu Update]',error.message);}
    },
  };
}
