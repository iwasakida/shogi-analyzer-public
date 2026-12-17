import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startBrowser,until,sleep} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';
import {blackKingEscape} from './fixtures/koushu-lesson.mjs';

test('next-move clocks advance, stop on reveal and restart',{skip:process.env.TEST_BROWSER!=='1',timeout:90000},async t=>{
  const {dir,origin,form,request}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  await writeFile(join(dir,'koushu-problems.json'),JSON.stringify({problems:[blackKingEscape]}));
  const sfen='lr6l/3kg4/p1nspG+Np1/2p2Bpbp/3p5/P1P3P1P/1P2P1sP1/2S1Gp3/LN1KR3L w N2Pgsp 68';
  assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'timer-test',sourceType:'kifu',sourceId:'fixture',sfen,side:'white',ply:67,playedMove:'G*4i',extractionCondition:'swing'}])).status,201);
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{const Socket=window.WebSocket;window.WebSocket=class extends Socket{send(raw){const request=JSON.parse(raw);if(request.type==='analyze'&&request.context?.purpose==='next-move-question'){setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...request.context,sfen:request.sfen,type:'bestmove',bestmove:'G*5d'})})),100);return;}return super.send(raw);}};}})()`});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [390,1280])for(const [kind,root] of [['好手問題','.koushu-practice'],['必死問題','.hisshi-practice'],['棋譜からの問題','.next-board-column']]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
    await home();await click('次の一手','.mobile-home-menu button');
    await click(kind,'[aria-label="次の一手の問題形式"] button');
    await click('この条件で出題').catch(async error=>{error.message+=` (${kind}, ${width}): ${await evaluate(()=>document.querySelector('.next-setup-screen')?.innerText.slice(-500))}`;throw error;});
    const clock=kind==='棋譜からの問題'?'.tsume-problem-info time':root+' .tsume-problem-info time';
    await until(()=>evaluate(selector=>document.querySelector(selector)?.textContent==='00:00',clock),'clock starts at zero');
    await until(()=>evaluate(selector=>document.querySelector(selector)?.textContent==='00:01',clock),'clock advances to one second',5000);
    if(kind==='棋譜からの問題')continue;
    const actions=root+' .tsume-actions button';
    await click('解答',actions);
    const stopped=await evaluate(selector=>document.querySelector(selector)?.textContent,clock);
    await sleep(1300);
    assert.equal(await evaluate(selector=>document.querySelector(selector)?.textContent,clock),stopped,kind+' clock stops');
    await click('最初から',actions);
    await until(()=>evaluate(selector=>document.querySelector(selector)?.textContent==='00:00',clock),'restart resets clock');
    await until(()=>evaluate(selector=>document.querySelector(selector)?.textContent==='00:01',clock),'restarted clock advances',5000);
  }
});
