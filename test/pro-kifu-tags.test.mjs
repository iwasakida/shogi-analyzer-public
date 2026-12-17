import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Record,exportKIF} from 'tsshogi';
import {analyzeKifu} from '../lib/analyze-kifu.ts';
import {classifyOpening} from '../lib/classify-opening.ts';
import {tagProKifu} from '../lib/pro-kifu.mjs';
import {normalizeProKifu} from '../lib/pro-kifu-names.mjs';

test('pro tagging reuses imported-game classification, preserves originals and is idempotent',async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'pro-tags-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'pro-kifu.json');
 const record=new Record();
 for(const usi of '7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 5i4h 4a3b 4h3h 6a5b 3h2h 5a4b'.split(' ')){const move=record.position.createMoveByUSI(usi);assert(move&&record.append(move));}
 const row={id:'fixture',text:exportKIF(record),blackName:'先手',whiteName:'後手',date:'2000-01-01',event:'Fixture',moves:12,source:'GSDB',sourceUrl:'https://japanesechess.net/gsdb/'};
 await writeFile(file,JSON.stringify([row]));
 const report=tagProKifu(file);assert.equal(report.updated,1);assert.equal(report.total,1);
 const [tagged]=JSON.parse(await readFile(file,'utf8'));
 const {opening,blackStrategy,whiteStrategy,...original}=tagged;assert.deepEqual(original,row);
 assert.deepEqual(opening,classifyOpening(analyzeKifu(row.text)));
 assert(opening.sides.black.tags.includes('四間飛車'));assert.equal(blackStrategy,opening.black);assert.equal(whiteStrategy,opening.white);
 assert.match(normalizeProKifu(tagged).searchText,/四間飛車/);
 const saved=await readFile(file,'utf8');assert.equal(tagProKifu(file).updated,0);assert.equal(await readFile(file,'utf8'),saved);
});
