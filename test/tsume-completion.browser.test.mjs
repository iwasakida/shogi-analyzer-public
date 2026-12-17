import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

// Real React and real persistence; only explicit error responses are injected.
test('mobile tsume: longer mate offers retry and next problem',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const {dir,origin,form}=await startServer(t,{engine:true,prepare:dir=>{
    const store=createTsumeStore(join(dir,'tsume.sqlite'));const three=JSON.parse(readFileSync(new URL('./fixtures/tsume-positions.json',import.meta.url))).threePly;store.upsertProblem({sfen:three.sfen,attacker:'white',matePly:1,sourceType:'history',verifiedStatus:'verified',solution:three.pv});store.close();
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});
  const setupPuzzle=async()=>{
    await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-problem')||document.querySelector('.tsume-mobile-mate-options'))),'puzzle screen');
    if(await evaluate(()=>Boolean(document.querySelector('.tsume-problem'))))await click('出題設定');
    await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-mobile-mate-options button:not(:disabled)'))),'puzzle counts');
  };
  const play=async(usi,root=".tsume-problem")=>{
    const key=square=>square[0]+(square.charCodeAt(1)-96);
    if(usi[1]==='*')assert(await evaluate(root=>{const button=document.querySelector(root+' .hand-pieces button[aria-label*="持ち駒 飛"]');button?.click();return !!button;},root));
    else assert(await evaluate((root,key)=>{const square=document.querySelector(root+` [data-square="${key}"]`);square?.click();return !!square;},root,key(usi.slice(0,2))));
    const destination=key(usi.slice(2,4));
    await until(()=>evaluate((root,key)=>{const square=document.querySelector(root+` [data-square="${key}"].legal`);if(!square)return false;square.click();return true;},root,destination),'legal destination');
  };

    await send('Network.setBlockedURLs',{urls:['*/icons/iconoir/*','*/home-art/catalog.json']});
    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await home();await click('詰将棋','.mobile-home-menu button');await setupPuzzle();
    await click('選択解除','.tsume-choice-tools button');await click('1','.tsume-mobile-mate-options button');
    await click('この条件でランダム出題','.tsume-mobile-start button');await until(()=>evaluate(()=>!!document.querySelector('.tsume-problem')),'puzzle');
    await evaluate(()=>{const filler=document.createElement('div');filler.id='header-scroll-probe';filler.style.height='1200px';document.querySelector('main').append(filler);window.scrollTo(0,500);});
    await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await evaluate(()=>document.querySelector('.tsume-mobile-puzzle-bar').getBoundingClientRect().bottom<=0),'puzzle header scrolls out of view');
    await evaluate(()=>{document.querySelector('#header-scroll-probe').remove();window.scrollTo(0,0);});
    await play('4e3f');await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='2'),'defense');await play('1c1d');
    await until(()=>evaluate(()=>document.querySelector('.tsume-incorrect-dialog')?.textContent.includes('1手で詰む手順')),'longer mate dialog');
    assert(await evaluate(()=>document.querySelector('.tsume-incorrect-dialog').textContent.includes('不正解')));
    await click('最初から解く','.tsume-incorrect-dialog button');await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='0'),'restart');
    await play('4e3f');await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='2'),'defense after restart');await play('1c1d');
    await until(()=>evaluate(()=>!!document.querySelector('.tsume-incorrect-dialog')),'dialog after retry');await click('次の問題','.tsume-incorrect-dialog button');await until(()=>evaluate(()=>!document.querySelector('.tsume-incorrect-dialog')&&document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='0'),'next problem');

});
