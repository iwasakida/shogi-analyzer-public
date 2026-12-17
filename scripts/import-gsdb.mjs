import { acquireProKifuUpdateLock } from '../lib/pro-kifu-daily-update.mjs';
import { tagProKifu } from '../lib/pro-kifu.mjs';
import { readFile, readdir, mkdir, writeFile, rename, copyFile, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { importGsdb } from '../lib/import-pro-kifu.mjs';

const [sourceDir,output]=process.argv.slice(2);
if(!sourceDir||!output)throw new Error('Usage: node scripts/import-gsdb.mjs SOURCE_DIRECTORY OUTPUT_JSON');
const lockFile=join(dirname(resolve(output)),'pro-kifu-update.lock');
await mkdir(dirname(lockFile),{recursive:true});
const importLock=await acquireProKifuUpdateLock(lockFile,true);
if(!importLock)throw Error('プロ棋譜の取込処理が既に実行中です。');
try {
  if(!importLock.inherited)await importLock.writeFile(JSON.stringify({pid:process.pid}));
let existing=[];
try{existing=JSON.parse(await readFile(output,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(!Array.isArray(existing))throw new Error('Invalid existing library; left unchanged');
const games=[],rejected=[];
for(const file of (await readdir(sourceDir)).filter(file=>file.endsWith('.txt')).sort()){
  const result=importGsdb(await readFile(join(sourceDir,file),'latin1'));
  games.push(...result.games);rejected.push(...result.rejected.map(row=>({...row,file})));
}
const merged=[...new Map([...existing,...games].map(row=>[row.id,row])).values()].sort((a,b)=>b.date.localeCompare(a.date));
if(!games.length)throw new Error('No valid professional games; left unchanged');
await mkdir(dirname(output),{recursive:true});
if(existing.length)await copyFile(output,output+'.backup-'+Date.now());
const temporary=output+'.tmp-'+randomUUID();await writeFile(temporary,JSON.stringify(merged));await rename(temporary,output);
const report={source:'https://japanesechess.net/gsdb/',accepted:games.length,duplicates:games.length-new Set(games.map(row=>row.id)).size,added:merged.length-existing.length,stored:merged.length,rejected};
await writeFile(join(sourceDir,'import-report.json'),JSON.stringify(report,null,2));
const tagging=tagProKifu(output);
console.log(JSON.stringify({...report,rejected:rejected.length,tagging}));

} finally {
  if(!importLock.inherited) {await importLock.close();await unlink(lockFile);}
}
