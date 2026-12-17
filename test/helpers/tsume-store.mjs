import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTsumeStore} from '../../lib/tsume-store.mjs';

export function temporaryTsumeStore(t) {
  const dir=mkdtempSync(join(tmpdir(),'shogi-tsume-api-')),store=createTsumeStore(join(dir,'tsume.sqlite'));
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true});});
  return store;
}
