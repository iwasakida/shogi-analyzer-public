import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

export async function readProKifu(file) {
  let rows;
  try { rows=JSON.parse(await readFile(file,'utf8')); }
  catch(error){if(error.code==='ENOENT')return [];throw error;}
  if(!Array.isArray(rows)||rows.some(row=>!row||typeof row.id!=='string'||typeof row.text!=='string'||typeof row.blackName!=='string'||typeof row.whiteName!=='string'))throw new Error('プロ棋譜の保存形式が不正です。');
  return rows;
}

export function tagProKifu(file) {
  const cli = fileURLToPath(new URL('../node_modules/tsx/dist/cli.mjs', import.meta.url));
  const script = fileURLToPath(new URL('../scripts/reclassify-kifu-history.ts', import.meta.url));
  return JSON.parse(execFileSync(process.execPath, [cli, script, '--pro', file, '--apply'], {encoding:'utf8'}));
}
