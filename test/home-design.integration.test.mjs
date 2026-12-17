import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {readHomeDesign} from '../lib/home-design.mjs';
test('home design defaults to classic and persists separately for each user',async t=>{
  const {dir,form,data,request}=await startServer(t,{prepare:dir=>writeFile(join(dir,'home-design.json'),JSON.stringify({design:'ocean'}))});
  const admin=await form('/login',{id:'owner',password:'Owner-secret'});
  const guest=await form('/register',{id:'theme-guest',name:'確認用',password:'Owner-secret',passphrase:'fixture-invite-code'});
  for(const user of [admin,guest])assert.deepEqual(await data(user,'/api/home-design'),{design:'classic'});
  assert.equal((await request(admin,'/api/home-design','POST',{design:'unknown'})).status,400);
  assert.equal((await request(admin,'/api/home-design','POST',{design:'classic',extra:'x'.repeat(300)})).status,413);
  assert.equal((await request(admin,'/api/home-design','DELETE')).status,405);
  const file=join(dir,'home-design-user.json');
  assert.equal((await request(guest,'/api/home-design','POST',{design:'ocean'})).status,200);
  for(const design of ['whales','pond','shallows','jellyfish','goldfish','goldfish-ascii','whale-ascii','turtle-ascii','manta-ascii','kifu'])assert.equal((await request(admin,'/api/home-design','POST',{design})).status,400,`${design} is no longer offered`);
  // a file saved while a retired design was offered reads as the usual design
  for(const retired of ['manta-ascii','kifu']) {
    await writeFile(file,JSON.stringify({design:retired}));
    assert.deepEqual(await data(admin,'/api/home-design'),{design:'classic'},retired);
  }
  const homeKifuFallback = await request(admin, '/');
  assert.equal(homeKifuFallback.status, 200);
  assert.match(await homeKifuFallback.text(), /data-home-design="classic"/);
  for(const design of ['classic','ocean','jellyfish-ascii']) {
    assert.equal((await request(admin,'/api/home-design','POST',{design})).status,200,design);
    assert.deepEqual(await data(admin,'/api/home-design'),{design});
    assert.deepEqual(await readHomeDesign(file),{design});
  }
  for (const path of ['/', '/guide/pc', '/guide/sp']) {
    const response = await request(admin, path);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /data-home-design="jellyfish-ascii"/);
  }
  assert.deepEqual(await data(guest,'/api/home-design'),{design:'ocean'});
  assert.deepEqual(JSON.parse(await readFile(join(dir,'users',guest.id,'home-design-user.json'),'utf8')),{design:'ocean'});
  const secondSession=await form('/login',{id:'theme-guest',password:'Owner-secret'});
  assert.deepEqual(await data(secondSession,'/api/home-design'),{design:'ocean'});
  for(const value of [null,{},[],{design:'OCEAN'}])assert.equal((await request(admin,'/api/home-design','POST',value)).status,400);
  await writeFile(file,'invalid');assert.equal((await request(admin,'/api/home-design')).status,500);
  assert.deepEqual(await data(guest,'/api/home-design'),{design:'ocean'});
});
