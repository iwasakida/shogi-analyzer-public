import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {importGsdb} from '../lib/import-pro-kifu.mjs';
import {blackKingEscape} from './fixtures/koushu-lesson.mjs';

test('authenticated pro library returns the same canonical names in list and opened KIF without changing storage',{timeout:30000},async(t)=>{
 const game=importGsdb('[Name "Fixture"]\n[Sente "Habu Yoshiharu"]\n[Gote "Fujii Takeshi"]\n[Proam "Professional"]\n[Event "14. Ryu-O Sen"]\nP7g-7f P3c-3d').games[0];
 game.opening={version:'test',black:'居飛車・矢倉',white:'振り飛車・四間飛車',sides:{black:{base:'居飛車',tags:['居飛車','矢倉'],evidence:[]},white:{base:'振り飛車',tags:['振り飛車','四間飛車'],evidence:[]}}};
 const saved=JSON.stringify([
  game,
  {...game,id:'odd',moves:1},
  {...game,id:'recorded',result:'1-0'},
  {...game,id:'draw',result:'Sennichite'},
  {...game,id:'other-source',source:'将棋DB2'},
 ]);
 const {dir,form,data}=await startServer(t,{prepare:dir=>writeFileSync(join(dir,'pro-kifu.json'),saved)});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const [row,odd,recorded,draw,otherSource]=await data(owner,'/api/pro-kifu');
 assert.deepEqual([row.result,odd.result,recorded.result,draw.result,otherSource.result],['0-1','1-0','1-0','Sennichite','']);
 assert.equal(row.blackName,'羽生善治');assert.equal(row.whiteName,'藤井猛');assert.equal(row.event,'第14期竜王戦');assert.equal(row.text,undefined);assert.match(row.searchText,/Habu/);assert.match(row.searchText,/四間飛車/);assert.deepEqual(row.opening.sides.white.tags,['振り飛車','四間飛車']);
 const opened=await data(owner,'/api/pro-kifu?id='+encodeURIComponent(row.id));
 assert.equal(opened.result,row.result);
 assert.match(opened.text,/先手：羽生善治\n後手：藤井猛\n棋戦：第14期竜王戦/);
 assert.equal(readFileSync(join(dir,'pro-kifu.json'),'utf8'),saved);
});

test('saved professional games in good-move problems use the same Japanese source labels',{timeout:30000},async(t)=>{
 const source={...blackKingEscape.source,type:'pro',blackName:'Naruyuki Hatakeyama',whiteName:'Daisuke Nakagawa',event:"56th Jun'i-sen, B2 Group"};
 const saved=JSON.stringify({problems:[{...blackKingEscape,source}]});
 const {dir,form,data}=await startServer(t,{prepare:dir=>writeFileSync(join(dir,'koushu-problems.json'),saved)});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const {problems:[problem]}=await data(owner,'/api/koushu/problems');
 assert.equal(problem.id,blackKingEscape.id);
 assert.equal(problem.sfen,blackKingEscape.sfen);
 assert.deepEqual(problem.source,{...source,blackName:'畠山成幸',whiteName:'中川大輔',event:'第56期順位戦 B級2組'});
 assert.equal(readFileSync(join(dir,'koushu-problems.json'),'utf8'),saved);
});

test('good-move problems show recorded and independently verified historical ranks',{timeout:30000},async(t)=>{
 const source={...blackKingEscape.source,type:'pro',id:'gsdb:5855bb07d03859f61ef4f19e89d1ccb1051fce46df33ddcda787fc7ec0ea52f4',blackName:'Hisashi Ogura',whiteName:'Daisuke Nakagawa',event:'47th, Osho Tournament, 1st Preliminary'};
 const recorded={...source,id:'recorded-rank',blackName:'小倉 久史 ６段',whiteName:'Daisuke Nakagawa'};
 const saved=JSON.stringify({problems:[{...blackKingEscape,source},{...blackKingEscape,id:'recorded-rank',source:recorded}]});
 const {dir,form,data}=await startServer(t,{prepare:dir=>writeFileSync(join(dir,'koushu-problems.json'),saved)});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const {problems:[verified,explicit]}=await data(owner,'/api/koushu/problems');
 assert.deepEqual(verified.source,{...source,blackName:'小倉久史',whiteName:'中川大輔',blackRank:'五段',whiteRank:'六段',event:'第47期王将戦 一次予選'});
 assert.equal(explicit.source.blackName,'小倉久史');
 assert.equal(explicit.source.blackRank,'六段');
 assert.equal(explicit.source.whiteRank,undefined);
 assert.equal(readFileSync(join(dir,'koushu-problems.json'),'utf8'),saved);
});

test('historical ranks agree between saved good-move problems and their opened pro game',{timeout:30000},async(t)=>{
 const id='gsdb:87b7766bec9e18f84912065c5b5a30fcd0e5364e4a833391fc4b5a383bef291a';
 const source={...blackKingEscape.source,id,type:'pro',blackName:'Keizo Noda',whiteName:'Koichi Fukaura',event:"55th Jun'i-sen, C2 Group",date:''};
 const game=importGsdb('[Name "Fixture"]\n[Sente "Keizo Noda"]\n[Gote "Koichi Fukaura"]\n[Proam "Professional"]\n[Event "55th Jun\'i-sen, C2 Group"]\nP7g-7f P3c-3d').games[0];
 const dated={...source,id:'dated',date:'1997-02-04'};
 const {form,data}=await startServer(t,{prepare:dir=>{
  writeFileSync(join(dir,'pro-kifu.json'),JSON.stringify([{...game,id}]));
  writeFileSync(join(dir,'koushu-problems.json'),JSON.stringify({problems:[{...blackKingEscape,source},{...blackKingEscape,id:'dated',source:dated}]}));
 }});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const {problems:[shown,afterPromotion]}=await data(owner,'/api/koushu/problems');
 assert.equal(shown.source.date,'1996-09-17');
 assert.deepEqual([shown.source.blackRank,shown.source.whiteRank],['四段','五段']);
 assert.equal(afterPromotion.source.blackRank,'五段');
 const [listing]=await data(owner,'/api/pro-kifu');
 assert.deepEqual([listing.blackRank,listing.whiteRank],['四段','五段']);
 const opened=await data(owner,'/api/pro-kifu?id='+encodeURIComponent(id));
 assert.match(opened.text,/先手：野田敬三四段\n後手：深浦康市五段/);
});
