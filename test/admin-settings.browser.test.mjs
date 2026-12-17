import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('管理者設定は更新記録が1万件あっても開いて変更できる',{
  skip:process.env.TEST_BROWSER!=='1',timeout:60_000,
},async t=>{
  const {dir,origin,form}=await startServer(t,{prepare:async dir=>{
    const time=new Date().toISOString();
    const date=new Date(Date.now()+9*3600_000).toISOString().slice(0,10);
    const rows=Array.from({length:10_108},(_,index)=>JSON.stringify({
      time,date,event:'attempt',added:index,
    }));
    await mkdir(join(dir,'logs'));
    await writeFile(join(dir,'logs',`pro-kifu-update-${date.slice(0,7)}.jsonl`),rows.join('\n'));
  }});
  const {cookie}=await form('/login',{id:'owner',password:'Owner-secret'});
  const {socket,send,evaluate,click,home,load}=await startBrowser(t,{dir,origin});
  let logRequests=0;
  socket.on('message',raw=>{
    const {method,params}=JSON.parse(raw);
    if(method==='Network.requestWillBeSent'&&new URL(params.request.url).pathname==='/api/pro-kifu/updates')logRequests++;
  });
  const [name,value]=cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const admin='#settings-tabpanel-admin';
  const toggle='input[aria-label="詰将棋の自動作成"]';
  const composeReady=()=>until(()=>evaluate(selector=>{
    const input=document.querySelector(selector);
    return input&&!input.disabled;
  },toggle),'詰将棋の自動作成を操作できる');
  const settle=()=>evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));

  await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await home();
  await click('マイページ','.mobile-home-menu button');
  await click('管理者設定','.settings-tabs button');
  await composeReady();
  await settle();
  assert.equal(logRequests,0,'閉じている更新記録は取得しない');

  await send('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await load('Page.reload');
  await composeReady();
  const initial=await evaluate(selector=>document.querySelector(selector).checked,toggle);
  const expectChanged=()=>until(()=>evaluate((selector,initial)=>{
    const input=document.querySelector(selector);
    return input&&!input.disabled&&input.checked!==initial;
  },toggle,initial),'詰将棋の自動作成を変更して保存できる');
  await click('',toggle);
  await expectChanged();
  await load('Page.reload');
  await expectChanged();
  assert.equal(logRequests,0,'再読み込みしても更新記録は取得しない');

  const summary=`${admin} .pro-kifu-update-log > summary`;
  const displayedRows=()=>evaluate(()=>[...document.querySelectorAll('.pro-kifu-update-log > details > summary')].map(node=>node.textContent));
  await click('プロ棋譜の日次更新記録',summary);
  await until(async()=>(await displayedRows()).length>0,'更新記録を表示する');
  const newest=await displayedRows();
  assert.equal(logRequests,1);
  assert.equal(newest.length,50);
  assert.match(newest[0],/追加 10107局/);
  await click('次の50件',`${admin} .pro-kifu-update-log button`);
  assert.match((await displayedRows())[0],/追加 10057局/);
  await click('前の50件',`${admin} .pro-kifu-update-log button`);
  assert.deepEqual(await displayedRows(),newest);
  await click('プロ棋譜の日次更新記録',summary);
  assert.deepEqual(await displayedRows(),[]);
  await click('共通設定','.settings-tabs button');
  assert.equal(await evaluate(()=>document.querySelector('#settings-tab-common').getAttribute('aria-selected')),'true');
});
