import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { InitialPositionSFEN } from "tsshogi";
import { startServer } from "./helpers/server.mjs";
test("dojo positions hide private source and pro kifu is readable by every account", {timeout:30000},async t=>{
  const {dir,origin,form,request,data}=await startServer(t);
  const owner=await form("/login",{id:"owner",password:"Owner-secret"});
  const guest=await form("/register",{id:"dojo-user",name:"道場ユーザー",password:"Owner-secret",passphrase:"fixture-invite-code"});
  assert.deepEqual(await data(guest,"/api/endgame-dojo/random"),{count:0,position:null});
  const row={id:"black",sfen:InitialPositionSFEN.STANDARD,side:"black",score:1500,thirdScore:0,ruleVersion:1,source:{type:"history",id:"private-kifu"}};
  writeFileSync(join(dir,"endgame-dojo.json"),JSON.stringify([row,{...row,id:"white",sfen:row.sfen.replace(" b "," w "),side:"white",source:{type:"pro",id:"pro"}}]));
  // 対局から作った局面は、その対局を持つ人にだけ出す（2026-11-28）
  writeFileSync(join(dir,"kifu-history-v2.json"),JSON.stringify([{id:"private-kifu",text:"先手：本人\n"}]));
  for(const [user,count] of [[owner,2],[guest,1]]) {
    const draw=await data(user,"/api/endgame-dojo/random?exclude=black");assert.equal(draw.count,count);assert.equal(draw.position.side,"white");assert.deepEqual(Object.keys(draw.position).sort(),["id","sfen","side"]);
    assert.equal((await request(user,"/api/endgame-dojo/random","POST",row)).status,400);
  }
  const drawPath="/api/endgame-dojo/random?draw=1";
  assert.equal((await data(owner,drawPath)).position.id,"white");
  assert.equal((await data(owner,"/api/endgame-dojo/random?id=black")).position.id,"black");
  assert.equal((await data(owner,drawPath)).position.id,"black","metadata lookups must not mark a question as seen");
  assert.equal((await data(owner,drawPath)).position,null,"no positions remain after all have been seen");
  const allDraw=await data(owner,drawPath+"&progress=all");
  assert.equal(allDraw.count,2);assert(["black","white"].includes(allDraw.position.id),"all includes seen positions");
  assert.deepEqual(JSON.parse(readFileSync(join(dir,"endgame-dojo-seen.json"),"utf8")),["white","black"]);
  assert(!existsSync(join(dir,"users",guest.id,"endgame-dojo-seen.json")),"count and preview requests do not mark seen");
  assert.equal((await data(guest,drawPath)).position.id,"white","another user starts with unseen pro");
  assert.equal((await data(guest,drawPath)).position,null,"another user's kifu positions are not drawn");
  assert.equal((await data(guest,"/api/endgame-dojo/random?id=black")).position,null,"another user's kifu position cannot be opened by id");
  assert.equal((await request(owner,"/api/endgame-dojo/random","POST",{lostIds:["black"]})).status,200);
  assert.equal((await data(owner,"/api/endgame-dojo/random?progress=lost")).position.id,"black");
  assert.equal((await data(guest,"/api/endgame-dojo/random?progress=lost")).position,null,"losses are user-specific");
  assert.equal((await data(owner,"/api/endgame-dojo/random?source=pro&progress=lost")).position,null);
  assert.equal((await fetch(origin+"/api/endgame-dojo/random")).status,401);
  assert.deepEqual(await data(guest,"/api/pro-kifu"),[]);
  mkdirSync(join(dir,"users",guest.id),{recursive:true});
  writeFileSync(join(dir,"kifu-history-v2.json"),JSON.stringify([{id:"private-kifu",blackName:"本人",whiteName:"相手",text:"棋戦：練習対局\n"},{id:"deleted-kifu",deletedAt:1}]));
  writeFileSync(join(dir,"users",guest.id,"kifu-history-v2.json"),JSON.stringify([{id:"guest-kifu",text:"先手：別の本人\n後手：別の相手\n"}]));
  writeFileSync(join(dir,"endgame-dojo.json"),JSON.stringify([row,{...row,id:"guest-position",source:{type:"history",id:"guest-kifu"}},{...row,id:"deleted-position",source:{type:"history",id:"deleted-kifu"}}]));
  const ownPath="/api/endgame-dojo/random?source=own&progress=all";
  assert.equal((await data(owner,ownPath)).position.id,"black","owner sees only their undeleted kifu");
  assert.equal((await data(guest,ownPath)).position.id,"guest-position","another account sees only their kifu");
  assert.equal((await data(owner,ownPath)).count,1);
  assert.equal((await data(guest,ownPath)).count,1);
  assert.deepEqual((await data(owner,ownPath)).position.source,{type:"history",event:"練習対局",blackName:"本人",whiteName:"相手"});
  assert.deepEqual((await data(guest,ownPath)).position.source,{type:"history",event:"",blackName:"別の本人",whiteName:"別の相手"});
  assert.equal((await data(guest,"/api/endgame-dojo/random?id=black")).position,null,"other users cannot open private positions");
  writeFileSync(join(dir,"endgame-dojo.json"),"invalid");assert.equal((await request(owner,"/api/endgame-dojo/random")).status,500);
});

test('dojo returns the ranks from the original professional game', {timeout:30000}, async t=>{
  const {dir,form,data}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  writeFileSync(join(dir,'endgame-dojo.json'),JSON.stringify([{id:'pro-position',sfen:InitialPositionSFEN.STANDARD,side:'black',score:1500,thirdScore:0,ruleVersion:1,source:{type:'pro',id:'ranked-game'}}]));
  writeFileSync(join(dir,'pro-kifu.json'),JSON.stringify([{id:'ranked-game',blackName:'村山聖',whiteName:'三浦弘行',blackRank:'八段',whiteRank:'五段',date:'1997-01-01',event:'ＮＨＫ杯戦',text:'先手：村山聖八段\n後手：三浦弘行五段\n'}]));
  const result=await data(user,'/api/endgame-dojo/random?id=pro-position');
  assert.equal(result.position.source.blackRank,'八段');
  assert.equal(result.position.source.whiteRank,'五段');
  assert.equal(result.position.source.type,'pro');
});
