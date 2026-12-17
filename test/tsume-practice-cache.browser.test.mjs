import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

// Real React/board; deterministic engine replies make extra searches observable.
test('tsume keeps background answer and foreground defense across restart, hint and answer',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async t=>{
  const fixture=JSON.parse(readFileSync(new URL('./fixtures/tsume-positions.json',import.meta.url))).threePly;
  const {dir,origin,form}=await startServer(t,{prepare:dir=>{
    const store=createTsumeStore(join(dir,'tsume.sqlite'));
    store.upsertProblem({sfen:fixture.sfen,attacker:'white',matePly:3,sourceType:'public',verifiedStatus:'verified',solution:fixture.pv});store.close();
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await home();
  await evaluate(pv=>{
    const original=window.fetch;window.solveRequests=[];window.defenseRequests=[];
    window.fetch=async(url,init)=>{
      if(!String(url).endsWith('/api/tsume/solve'))return original(url,init);
      const input=JSON.parse(init.body);window.solveRequests.push(input.purpose);
      const result={generation:input.generation,requestId:input.requestId,problemId:input.problemId,currentSfen:input.sfen,playedPly:input.playedPly,
        status:'mate',pv:input.playedPly?pv.slice(input.playedPly):pv,distance:3-input.playedPly,nodes:100,
        complete:input.purpose==='defense',exact:true,distanceExact:true,allRepliesComplete:true,selection:input.purpose==='defense'?'longest-resistance':'shortest-mate'};
      // First preparation times out. The actual defense must then be retained.
      if(input.purpose==='background-defense')Object.assign(result,{status:'unknown',pv:[],complete:false,failure:{code:'TIMEOUT',userMessage:'fixture timeout',retryable:true}});
      if(input.purpose==='defense'){
        window.defenseRequests.push({force:input.force,training:input.training});
        if(window.defenseRequests.length<=2)Object.assign(result,{status:'unknown',pv:[],complete:false,failure:{code:'TIMEOUT',userMessage:'fixture timeout',retryable:true}});
      }
      if(input.purpose==='background-answer'){
        init.signal.addEventListener('abort',()=>{window.backgroundAborted=true;});
        const encoder=new TextEncoder();
        return new Response(new ReadableStream({start(controller){
          controller.enqueue(encoder.encode(JSON.stringify({type:'update',result})+'\n'));
          setTimeout(()=>{controller.enqueue(encoder.encode(JSON.stringify({type:'result',result})+'\n'));controller.close();window.backgroundFinished=true;},500);
        }}),{headers:{'Content-Type':'application/x-ndjson'}});
      }
      return new Response(JSON.stringify(result),{headers:{'Content-Type':'application/json'}});
    };
  },fixture.pv);
  await click('詰将棋','.mobile-home-menu button');
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-mobile-mate-options button:not(:disabled)')),'conditions');
  await click('選択解除','.tsume-choice-tools button');await click('3','.tsume-mobile-mate-options button');await click('この条件でランダム出題','.tsume-mobile-start button');
  await until(()=>evaluate(()=>window.solveRequests.includes('background-defense')),'prepared background');
  const play=async({retry=false}={})=>{
    await until(()=>evaluate(()=>!!document.querySelector('.tsume-actions [data-analysis-ready="true"]:not(:disabled)')),'ready');
    assert(await evaluate(()=>{const square=document.querySelector('.tsume-problem [data-square="45"]');square?.click();return !!square;}));
    await until(()=>evaluate(()=>{const square=document.querySelector('.tsume-problem [data-square="36"].legal');if(!square)return false;square.click();return true;}),'play best move');
    if(retry){
      await until(()=>evaluate(()=>!!document.querySelector('.tsume-retry-analysis')),'defense can be retried');
      assert.equal(await evaluate(()=>document.querySelector('.tsume-problem')?.dataset.moveCount),'1');
      assert.deepEqual(await evaluate(()=>window.defenseRequests),[{force:false,training:false},{force:true,training:false}]);
      await click('応手を再解析','.tsume-retry-analysis');
    }
    await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.dataset.moveCount==='2'),'defense');
  };
  await play({retry:true});
  await until(()=>evaluate(()=>window.backgroundFinished),'background finishes after moving');
  assert.equal(await evaluate(()=>Boolean(window.backgroundAborted)),false,'moving must not cancel question background analysis');
  assert.equal(await evaluate(()=>window.solveRequests.filter(p=>p==='defense').length),3);
  await click('最初から','.tsume-actions button');
  await click('ヒント','.tsume-actions button');await until(()=>evaluate(()=>!!document.querySelector('.tsume-hint')),'cached hint');
  assert.equal(await evaluate(()=>window.solveRequests.filter(p=>p==='hint').length),0);
  await play();
  assert.equal(await evaluate(()=>window.solveRequests.filter(p=>p==='defense').length),3,'replaying the same move uses retained defense');
  await click('ヒント','.tsume-actions button');
  await until(()=>evaluate(()=>!document.querySelector('.tsume-mobile-puzzle').getAttribute('aria-busy')||![...document.querySelectorAll('.tsume-actions button')].find(button=>button.textContent==='ヒント').disabled),'continuation hint');
  assert.equal(await evaluate(()=>window.solveRequests.filter(p=>p==='hint').length),0,'continuation hint reuses the cached line');
  await click('一手戻','.tsume-actions button');await play();
  assert.equal(await evaluate(()=>window.solveRequests.filter(p=>p==='defense').length),3,'undo also retains defense');
  await click('最初から','.tsume-actions button');await click('解答','.tsume-actions button');
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-assist li')),'cached answer');
  assert(await evaluate(()=>[...document.querySelectorAll('.tsume-actions button')].find(button=>button.textContent==='ヒント').disabled),'answer review cannot queue a hint that will never become ready');
  await click('最初から','.tsume-actions button');await play();
  assert.deepEqual(await evaluate(()=>window.solveRequests),['background-answer','background-defense','defense','defense','defense'],'restart, hint and answer never restart completed searches');
});

for (const width of [1280, 390]) test(`tsume joins an in-flight defense later in the line (${width}px)`, {
  skip: process.env.TEST_BROWSER !== '1', timeout: 90_000,
}, async (t) => {
  const sfen = '8R/7R1/5k1B1/9/5B1G1/9/9/9/K8 b 3g4s4n4l18p 1';
  const pv = ['2c3b+', '4c5b', '3b4b', '5b6b', '4b6d', 'G*3b', '4e6c+'];
  const {dir, origin, form} = await startServer(t, {prepare: dir => {
    const store = createTsumeStore(join(dir, 'tsume.sqlite'));
    store.upsertProblem({sfen, attacker: 'black', matePly: 7, sourceType: 'public', verifiedStatus: 'verified', solution: []});
    store.close();
  }});
  const owner = await form('/login', {id: 'owner', password: 'Owner-secret'});
  const {send, evaluate, click, home} = await startBrowser(t, {dir, origin});
  const [name, value] = owner.cookie.split('=');
  await send('Network.setCookie', {name, value, url: origin});
  await send('Emulation.setDeviceMetricsOverride', {width, height: 844, deviceScaleFactor: 1, mobile: width < 900});
  await home();
  await evaluate(pv => {
    const original = window.fetch;
    window.solveInputs = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith('/api/tsume/solve')) return original(url, init);
      const input = JSON.parse(init.body);
      window.solveInputs.push(input);
      const defense = input.purpose.endsWith('defense');
      const result = {
        generation: input.generation, requestId: input.requestId, problemId: input.problemId,
        currentSfen: input.sfen, playedPly: input.playedPly, status: 'mate',
        pv: pv.slice(input.playedPly), distance: pv.length - input.playedPly, complete: defense,
        exact: defense, distanceExact: defense, allRepliesComplete: defense,
        selection: defense ? 'longest-resistance' : 'shortest-mate',
      };
      if (input.purpose === 'background-answer') {
        return new Response(JSON.stringify({type: 'result', result}) + '\n', {headers: {'Content-Type': 'application/x-ndjson'}});
      }
      if (input.purpose === 'background-defense' && input.playedPly === 5) {
        await new Promise(resolve => { window.finishDefense = resolve; });
      }
      return new Response(JSON.stringify(result), {headers: {'Content-Type': 'application/json'}});
    };
  }, pv);
  await click('詰将棋', '.mobile-home-menu button');
  await until(() => evaluate(() => !!document.querySelector('.tsume-mobile-mate-options button:not(:disabled)')), 'conditions');
  await click('選択解除', '.tsume-choice-tools button');
  await click('7', '.tsume-mobile-mate-options button');
  await click('この条件でランダム出題', '.tsume-mobile-start button');

  const expectPly = ply => until(() => evaluate(ply => document.querySelector('.tsume-problem')?.dataset.moveCount === String(ply), ply), `ply ${ply}`);
  const expectHint = square => until(() => evaluate(square => document.querySelector('.tsume-hint')?.textContent.includes(square), square), `hint at ${square}`);
  const play = async (from, to) => {
    await until(() => evaluate(from => {
      const square = document.querySelector(`.tsume-problem [data-square="${from}"]`);
      if (!square || square.disabled) return false;
      square.click();
      return true;
    }, from), `select ${from}`);
    await until(() => evaluate(to => {
      const square = document.querySelector(`.tsume-problem [data-square="${to}"].legal`);
      if (!square) return false;
      square.click();
      return true;
    }, to), `play to ${to}`);
  };
  await until(() => evaluate(() => window.solveInputs.some(input => input.purpose === 'background-defense' && input.playedPly === 1)), 'first reply is prepared');
  await click('ヒント', '.tsume-actions button');
  await expectHint('３二');
  await play('23', '32');
  await click('成り', '.promotion-dialog button.promote');
  await expectPly(2);
  assert.equal(await evaluate(() => document.querySelector('.tsume-hint') === null), true, 'the previous position hint disappears');
  await click('ヒント', '.tsume-actions button');
  await expectHint('４二');
  await play('32', '42');
  await expectPly(4);

  await until(() => evaluate(() => typeof window.finishDefense === 'function'), 'the third reply is being prepared before the move');
  await click('ヒント', '.tsume-actions button');
  await expectHint('６四');
  await play('42', '64');
  await expectPly(5);
  assert.equal(await evaluate(() => document.querySelector('.tsume-hint') === null), true);
  await evaluate(() => window.finishDefense());
  await expectPly(6);
  assert.deepEqual(await evaluate(() => window.solveInputs.map(({purpose, playedPly}) => [purpose, playedPly])), [
    ['background-answer', 0], ['background-defense', 1], ['background-defense', 5],
  ]);
});

// Regression from problem #41cf14: 3b3a? 2b1c leaves no mate within the remaining 11 plies.
for(const width of [1280,390])test(`bad-move hint, restart/undo, timeout and stale responses (${width}px)`,{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async t=>{
  const {solveTsumeDefense}=await import('../lib/tsume-solver.mjs');
  const sfen='5S3/5SSk1/7N1/4B2bl/5S3/9/9/9/K8 b GL2r3g3n2l18p 1';
  const refutation=solveTsumeDefense('5SS2/5S1k1/7N1/4B2bl/5S3/9/9/9/K8 w GL2r3g3n2l18p 1',{
    attacker:'black',maxPly:12,escapeWithinPly:12,timeoutMs:5000,nodeLimit:400000});
  assert.equal(refutation.status,'nomate');assert.equal(refutation.exactWithinLimit,true);assert.equal(refutation.pv[0],'2b1c');
  const {dir,origin,form}=await startServer(t,{prepare:dir=>{
    const store=createTsumeStore(join(dir,'tsume.sqlite'));
    store.upsertProblem({sfen,attacker:'black',matePly:13,sourceType:'public',verifiedStatus:'verified',solution:[]});store.close();
  }});
  const solution=['4b3a','2b1c','G*1b','1c1b','2c1a+','1b1a','L*1b','1a1b','3b2c+','1b2c','5d3b+','2c1b','3b2b'];
  const {validateMatePv}=await import('../lib/tsume-solver.mjs');assert.equal(validateMatePv(sfen,solution,{attacker:'black',maxPly:13}).valid,true);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<900});await home();
  await evaluate(({refutation,solution})=>{
    const original=window.fetch;window.hintInputs=[];
    window.fetch=async(url,init)=>{
      if(!String(url).endsWith('/api/tsume/solve'))return original(url,init);
      const input=JSON.parse(init.body);
      let result={status:'unknown',pv:[],complete:false,failure:{code:'TIMEOUT',userMessage:'fixture hint timeout',retryable:true}};
      if(input.purpose==='defense')result=refutation;
      if(input.purpose==='hint'){
        window.hintInputs.push(input);
        await new Promise(resolve=>{window.finishHint=resolve;});
        if(window.hintReturnsMate)result={status:'mate',pv:solution,distance:13,complete:true,exact:true,distanceExact:true,allRepliesComplete:true,selection:'shortest-mate'};
      }
      return new Response(JSON.stringify({...result,generation:input.generation,requestId:input.requestId,problemId:input.problemId,currentSfen:input.sfen,playedPly:input.playedPly}),{headers:{'Content-Type':'application/json'}});
    };
  },{refutation,solution});
  await click('詰将棋','.mobile-home-menu button');
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-mobile-mate-options button:not(:disabled)')),'conditions');
  await click('選択解除','.tsume-choice-tools button');await click('13','.tsume-mobile-mate-options button');await click('この条件でランダム出題','.tsume-mobile-start button');
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-actions [data-analysis-ready="true"]:not(:disabled)')),'ready');
  await evaluate(()=>document.querySelector('.tsume-problem [data-square="32"]').click());
  await until(()=>evaluate(()=>{const target=document.querySelector('.tsume-problem [data-square="31"].legal');if(!target)return false;target.click();return true;}),'bad move');
  await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.dataset.moveCount==='2'),'escape');
  await click('ヒント','.tsume-actions button');
  await until(()=>evaluate(()=>document.querySelector('.tsume-progress-message')?.textContent.includes('11手以内に詰みません')),'immediate refutation hint');
  assert.equal(await evaluate(()=>window.hintInputs.length),0,'known failed line needs no new search');
  assert(await evaluate(()=>![...document.querySelectorAll('.tsume-actions button')].find(button=>button.textContent==='ヒント').disabled));
  await click('最初から','.tsume-actions button');
  for(let attempt=1;attempt<=2;attempt++){
    await click('ヒント','.tsume-actions button');
    await until(()=>evaluate(attempt=>window.hintInputs.length===attempt,attempt),'hint request');
    assert(await evaluate(()=>!document.querySelector('.tsume-progress-message').textContent.includes('TIMEOUT')),'previous failure is cleared while retry runs');
    assert(await evaluate(()=>window.hintInputs.every(input=>input.maxPly===13&&input.verify===false&&input.iterative===true&&input.engineOnly===false)),'search stays within target and does not reverify the stored problem');
    await evaluate(()=>window.finishHint());
    await until(()=>evaluate(()=>![...document.querySelectorAll('.tsume-actions button')].find(button=>button.textContent==='ヒント').disabled),'timeout releases board');
    assert(await evaluate(()=>document.querySelector('.tsume-progress-message').textContent.includes('TIMEOUT')));
    assert(await evaluate(()=>[...document.querySelectorAll('.tsume-actions button')].filter(button=>['ヒント','解答'].includes(button.textContent)).every(button=>!button.disabled)));
  }
  await evaluate(()=>{window.hintReturnsMate=true;});
  await click('ヒント','.tsume-actions button');
  await until(()=>evaluate(()=>window.hintInputs.length===3),'pending hint before restart');
  await click('最初から','.tsume-actions button');await evaluate(()=>window.finishHint());
  await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert(await evaluate(()=>!document.querySelector('.tsume-hint')),'a late hint cannot change a restarted board');
  await click('ヒント','.tsume-actions button');
  await until(()=>evaluate(()=>window.hintInputs.length===4),'fresh hint after restart');await evaluate(()=>window.finishHint());
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-hint')),'initial-position hint after earlier mistake');
  assert(await evaluate(()=>!document.querySelector('.tsume-problem').textContent.includes('すでに不正解')),'past scoring errors do not accuse the initial position');
  await evaluate(()=>document.querySelector('.tsume-problem [data-square="32"]').click());
  await until(()=>evaluate(()=>{const target=document.querySelector('.tsume-problem [data-square="31"].legal');if(!target)return false;target.click();return true;}),'repeat wrong move');
  await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.dataset.moveCount==='2'),'repeat escape');
  await click('一手戻','.tsume-actions button');await click('ヒント','.tsume-actions button');
  await until(()=>evaluate(()=>!!document.querySelector('.tsume-hint')),'hint after undo to initial position');
  assert(await evaluate(()=>!document.querySelector('.tsume-problem').textContent.includes('すでに不正解')));
  assert.equal(await evaluate(()=>window.hintInputs.length),4,'undo also reuses the verified hint');

});
