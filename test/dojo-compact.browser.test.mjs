import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('dojo setup keeps count and explanation aligned and fits desktop',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
 const {dir,origin,form}=await startServer(t);
 const user=await form('/login',{id:'owner',password:'Owner-secret'});
 const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{const original=window.fetch.bind(window);window.fetch=(url,init)=>String(url).startsWith('/api/endgame-dojo/random?')?Promise.resolve(new Response(JSON.stringify({count:2698}),{status:200,headers:{'Content-Type':'application/json'}})):original(url,init);}})()`});
 const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 for(const width of [1920,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:959,deviceScaleFactor:1,mobile:width<500});
  await home();await click('終盤道場','.mobile-home-menu button');
  await until(()=>evaluate(()=>!!document.querySelector('.dojo-start button')),'dojo setup');
  await until(()=>evaluate(()=>!!document.querySelector('.dojo-start-info .problem-wizard-count')),'count loaded');
  const result=await evaluate(()=>{const root=document.querySelector('.dojo-wizard-surface');const btn=root.querySelector('.dojo-start button'),info=root.querySelector('.dojo-start-info');return {label:btn.textContent,heading:root.querySelector('.dojo-start h2')?.textContent||'',bottom:btn.getBoundingClientRect().bottom,overflow:document.documentElement.scrollWidth>innerWidth,aligned:Math.abs(info.querySelector('.problem-wizard-count').getBoundingClientRect().top-info.querySelector('.dojo-side-note').getBoundingClientRect().top)<12};});
  assert.equal(result.label,'対局開始');assert.equal(result.heading,'');assert.equal(result.overflow,false);
  if(width===1920){assert(result.bottom<=959,`start button bottom ${result.bottom}`);assert(result.aligned,'count and explanation share a row');}
 }
});
