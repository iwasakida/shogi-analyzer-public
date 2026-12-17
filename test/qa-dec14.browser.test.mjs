import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('再読み込み、解説フィルター、404とスイッチの状態',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async t=>{
 const {dir,origin,form}=await startServer(t);const user=await form('/login',{id:'owner',password:'Owner-secret'});
 const {send,evaluate,click,input,home,load}=await startBrowser(t,{dir,origin});const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{let enabled=false;const original=window.fetch;window.fetch=(url,init)=>{if(String(url).includes('/api/tsume/compose-idle')){if(init?.method==='POST')enabled=JSON.parse(init.body).enabled;return Promise.resolve(Response.json({enabled}));}return original(url,init);};}})()`});
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 const missing=await (await fetch(origin+'/not-a-page',{headers:{cookie:user.cookie}})).text();assert.match(missing,/ページが見つかりません/);assert.match(missing,/ホームへ戻る/);
 await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を貼り付け','.normal-review-methods button');
 await input('#clipboard-kifu',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));await click('棋譜を読み込む','.clipboard-fallback button');await click('検討を開始','.normal-review-start');
 await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'自由検討を表示');
 await load('Page.reload');await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'再読み込み後の自由検討');
 await home();await click('次の一手','.mobile-home-menu button');await click('次の一手一覧','.next-library-link');
 await click('解説あり','.next-problem-library .tsume-library-chips button');
 await click('悪手反省','[aria-labelledby="next-library-kind-label"] button');
 assert.equal(await evaluate(()=>[...document.querySelectorAll('.next-problem-library button')].find(b=>b.textContent==='解説あり')?.getAttribute('aria-pressed')),'true');
 await home();await click('マイページ','.mobile-home-menu button');await click('管理者設定','.settings-tabs button');
 const toggle='input[aria-label="詰将棋の自動作成"]';
 await until(()=>evaluate(s=>{const e=document.querySelector(s);return e&&!e.disabled;},toggle),'スイッチを読み込み');
 const state=await evaluate(s=>{const e=document.querySelector(s);return {checked:e.checked,aria:e.getAttribute('aria-checked'),before:getComputedStyle(e,'::before').content};},toggle);
 assert.equal(state.aria,String(state.checked));assert.equal(state.before,state.checked?'"ON"':'"OFF"');
 await click('',toggle);await until(()=>evaluate(s=>document.querySelector(s).getAttribute('aria-checked')==='true',toggle),'オンに切替');
 assert.equal(await evaluate(s=>getComputedStyle(document.querySelector(s),'::before').content,toggle),'"ON"');
 await click('',toggle);await until(()=>evaluate(s=>document.querySelector(s).getAttribute('aria-checked')==='false',toggle),'オフに切替');
 assert.equal(await evaluate(s=>getComputedStyle(document.querySelector(s),'::before').content,toggle),'"OFF"');

 const expectMyPageTab = key => until(()=>evaluate(key=>{
   const tab=document.querySelector(`#settings-tab-${key}`);
   return tab?.getAttribute('aria-selected')==='true' && !!document.getElementById(tab.getAttribute('aria-controls'))?.getBoundingClientRect().height;
 },key),`再読み込み後のマイページ: ${key}`,5000);
 await load('Page.reload');await expectMyPageTab('admin');
 await until(()=>evaluate(s=>{const e=document.querySelector(s);return e&&!e.disabled;},toggle),'再読み込み後の管理者設定を操作できる');
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await click('共通設定','.settings-tabs button');
 await load('Page.reload');await expectMyPageTab('common');
 await evaluate(()=>history.back());
 await until(()=>evaluate(()=>history.state?.shogiAppView==='home'&&!document.querySelector('.settings-tabs')),'マイページからメニューへ戻る');
 await evaluate(()=>history.forward());await expectMyPageTab('common');
 await load('Page.navigate',{url:origin+'/?view=mypage&tab=strength'});await expectMyPageTab('strength');
 await load('Page.reload');await expectMyPageTab('strength');
 for(const tab of ['report','practice-report','normal','research','tsume']) {
   await click('',`#settings-tab-${tab}`);await load('Page.reload');await expectMyPageTab(tab);
 }
 await home();
 for(const label of ['次の一手','詰将棋','研究','PCと対戦','終盤道場','盤外散歩']) {
   await click(label,'.mobile-home-menu button');await load('Page.reload');
   await until(()=>evaluate(()=>history.state?.shogiAppView==='home'&&!!document.querySelector('.mobile-home-menu')),`${label}から再読み込みしたときのメニュー`);
 }
});
