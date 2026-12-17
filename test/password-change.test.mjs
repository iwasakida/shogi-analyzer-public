import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {createUserAccounts,passwordHash,passwordMatches} from '../lib/user-accounts.mjs';
import {createAccessAuth} from '../lib/access-auth.mjs';

async function fixture(t) {
  const dir=await mkdtemp(join(tmpdir(),'shogi-password-')),file=join(dir,'users.sqlite');
  const accounts=createUserAccounts(file,{username:'owner',passwordHash:passwordHash('Owner-secret')});
  const alice=accounts.add({username:'alice',name:'Alice',password:'Alice-secret'});
  const auth=createAccessAuth({accounts,registrationPassphrase:"fixture-invite-code"});
  const server=createServer(async(req,res)=>{if(!await auth.handle(req,res)){res.writeHead(200,{'Content-Type':'application/json'});res.end('{"ok":true}');}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));accounts.close();await rm(dir,{recursive:true,force:true});});
  const origin=`http://127.0.0.1:${server.address().port}`;
  const login=async(username,password)=>{
    const response=await fetch(origin+'/login',{method:'POST',redirect:'manual',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username,password})});
    return {response,cookie:response.headers.get('set-cookie')?.split(';')[0]};
  };
  const request=(cookie,id,body,overrides={})=>fetch(origin+'/api/account/password',{method:'POST',headers:{origin,cookie,'x-shogi-user':id,'content-type':'application/json',...overrides},body:typeof body==='string'?body:JSON.stringify(body)});
  return {file,origin,accounts,alice,login,request};
}
const valid={currentPassword:'Alice-secret',passphrase:'fixture-invite-code',newPassword:'New-alice-secret',confirmPassword:'New-alice-secret'};

test('password change requires the authenticated identity, both credentials and matching valid new passwords',async t=>{
  const {accounts,alice,origin,login,request}=await fixture(t),{cookie}=await login('alice','Alice-secret');
  const before=accounts.find('alice').passwordHash;
  assert.equal((await fetch(origin+'/api/account/password',{method:'POST',headers:{origin},body:JSON.stringify(valid)})).status,401);
  assert.equal((await request(cookie,alice.id,valid,{origin:'https://invalid.example'})).status,403);
  assert.equal((await request(cookie,alice.id,valid,{'x-shogi-user':'owner'})).status,409);
  assert.equal((await request(cookie,alice.id,valid,{'x-shogi-user':''})).status,409);
  assert.equal((await fetch(origin+'/api/account/password',{headers:{cookie}})).status,405);
  for(const input of ['{','null','[]',JSON.stringify({...valid,currentPassword:42}),JSON.stringify({...valid,passphrase:''}),JSON.stringify({...valid,confirmPassword:'Different-secret'}),JSON.stringify({...valid,newPassword:'short',confirmPassword:'short'}),JSON.stringify({...valid,newPassword:'x'.repeat(201),confirmPassword:'x'.repeat(201)})]) {
    assert.equal((await request(cookie,alice.id,input)).status,400);
    assert.equal(accounts.find('alice').passwordHash,before);
  }
  assert.equal((await request(cookie,alice.id,'x'.repeat(4097))).status,413);
  for(const patch of [{currentPassword:'Incorrect-secret'},{passphrase:'incorrect'},{confirmPassword:undefined}]) {
    const response=await request(cookie,alice.id,{...valid,...patch});assert.equal(response.status,400);
    assert.equal(accounts.find('alice').passwordHash,before);
    assert(!JSON.stringify(await response.json()).includes('Alice-secret'));
  }
});

test('successful change persists the hash, keeps the current session, revokes other sessions and leaves other users unchanged',async t=>{
  const {file,accounts,alice,origin,login,request}=await fixture(t);
  const current=await login('alice','Alice-secret'),other=await login('alice','Alice-secret'),owner=await login('owner','Owner-secret');
  const oldHash=accounts.find('alice').passwordHash,ownerHash=accounts.find('owner').passwordHash;
  const newPassword=' New-alice-password 🔒 ';
  const response=await request(current.cookie,alice.id,{...valid,id:'owner',username:'owner',newPassword,confirmPassword:newPassword});
  assert.equal(response.status,200);assert.deepEqual(await response.json(),{ok:true});
  const account=async cookie=>fetch(origin+'/api/account',{headers:{cookie}});
  assert.equal((await account(current.cookie)).status,200);assert.equal((await account(other.cookie)).status,401);assert.equal((await account(owner.cookie)).status,200);
  assert.equal(accounts.find('owner').passwordHash,ownerHash);assert.notEqual(accounts.find('alice').passwordHash,oldHash);
  assert.equal((await login('alice','Alice-secret')).response.status,401);
  assert.equal((await login('alice',newPassword)).response.status,303);
  const reopened=createUserAccounts(file,{});
  try { assert(passwordMatches(newPassword,reopened.find('alice').passwordHash));assert(!passwordMatches('Alice-secret',reopened.find('alice').passwordHash));assert.equal(reopened.get(alice.id).role,'user'); }
  finally {reopened.close();}
});

test('repeated failed password changes are throttled without changing the password or locking another user',async t=>{
  const {accounts,alice,login,request}=await fixture(t),{cookie}=await login('alice','Alice-secret');
  for(let i=0;i<5;i++)assert.equal((await request(cookie,alice.id,{...valid,currentPassword:'incorrect'})).status,400);
  const limited=await request(cookie,alice.id,valid);assert.equal(limited.status,429);assert.equal(limited.headers.get('retry-after'),'60');
  assert(passwordMatches('Alice-secret',accounts.find('alice').passwordHash));
  const owner=await login('owner','Owner-secret');
  assert.equal((await request(owner.cookie,'owner',{...valid,currentPassword:'Owner-secret'})).status,200);
});
