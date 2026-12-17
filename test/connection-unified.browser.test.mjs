import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startServer} from './helpers/server.mjs';

// Real React and real persistence; only explicit error responses are injected.
test('combined connection notice and recovery',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const {dir,origin,form}=await startServer(t,{engine:true});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    await send('Network.setBlockedURLs',{urls:['*/icons/iconoir/*','*/home-art/catalog.json']});
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`const Socket=window.WebSocket;window.WebSocket=class extends Socket{constructor(...args){super(...args);window.testSocket=this;}};`});
    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を貼り付け','.normal-review-methods button');await input('.clipboard-fallback textarea',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));await click('棋譜を読み込む','.clipboard-fallback button');await click('検討を開始','.normal-review-start');
    await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'normal workspace');
    await evaluate(()=>{window.accountFailure=true;const original=window.fetch.bind(window);window.fetch=async(input,init)=>String(input)==='/api/account'&&window.accountFailure?new Response('{}',{status:503}):original(input,init);window.dispatchEvent(new Event('focus'));});
    await until(()=>evaluate(()=>document.querySelector('.account-connection-error')?.textContent.includes('ログイン状態')),'account failed');
    await evaluate(()=>window.testSocket.dispatchEvent(new Event('error')));
    await until(()=>evaluate(()=>document.querySelector('.account-connection-error')&&document.querySelectorAll('.account-connection-error button').length===1),'one connection banner');
    assert(await evaluate(()=>!document.querySelector('.analysis-operation-status,.connection-alert')),'no duplicate analysis banners');
    await evaluate(()=>{window.accountFailure=false;window.delayAccountRetry=true;const original=window.fetch;window.fetch=async(input,init)=>{if(String(input)==='/api/account'&&window.delayAccountRetry)await new Promise(resolve=>window.finishAccountRetry=resolve);return original(input,init);};});await click('再接続','.account-connection-error button');
    await until(()=>evaluate(()=>document.querySelector('.account-connection-error[aria-busy="true"] button:disabled') && document.querySelector('.account-connection-error p')?.textContent==='接続を確認中…'),'retry shows progress and prevents duplicate taps');
    await evaluate(()=>{window.delayAccountRetry=false;window.finishAccountRetry();});
    await until(()=>evaluate(()=>!document.querySelector('.account-connection-error')),'both connections recovered');
    await evaluate(()=>{window.accountFailure=true;window.dispatchEvent(new Event('focus'));});
    await until(()=>evaluate(()=>!!document.querySelector('.account-connection-error')),'account failure again');
    await evaluate(()=>{const original=window.fetch.bind(window);window.fetch=async(input,init)=>String(input)==='/api/account'?new Response('{}',{status:401}):original(input,init);});
    await send('Network.deleteCookies',{name,url:origin});await click('再接続','.account-connection-error button');await until(()=>evaluate(()=>location.pathname==='/login'),'expired session redirects to login');

});
