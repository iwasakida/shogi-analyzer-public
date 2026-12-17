import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importKIF } from 'tsshogi';
import { importGsdb } from '../lib/import-pro-kifu.mjs';
import { readProKifu } from '../lib/pro-kifu.mjs';

const header='[Name "Fixture"]\n[Sente "Black"]\n[Gote "White"]\n[Proam "Professional"]\n[Date "20000101"]\n';
test('GSDB main line becomes legal KIF; commentary, variations, amateurs and broken games do not enter the library',()=>{
  const result=importGsdb(header+'P7g-7f {comment (not a move)} P3c-3d (P8c-8d) B8hx2b+ S3ax2b= B*3c\n\n'+header+'P7g-7e\n\n'+header.replace('Professional','Amateur')+'P7g-7f');
  assert.equal(result.games.length,1);assert.equal(result.rejected.length,1);
  const game=result.games[0];assert.equal(game.moves,5);assert.equal(game.date,'2000-01-01');
  const record=importKIF(game.text);assert(!(record instanceof Error));record.goto(5);assert.equal(record.current.move.usi,'B*3c');
  assert.equal(importGsdb(header+'P7g-7f {unterminated').rejected.length,1);
  for(const date of ['00070628','20000230','19700101'])assert.equal(importGsdb(header.replace('20000101',date)+'P7g-7f').games[0].date,'');
});
test('a missing library is empty; corruption is reported instead of hidden or overwritten',async(t)=>{
  const dir=await mkdtemp(join(tmpdir(),'pro-kifu-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'library.json');
  assert.deepEqual(await readProKifu(file),[]);await writeFile(file,'{broken');await assert.rejects(readProKifu(file));
  await writeFile(file,'[{}]');await assert.rejects(readProKifu(file));
});
