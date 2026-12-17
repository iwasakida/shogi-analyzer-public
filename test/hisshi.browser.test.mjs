import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';
const {problems}=JSON.parse(fs.readFileSync(new URL('../data/hisshi.json',import.meta.url)));
test('hisshi practice: both supplied problems, drops, intro replay, AI defense, history and narrow screens',{skip:process.env.TEST_BROWSER!=='1',timeout:120000},async t=>{
 const {dir,origin,form}=await startServer(t);
 const owner=await form('/login',{id:'owner',password:'Owner-secret'});
 const {send,evaluate,click,home,capture}=await startBrowser(t,{dir,origin});
 const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 for(const width of [1280,375]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});await home();
  await evaluate(()=>{Math.random=()=>0;});
  await click('次の一手','.mobile-home-menu button');await click('必死問題','[aria-label="次の一手の問題形式"] button');await click('この条件で出題');
  for(let example=0;example<2;example++){
   const id=await until(()=>evaluate(()=>document.querySelector('.hisshi-practice')?.dataset.problemId),'problem id');
   const p=problems.find(p=>p.id===id),usi=p.proof.correct[0];
   assert.equal(p.id,problems[example].id);
   const square=x=>x[0]+('abcdefghi'.indexOf(x[1])+1);
   const play=async(usi)=>{
   if(usi[1]==='*')await evaluate(label=>document.querySelector(`.hisshi-practice .hand-pieces button:not(:disabled)[aria-label*="持ち駒 ${label}"]`).click(),usi[0]==='G'?'金':'銀');
   else await evaluate(key=>document.querySelector(`.hisshi-practice [data-square="${key}"]`).click(),square(usi.slice(0,2)));
   await until(()=>evaluate(key=>{const target=document.querySelector(`.hisshi-practice [data-square="${key}"].legal`);if(!target)return false;target.click();return true;},square(usi.slice(2,4))),'legal destination');
   };
   assert(await evaluate(()=>![...document.querySelectorAll('.hisshi-practice button')].some(button=>button.textContent==='ヒント')));
   await play(usi);
   if(p.kind==='hisshi-introduction'){
    await until(()=>evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen.split(' ')[1]==='b'),'defender replies');
    assert(await evaluate(()=>!document.querySelector('.hisshi-practice .tsume-correct-result')&&!document.querySelector('.hisshi-practice .tsume-correct-dialog')),'gold drop alone is not a correct answer');
    assert(await evaluate(()=>document.querySelector('.hisshi-practice .tsume-progress-message').textContent.includes('あなたの手番')));
    await play('S*3b');
   }
   await until(()=>evaluate(()=>document.querySelector('.hisshi-practice').textContent.includes('正解です')),'correct');
   assert(await evaluate(()=>!!document.querySelector('.hisshi-practice .tsume-correct-dialog')));
   await capture('hisshi-result-dialog-'+width+'-'+example);
   await click('閉じる','.hisshi-practice button');
   const shownSfen=await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen);
   const board=await evaluate(()=>[...document.querySelectorAll('.hisshi-practice .board-grid [data-square]')].map(square=>[square.dataset.square,square.querySelector('.piece')?.textContent||'']).sort());
   assert.equal(await evaluate(()=>getComputedStyle(document.querySelector('.hisshi-answer-screen')).paddingTop),'8px');
   await click('自由検討','.hisshi-practice .tsume-actions button');
   await until(()=>evaluate(()=>document.querySelector('.app-mode-title')?.textContent.includes('自由検討')&&!!document.querySelector('.normal-workspace')),'free analysis');
   assert.deepEqual(await evaluate(()=>[...document.querySelectorAll('.normal-workspace .board-grid [data-square]')].map(square=>[square.dataset.square,square.querySelector('.piece')?.textContent||'']).sort()),board,'analysis opens the displayed position');
   await click('次の一手へ戻る','.app-menu-button');
   await until(()=>evaluate(()=>!!document.querySelector('.hisshi-answer-screen')&&document.querySelector('.hisshi-answer-screen').style.display!=='none'),'return to puzzle');
   assert.equal(await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen),shownSfen,'return preserves puzzle progress');

   assert(await evaluate(()=>!document.querySelector('.hisshi-practice').textContent.includes('なぜ受からないのか')));
   assert(await evaluate(()=>!!document.querySelector('.hisshi-practice .tsume-actions')));
   assert(await evaluate(()=>!document.querySelector('.hisshi-practice').textContent.includes('2通りの詰み')&&!document.querySelector('.hisshi-practice').textContent.includes('▲2二金打が正解')),'handwritten explanations are absent');
   if(p.kind==='hisshi-introduction'){
    await click('一手戻す','.hisshi-practice button');
    assert(await evaluate(()=>!document.querySelector('.hisshi-practice .tsume-correct-result')),'undo clears the success marker');
    await play('S*3b');
    await until(()=>evaluate(()=>document.querySelector('.hisshi-practice').textContent.includes('正解としては記録しません')),'assisted continuation completes');
    await click('閉じる','.hisshi-practice button');
   }
   await capture('hisshi-'+width+'-'+example);
   assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
   await click('最初から','.hisshi-practice button');await click('解答','.hisshi-practice button');
   if(p.kind==='hisshi-introduction'){
    assert(await evaluate(()=>document.querySelector('.hisshi-practice').textContent.includes('必死への導入（3手）')));
    assert(await evaluate(()=>document.querySelector('[aria-label="解答手順の確認"]').textContent.includes('3/3')));
    const end=await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen);
    await click('前の局面','.hisshi-practice button');
    assert.notEqual(await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen),end);
    await click('次の局面','.hisshi-practice button');
    assert.equal(await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen),end);
    await click('一手戻す','.hisshi-practice button');await click('一手戻す','.hisshi-practice button');
    assert.equal(await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen),p.sfen,'undoing a move and its reply returns to the initial position');
    await evaluate(()=>{
     const original=window.fetch;window.defenseRequests=[];
     window.fetch=async(url,init)=>{
      if(!String(url).endsWith('/api/tsume/solve'))return original(url,init);
      const input=JSON.parse(init.body);if(input.purpose!=='hisshi-defense')return original(url,init);
      window.defenseRequests.push(input);
      if(window.deferDefense)await new Promise(resolve=>{window.finishDefense=resolve;});
      return new Response(JSON.stringify({generation:input.generation,requestId:input.requestId,problemId:input.problemId,currentSfen:input.sfen,playedPly:input.playedPly,
       status:'practice',pv:[input.playedPly===1?'G*2b':'2b2c'],complete:false,selection:'time-budget-play'}),{headers:{'Content-Type':'application/json'}});
     };
    });
    await play('S*3b');
    await until(()=>evaluate(()=>document.querySelector('.hisshi-practice .tsume-progress-message').textContent.includes('練習を続けられます')),'AI replies to a nonchecking wrong move');
    assert(await evaluate(()=>!document.querySelector('.hisshi-practice .tsume-correct-result')));
    await play('3b2c+');await click('成り','.promotion-dialog button.promote');
    await until(()=>evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen.startsWith('5+B1nl/8k/6pg1')&&document.querySelector('.hisshi-practice').dataset.sfen.split(' ')[1]==='b'),'forced defense also advances practice');
    assert.equal(await evaluate(()=>window.defenseRequests.length),1,'a unique legal reply requires no additional engine search');
    assert(await evaluate(()=>!document.querySelector('.hisshi-practice .tsume-correct-dialog')));
    await click('最初から','.hisshi-practice button');await evaluate(()=>{window.deferDefense=true;});
    await play('S*3b');await until(()=>evaluate(()=>!!window.finishDefense),'pending AI request');
    await click('最初から','.hisshi-practice button');await evaluate(()=>window.finishDefense());
    await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.equal(await evaluate(()=>document.querySelector('.hisshi-practice').dataset.sfen),p.sfen,'late AI replies cannot overwrite restart');

   }
   if(example===0)await click('次の問題','.hisshi-practice button');
  }
  await click('出題設定に戻る','.app-mode-header .app-menu-button');
  assert(await evaluate(()=>!document.querySelector('.hisshi-practice').textContent.includes('ヒント・解答使用')));
  await click('回答履歴','.hisshi-practice .practice-history-toggle');
  assert(await evaluate(()=>document.querySelector('#hisshi-answer-history').textContent.includes('不正解')));
  assert.equal(await evaluate(()=>document.querySelectorAll('#hisshi-answer-history .next-answer-history-preview').length),2);
  await capture('hisshi-filled-history-'+width);
  await click('回答履歴','.hisshi-practice .practice-history-toggle');
  assert(await evaluate(()=>!document.querySelector('#hisshi-answer-history')));
  await click('棋譜からの問題','[aria-label="次の一手の問題形式"] button');
  assert(await evaluate(()=>!!document.querySelector('.next-filters')));
 }
});
