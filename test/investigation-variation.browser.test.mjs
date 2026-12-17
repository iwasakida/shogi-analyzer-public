import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import test from 'node:test';
import {InitialPositionSFEN, Position, Square} from 'tsshogi';
import {importGsdb} from '../lib/import-pro-kifu.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';
import {blackKingEscape} from './fixtures/koushu-lesson.mjs';
import {startBrowser, until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

const questionSfen = 'lr6l/3kg4/p1nspG+Np1/2p2Bpbp/3p5/P1P3P1P/1P2P1sP1/2S1Gp3/LN1KR3L w N2Pgsp 68';
const tsumeSfen = '7G1/5Sr2/6pk1/4S1s2/5R3/9/9/9/K8 b 3G2bs4n4l17p 1';
const tsumeSolution = 'G*2b 3b2b 2a2b 2c2b 4b3a 2b3a 4e4b+ 3a4b R*5b 4b5b G*5c 5b4a G*4b'.split(' ');

test('free analysis lists and saves the active line across handoffs', {skip:process.env.TEST_BROWSER!=='1',timeout:120_000}, async t => {
  const {dir,origin,form,request,data} = await startServer(t,{engine:true,prepare:async directory => {
    const evalDir=join(directory,'eval');
    await mkdir(evalDir);
    await Promise.all(['nn.bin','progress.bin'].map(file=>writeFile(join(evalDir,file),'fixture')));
    const profile={path:process.execPath,args:[resolve('test/fixtures/concurrent-engine.mjs'),join(directory,'engine-trace.jsonl')],options:{MultiPV:3,EvalDir:evalDir}};
    await writeFile(join(directory,'engine-profiles.json'),JSON.stringify({tsuyou11micro:profile}));
    await writeFile(join(directory,'engine-selection.json'),JSON.stringify({id:'tsuyou11micro'}));
    const store=createTsumeStore(join(directory,'tsume.sqlite'));
    store.upsertProblem({sfen:tsumeSfen,solution:tsumeSolution,matePly:13,sourceType:'composed',conditions:{composed:true},verifiedStatus:'verified'});
    store.close();
    const games=importGsdb('[Name "Fixture"]\n[Sente "Habu Yoshiharu"]\n[Gote "Fujii Takeshi"]\n[Proam "Professional"]\n[Event "14. Ryu-O Sen"]\nP7g-7f P3c-3d').games;
    await writeFile(join(directory,'pro-kifu.json'),JSON.stringify(games));
    await writeFile(join(directory,'koushu-problems.json'),JSON.stringify({problems:[blackKingEscape]}));
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'handoff',sourceType:'kifu',sourceId:'fixture',sfen:questionSfen,side:'white',ply:67,playedMove:'G*4i',extractionCondition:'swing',bestMove:'G*5d',bestScore:428}])).status,201);
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{
    const Socket=window.WebSocket;
    window.WebSocket=class extends Socket{send(raw){
      const request=JSON.parse(raw);
      if(request.type!=='analyze')return super.send(raw);
      const purpose=request.context?.purpose;
      const emit=value=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...request.context,sfen:request.sfen,...value})}));
      if(purpose!=='next-move-question')return super.send(raw);
      const candidate={multipv:1,score:{type:'cp',value:-428},pv:['G*5d','P*6d']};
      setTimeout(()=>{emit({type:'analysis',...candidate,candidates:[candidate]});emit({type:'bestmove',bestmove:'G*5d'});},50);
    }};
  }})()`});
  const normal='.normal-workspace';
  const getSfen=()=>evaluate(root=>document.querySelector(root+' .analysis-panel')?.dataset.analysisSfen,normal);
  const board=()=>evaluate(root=>document.querySelector(root+' .board-wrap')?.classList.contains('flipped'),normal);
  const rows=(list)=>evaluate(list=>[...document.querySelectorAll(list+' button')].map(row=>({move:row.querySelector('strong').textContent,current:row.getAttribute('aria-current')==='step'})),list);
  const play=async(sfen)=>{
    const position=Position.newBySFEN(sfen);
    for(let file=1;file<=9;file++)for(let rank=1;rank<=9;rank++){
      const source=new Square(file,rank);
      if(position.board.at(source)?.color!==position.color)continue;
      const sourceKey=`${file}${rank}`;
      const target=await evaluate((root,source)=>{
        document.querySelector(root+` .square[data-square="${source}"]`).click();
        return new Promise(resolve=>requestAnimationFrame(()=>resolve(document.querySelector(root+' .square.legal')?.dataset.square)));
      },normal,sourceKey);
      if(!target)continue;
      await evaluate((root,target)=>document.querySelector(root+` .square[data-square="${target}"].legal`).click(),normal,target);
      if(await evaluate(()=>Boolean(document.querySelector('.promotion-dialog'))))await click('不成','.promotion-dialog button');
      await until(async()=>(await getSfen())!==sfen,'the played move changed the board');
      return;
    }
    assert.fail('no board move to test');
  };
  const checkLine=async({mobile=false,save=false,expectedSfen,expectedFlipped}={})=>{
    const initial=await until(getSfen,'analysis has the handoff position');
    if(expectedSfen)assert.equal(initial,expectedSfen);
    if(expectedFlipped!==undefined)assert.equal(await board(),expectedFlipped);
    await until(()=>evaluate((root,mobile)=>{
      const candidate=document.querySelector(root+(mobile?' .mobile-analysis-line':' .candidate-row p'));
      return candidate?.getBoundingClientRect().height&&/^[▲△]/.test(candidate.textContent);
    },normal,mobile),'candidates appear without pressing 検討開始');
    const list=mobile?'.normal-kifu-sheet .kifu-move-list':normal+' .kifu-panel .kifu-move-list';
    const openList=async()=>{
      await click('その他','.app-more-button');
      await click('棋譜','.mobile-sheet-grid button:first-child');
    };
    const readRows=async()=>{
      if(mobile)await openList();
      const found=await rows(list);
      if(mobile)await click('×','.normal-kifu-sheet .mobile-sheet-heading button');
      return found;
    };
    const selectRow=async index=>{
      if(mobile)await openList();
      await evaluate((list,index)=>[...document.querySelectorAll(list+' button')].at(index).click(),list,index);
      if(mobile)await until(()=>evaluate(()=>!document.querySelector('.normal-kifu-sheet')),'choosing a move closes the sheet');
    };
    const orig=await readRows();
    const originalIndex=orig.findIndex(row=>row.current);
    assert(originalIndex>=0);
    const geometry=()=>evaluate(root=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const r=document.querySelector(root+' .board-grid').getBoundingClientRect();
      resolve([r.x+scrollX,r.y+scrollY,r.width]);
    }))),normal);
    const before=await geometry();
    await play(initial);
    const branched=await readRows();
    assert.equal(branched.length,originalIndex+2,'the newly played move appears in the list');
    assert(branched.at(-1).current,'the new move is highlighted');
    assert.match(branched.at(-1).move,/^[▲△]/);
    const varied=await getSfen();
    assert.equal(Number(varied.split(' ')[3]),Number(initial.split(' ')[3])+1);
    assert.deepEqual(await geometry(),before,'the board stays in place when a variation appears');
    await selectRow(originalIndex);
    await until(async()=>(await getSfen())===initial,'selecting the previous row restores its board');
    assert.equal((await readRows()).length,branched.length,'reviewing a row retains the variation');
    await selectRow(-1);
    await until(async()=>(await getSfen())===varied,'selecting the new row restores the variation');
    if(save){
      if(mobile)await click('その他','.app-more-button');
      await click('お気に入りに追加',mobile?'.mobile-sheet-grid button':normal+' .save-kifu-button');
      await click('追加','.save-kifu-actions .confirm');
      await until(()=>evaluate(()=>!document.querySelector('.save-kifu-dialog')),'save finishes');
      const stored=await data(owner,'/api/saved-kifu');
      assert(stored.some(item=>item.positions.at(-1).sfen===varied&&item.positions.at(-1).move===branched.at(-1).move),'the saved game contains the visible variation');
    }
    await click('元の手順に戻る',mobile?normal+' .mobile-board-nav button':normal+' .mainline-button');
    assert.equal((await readRows()).length,orig.length,'the original line is still available');
  };
  for(const mobile of [false,true]){
    await send('Emulation.setDeviceMetricsOverride',{width:mobile?375:1440,height:mobile?812:900,deviceScaleFactor:1,mobile});
    for(const [label,root] of [['棋譜からの問題','.kifu-practice'],['好手問題','.koushu-practice'],['必死問題','.hisshi-practice']]){
      await home();
      await click('次の一手','.mobile-home-menu button');
      await click(label,'[aria-label="次の一手の問題形式"] button');
      await click('この条件で出題');
      await until(()=>evaluate(root=>Boolean(document.querySelector(root+' .board-grid')),root),'question appears');
      let expectedSfen, expectedFlipped;
      if(label==='棋譜からの問題'){
        await click('解答',root+' .tsume-actions button');
        const replay=mobile?'.next-steps-board':'.next-steps-side';
        await click('〉',root+' '+replay+' button');
        const position=Position.newBySFEN(questionSfen);
        for(const usi of ['G*5d','P*6d'])position.doMove(position.createMoveByUSI(usi));
        expectedSfen=position.getSFEN(70);
        await click('盤面反転',root+' .board-toolbar button');
        expectedFlipped=false;
      }
      await click('自由検討',root+' .tsume-actions button');
      await checkLine({mobile,save:label==='棋譜からの問題',expectedSfen,expectedFlipped});
      if(label==='棋譜からの問題'){
        await evaluate(()=>history.back());
        await until(()=>evaluate(root=>Boolean(document.querySelector(root+' .board-grid'))&&!document.querySelector('.normal-workspace'),root),'browser Back returns to the source problem');
        await evaluate(()=>history.forward());
        await until(()=>evaluate(()=>history.state.shogiAppMode==='next'&&!document.querySelector('.normal-workspace')),'browser Forward does not reopen an expired board');
      }else await click('次の一手へ戻る','.app-mode-header .app-menu-button');
    }
    await home();
    await evaluate(id=>localStorage.removeItem(`user:${id}:shogi-analyzer:tsume:session-v1`),owner.id);
    await click('詰将棋','.mobile-home-menu button');
    await click('詰将棋一覧','.tsume-library-link');
    if(mobile)await click('手数・タグ・並び順','.tsume-library-advanced-toggle');
    await click('すべての手数','[aria-labelledby="tsume-library-ply-label"] button');
    await click('この問題を解く','.tsume-library-open');
    await click('自由検討','.tsume-actions button');
    await checkLine({mobile,expectedSfen:tsumeSfen});
    await evaluate(()=>history.back());
    await until(()=>evaluate(()=>!!document.querySelector('.tsume-problem .board-grid')&&!document.querySelector('.normal-workspace')),'browser Back returns to the same mate problem');
  }

  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  for(const label of ['PCと対戦','終盤道場']){
    await home();
    const standard=InitialPositionSFEN.STANDARD;
    const position=Position.newBySFEN(standard);
    position.doMove(position.createMoveByUSI('7g7f'));
    const key=`user:${owner.id}:${label==='終盤道場'?'shogi-endgame-dojo-match-v1':'shogi-pc-match-v1'}`;
    const game={id:label,startedAt:new Date().toISOString(),initialSfen:standard,sfen:position.sfen,player:'white',seconds:1,moves:[{usi:'7g7f',label:'▲７六歩'}],result:'あなたの負け（投了）'};
    await evaluate((key,game)=>localStorage.setItem(key,JSON.stringify({version:1,game,flipped:true})),key,game);
    await click(label,'.mobile-home-menu button');
    await click('自由検討で開く','.pc-match-resume button');
    await checkLine({expectedFlipped:true});
    await click(label==='終盤道場'?'終盤道場へ戻る':'PC対戦へ戻る','.app-mode-header .app-menu-button');
    await until(()=>evaluate(()=>!!document.querySelector('.pc-match.playing')&&!document.querySelector('.normal-workspace')),'returns to the match');
  }
  await send('Emulation.setDeviceMetricsOverride',{width:1920,height:959,deviceScaleFactor:1,mobile:false});
  await home();
  await click('盤外散歩','.mobile-home-menu button');
  await click('プロ棋士棋譜','.information-tabs button');
  await input('.pro-kifu-library input','ふじい');
  await until(()=>evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length>0),'kana search finds a player');
  await input('.pro-kifu-library input','藤井');
  await click('棋譜を見る','.pro-kifu-list button');
  await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'opens pro game');
  await checkLine();
  await evaluate(()=>history.back());await until(()=>evaluate(()=>document.querySelector('.information-hub:not([hidden])')?.getClientRects().length),'back to pro list');
  assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-library input').value),'藤井');
  await evaluate(()=>history.back());await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'back to home');
  await evaluate(()=>history.forward());await until(()=>evaluate(()=>!!document.querySelector('.information-hub:not([hidden])')),'forward to pro list');
  assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-library input').value),'藤井');
  await evaluate(()=>history.forward());await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'forward to pro game');
  const original = await getSfen();
  await play(original);
  const desktopList = normal+' .kifu-panel .kifu-move-list';
  const branch = await rows(desktopList);
  await click('棋譜解析を開始','.batch-start');
  await until(()=>evaluate(()=>Boolean(document.querySelector('.batch-stop')&&document.querySelector('.graph-point[data-ply="0"]'))),'first point appears during batch analysis');
  const selectFirstPoint = accept=>evaluate(accept=>{
    let confirmation;
    const confirm = window.confirm;
    window.confirm = message=>{confirmation=message;return accept;};
    try {
      document.querySelector('.graph-point[data-ply="0"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));
      return confirmation;
    } finally {
      window.confirm = confirm;
    }
  },accept);
  assert.match(await selectFirstPoint(false),/変化手順が消えます/);
  assert.deepEqual(await rows(desktopList),branch,'canceling keeps the branch and highlighted move');
  await until(()=>evaluate(()=>!!document.querySelector('.batch-progress.complete')),'batch finishes after canceling the jump');
  assert.deepEqual(await rows(desktopList),branch);
  assert.match(await selectFirstPoint(true),/変化手順が消えます/);
  await until(()=>evaluate(()=>!!document.querySelector('.graph-point[data-ply="0"].active')),'accepting selects the original line');
  assert.equal(await getSfen(),original);

  for(const mobile of [false,true]){
    await send('Emulation.setDeviceMetricsOverride',{width:mobile?375:1440,height:mobile?812:900,deviceScaleFactor:1,mobile});
    await play(await getSfen());
    const branchedSfen = await getSfen();
    await until(()=>evaluate(()=>!!document.querySelector('.app-mode-header .connection.analyzing')),'position analysis is running');
    const library = ()=>evaluate(()=>document.querySelector('.information-hub:not([hidden])')?.getClientRects().length);
    const analyzing = ()=>evaluate(()=>document.querySelector('.app-mode-header .connection')?.textContent.includes('解析中'));
    if(mobile)await evaluate(()=>history.back());
    else await click('盤外散歩へ戻る','.app-mode-header .app-menu-button');
    await until(library,'returns to the pro game library');
    assert.equal(await analyzing(),false,'leaving stops the position analysis');
    if(mobile){
      await evaluate(()=>history.forward());
      await until(getSfen,'browser Forward restores the pro board');
      assert.equal(await getSfen(),branchedSfen);
      await evaluate(()=>history.back());
      await until(library,'browser Back returns to the list again');
    }
    await click('棋譜を見る','.pro-kifu-list button');
    await until(getSfen,'reopens the same pro game');
    assert.equal(await getSfen(),branchedSfen,'reopening restores the branched position');
    assert.equal(await analyzing(),false,'reopening has no stale analysis status');
  }
});
