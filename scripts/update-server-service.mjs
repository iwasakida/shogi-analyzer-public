import { mkdir, rename, rm, readFile, writeFile } from 'node:fs/promises';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import nextEnv from '@next/env';
import { pruneBuildBackups } from './prune-build-backups.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const service=`gui/${process.getuid()}/local.shogi-analyzer`;
if(process.platform!=='darwin'||Number(process.versions.node.split('.')[0])!==24)throw new Error('macOS / Node.js 24で実行してください。');
const launch=(...args)=>execFileSync('/bin/launchctl',args,{encoding:'utf8'});
const state=()=>launch('print',service);
const pid=()=>state().match(/^\s*pid = (\d+)/m)?.[1];
const before=pid();
if(!before)throw new Error('常駐サービスが起動していません。先にinstall-server-service.mjsで登録してください。');
const lock=join(root,'.data/service-update.lock');
await mkdir(join(root,'.data'),{recursive:true});
await mkdir(lock).catch(error=>{
  if(error.code!=='EEXIST')throw error;
  throw new Error('更新ロックがあります。別の更新の実行状況を確認してください。');
});
const stageName=`.next-update-${Date.now()}`, stage=join(root,stageName),live=join(root,'.next'),backup=join(root,`${stageName}-previous`);
const run=(args)=>new Promise((resolve,reject)=>{const child=spawn(process.execPath,args,{cwd:root,env:{...process.env,SHOGI_BUILD_DIR:stageName},stdio:'inherit'});child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(`ビルド失敗: ${code}`)));});
let moved=false,installed=false;
try {
  console.log('新しいビルドを作成しています。現在の配信ファイルは保持します。');
  await run(['scripts/build-night-theme.mjs']);
  await run(['node_modules/next/dist/bin/next','build']);
  const buildId=(await readFile(join(stage,'BUILD_ID'),'utf8')).trim();
  nextEnv.loadEnvConfig(root);
  const host=process.env.HOSTNAME || '0.0.0.0';
  const address=host==='0.0.0.0'?'127.0.0.1':host==='::'?'[::1]':host.includes(':')?`[${host}]`:host;
  const manifestUrl=`http://${address}:${process.env.PORT||3000}/_next/static/${buildId}/_buildManifest.js`;
  const manifest=await readFile(join(stage,'static',buildId,'_buildManifest.js'),'utf8');
  await rename(live,backup);moved=true;
  await rename(stage,live);installed=true;
  launch('kickstart','-k',service);
  let ready=false;
  for(let i=0;i<30;i++){
    await new Promise(r=>setTimeout(r,1000));
    const current=pid();
    if(!current||current===before)continue;
    try {
      const response=await fetch(manifestUrl,{signal:AbortSignal.timeout(1000),redirect:'manual'});
      if(response.status===200 && await response.text()===manifest){ready=true;break;}
    } catch { /* 起動中はまだ接続できない */ }
  }
  if(!ready)throw new Error('新しいPIDとビルドのHTTP応答を確認できませんでした。');
  try {
    const removed = await pruneBuildBackups(root);
    console.log(`自動退避は直近3世代まで保持します。整理した旧ビルド: ${removed}個`);
  } catch (error) {
    console.error('配信は正常ですが、旧ビルドの整理が完了しませんでした。', error.message);
    process.exitCode = 1;
  }
  console.log(`更新・再起動完了: PID ${before} → ${pid()}\n旧ビルド: ${backup}\n新ビルドのHTTP 200と配信内容を確認しました。`);
}catch(error){
  if(installed)await rename(live,stage);
  if(moved)await rename(backup,live);
  if(moved){try{launch('kickstart','-k',service);}catch{console.error('旧ビルドは復元済みですが、サービスの再起動に失敗しました。');}}
  throw error;
}finally{
  try {
    await rm(stage,{recursive:true,force:true});
    const configPath=join(root,'tsconfig.json');
    const config=JSON.parse(await readFile(configPath,'utf8'));
    // Next.js は作業用のビルドフォルダー名を tsconfig.json と next-env.d.ts に書き込む。配信は .next なので元に戻す（Next.js 16 から next-env.d.ts にも書く）
    const stageTypes=[`${stageName}/types/**/*.ts`,`${stageName}/dev/types/**/*.ts`];
    if(config.include?.some(value=>stageTypes.includes(value))){
      config.include=config.include.filter(value=>!stageTypes.includes(value));
      await writeFile(configPath,JSON.stringify(config,null,2)+'\n');
    }
    const envPath=join(root,'next-env.d.ts');
    const envTypes=await readFile(envPath,'utf8').catch(()=>null);
    if(envTypes?.includes(`./${stageName}/`))await writeFile(envPath,envTypes.replaceAll(`./${stageName}/`,'./.next/'));
  } finally { await rm(lock,{recursive:true,force:true}); }
}
