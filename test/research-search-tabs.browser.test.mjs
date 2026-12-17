import test from 'node:test';
import assert from 'node:assert/strict';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('research library keeps each search and folder when switching tabs',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async t=>{
  const {dir,origin,form,request}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  for(const name of ['角換わり','四間飛車'])assert.equal((await request(user,'/api/research/folders','POST',{name})).status,201);
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [390,1280]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
    await home();await click('研究モード','.mobile-home-menu button');
    const myInput='[aria-label="この階層を検索"]';
    await until(()=>evaluate(selector=>!!document.querySelector(selector),myInput),'my folder search');
    await input(myInput,'角換わり');
    await until(()=>evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('角換わり')),'matching folder');
    assert.equal(await evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('四間飛車')),false);
    await click('公開フォルダー','.research-library-tabs button');
    await click('棋譜検索','.research-library-tabs button');
    const search='[aria-label="棋譜名・タグ・フォルダー名・作成者で検索"]';
    await input(search,'四間飛車');
    await until(()=>evaluate(()=>document.querySelector('.research-search-results')?.textContent.includes('四間飛車')),'search results');
    await click('マイフォルダー','.research-library-tabs button');
    assert.equal(await evaluate(selector=>document.querySelector(selector)?.value,myInput),'角換わり');
    assert.equal(await evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('四間飛車')),false);
    await click('棋譜検索','.research-library-tabs button');
    assert.equal(await evaluate(selector=>document.querySelector(selector)?.value,search),'四間飛車');
    await click('公開フォルダー','.research-library-tabs button');
    await click('棋譜検索','.research-library-tabs button');
    assert.equal(await evaluate(selector=>document.querySelector(selector)?.value,search),'四間飛車');
    await click('マイフォルダー','.research-library-tabs button');
    await click('角換わり','.research-folder-entries button');
    await input(myInput,'局面');
    await click('公開フォルダー','.research-library-tabs button');
    await click('マイフォルダー','.research-library-tabs button');
    assert.equal(await evaluate(selector=>document.querySelector(selector)?.value,myInput),'局面');
    assert.equal(await evaluate(()=>document.querySelector('.research-folder-heading h2')?.textContent),'角換わり');
  }
});

test('research deletion presents two separate choices on desktop and mobile',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async t=>{
  const {dir,origin,form,request}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const dialog='[role="dialog"][aria-label="研究の削除"]';
  for(const width of [1440,375]){
    const study='削除確認 '+width;
    const created=await request(user,'/api/research','POST',{name:study,startSfen:'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1'});
    assert.equal(created.status,201);
    const {id}=await created.json();
    await send('Emulation.setDeviceMetricsOverride',{width,height:812,deviceScaleFactor:1,mobile:width<500});
    await home();
    await click('研究モード','.mobile-home-menu button');
    await click('未分類','.research-folder-entries button');
    const open=async()=>{
      await click('⋯',`[aria-label="${study}の操作メニュー"]`);
      await click('削除',`[aria-label="${study}の操作"] button.danger`);
    };
    await open();
    const layout=await evaluate(dialog=>{
      const buttons=[...document.querySelectorAll(dialog+' button')];
      const [keep,remove]=buttons.map(button=>button.getBoundingClientRect());
      return {labels:buttons.map(button=>button.textContent),gap:remove.left-keep.right,focused:document.activeElement?.textContent};
    },dialog);
    assert(layout.gap>=8,'the buttons have a visible gap');
    assert.deepEqual(layout.labels,['削除しない','削除する']);
    assert.equal(layout.focused,'削除しない');
    await click('削除しない',dialog+' button');
    assert.equal((await request(user,'/api/research/'+id)).status,200);
    await open();
    await click('削除する',dialog+' button');
    await until(()=>evaluate(dialog=>!document.querySelector(dialog),dialog),'deletion confirmation closes');
    assert.equal((await request(user,'/api/research/'+id)).status,404);
  }
});
