import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { createUserAccounts, passwordHash, passwordMatches } from "../lib/user-accounts.mjs";
import { createAccessAuth } from "../lib/access-auth.mjs";
import { accountStorage, setBrowserAccount } from "../lib/browser-account.mjs";

test("public registration logs into a new isolated identity; cannot overwrite owner or manage others",async()=>{
  const file=join(mkdtempSync(join(tmpdir(),"shogi-accounts-")),"users.sqlite");
  let accounts=createUserAccounts(file,{username:"owner",passwordHash:passwordHash("Owner-secret")});
  const auth=createAccessAuth({accounts,registrationPassphrase:"fixture-invite-code"});
  const server=createServer(async(req,res)=>{if(!await auth.handle(req,res))res.end("protected");});
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const origin=`http://127.0.0.1:${server.address().port}`;
  const request=(path,init={})=>fetch(origin+path,{redirect:"manual",...init});
  const form=(path,values,cookie)=>request(path,{method:"POST",headers:{origin,"content-type":"application/x-www-form-urlencoded",...(cookie?{cookie}:{})},body:new URLSearchParams(values)});
  try{
    assert.match(await(await request("/login")).text(),/新規ユーザー登録/);
    const ownerResponse=await form("/login",{id:"owner",password:"Owner-secret"});assert.equal(ownerResponse.status,303);
    const ownerCookie=ownerResponse.headers.get("set-cookie").split(";")[0];
    const wrong=await form("/register",{username:"intruder",password:"Wrong-secret"});assert.equal(wrong.status,400);assert.match(await wrong.text(),/登録できません/);assert.equal(accounts.find("intruder"),undefined);
    const registrationHtml=await(await request("/register")).text();assert.match(registrationHtml,/ユーザー名/);assert.doesNotMatch(registrationHtml,/name="id"|name="name"|fixture-invite-code/);assert.match(registrationHtml,/name="passphrase"/);assert.match(registrationHtml,/minlength="8"/);
    const badPhrase=await form("/register",{username:"intruder",password:"Guest-secret",passphrase:"tohmatsu"});assert.equal(badPhrase.status,400);assert.equal(accounts.find("intruder"),undefined);
    const short=await form("/register",{username:"alice",password:"short",passphrase:"fixture-invite-code"});assert.equal(short.status,400);assert.match(await short.text(),/8〜200文字/);assert.equal(accounts.find("alice"),undefined);
    const register=await form("/register",{username:"alice",password:"Guest-secret",passphrase:"fixture-invite-code"});assert.equal(register.status,303);
    const cookie=register.headers.get("set-cookie").split(";")[0];
    const user=await(await request("/api/account",{headers:{cookie}})).json();
    assert.equal(user.name,"alice");assert.equal(user.role,"user");assert.notEqual(user.id,"owner");assert.equal(user.passwordHash,undefined);
    assert.equal((await request("/accounts",{headers:{cookie}})).status,403);
    assert.equal((await form("/accounts",{username:"unauthorized",password:"Guest-secret"},cookie)).status,403);
    assert.equal((await request("/api/idle-analysis",{headers:{cookie}})).status,403);
    assert.equal((await request("/api/idle-analysis",{method:"POST",headers:{cookie,origin,"x-shogi-user":user.id},body:'{"enabled":true}'})).status,403);
    assert.equal((await request("/api/idle-analysis",{headers:{cookie:ownerCookie}})).status,200);
    // 詰将棋の作品作成は読み取りも含めて管理者だけ
    assert.equal((await request("/api/tsume/compose-idle",{headers:{cookie}})).status,403);
    assert.equal((await request("/api/tsume/compose-manual",{method:"POST",headers:{cookie,origin,"x-shogi-user":user.id},body:"{}"})).status,403);
    assert.equal((await request("/api/tsume/compose-verifications/x",{headers:{cookie}})).status,403);
    assert.equal(await(await request("/api/tsume/compose-idle",{headers:{cookie:ownerCookie}})).text(),"protected");
    assert.equal(accounts.get("owner").role,"admin");
    assert.equal((await request("/api/research",{method:"POST",headers:{cookie,origin,"x-shogi-user":"owner"}})).status,409);
    assert.equal((await request("/api/research",{method:"POST",headers:{cookie,origin}})).status,409);
    assert.equal((await request("/api/research",{method:"POST",headers:{cookie,origin,"x-shogi-user":user.id}})).status,200);
    const duplicate=await form("/register",{username:"alice",password:"Other-secret",passphrase:"fixture-invite-code"});assert.equal(duplicate.status,400);assert.match(await duplicate.text(),/登録済み/);
    assert.equal((await form("/register",{username:"limited",password:"Guest-secret",passphrase:"fixture-invite-code"})).status,429);
    assert.equal(accounts.find("limited"),undefined);
    assert.throws(()=>accounts.add({username:"owner",name:"侵入",password:"New-secret"}),/登録済み/);
    assert.throws(()=>accounts.add({username:"../other",name:"侵入",password:"New-secret"}),/ユーザー名/);
    assert.equal((await form("/login",{username:"alice",password:"Guest-secret"})).status,303);
    assert.equal((await form("/login",{username:"alice",password:"Owner-secret"})).status,401);
    assert.equal(passwordMatches("Guest-secret",accounts.find("alice").passwordHash),true);
    assert.equal(passwordMatches("fixture-invite-code",accounts.find("alice").passwordHash),false);
    assert.throws(()=>accounts.add({username:"long",name:"Long",password:"x".repeat(201)}),/8〜200文字/);
    const adminAdded=await form("/accounts",{username:"admin-added",password:"Another-secret"},ownerCookie);assert.equal(adminAdded.status,201);
    assert.equal(passwordMatches("Another-secret",accounts.find("admin-added").passwordHash),true);

    assert.equal((await request("/api/account",{headers:{cookie:ownerCookie}})).status,200);
    assert.equal(passwordMatches("Owner-secret",accounts.find("owner").passwordHash),true);
    assert.equal(passwordMatches("New-secret",accounts.find("owner").passwordHash),false);
    accounts.close();accounts=createUserAccounts(file,{});assert.equal(accounts.find("alice").id,user.id);assert.equal(passwordMatches("Guest-secret",accounts.find("alice").passwordHash),true);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));accounts.close();}
});

test("browser settings and pending data are scoped; only owner inherits legacy storage",()=>{
  const original=globalThis.window;
  const data={"shogi-settings":"old settings","research:pending:x":"old draft"};
  const storage={getItem(key){return data[key]??null;},setItem(key,value){data[key]=value;},removeItem(key){delete data[key];}};
  globalThis.window={localStorage:new Proxy(storage,{ownKeys:()=>Object.keys(data),getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true})})};
  try{
    setBrowserAccount("alice");assert.equal(accountStorage.getItem("shogi-settings"),null);assert.equal(accountStorage.getItem("research:pending:x"),null);
    accountStorage.setItem("shogi-settings","alice settings");assert.deepEqual(accountStorage.keys(),["shogi-settings"]);
    setBrowserAccount("owner");assert.equal(accountStorage.getItem("shogi-settings"),"old settings");assert.equal(accountStorage.getItem("research:pending:x"),"old draft");
    accountStorage.setItem("shogi-settings","owner settings");accountStorage.removeItem("research:pending:x");
    setBrowserAccount("alice");assert.equal(accountStorage.getItem("shogi-settings"),"alice settings");assert.deepEqual(accountStorage.keys(),["shogi-settings"]);
    setBrowserAccount("bob");assert.deepEqual(accountStorage.keys(),[]);
  }finally{globalThis.window=original;setBrowserAccount(null);}
});
