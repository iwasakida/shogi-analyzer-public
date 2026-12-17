import {access,readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {randomUUID} from 'node:crypto';

export const ENGINE_LABELS={current:'将棋ソフト未設定',tsuyou11mini:'つようら王11mini',tsuyou11micro:'つようら王11micro',nagisaV4:'NAGISA V4'};
export function engineProfileLabel(profile,engineName,evaluation) {
  if(profile.id==='nagisaV4')return profile.label;
  if(profile.id!=='current'&&!engineName&&!profile.engineName)return `${profile.label}（NNUE評価関数）`;
  engineName=engineName||profile.engineName;
  const name=engineName&&engineName!=='USI engine'?engineName:basename(profile.path||'');
  if(!name)return '将棋ソフト未設定';
  const version=name.match(/V[0-9]+(?:\.[0-9]+)*(?:Git)?|\b[0-9]+\.[0-9]+(?:git)?\b/i)?.[0];
  const software=/YaneuraOu/i.test(name)?`やねうら王${version?' '+version:''}`:name;
  const model=profile.id!=='current'?`${profile.label} NNUE`:evaluation?.replace('（やねうら王へ組み込み）','').trim()||'評価関数未確認';
  return `${software} ／ ${model}`;
}
export async function engineProfiles(dataRoot,projectDir,env=process.env) {
  let installed={};
  try { installed=JSON.parse(await readFile(join(dataRoot,'engine-profiles.json'),'utf8')); }
  catch(error){if(error.code!=='ENOENT')throw error;}
  const legacy={path:env.USI_ENGINE_PATH||'',args:JSON.parse(env.USI_ENGINE_ARGS||'[]'),options:JSON.parse(env.USI_ENGINE_OPTIONS||'{}')};
  return Promise.all(Object.entries(ENGINE_LABELS).map(async([id,label])=>{
    const value=id==='current'?legacy:installed[id];
    if(!value)return {id,label,available:false,reason:'対応本体と評価関数が未導入です。'};
    if(typeof value.path!=='string'||!Array.isArray(value.args??[])||!(value.args??[]).every(arg=>typeof arg==='string')||!value.options||typeof value.options!=='object'||Array.isArray(value.options)||Object.entries(value.options).some(([key,v])=>/[\r\n]/.test(key)||!['string','number','boolean'].includes(typeof v)||/[\r\n]/.test(String(v))))throw Error('将棋ソフトの設定形式が不正です。');
    const path=value.path?resolve(projectDir,value.path):'';
    // These builds exit when searching a position that has only one king.
    const profile={id,label,path,args:value.args??[],options:value.options,engineName:typeof value.engineName==='string'?value.engineName.slice(0,200):undefined,available:false,
      supportsSingleKing:id!=='nagisaV4'&&!/^YaneuraOu_NNUE_halfkp_256x2_32_32-V900Git(?:_|$)/i.test(basename(path))};
    try {
      if(!path)throw Error('missing');
      await access(path,constants.X_OK);
      // New profiles must explicitly point at their own matching evaluation files.
      if(id!=='current'){
        if(typeof value.options.EvalDir!=='string'||!value.options.EvalDir)throw Error('missing EvalDir');
        await access(resolve(dirname(path),value.options.EvalDir,'nn.bin'),constants.R_OK);
        await access(resolve(dirname(path),value.options.EvalDir,'progress.bin'),constants.R_OK);
      }
      profile.available=true;
    }catch{profile.reason='実行ファイルまたは対応する評価関数を確認できません。';}
    return profile;
  }));
}
export async function savedEngineId(dataRoot) {
  try {const {id}=JSON.parse(await readFile(join(dataRoot,'engine-selection.json'),'utf8'));if(!Object.hasOwn(ENGINE_LABELS,id))throw Error('保存済みの将棋ソフトが不正です。');return id;}
  catch(error){if(error.code==='ENOENT')return 'current';throw error;}
}
export async function saveEngineId(dataRoot,id) {
  if(!Object.hasOwn(ENGINE_LABELS,id))throw Error('将棋ソフトが不正です。');
  await mkdir(dataRoot,{recursive:true});
  const file=join(dataRoot,'engine-selection.json'),temporary=`${file}.${randomUUID()}.tmp`;
  await writeFile(temporary,JSON.stringify({id})+'\n');await rename(temporary,file);
}
