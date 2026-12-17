import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {passwordHash} from '../../lib/user-accounts.mjs';

export async function freePort() {
  const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;
}
export async function startServer(t,{prepare=()=>{},engine=false,classics=false}={}) {
  const origin=`http://127.0.0.1:${await freePort()}`,dir=await mkdtemp(join(tmpdir(),'shogi-test-'));
  let child,logs='';
  t.after(async()=>{
    if(child?.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}
    await rm(dir,{recursive:true,force:true});
  });
  await prepare(dir);
  const env={...process.env,NODE_ENV:'production',PRO_KIFU_AUTO_UPDATE:'0',HOSTNAME:'127.0.0.1',PORT:new URL(origin).port,USER_DATA_DIR:dir,APP_USERS_FILE:join(dir,'users.sqlite'),APP_LOGIN_ID:'owner',APP_REGISTRATION_PASSPHRASE:'fixture-invite-code',APP_LOGIN_PASSWORD_HASH:passwordHash('Owner-secret'),TSUME_COMPOSED_FILE:''};
  if(!classics)env.TSUME_CLASSIC_FILE='';
  for(const [key,file] of Object.entries({KIFU_HISTORY_FILE:'kifu-history-v2.json',LEGACY_KIFU_HISTORY_FILE:'kifu-history.json',SAVED_KIFU_FILE:'saved-analysis-kifu.json',NEXT_MOVE_ANSWERS_FILE:'next-move-answers.json',NEXT_MOVE_PROGRESS_FILE:'next-move-progress.json',NEXT_MOVE_PROBLEMS_FILE:'next-move-problems.json',BACKUP_DIR:'backups',BACKUP_SETTINGS_FILE:'backup-settings.json',BACKUP_STATE_FILE:'backup-state.json',RESEARCH_DB_FILE:'research.sqlite',TSUME_DB_FILE:'tsume.sqlite'}))env[key]=join(dir,file);
  // 席数は本番の .env.local に左右されないよう既定（2人・2スレッド）に固定し、別のMacへは決してつながない
  Object.assign(env,{ENGINE_LOCAL_SLOTS:'2',ENGINE_LOCAL_THREADS:'2',ENGINE_LOCAL_HASH_MB:'512',ENGINE_REMOTE_SSH:'',ENGINE_REMOTE_DIR:''});
  if(!engine)env.USI_ENGINE_PATH='';
  child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',raw=>logs+=raw);child.stderr.on('data',raw=>logs+=raw);
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{cleanup();reject(new Error('Test server startup timed out\n'+logs));},20_000);
    const ready=()=>{if(logs.includes('> Shogi Analyzer:')){cleanup();resolve();}};
    const failed=error=>{cleanup();reject(new Error(String(error)+'\n'+logs));};
    const cleanup=()=>{clearTimeout(timer);child.stdout.off('data',ready);child.off('error',failed);child.off('exit',failed);};
    child.stdout.on('data',ready);child.once('error',failed);child.once('exit',failed);
  });
  const form=async(path,values)=>{
    const response=await fetch(origin+path,{method:'POST',redirect:'manual',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(values)});
    assert.equal(response.status,303,await response.text());
    const cookie=response.headers.get('set-cookie').split(';')[0];
    const user=await(await fetch(origin+'/api/account',{headers:{cookie}})).json();return{cookie,id:user.id};
  };
  const request=(user,path,method='GET',body,headers={})=>fetch(origin+path,{method,headers:{cookie:user.cookie,origin,'x-shogi-user':user.id,'content-type':'application/json',...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const data=async(user,path)=>{const response=await request(user,path);assert.equal(response.status,200);return response.json();};
  return {dir,origin,form,request,data,logs:()=>logs};
}
