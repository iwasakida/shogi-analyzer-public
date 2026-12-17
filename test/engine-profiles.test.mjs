import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {engineProfiles,savedEngineId,saveEngineId,engineProfileLabel} from '../lib/engine-profiles.mjs';
test('missing engines stay unavailable and malformed engine settings cannot execute',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'engine-profiles-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const env={USI_ENGINE_PATH:process.execPath,USI_ENGINE_ARGS:'[]',USI_ENGINE_OPTIONS:'{}'};
  const profiles=await engineProfiles(dir,process.cwd(),env);
  assert.equal(profiles[0].available,true);assert(profiles.slice(1).every(p=>!p.available));
  assert.equal(await savedEngineId(dir),'current');await saveEngineId(dir,'tsuyou11mini');assert.equal(await savedEngineId(dir),'tsuyou11mini');
  await assert.rejects(()=>saveEngineId(dir,'bad'));
  await writeFile(join(dir,'engine-profiles.json'),JSON.stringify({tsuyou11mini:{path:process.execPath,args:[],options:{EvalDir:'/missing-eval'}}}));
  assert.equal((await engineProfiles(dir,process.cwd(),env))[1].available,false);
  await writeFile(join(dir,'engine-profiles.json'),JSON.stringify({tsuyou11mini:{path:process.execPath,args:'bad',options:{}}}));
  await assert.rejects(()=>engineProfiles(dir,process.cwd(),env));
});

test('engine labels show the real software version and known evaluation model',()=>{
  const profile={id:'current',path:'/engines/YaneuraOu_NNUE_halfkp_256x2_32_32-V900Git_APPLEM1'};
  assert.equal(engineProfileLabel(profile,'YaneuraOu NNUE V9.00Git 64APPLEM1 TOURNAMENT','水匠5 NNUE（やねうら王へ組み込み）'),'やねうら王 V9.00Git ／ 水匠5 NNUE');
  assert.equal(engineProfileLabel(profile,undefined,undefined),'やねうら王 V900Git ／ 評価関数未確認');
  assert.equal(engineProfileLabel({id:'current',path:''},undefined,undefined),'将棋ソフト未設定');
  assert.equal(engineProfileLabel({id:'tsuyou11mini',label:'つようら王11mini'}),'つようら王11mini（NNUE評価関数）');
});

test('installed mini identifies both the real engine version and evaluation',()=>{
  assert.equal(engineProfileLabel({id:'tsuyou11mini',label:'つようら王11mini',engineName:'YaneuraOu NNUE 9.80git 64APPLEM1 TOURNAMENT'}),'やねうら王 9.80git ／ つようら王11mini NNUE');
});

test('NAGISA V4 uses its release name and needs the single-king fallback',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'engine-profiles-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(join(dir,'nn.bin'),'test-only evaluation');
  await writeFile(join(dir,'progress.bin'),'test-only evaluation');
  const engineName='NAGISA_V4 (YaneuraOu 7d9743646f10)';
  const model={path:process.execPath,options:{EvalDir:dir},engineName};
  await writeFile(join(dir,'engine-profiles.json'),JSON.stringify({nagisaV4:model}));
  const profile=(await engineProfiles(dir,process.cwd(),{})).find(item=>item.id==='nagisaV4');
  assert.equal(profile.available,true);
  assert.equal(profile.supportsSingleKing,false);
  assert.equal(engineProfileLabel(profile,engineName),'NAGISA V4');
  await saveEngineId(dir,profile.id);
  assert.equal(await savedEngineId(dir),profile.id);
});
