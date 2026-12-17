import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {startServer} from './helpers/server.mjs';

test('real server retains user data and current connections while expiring other password sessions', {timeout:30_000}, async t=>{
  const {origin,form,request,data}=await startServer(t);
  const current=await form('/login',{id:'owner',password:'Owner-secret'}),other=await form('/login',{id:'owner',password:'Owner-secret'});
  const guest=await form('/register',{username:'password-reader',password:'Reader-secret',passphrase:'fixture-invite-code'});
  const created=await request(current,'/api/research','POST',{name:'Keep this study',startSfen:'4k4/9/9/9/9/9/9/9/4K4 b - 1',boardFlipped:true});
  assert.equal(created.status,201);const study=await created.json();
  const sockets=[];t.after(()=>sockets.forEach(ws=>ws.terminate()));
  const connect=async(user,session)=>{
    const ws=new WebSocket(origin.replace('http:','ws:')+'/ws?sessionId='+session,{origin,headers:{cookie:user.cookie}});sockets.push(ws);await once(ws,'open');return ws;
  };
  const activeSocket=await connect(current,'password-active'),oldSocket=await connect(other,'password-old');
  const changed=await request(current,'/api/account/password','POST',{currentPassword:'Owner-secret',passphrase:'fixture-invite-code',newPassword:'Changed-owner-secret',confirmPassword:'Changed-owner-secret'});
  assert.equal(changed.status,200);assert.deepEqual(await changed.json(),{ok:true});
  assert.deepEqual(await data(current,'/api/research/'+study.id),study);
  assert.equal((await data(current,'/api/account')).role,'admin');assert.equal((await data(guest,'/api/account')).username,'password-reader');
  assert.equal((await request(other,'/api/account')).status,401);
  const closed=once(oldSocket,'close');oldSocket.send('{"type":"ping"}');assert.equal((await closed)[0],1008);
  const pong=new Promise(resolve=>activeSocket.on('message',raw=>{if(JSON.parse(raw).type==='pong')resolve();}));activeSocket.send('{"type":"ping"}');await pong;
  const oldLogin=await fetch(origin+'/login',{method:'POST',redirect:'manual',headers:{origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({username:'owner',password:'Owner-secret'})});assert.equal(oldLogin.status,401);
  const next=await form('/login',{id:'owner',password:'Changed-owner-secret'});assert.deepEqual(await data(next,'/api/research/'+study.id),study);
});
