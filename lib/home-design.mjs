import { readFile, mkdir, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
export const HOME_DESIGNS = ['classic','ocean','jellyfish-ascii'];
/** Designs that were offered before and may still be in a saved file. Their code is kept; the home screen no longer shows them. */
export const RETIRED_HOME_DESIGNS = ['whales','pond','shallows','jellyfish','goldfish','goldfish-ascii','whale-ascii','turtle-ascii','manta-ascii','kifu'];
export function validateHomeDesign(value) {
  if (!value || !HOME_DESIGNS.includes(value.design)) throw new Error('ホームのデザインが不正です。');
  return {design:value.design};
}
export async function readHomeDesign(file) {
  try {
    const saved=JSON.parse(await readFile(file,'utf8'));
    // a retired design falls back to the usual one; the file is left as it is until the user chooses again
    if(saved&&RETIRED_HOME_DESIGNS.includes(saved.design))return {design:'classic'};
    return validateHomeDesign(saved);
  }
  catch (error) { if(error.code==='ENOENT') return {design:'classic'}; throw error; }
}
export async function saveHomeDesign(file,value) {
  const settings=validateHomeDesign(value);
  await mkdir(dirname(file),{recursive:true});
  const temporary=`${file}.${randomUUID()}.tmp`;
  await writeFile(temporary,JSON.stringify(settings)+'\n');
  await rename(temporary,file);
  return settings;
}
