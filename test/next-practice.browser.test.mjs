import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {NEXT_STATUS_FILTER_KEYS} from '../lib/practice-settings.mjs';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {blackKingEscape} from './fixtures/koushu-lesson.mjs';

test('next practice remembers challenge status for each problem format', {skip: process.env.TEST_BROWSER !== '1', timeout: 90_000}, async (t) => {
  const {dir, origin, form, data} = await startServer(t);
  const owner = await form('/login', {id: 'owner', password: 'Owner-secret'});
  const {send, evaluate, click, home} = await startBrowser(t, {dir, origin});
  const [name, value] = owner.cookie.split('=');
  await send('Network.setCookie', {name, value, url: origin});

  const kindButtons = '[aria-label="次の一手の問題形式"] button';
  const statusButtons = '.next-status-filter button';
  const selectKind = (label) => click(label, kindButtons);
  const expectFilter = (label) => until(
    () => evaluate((selector, expected) => document.querySelector(selector + '[aria-checked="true"]')?.getAttribute('aria-label') === `挑戦状況：${expected}`, statusButtons, label),
    `selected filter is ${label}`,
  );

  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false});
  await home();
  await click('次の一手', '.mobile-home-menu button');
  await selectKind('必死問題');
  await expectFilter('すべて');
  await click('未挑戦', statusButtons);
  await selectKind('好手問題');
  await expectFilter('すべて');
  await click('不正解', statusButtons);
  await selectKind('必死問題');
  await expectFilter('未挑戦');
  await selectKind('棋譜からの問題');
  await click('正解済み', statusButtons);
  await selectKind('好手問題');
  await expectFilter('不正解');

  const expected = {normal: 'correct', koushu: 'incorrect', hisshi: 'unanswered'};
  await until(async () => {
    const settings = await data(owner, '/api/practice-settings');
    return Object.entries(expected).every(([kind, status]) => settings[NEXT_STATUS_FILTER_KEYS[kind]] === status);
  }, 'the three filters are saved independently');
  await evaluate((keys, id) => keys.forEach(key => localStorage.removeItem(`user:${id}:${key}`)), Object.values(NEXT_STATUS_FILTER_KEYS), owner.id);

  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
  await home();
  await click('次の一手', '.mobile-home-menu button');
  for (const [kind, status] of [['必死問題', '未挑戦'], ['好手問題', '不正解'], ['棋譜からの問題', '正解済み'], ['必死問題', '未挑戦']]) {
    await selectKind(kind);
    await expectFilter(status);
  }
});

test('next practice: bounded judgement, retries, original move and responsive board',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const {dir,origin,form,request,data}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const questionSfen='lr6l/3kg4/p1nspG+Np1/2p2Bpbp/3p5/P1P3P1P/1P2P1sP1/2S1Gp3/LN1KR3L w N2Pgsp 68';
    assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'bounded-next',sourceType:'kifu',sourceId:'fixture',sfen:questionSfen,side:'white',ply:67,playedMove:'G*4i',extractionCondition:'swing'}])).status,201);
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{
      const Original=window.WebSocket;window.answerRequests=[];
      window.WebSocket=class extends Original {
        send(raw){const request=JSON.parse(raw),purpose=request.context?.purpose;
          if(request.type!=='analyze'||!purpose?.startsWith('next-move-'))return super.send(raw);
          const emit=value=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...request.context,sfen:request.sfen,...value})}));
          if(purpose==='next-move-question'){window.questionCandidates=request.multiPv;setTimeout(()=>{
            const candidates=['G*5d','G*4e','P*8f','N*7e','P*8d'].map((move,i)=>({multipv:i+1,score:{type:'cp',value:-[428,393,327,300,280][i]},pv:[move,'P*6d']}));
            if(window.mateBest)candidates[0].score={type:'mate',value:-5};if(window.tiedBest)candidates[1].score=candidates[0].score;if(window.fifthBest)candidates[4].score=candidates[0].score;emit({type:'analysis',score:candidates[0].score,pv:candidates[0].pv,candidates});emit({type:'bestmove',bestmove:window.fifthBest?'P*8d':window.tiedBest?'G*4e':'G*5d'});
          },window.questionDelay||100);}
          else {window.answerRequests.push({durationMs:request.durationMs,multiPv:request.multiPv});const attempt=window.answerRequests.length;
            setTimeout(()=>{const score={type:'cp',value:-207,...((!window.forceExact&&(window.keepBound||attempt===1))?{bound:'upperbound'}:{})};emit({type:'analysis',score,pv:['P*6d'],candidates:[{multipv:1,score,pv:['P*6d']}]});emit({type:'bestmove',bestmove:'P*6d'});window.finishedAnswers=(window.finishedAnswers||0)+1;},window.answerDelay||600);
          }
        }
      };
    }})()`});
    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    for(const [width,height] of [[1440,900],[1280,720],[320,568]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});await home();
      await evaluate(width=>{window.keepBound=true;window.answerRequests=[];window.tiedBest=width===1440;window.fifthBest=width===1280;},width);
      await click('次の一手','.mobile-home-menu button');await click('この条件で出題');
      await until(()=>evaluate(()=>!!document.querySelector('.next-board-column')),'question');
      assert.equal(await evaluate(()=>window.questionCandidates),5,'five candidate moves are prepared at question opening');
      await capture('next-before-'+width);
      assert(await evaluate(()=>!document.querySelector('.next-original-move')),'original move is hidden until answered');
      await evaluate(()=>document.querySelector('.next-board-column .hand-pieces button[aria-label*="持ち駒 金"]').click());
      await until(()=>evaluate(()=>{const target=document.querySelector('.next-board-column [data-square="49"].legal');if(!target)return false;target.click();return true;}),'answer');
      await until(()=>evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='解析中…'),'judgement starts');
      assert(await evaluate(()=>!document.querySelector('.next-answer-details')&&!document.querySelector('.next-candidates')),'old result details are hidden during analysis');
      await until(()=>evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='判定保留'),'bounded result');
      assert.deepEqual(await evaluate(()=>window.answerRequests),[{durationMs:5000,multiPv:1},{durationMs:10000,multiPv:3}],'one automatic retry with a larger budget');
      assert(await evaluate(()=>document.querySelector('.next-result-card .next-judgement-reason')?.textContent.includes('上下限')),'reason is next to verdict');
      assert(await evaluate(()=>document.querySelector('.next-original-move')?.textContent.includes('４九金')),'actual game move is shown');
      assert(await evaluate(()=>{const p=document.querySelector('.next-guidance-panel');return getComputedStyle(p).maxHeight==='none'&&p.scrollHeight<=p.clientHeight+1;}),'no constrained internal scroll');
      assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
      assert(await evaluate(()=>{const r=document.querySelector('.next-board-column .board-grid').getBoundingClientRect();return r.width>200&&Math.abs(r.width-r.height)<1&&[...document.querySelectorAll('.next-board-column .square')].every(e=>{const r=e.getBoundingClientRect();return Math.abs(r.width-r.height)<1;});}),'board squares stay square');
      if(width>=1200)assert(await evaluate(()=>{const b=document.querySelector('.next-board-column .board-grid').getBoundingClientRect(),l=document.querySelector('.next-board-column .hand-top').getBoundingClientRect(),r=document.querySelector('.next-board-column .hand-bottom').getBoundingClientRect();return l.right<b.left&&r.left>b.right&&Math.abs(l.height-r.height)<1;}),'hands flank the board with equal heights');
      await capture('next-bounded-'+width);
      if(width===320){await click('出題設定に戻る','.app-menu-button');continue;}
      await evaluate(()=>{window.keepBound=false;});await click('再判定','.next-result-card button');
      await until(()=>evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='解析中…'),'retry starts');
      assert(await evaluate(()=>!document.querySelector('.next-answer-details')),'old details stay hidden during retry');
      await until(()=>evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='不正解'),'retry reaches a definite verdict');
      await until(async()=>(await data(owner,'/api/next-move-answers')).find(answer=>answer.id==='bounded-next')?.status==='不正解','final verdict is saved');
      assert.equal(await evaluate(()=>document.querySelectorAll('.next-comparison-details .next-comparison-move').length),2,'only answer and best move are compared');
      assert(await evaluate(()=>!document.querySelector('.next-comparison-details .next-candidates')),'other candidate variations are removed');
      assert(await evaluate(()=>document.querySelector('.next-comparison-move:not(.best)').textContent.includes('+207')&&document.querySelector('.next-comparison-move:not(.best) .next-comparison-pv').textContent.includes('６四歩')),'wrong move has its score and continuation');
      assert(await evaluate(expected=>document.querySelector('.next-comparison-move.best .next-comparison-pv').textContent.includes(expected),width===1280?'８四歩':width===1440?'４五金':'５四金'),'best move has the matching continuation');
      assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'comparison fits viewport');
      assert.equal(await evaluate(()=>document.querySelector('.next-comparison-move.best header>span')?.textContent),'評価値: +428','best move score is shown');
      const replay=()=>evaluate(()=>document.querySelector('.next-replay-nav').dataset.sfen);
      const answerBoard=await replay();
      await click('〉','.next-replay-nav button');
      assert.notEqual(await replay(),answerBoard,'forward plays the response');
      assert(await evaluate(()=>document.querySelector('.next-board-column [data-square="64"] .piece')?.textContent==='歩'),'response pawn is shown on the board');
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowLeft',code:'ArrowLeft'});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowLeft',code:'ArrowLeft'});
      await until(async()=>await replay()===answerBoard,'left keyboard arrow returns to answer');
      await click('最善手','.next-comparison-move.best');
      const bestBoard=await replay();assert.notEqual(bestBoard,answerBoard,'best card changes the actual board');
      assert(await evaluate(()=>document.querySelector('.next-comparison-move.best').getAttribute('aria-pressed')==='true'),'selected line is indicated');
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowUp',code:'ArrowUp'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowUp',code:'ArrowUp'});
      await until(async()=>await replay()===answerBoard,'up selects the answer line');
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown'});
      await until(async()=>await replay()===bestBoard,'down selects the best line');
      assert(await evaluate(()=>{const input=document.createElement('input');document.body.append(input);input.focus();const event=new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true});input.dispatchEvent(event);input.remove();return !event.defaultPrevented;}),'editable fields keep their arrow keys');
      assert.equal(await replay(),bestBoard,'typing does not change the line');
      await click('〉','.next-replay-nav button');assert.notEqual(await replay(),bestBoard,'best continuation can advance');
      await click('〈','.next-replay-nav button');assert.equal(await replay(),bestBoard);
      await click('〈','.next-replay-nav button');assert.equal(await replay(),questionSfen,'both lines share the question position');
      assert(await evaluate(()=>document.querySelector('[aria-label="読み筋を1手戻る"]').disabled),'cannot step before the root');
      await click('あなたの手','.next-comparison-move:not(.best)');assert.equal(await replay(),answerBoard,'answer card restores the answered position');
      assert.equal((await data(owner,'/api/next-move-answers')).find(row=>row.id==='bounded-next').answer,'G*4i','playback does not alter the submitted answer');
      await capture('next-after-'+width);
      await click('出題設定に戻る','.app-menu-button');
      await click('回答履歴','.practice-history-toggle');
      await until(()=>evaluate(()=>!!document.querySelector('.next-answer-history-preview .research-start-board')),'history board');
      assert(await evaluate(width=>{const row=document.querySelector('.next-answer-history-entry'),board=row.querySelector('.research-start-board'),content=row.firstElementChild,r=board.getBoundingClientRect(),c=content.getBoundingClientRect();return r.width>=(width<=720?130:200)&&Math.abs(r.width-r.height)<1&&c.right<=r.left&&document.documentElement.scrollWidth<=innerWidth+1;},width),'history board is enlarged without overlap or horizontal overflow');
      assert(await evaluate(()=>document.querySelector('.next-answer-history-entry button')?.getBoundingClientRect().height>=44),'retry action remains usable');
    }
    // A prepared or already-running evaluation is reused after submitting the same move.
    for(const running of [false,true]) {
      await home();await evaluate(running=>{window.forceExact=true;window.answerDelay=running?1400:100;},running);
      await click('次の一手','.mobile-home-menu button');await click('この条件で出題');
      await until(()=>evaluate(()=>window.answerRequests.length===1),'answer evaluation starts before submission');
      if(!running)await until(()=>evaluate(()=>window.finishedAnswers===1),'background answer is ready');
      assert(await evaluate(()=>!document.querySelector('.next-result-card')),'background evaluation does not reveal the answer');
      await evaluate(()=>document.querySelector('.next-board-column .hand-pieces button[aria-label*="持ち駒 金"]').click());
      await until(()=>evaluate(()=>{const e=document.querySelector('.next-board-column [data-square="49"].legal');if(!e)return false;e.click();return true;}),'submit prepared move');
      await until(()=>evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='不正解'),'prepared result is reused');
      assert.equal(await evaluate(()=>window.answerRequests.length),1,'submission does not start a duplicate evaluation');
      assert(await evaluate(()=>document.querySelector('.next-comparison-pv').textContent.includes('６四歩')),'prepared result retains its continuation');
      await click('出題設定に戻る','.app-menu-button');
    }
    for(const scenario of [{width:1440,move:'54',status:'正解',mate:false},{width:390,move:'45',status:'正解・別解',mate:false},{width:390,move:'54',status:'正解',mate:true}]) {
      await send('Emulation.setDeviceMetricsOverride',{width:scenario.width,height:900,deviceScaleFactor:1,mobile:scenario.width<721});
      await home();await evaluate(mate=>{window.forceExact=true;window.answerDelay=100;window.mateBest=mate;},scenario.mate);
      await click('次の一手','.mobile-home-menu button');await click('この条件で出題');
      await until(()=>evaluate(()=>window.finishedAnswers===1),'question and original move are prepared');
      const requestsBefore=await evaluate(()=>window.answerRequests.length);
      await evaluate(()=>document.querySelector('.next-board-column .hand-pieces button[aria-label*="持ち駒 金"]').click());
      await until(()=>evaluate(key=>{const e=document.querySelector('.next-board-column [data-square="'+key+'"].legal');if(!e)return false;e.click();return true;},scenario.move),'submit cached candidate');
      await until(()=>evaluate(status=>document.querySelector('.next-result-card strong')?.textContent===status,scenario.status),'cached candidate is judged');
      assert.equal(await evaluate(()=>window.answerRequests.length),requestsBefore,'cached candidate does not start answer analysis');
      assert.equal(await evaluate(()=>document.querySelectorAll('.next-comparison-details .next-comparison-move').length),2,'correct result uses the same two cards');
      assert(await evaluate(()=>!document.querySelector('.next-candidates')),'correct result has no old candidate list');
      assert(await evaluate(()=>document.querySelector('.next-comparison-move.best header>span').textContent.includes(window.mateBest?'5手で詰み':'+428')),'correct best score is shown');
      assert(await evaluate(()=>[...document.querySelectorAll('.next-comparison-pv')].every(e=>!e.textContent.includes('取得できません'))),'both lines are available');
      if(scenario.status==='正解・別解') {
        await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown'});
        await until(()=>evaluate(()=>document.querySelector('.next-comparison-move.best').getAttribute('aria-pressed')==='true'),'down selects best for an alternative solution');
        await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowUp',code:'ArrowUp'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowUp',code:'ArrowUp'});
        await until(()=>evaluate(()=>document.querySelector('.next-comparison-move:not(.best)').getAttribute('aria-pressed')==='true'),'up selects answer for an alternative solution');
      }
      await click('〉','.next-replay-nav button');
      await until(()=>evaluate(()=>document.querySelector('.next-replay-nav span').textContent.includes('2 / 2')),'correct answer continuation advances');
      await click('最善手','.next-comparison-move.best');
      assert(await evaluate(()=>document.querySelector('.next-replay-nav span').textContent.includes('1 / 2')),'best card selects the first move');
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight'});
      await until(()=>evaluate(()=>document.querySelector('.next-replay-nav span').textContent.includes('2 / 2')),'correct best line supports arrow keys');
      assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'correct cards fit the viewport');
      await capture('next-correct-'+scenario.width+'-'+scenario.status+'-'+scenario.mate);
    }
    await home();await evaluate(()=>{window.forceExact=true;window.questionDelay=1200;});
    await click('次の一手','.mobile-home-menu button');await click('この条件で出題');
    await until(()=>evaluate(()=>!!document.querySelector('.next-board-column')),'cancellation question');
    await click('出題設定に戻る','.app-menu-button');
    await evaluate(()=>new Promise(resolve=>setTimeout(resolve,1500)));
    assert.equal(await evaluate(()=>window.answerRequests.length),0,'leaving a question cancels queued background work');

});

test('next practice updates resume only when a question is opened', {skip:process.env.TEST_BROWSER!=='1',timeout:60_000}, async t=>{
  const {dir,origin,form,request}=await startServer(t);
  await writeFile(join(dir,'koushu-problems.json'),JSON.stringify({problems:[blackKingEscape]}));
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const sfen='lr6l/3kg4/p1nspG+Np1/2p2Bpbp/3p5/P1P3P1P/1P2P1sP1/2S1Gp3/LN1KR3L w N2Pgsp 68';
  assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'resume-fixture',sourceType:'kifu',sourceId:'fixture',sfen,side:'white',ply:67,playedMove:'G*4i',extractionCondition:'swing',bestMove:'G*5d'}])).status,201);
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width:344,height:812,deviceScaleFactor:1,mobile:true});
  await home();
  const key=`user:${owner.id}:shogi-last-place`;
  const old={mode:'research',at:1600000000000};
  await evaluate((key,old)=>localStorage.setItem(key,JSON.stringify(old)),key,old);
  await home();
  const read=()=>evaluate(key=>JSON.parse(localStorage.getItem(key)),key);
  await click('次の一手','.mobile-home-menu button');
  for(const label of ['好手問題','必死問題','棋譜からの問題']){
    await click(label,'[aria-label="次の一手の問題形式"] button');
    assert.deepEqual(await read(),old,'settings alone do not change the resume entry');
  }
  await home();
  assert.deepEqual(await read(),old,'returning without a question keeps the previous entry');
  await click('次の一手','.mobile-home-menu button');
  await click('この条件で出題');
  await until(()=>evaluate(()=>!!document.querySelector('.kifu-practice .board-grid')),'a question appears');
  const saved=await until(async()=>{const place=await read();return place?.mode==='next'&&place.at>old.at&&place;},'resume updates when the question appears');
  await click('自由検討','.kifu-practice .tsume-actions button');
  await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'opens the question for analysis');
  await click('次の一手へ戻る','.app-mode-header button');
  await until(()=>evaluate(()=>!!document.querySelector('.kifu-practice')),'returns to the same question');
  assert.deepEqual(await read(),saved,'returning from analysis does not change the question time');
  await click('出題設定に戻る','.app-mode-header button');
  await home();
  assert.deepEqual(await read(),saved,'returning through settings does not change the question time');
  for(const [label,board] of [['好手問題','.koushu-practice'],['必死問題','.hisshi-practice']]){
    await evaluate((key,old)=>localStorage.setItem(key,JSON.stringify(old)),key,old);
    await click('次の一手','.mobile-home-menu button');
    await click(label,'[aria-label="次の一手の問題形式"] button');
    assert.deepEqual(await read(),old,label+' settings preserve the previous entry');
    await click('この条件で出題');
    await until(()=>evaluate(board=>!!document.querySelector(board+' .board-grid'),board),label+' appears');
    await until(async()=>{const place=await read();return place?.mode==='next'&&place.at>old.at;},label+' updates the resume entry');
    await home();
  }
});
