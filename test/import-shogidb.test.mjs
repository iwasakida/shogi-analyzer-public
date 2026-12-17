import test from 'node:test';
import assert from 'node:assert/strict';
import {importKIF} from 'tsshogi';
import {importShogiDb,latestGameUrls} from '../lib/import-shogidb.mjs';
const url='https://shogidb2.com/games/abc123';
const fixture={start_at:'2026-10-09T00:00:00Z',player1:'藤井聡太 竜王',player2:'服部慎一郎 七段',tournament:'竜王戦',tournament_detail:'第39期竜王戦',handicap:'平手',result:'sente_win',moves:[{num:1,csa:'+7776FU'},{num:2,csa:'-3334FU'},{num:3,csa:'+8822UM'},{num:4,csa:'%TORYO'}]};
test('public export becomes playable KIF with Japanese names, result and source',()=>{
 const row=importShogiDb(fixture,url,'2026-10-13');assert.equal(row.moves,3);assert.equal(row.result,'1-0');assert.equal(row.sourceUrl,url);
 const record=importKIF(row.text);assert(!(record instanceof Error));record.goto(3);assert.equal(record.current.move.usi,'8h2b+');record.goto(4);assert.equal(record.current.move.type,'resign');
 assert.equal(importShogiDb({...fixture,start_at:'2026-10-08T16:00:00Z'},url,'2026-10-13').date,'2026-10-09');
 assert.deepEqual(latestGameUrls('<a href="/games/abc123"><a href="/games/abc123"><a href="/games/abc123/thumb.svg">'),[url]);
});
test('future, amateur, unfinished, malformed and illegal games are rejected',()=>{
 for(const change of [{start_at:'9999-12-31T00:00:00Z'},{start_at:'2026-02-30T00:00:00Z'},{player1:'Player1302'},{tournament:''},{handicap:'二枚落ち'},{moves:fixture.moves.slice(0,3)},{moves:[{num:1,csa:'+7775FU'},{num:2,csa:'%TORYO'}]},{moves:[{num:2,csa:'+7776FU'},{num:3,csa:'%TORYO'}]}])assert.throws(()=>importShogiDb({...fixture,...change},url,'2026-10-13'));
 assert.throws(()=>importShogiDb(fixture,'https://example.com/games/abc123','2026-10-13'));
});
