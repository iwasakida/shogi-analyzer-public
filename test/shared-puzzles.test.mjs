import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTsumeStore } from '../lib/tsume-store.mjs';
import { migrateSharedPuzzles, migratePrivateNextProblems, mergeSharedNextProblems } from '../lib/shared-puzzles.mjs';

test('existing shared problems and caches survive migration; progress stays personal across restart and restore', async()=>{
  const root=mkdtempSync(join(tmpdir(),'shogi-shared-')), other=join(root,'users','alice');mkdirSync(other,{recursive:true});
  const file=join(root,'tsume.sqlite'), nextFile=join(root,'next-move-problems.json');
  const sfen='3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1';
  const otherSfen='3lkl3/3p1p3/4G4/9/9/9/9/9/3K5 b R 1';
  for(const [dir,position,status] of [[root,sfen,'correct'],[other,otherSfen,'wrong']]){
    const store=createTsumeStore(join(dir,'tsume.sqlite'));
    const puzzle=store.upsertProblem({sfen:position,matePly:1,sourceType:'public',verifiedStatus:'provider-trusted'});
    store.updateProgress(puzzle.id,{status,attempt:true,elapsedMs:321,hintUsed:true,solutionUsed:true});
    store.putLiveAnalysis(position,1,'black','fixture',{status:'mate',pv:['R*5b']});store.close();
    writeFileSync(join(dir,'next-move-problems.json'),JSON.stringify([{id:dir===root?'owner-next':'alice-next',sourceId:dir===root?'owner-game':'alice-game',sfen:position}]));
    writeFileSync(join(dir,'kifu-history-v2.json'),JSON.stringify([{id:dir===root?'owner-game':'alice-game'}]));
  }
  const migration={dataRoot:root,users:[{id:'owner'},{id:'alice'}],tsumeFile:file,nextProblemsFile:nextFile};
  await migrateSharedPuzzles(migration);
  await migratePrivateNextProblems(migration);
  assert.deepEqual(JSON.parse(readFileSync(nextFile)).map(row=>row.id),['owner-next']);
  assert.deepEqual(JSON.parse(readFileSync(join(other,'next-move-problems.json'))).map(row=>row.id),['alice-next']);
  let owner=createTsumeStore(file,{progressFile:join(root,'tsume-progress.sqlite')});
  const alice=createTsumeStore(file,{progressFile:join(other,'tsume-progress.sqlite')});
  const bob=createTsumeStore(file,{progressFile:join(root,'bob-progress.sqlite')});
  try{
    assert.equal(owner.counts().total,2);assert.equal(alice.counts().total,2);
    assert.equal(owner.list({status:'correct'})[0].sfen,sfen);
    assert.equal(alice.list({status:'wrong'})[0].sfen,otherSfen);
    assert.equal(bob.list({status:'unattempted'}).length,2);
    assert.equal(owner.getLiveAnalysis(otherSfen,1,'black','fixture').pv[0],'R*5b');
    const snapshot=owner.exportData();
    const puzzle=owner.list()[0];owner.updateProgress(puzzle.id,{status:'wrong',attempt:true});
    await migrateSharedPuzzles(migration);assert.equal(owner.get(puzzle.id).status,'wrong');
    owner.close();owner=createTsumeStore(file,{progressFile:join(root,'tsume-progress.sqlite')});assert.equal(owner.get(puzzle.id).status,'wrong');
    const extra=bob.upsertProblem({sfen:'3lkl3/3p1p3/4G4/9/9/9/9/9/2K6 b R 1',matePly:1,sourceType:'public',verifiedStatus:'provider-trusted'});
    bob.updateProgress(extra.id,{status:'correct',attempt:true});
    owner.importData(snapshot);assert.equal(owner.counts().total,3);assert.equal(bob.get(extra.id).status,'correct');assert.equal(bob.get(extra.id).attempts,1);
    assert.equal(alice.list({status:'wrong'})[0].attempts,1);
    await Promise.all([mergeSharedNextProblems(nextFile,[{id:'one',sfen}]),mergeSharedNextProblems(nextFile,[{id:'two',sfen}])]);
    assert.equal(JSON.parse(readFileSync(nextFile)).length,3);
  }finally{owner.close();alice.close();bob.close();}
});

test('shared next-move problems move only to the unique source-game owner', async()=>{
  const root=mkdtempSync(join(tmpdir(),'shogi-private-')), alice=join(root,'users','alice');mkdirSync(alice,{recursive:true});
  const file=join(root,'next-move-problems.json');
  writeFileSync(join(root,'kifu-history-v2.json'),JSON.stringify([{id:'owner-game'},{id:'duplicate'}]));
  writeFileSync(join(alice,'kifu-history-v2.json'),JSON.stringify([{id:'alice-game'},{id:'duplicate'}]));
  writeFileSync(file,JSON.stringify([{id:'owner',sourceId:'owner-game'},{id:'alice',sourceId:'alice-game'},{id:'ambiguous',sourceId:'duplicate'},{id:'unknown',sourceId:'missing'},{id:'missing-source'}]));
  const input={dataRoot:root,users:[{id:'owner'},{id:'alice'}],nextProblemsFile:file};
  await migratePrivateNextProblems(input);
  assert.deepEqual(JSON.parse(readFileSync(file)).map(row=>[row.id,row.ownerId]),[['owner','owner']]);
  assert.deepEqual(JSON.parse(readFileSync(join(alice,'next-move-problems.json'))).map(row=>[row.id,row.ownerId]),[['alice','alice']]);
  const archive=join(root,'migrations','next-move-private-v1','shared.json');
  assert.equal(JSON.parse(readFileSync(archive)).length,5);
  await migratePrivateNextProblems(input);
  assert.equal(JSON.parse(readFileSync(file)).length,1);
});
