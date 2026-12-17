import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';
import {blackKingEscape} from './fixtures/koushu-lesson.mjs';

for(const width of [390,1280])test(`asynchronous lists show only complete counts at ${width}px`,{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form,request}=await startServer(t,{prepare:async dir=>{
    await writeFile(join(dir,'pro-kifu.json'),JSON.stringify([{id:'pro-fixture',blackName:'先手',whiteName:'後手',date:'2026-01-01',event:'確認',moves:1,text:'fixture'}]));
    await writeFile(join(dir,'koushu-problems.json'),JSON.stringify({problems:[blackKingEscape]}));
  }});
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  assert.equal((await request(user,'/api/research/folders','POST',{name:'確認フォルダー'})).status,201);
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{
    const original=window.fetch.bind(window);window.gates={research:false,pro:false,next:false};
    window.fetch=async(input,init)=>{const url=String(input),method=init?.method||'GET';let gate;
      if(method==='GET'&&(url==='/api/research'||url==='/api/research/folders'))gate='research';
      if(method==='GET'&&url==='/api/pro-kifu')gate='pro';
      if(url==='/api/koushu/problems'||url==='/api/hisshi/problems'||url==='/api/user-records/koushu-history'||url==='/api/user-records/hisshi-history')gate='next';
      while(gate&&!window.gates[gate])await new Promise(resolve=>setTimeout(resolve,25));
      return original(input,init);
    };
  }})()`});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
  await home();await click('研究モード','.mobile-home-menu button');
  await until(()=>evaluate(()=>document.querySelector('[aria-label="マイフォルダー"] [role=status]')?.textContent.includes('読み込み中')),'research loading');
  assert.equal(await evaluate(()=>!!document.querySelector('.research-folder-entries')),false);
  await evaluate(()=>{window.gates.research=true;});
  await until(()=>evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('確認フォルダー')),'research loaded');
  await home();await click('盤外散歩','.mobile-home-menu button');await click('プロ棋士棋譜','.information-tabs button');
  await until(()=>evaluate(()=>document.querySelector('.pro-kifu-library [role=status]')?.textContent.includes('読み込み中')),'pro loading');
  assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-summary').textContent.includes('保存済み 0局')),false);
  await evaluate(()=>{window.gates.pro=true;});
  await until(()=>evaluate(()=>document.querySelector('.pro-kifu-summary')?.textContent.includes('保存済み 1局')),'pro loaded');
  await home();await click('次の一手','.mobile-home-menu button');await click('次の一手一覧','.next-library-link');
  await until(()=>evaluate(()=>!!document.querySelector('.next-problem-library')),'next library');
  assert.equal(await evaluate(()=>document.querySelector('.next-problem-library header strong').textContent.trim()),'');
  assert(await evaluate(()=>[...document.querySelectorAll('.next-problem-library .tsume-library-status small')].every(e=>!e.textContent.trim())));
  assert.equal(await evaluate(()=>document.querySelectorAll('.next-problem-library li[data-problem-id]').length),0);
  await evaluate(()=>{window.gates.next=true;});
  await until(()=>evaluate(()=>!!document.querySelector('.next-problem-library li[data-problem-id]')),'next list loaded');
  const result=await evaluate(()=>({shown:document.querySelectorAll('.next-problem-library li[data-problem-id]').length,count:document.querySelector('.next-problem-library header strong').textContent}));
  assert.match(result.count,/\d+問/);assert(result.shown>0);
});

test('failed list requests do not pretend that lists are empty',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{const original=window.fetch.bind(window);window.fetch=(input,init)=>{const url=String(input),method=init?.method||'GET';if(method==='GET'&&['/api/research','/api/research/folders','/api/pro-kifu','/api/koushu/problems','/api/hisshi/problems'].includes(url))return Promise.resolve(new Response('{}',{status:503}));return original(input,init);};}})()`});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await home();await click('研究モード','.mobile-home-menu button');
  await until(()=>evaluate(()=>!!document.querySelector('[aria-label="マイフォルダー"] [role=alert]')),'research load error');
  assert.equal(await evaluate(()=>!!document.querySelector('.research-folder-entries')),false);
  await home();await click('盤外散歩','.mobile-home-menu button');await click('プロ棋士棋譜','.information-tabs button');
  await until(()=>evaluate(()=>!!document.querySelector('.pro-kifu-library [role=alert]')),'pro load error');
  assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-library').textContent.includes('まだ保存されていません')),false);
  assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-summary').textContent.includes('保存済み 0局')),false);
  await home();await click('次の一手','.mobile-home-menu button');await click('次の一手一覧','.next-library-link');
  await until(()=>evaluate(()=>!!document.querySelector('.next-problem-library [role=alert]')),'next load error');
  assert.equal(await evaluate(()=>document.querySelector('.next-problem-library header strong').textContent.trim()),'');
  assert.equal(await evaluate(()=>document.querySelector('.next-problem-library').textContent.includes('条件に合う問題はありません')),false);
});

test('an older research response cannot overwrite the newest list',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form,request}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  assert.equal((await request(user,'/api/research/folders','POST',{name:'最新フォルダー'})).status,201);
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{const original=window.fetch.bind(window);let first=true;window.releaseOld=false;window.oldHeld=false;window.fetch=async(input,init)=>{const url=String(input);if(url==='/api/research/folders'&&first){first=false;window.oldHeld=true;while(!window.releaseOld)await new Promise(resolve=>setTimeout(resolve,20));return new Response('[]',{status:200,headers:{'Content-Type':'application/json'}});}return original(input,init);};}})()`});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await home();await until(()=>evaluate(()=>window.oldHeld),'old request is pending');
  await click('研究モード','.mobile-home-menu button');
  await until(()=>evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('最新フォルダー')),'new list');
  await evaluate(()=>{window.releaseOld=true;});
  await evaluate(()=>new Promise(resolve=>setTimeout(resolve,300)));
  assert(await evaluate(()=>document.querySelector('.research-folder-entries')?.textContent.includes('最新フォルダー')));
});
