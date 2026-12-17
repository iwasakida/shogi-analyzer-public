import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { WebSocket } from "ws";
import http from "node:http";
import {startServer} from "./helpers/server.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";

test("real server isolates history, research, puzzle progress, backups and WebSocket identities",{timeout:60_000},async(t)=>{
  const sfen="3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1";
  const {dir,origin,form,request,data}=await startServer(t,{prepare:dir=>{
  writeFileSync(join(dir,"pro-kifu.json"),JSON.stringify([{id:"pro-owner",blackName:"Black",whiteName:"White",date:"2000-01-01",event:"Fixture",moves:2,source:"GSDB",sourceUrl:"https://japanesechess.net/gsdb/",text:"shared pro fixture"}]));
  writeFileSync(join(dir,"kifu-history-v2.json"),JSON.stringify([{id:"old-owner",text:"owner fixture",savedAt:1}]));
  writeFileSync(join(dir,"next-move-problems.json"),JSON.stringify([{id:"legacy-quiet-mate",sfen,extractionCondition:"mate-missed",extractionVersion:5}]));
  writeFileSync(join(dir,"saved-analysis-kifu.json"),JSON.stringify([{id:"legacy",title:"旧保存棋譜",label:"四間飛車VS右玉",savedAt:1,positions:[{sfen,move:"開始局面"}]}]));
  const store=createTsumeStore(join(dir,"tsume.sqlite"));store.upsertProblem({sfen,matePly:1,sourceType:"public",verifiedStatus:"provider-trusted"});store.close();
  }});
  const sockets=[];
  t.after(()=>sockets.forEach(({ws})=>ws.terminate()));
    const script="/_next/static/chunks/"+readdirSync(".next/static/chunks").find(name=>name.endsWith(".js")); // Next.js 16（Turbopack）では webpack- で始まる名前がない
    for (const cookie of [undefined,"shogi_access=expired"]) {
      const asset=await fetch(origin+script,{redirect:"manual",headers:cookie?{cookie}:{}});
      assert.equal(asset.status,200,"UI scripts must not redirect to login");
      assert.match(asset.headers.get("content-type"),/javascript/);
      assert.equal(asset.headers.get("location"),null);
      assert.equal((await fetch(origin+"/api/pro-kifu",{headers:cookie?{cookie}:{}})).status,401);
    }
    const owner=await form("/login",{id:"owner",password:"Owner-secret"});
    const alice=await form("/register",{id:"alice",name:"アリス",password:"Owner-secret",passphrase:"fixture-invite-code"});
    const bob=await form("/register",{id:"bob",name:"ボブ",password:"Owner-secret",passphrase:"fixture-invite-code"});
    assert.deepEqual(await data(owner,"/api/next-move-problems"),[]);
    assert.deepEqual(await data(bob,"/api/next-move-problems"),[]);
    assert.equal(JSON.parse(readFileSync(join(dir,"migrations","next-move-private-v1","shared.json"),"utf8"))[0].id,"legacy-quiet-mate","unassigned old problems stay recoverable");
    const pro=await data(owner,"/api/pro-kifu");assert.equal(pro.length,1);assert.equal(pro[0].text,undefined);
    assert.equal((await data(owner,"/api/pro-kifu?id=pro-owner")).text,"shared pro fixture");
    assert.equal((await request(owner,"/api/pro-kifu","POST",{})).status,405);
    for (const user of [alice,bob]) {
      assert.deepEqual(await data(user,"/api/pro-kifu"),pro);
      assert.equal((await data(user,"/api/pro-kifu?id=pro-owner")).text,"shared pro fixture");
      assert.equal((await request(user,"/api/pro-kifu","POST",{})).status,405);
    }
    assert.deepEqual((await data(owner,"/api/kifu-history-v2")).map(item=>item.id),["old-owner"]);
    assert.deepEqual(await data(alice,"/api/kifu-history-v2"),[]);assert.deepEqual(await data(bob,"/api/research"),[]);
    assert.equal((await data(owner,"/api/tsume/providers")).counts.total,1);assert.equal((await data(alice,"/api/tsume/providers")).counts.total,1);
    const puzzle = (await data(alice,"/api/tsume/random?matePly=1"));
    assert.equal((await request(alice,"/api/tsume/progress","POST",{problemId:puzzle.id,status:"correct",attempt:true,hintUsed:true,solutionUsed:true,elapsedMs:1200})).status,200);
    assert.equal((await data(alice,"/api/tsume/random?status=correct")).id,puzzle.id);
    const untouched=await data(bob,"/api/tsume/random?status=unattempted");
    assert.equal(untouched.status,"unattempted");assert.equal(untouched.attempts,0);assert.equal(untouched.hintUsed,false);assert.equal(untouched.solutionUsed,false);
    const originalSaved=(await data(owner,"/api/saved-kifu"))[0];
    assert.deepEqual(originalSaved.tags,["振り飛車","四間飛車","右玉"]);assert.equal(originalSaved.label,undefined);
    for(const tags of [["居飛車","角換わり"],[]]) {
      assert.equal((await request(owner,"/api/saved-kifu","POST",{...originalSaved,tags})).status,200);
      const saved=(await data(owner,"/api/saved-kifu"))[0];assert.deepEqual(saved.tags,tags);assert.deepEqual(saved.positions,originalSaved.positions);
    }
    const savedFile=join(dir,"saved-analysis-kifu.json"),beforeSaved=readFileSync(savedFile,"utf8");
    assert.equal((await request(owner,"/api/saved-kifu","POST",{...originalSaved,tags:["x".repeat(31)]})).status,400);
    assert.equal(readFileSync(savedFile,"utf8"),beforeSaved);
    assert.equal((await request(owner,"/api/saved-kifu?id=legacy","DELETE")).status,200);
    assert.equal((await fetch(origin+"/register",{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({username:"alice",password:"Owner-secret",passphrase:"fixture-invite-code"})})).status,400);
    const commonRows = [{id:"common-next",sfen,sourceType:"kifu",sourceId:"fixture",sourceName:"個人問題",bestMove:"R*5b",alternatives:[],pv:["R*5b"],ply:0}];
    assert.equal((await request(owner,"/api/next-move-problems","POST",{})).status,400);
    assert.equal((await request(owner,"/api/next-move-problems","POST",commonRows)).status,201);
    assert.deepEqual((await data(owner,"/api/next-move-problems")).map(row=>row.ownerId),[owner.id]);
    assert.deepEqual(await data(bob,"/api/next-move-problems"),[]);
    const aliceProblem={...commonRows[0],id:"alice-next",ownerId:alice.id};
    writeFileSync(join(dir,"users",alice.id,"next-move-problems.json"),JSON.stringify([aliceProblem]));
    assert.deepEqual((await data(alice,"/api/next-move-problems")).map(row=>row.id),["alice-next"]);
    assert.deepEqual(await data(bob,"/api/next-move-problems"),[]);
    assert(!(await data(owner,"/api/next-move-problems")).some(row=>row.id==="alice-next"));
    assert.equal((await request(alice,"/api/next-move-answers","POST",{id:"common-next",status:"不正解",attempts:1})).status,201);
    assert.deepEqual(await data(bob,"/api/next-move-answers"),[]);
    assert.equal((await data(alice,"/api/next-move-answers"))[0].status,"不正解");
    assert.equal((await request(alice,"/api/next-move-problems","POST",[{...commonRows[0],bestMove:"tamper"}])).status,403);
    for(const path of ["/api/idle-analysis","/api/tsume/extraction","/api/tsume/public-import","/api/tsume/extraction/","/api/tsume/public-import/"]) assert.equal((await request(bob,path,"POST",{})).status,403);
    await Promise.all([0,1].map(i=>request(owner,"/api/next-move-problems","POST",[{id:`concurrent-${i}`,sfen}])));
    assert.equal((await data(owner,"/api/next-move-problems")).length,3);
    for (const path of ["/api/engine-info","/api/tsume/ready"]) {
      const info=await data(alice,path), engine=info.engine;
      assert.equal(engine.activeSfen,null);assert.deepEqual(engine.commands,[]);assert.deepEqual(engine.receivedPv,[]);
    }
    const projects=await Promise.all([alice,bob].map(async(user)=>{const response=await request(user,"/api/research","POST",{name:user.id,startSfen:sfen});assert.equal(response.status,201);return response.json();}));
    assert.deepEqual(await data(bob,"/api/public-research"),[]);
    assert.equal((await request(bob,"/api/public-research","POST",{projectId:projects[0].id})).status,404);
    const publishedResponse=await request(alice,"/api/public-research","POST",{projectId:projects[0].id,author:"forged"});assert.equal(publishedResponse.status,201);
    const published=await publishedResponse.json();assert.equal(published.author,"alice");
    const publicList=await data(bob,"/api/public-research");assert.equal(publicList.length,1);assert.equal(publicList[0].author,"alice");assert.equal(publicList[0].project.nodes,undefined);
    assert.equal((await data(bob,`/api/public-research/${published.id}`)).project.rootNodeId,projects[0].rootNodeId);
    assert.equal((await request(bob,`/api/public-research/${published.id}`,"DELETE")).status,404);
    assert.equal((await request(bob,`/api/public-research/${published.id}`,"PATCH",{name:"tamper"})).status,405);
    const privateFolder=await (await request(alice,"/api/research/folders","POST",{name:"Alice private"})).json();
    const copyPath=`/api/public-research/${published.id}/duplicate`;
    assert.equal((await request(bob,copyPath,"POST",{folderId:privateFolder.id})).status,404);
    const copyResponse=await request(bob,copyPath,"POST",{folderId:null,project:{name:"tamper"}});
    assert.equal(copyResponse.status,201);
    const copy=await copyResponse.json();
    const copied=await data(bob,`/api/research/${copy.id}`);
    assert.equal(copied.name,`${projects[0].name}（複製）`);
    assert.notEqual(copied.rootNodeId,projects[0].rootNodeId);
    assert.equal((await request(alice,`/api/research/${copy.id}`)).status,404);
    assert.equal((await request(bob,`/api/research/${copy.id}`,"DELETE")).status,200);

    await request(alice,`/api/research/${projects[0].id}`,"PATCH",{name:"公開更新テスト"});
    assert.equal((await data(bob,`/api/public-research/${published.id}`)).project.name,"公開更新テスト");
    const republished=await request(alice,"/api/public-research","POST",{projectId:projects[0].id});assert.equal((await republished.json()).id,published.id);
    assert.equal((await data(bob,`/api/public-research/${published.id}`)).project.name,"公開更新テスト");
    assert.equal((await request(alice,`/api/public-research/${published.id}`,"DELETE")).status,200);
    assert.equal((await request(alice,`/api/research/${projects[0].id}`)).status,200);
    await request(alice,`/api/research/${projects[0].id}`,"PATCH",{name:alice.id});
    assert.equal((await request(bob,`/api/research/${projects[0].id}`)).status,404);
    assert.equal((await request(bob,`/api/research/${projects[0].id}`,"PATCH",{name:"overwrite"})).status,404);
    assert.equal((await request(bob,`/api/research/${projects[0].id}`,"DELETE")).status,404);
    assert.equal((await data(alice,`/api/research/${projects[0].id}`)).name,alice.id);
    for(const user of [alice,bob]){
      const ws=new WebSocket(origin.replace("http:","ws:")+`/ws?sessionId=same-id&userId=${user.id}`,{origin,headers:{cookie:user.cookie}});
      const messages=[];ws.on("message",raw=>messages.push(JSON.parse(raw)));sockets.push({ws,messages});await once(ws,"open");
    }
    const notification=new Promise(resolve=>sockets[0].ws.on("message",raw=>{if(JSON.parse(raw).type==="kifu-history-updated")resolve();}));
    const item={id:"alice-history",text:"先手：アリス\n後手：検証相手",savedAt:2,positions:[{sfen,move:"開始局面",analysis:{pv:Array(160).fill("R*5b")}}]};
    const bytes=Buffer.from(JSON.stringify(item)),split=bytes.indexOf(Buffer.from("ア"))+1;
    const ack=await new Promise((resolve,reject)=>{
      const req=http.request(origin+"/api/kifu-history-v2",{method:"POST",headers:{cookie:alice.cookie,origin,"x-shogi-user":alice.id,"content-type":"application/json",prefer:"return=minimal"}},res=>{
        let raw="";res.setEncoding("utf8");res.on("data",chunk=>raw+=chunk);res.on("end",()=>resolve({status:res.statusCode,body:JSON.parse(raw)}));res.on("error",reject);
      });req.on("error",reject);req.write(bytes.subarray(0,split));req.end(bytes.subarray(split));
    });
    assert.equal(ack.status,200);assert.deepEqual(ack.body,{saved:true,id:item.id});await notification;
    const fetched=await request(alice,"/api/kifu-history-v2"),etag=fetched.headers.get("etag"),savedHistory=await fetched.json();
    assert.equal(savedHistory[0].text,item.text);assert.deepEqual(savedHistory[0].positions,item.positions);
    const unchanged=await request(alice,"/api/kifu-history-v2","GET",undefined,{"if-none-match":etag});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),"");
    const compressed=await request(alice,"/api/kifu-history-v2","GET",undefined,{"accept-encoding":"gzip"});assert.equal(compressed.headers.get("content-encoding"),"gzip");assert.deepEqual(await compressed.json(),savedHistory);
    const plain = await request(alice,"/api/kifu-history-v2","GET",undefined,{"accept-encoding":"gzip;q=0, br;q=0"});
    assert.equal(plain.headers.get("content-encoding"),null);
    assert.deepEqual(await plain.json(),savedHistory);
    await request(alice,"/api/kifu-history-v2","POST",{...item,savedAt:3});
    assert.equal((await data(alice,"/api/kifu-history-v2")).length,1);
    assert.equal((await request(alice,"/api/kifu-history-v2","GET",undefined,{"if-none-match":etag})).status,200);
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.notEqual(sockets[0].messages.find(message=>message.type==="hello").sessionId,sockets[1].messages.find(message=>message.type==="hello").sessionId);
    assert(sockets[0].messages.some(message=>message.type==="kifu-history-updated"));assert(!sockets[1].messages.some(message=>message.type==="kifu-history-updated"));
    assert.deepEqual(await data(bob,"/api/kifu-history-v2"),[]);
    assert.deepEqual((await data(alice,"/api/kifu-history-v2")).map(item=>item.id),["alice-history"]);
    assert.deepEqual((await data(owner,"/api/kifu-history-v2")).map(item=>item.id),["old-owner"]);
    const folder=(await (await request(alice,"/api/research/folders","POST",{name:"Club folder"})).json());
    const childFolder=(await (await request(alice,"/api/research/folders","POST",{name:"Child",parentId:folder.id})).json());
    const sharedStudy=(await (await request(alice,"/api/research","POST",{name:"Shared study",startSfen:sfen,folderId:childFolder.id})).json());
    assert.equal((await request(alice,"/api/public-research","POST",{folderId:folder.id})).status,201);
    await request(alice,`/api/research/folders/${folder.id}`,"PATCH",{name:"Renamed club folder",tags:["club"]});
    await request(alice,`/api/research/folders/${childFolder.id}`,"PATCH",{parentId:null});
    const sharedFolders=await data(bob,"/api/public-research/folders");
    assert.equal(sharedFolders.find(item=>item.id===folder.id).name,"Renamed club folder");
    assert.deepEqual(sharedFolders.find(item=>item.id===folder.id).tags,["club"]);
    assert.equal(sharedFolders.find(item=>item.id===childFolder.id).parentId,null);
    await request(alice,"/api/research/batch-move","POST",{projectIds:[sharedStudy.id],folderId:folder.id});
    assert.equal((await data(bob,"/api/public-research")).find(item=>item.projectId===sharedStudy.id).project.folderId,folder.id);
    assert.equal((await request(alice,`/api/research/${sharedStudy.id}`,"DELETE")).status,200);
    assert(!(await data(bob,"/api/public-research")).some(item=>item.projectId===sharedStudy.id));
    for(const id of [childFolder.id,folder.id]) assert.equal((await request(alice,`/api/research/folders/${id}`,"DELETE")).status,200);
    assert.deepEqual(await data(bob,"/api/public-research/folders"),[]);
    const created=await request(alice,"/api/backups","POST",{});assert.equal(created.status,201);const backup=await created.json();
    assert.equal(backup.counts.history,1);assert.equal(backup.counts.researchProjects,1);
    // 一般の利用者の個人バックアップは共有の詰将棋を含めず、挑戦記録だけを持つ（2026-11-28）
    assert.equal(backup.counts.tsumeProblems,0);assert.equal(backup.counts.tsumeProgress,1);
    await request(owner,"/api/next-move-problems","POST",[{id:"after-backup",sfen}]);
    await request(bob,"/api/tsume/progress","POST",{problemId:puzzle.id,status:"wrong",attempt:true});
    await request(alice,"/api/tsume/progress","POST",{problemId:puzzle.id,status:"wrong",attempt:true});
    const restored=await request(alice,"/api/backups","POST",{action:"restore",name:backup.name});
    assert.equal(restored.status,200,await restored.text());
    assert.equal((await data(alice,"/api/tsume/random?status=correct")).attempts,1);
    assert.equal((await data(bob,"/api/tsume/random?status=wrong")).attempts,1);
    assert((await data(owner,"/api/next-move-problems")).some(item=>item.id==="after-backup"));
    assert.equal((await request(bob,`/api/backups/${backup.name}`)).status,404);
    assert.equal((await request(owner,"/api/backups/../users.sqlite")).status,404);
    // Personal backup restore must not roll back the shared answer key.
    await request(owner,"/api/next-move-problems","POST",[{...commonRows[0],bestMove:"updated"}]);
    assert.equal((await request(alice,"/api/backups","POST",{action:"restore",name:backup.name})).status,200);
    assert.deepEqual(await data(bob,"/api/next-move-problems"),[]);
    assert.equal((await data(owner,"/api/next-move-problems")).find(item=>item.id==="common-next").bestMove,"updated");
    const beforeAttempts=(await data(alice,`/api/tsume/problems/${puzzle.id}`)).attempts;
    await Promise.all(Array.from({length:3},()=>request(alice,"/api/tsume/progress","POST",{problemId:puzzle.id,status:"correct",attempt:true})));
    assert.equal((await data(alice,`/api/tsume/problems/${puzzle.id}`)).attempts,beforeAttempts+3);
    // An administrator and two ordinary accounts save together; two stale tabs then update one account.
    const club=[owner,alice,bob];
    const writes=await Promise.all(club.flatMap((member,i)=>[
      request(member,"/api/kifu-history-v2","POST",{id:`club-history-${i}`,text:`club fixture ${i}`,savedAt:3}),
      request(member,"/api/saved-kifu","POST",{id:`club-saved-${i}`,title:`member ${i}`,positions:[{sfen}]}),
      request(member,"/api/next-move-answers","POST",{id:`club-answer-${i}`,status:"正解"}),
      request(member,"/api/next-move-progress","POST",{[`club-progress-${i}`]:{completed:true}}),
    ]));
    assert(writes.every(response=>[200,201].includes(response.status)));
    for(const [i,member] of club.entries()) {
      assert((await data(member,"/api/kifu-history-v2")).some(row=>row.id===`club-history-${i}`));
      assert.deepEqual((await data(member,"/api/saved-kifu")).map(row=>row.id),[`club-saved-${i}`]);
      assert((await data(member,"/api/next-move-answers")).some(row=>row.id===`club-answer-${i}`));
      assert.deepEqual(await data(member,"/api/next-move-progress"),{[`club-progress-${i}`]:{completed:true}});
    }
    await Promise.all(["tab-a","tab-b"].map(id=>request(alice,"/api/next-move-progress","POST",{[id]:{completed:true}})));
    assert.deepEqual(Object.keys(await data(alice,"/api/next-move-progress")).sort(),["club-progress-1","tab-a","tab-b"]);
    // A damaged file must not be mistaken for an empty library and overwritten.
    for(const [name,path,body] of [
      ["kifu-history-v2.json","/api/kifu-history-v2",{id:"damage",text:"damage",savedAt:4}],
      ["saved-analysis-kifu.json","/api/saved-kifu",{id:"damage",title:"damage",positions:[{sfen}]}],
      ["next-move-answers.json","/api/next-move-answers",{id:"damage"}],
      ["next-move-progress.json","/api/next-move-progress",{damage:{completed:true}}],
    ]) {
      const file=join(dir,"users",bob.id,name);writeFileSync(file,"{broken");
      assert((await request(bob,path)).status>=400);
      assert((await request(bob,path,"POST",body)).status>=400);
      assert.equal(readFileSync(file,"utf8"),"{broken");
    }
    assert.equal((await request({...bob,id:alice.id},"/api/next-move-progress","POST",{leak:true})).status,409);
});
