import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';

const positions=[{sfen:'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1',move:'開始局面'}];
function seed(dir,prefix) {
 mkdirSync(dir,{recursive:true});
 writeFileSync(join(dir,'kifu-history-v2.json'),JSON.stringify(Array.from({length:250},(_,i)=>({id:prefix+':'+i,text:prefix+' 棋譜 '+i,savedAt:i}))));
 writeFileSync(join(dir,'saved-analysis-kifu.json'),JSON.stringify(Array.from({length:250},(_,i)=>({id:prefix+':'+i,title:'保存棋譜 '+i,savedAt:i,positions,tags:[]}))));
}
test('both storage slots retain more than 200 games for each user, including the oldest game and duplicate updates',{timeout:30000},async(t)=>{
 const {dir,form,request,data}=await startServer(t,{prepare:dir=>seed(dir,'owner')});
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const second=await form('/register',{id:'storage-test',name:'テスト',password:'Owner-secret',passphrase:'fixture-invite-code'});
 const secondDir=join(dir,'users',second.id);seed(secondDir,'second');
 for(const [user,prefix,userDir] of [[owner,'owner',dir],[second,'second',secondDir]]) {
  for(const [endpoint,file,value] of [
   ['/api/kifu-history-v2','kifu-history-v2.json',{id:prefix+':new',text:prefix+' 新規棋譜',savedAt:1000}],
   ['/api/saved-kifu','saved-analysis-kifu.json',{id:prefix+':new',title:'新しい保存棋譜',positions,tags:[],savedAt:1000}],
  ]) {
   assert.equal((await request(user,endpoint,'POST',value)).status,200);
   let rows=await data(user,endpoint);assert.equal(rows.length,251);assert(rows.some(row=>row.id===prefix+':0'));
   assert(rows.every(row=>row.id.startsWith(prefix+':')));
   assert.equal((await request(user,endpoint,'POST',{...value,savedAt:1001})).status,200);
   rows=await data(user,endpoint);assert.equal(rows.length,251);
   const stored=JSON.parse(readFileSync(join(userDir,file),'utf8'));assert.equal(stored.length,251);assert(stored.some(row=>row.id===prefix+':0'));
  }
 }
});

test('favorite metadata edits persist both players and tags without changing positions or history',{timeout:30000},async(t)=>{
 const {form,request,data}=await startServer(t);
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const original={id:'favorite-edit',title:'先手 対 後手',positions,tags:['右玉'],savedAt:123};
 assert.equal((await request(owner,'/api/saved-kifu','POST',original)).status,200);
 const beforeHistory=await data(owner,'/api/kifu-history-v2');
 const metadataOverride={blackName:'相手',whiteName:'オーナー',blackTags:['右玉','角換わり'],whiteTags:['居飛車']};
 assert.equal((await request(owner,'/api/saved-kifu','POST',{...original,title:'相手 対 オーナー',blackName:'相手',whiteName:'オーナー',tags:metadataOverride.blackTags,metadataOverride})).status,200);
 const [saved]=await data(owner,'/api/saved-kifu');
 assert.deepEqual(saved.metadataOverride,metadataOverride);
 assert.deepEqual(saved.positions,positions);
 assert.equal(saved.savedAt,123);assert.equal(saved.blackName,'相手');assert.equal(saved.whiteName,'オーナー');
 for(const invalid of [{...metadataOverride,blackName:''},{...metadataOverride,whiteTags:['x'.repeat(31)]}]){
  assert.equal((await request(owner,'/api/saved-kifu','POST',{...saved,metadataOverride:invalid})).status,400);
  assert.deepEqual(await data(owner,'/api/saved-kifu'),[saved]);
 }
 assert.deepEqual(await data(owner,'/api/kifu-history-v2'),beforeHistory);
});
