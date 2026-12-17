import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {parsePosition,applyUsiMove} from '../lib/tsume-solver.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

// Real React and real persistence; only explicit error responses are injected.
test('browser: home navigation, research save/reload, puzzle interaction and recovery',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const sfen='3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1';
  const {dir,origin,form,data,request}=await startServer(t,{engine:true,prepare:dir=>{
    writeFileSync(join(dir,'pro-kifu.json'),JSON.stringify([{id:'pro-ui',blackName:'Professional Black',whiteName:'Professional White',date:'2000-01-01',event:'Pro UI fixture',moves:2,source:'GSDB',sourceUrl:'https://japanesechess.net/gsdb/',text:readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8')}]));
    const store=createTsumeStore(join(dir,'tsume.sqlite'));store.upsertProblem({sfen,matePly:1,sourceType:'history',verifiedStatus:'verified',solution:['R*5b']});const three=JSON.parse(readFileSync(new URL('./fixtures/tsume-positions.json',import.meta.url))).threePly;store.upsertProblem({sfen:three.sfen,attacker:'white',matePly:3,sourceType:'public',verifiedStatus:'verified',solution:three.pv});store.close();
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,load,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});
  const layout=async()=>{
    await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
    const outside=await evaluate(()=>[...document.querySelectorAll('.tsume-workspace>.tsume-problem>:is(.tsume-problem-info,.tsume-assist,.tsume-correct-result),.tsume-workspace .tsume-assist>*')].filter(element=>{
      const rect=element.getBoundingClientRect(),parent=element.parentElement.getBoundingClientRect();
      return rect.width>0&&(rect.left<parent.left-1||rect.right>parent.right+1||element.scrollWidth>element.clientWidth+1);
    }).map(element=>element.className));
    assert.deepEqual(outside,[],'tsume information and notices fit their own panel');
    assert(await evaluate(()=>{
      const panel=document.querySelector('.next-answer-screen');if(!panel)return true;
      const bounds=panel.getBoundingClientRect();
      return [...panel.querySelectorAll('.next-question-header,.next-guidance-card,.next-result-card')].every(element=>{
        const rect=element.getBoundingClientRect();return rect.left>=bounds.left+11&&rect.right<=bounds.right-11&&rect.top>=bounds.top+15&&element.scrollWidth<=element.clientWidth+1;
      });
    }),'next-move heading and guidance keep space inside the surface');

  };
  const reviewWithKeys=async(storageKey)=>{
    const key=async(key,modifiers=0)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:key==='ArrowLeft'?37:39,modifiers});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:key==='ArrowLeft'?37:39,modifiers});};
    const selected=()=>evaluate(()=>{const label=document.querySelector('.pc-match-move[aria-current="step"]>span')?.textContent;return label==='—'?0:Number(label);});
    const count=await evaluate(()=>document.querySelectorAll('.pc-match-move').length-1);assert(count>=2);
    const saved=await evaluate(key=>JSON.stringify(JSON.parse(localStorage.getItem(key)).game),storageKey);
    await evaluate(()=>[...document.querySelectorAll('.pc-match-move')].at(-1).click());
    await evaluate(()=>[...document.querySelectorAll('.pc-match-move')].at(-1).focus({preventScroll:true}));
    const scroll=await evaluate(()=>scrollY);
    await key('ArrowLeft');await until(async()=>await selected()===count-1,'left arrow steps back');
    await key('ArrowRight');await until(async()=>await selected()===count,'right arrow steps forward');
    await key('ArrowRight');assert.equal(await selected(),count,'last-position boundary');
    await evaluate(()=>document.querySelector('.pc-match-move').click());await key('ArrowLeft');assert.equal(await selected(),0,'starting-position boundary');
    for(let i=0;i<4;i++)await key('ArrowRight');assert.equal(await selected(),Math.min(4,count),'repeated keys keep the newest position');
    const before=await selected();
    await key('ArrowLeft',2);assert.equal(await selected(),before,'modified arrows keep browser shortcuts');
    for(const tag of ['input','textarea','select','div']) {
      await evaluate(tag=>{const element=document.createElement(tag);element.id='key-editable';if(tag==='div')element.contentEditable='true';document.body.append(element);element.focus({preventScroll:true});},tag);
      await key('ArrowLeft');assert.equal(await selected(),before,'editable field keeps arrows: '+tag);await evaluate(()=>document.querySelector('#key-editable').remove());
    }
    await evaluate(()=>{const dialog=document.createElement('dialog');dialog.id='key-dialog';dialog.innerHTML='<button>閉じる</button>';document.body.append(dialog);dialog.showModal();});
    await key('ArrowLeft');assert.equal(await selected(),before,'modal keeps its own keyboard interaction');await evaluate(()=>document.querySelector('#key-dialog').remove());
    assert.equal(await evaluate(()=>scrollY),scroll,'keys do not scroll the page');
    assert.equal(await evaluate(key=>JSON.stringify(JSON.parse(localStorage.getItem(key)).game),storageKey),saved,'browsing never changes the recorded match');
  };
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
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{
      window.clipboardReads=0;
      if(navigator.clipboard)Object.defineProperty(navigator.clipboard,'readText',{configurable:true,value:()=>{window.clipboardReads++;return Promise.reject(new Error('unexpected clipboard read'));}});
      const Socket=window.WebSocket;
      window.WebSocket=class extends Socket {
        constructor(...args){super(...args);this.addEventListener('message',event=>{
          const message=JSON.parse(event.data);
          if(this.heldAnalysisId&&message.requestId===this.heldAnalysisId&&['status','analysis','bestmove','error'].includes(message.type)){event.stopImmediatePropagation();return;}
          if(window.delayNextCompletion&&message.type==='bestmove'&&message.purpose==='next-move-question'){
            window.delayNextCompletion=false;event.stopImmediatePropagation();setTimeout(()=>this.dispatchEvent(new MessageEvent('message',{data:event.data})),Math.max(1500,this.questionEndAt-Date.now()+1500));
          }
        });}
        send(raw){const message=JSON.parse(raw);if(message.type==='analyze'&&window.holdNextAnalysis){window.holdNextAnalysis=false;this.heldAnalysisId=message.context.requestId;}if(message.type==='analyze'&&message.context?.purpose==='next-move-question'){window.nextQuestionBudget=message.durationMs;this.questionEndAt=Date.now()+message.durationMs;}super.send(raw);}
      };
      const original=window.fetch.bind(window);window.failDefense=false;
      window.fetch=async(input,init)=>{
        if(String(input).includes('/api/tsume/solve')&&init?.method==='POST'&&JSON.parse(init.body).purpose==='background-defense')return new Response('{}',{status:503});
        if(window.failDefense&&String(input).includes('/api/tsume/solve')&&init?.method==='POST'&&JSON.parse(init.body).purpose==='defense'){
          window.failDefense=false;window.failedTsumeCount=1;
          return new Response('{"code":"ENGINE_DISCONNECTED","userMessage":"injected retry","retryable":true}',{status:503,headers:{'content-type':'application/json'}});
        }const response=await original(input,init);if(String(input).includes('/api/account')&&response.ok){await response.clone().json();window.accountChecked=true;}return response;
      };
    }})()`});
    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await home();
    await click('マイページ','.mobile-home-menu button');
    await evaluate(()=>document.querySelector('input[aria-label="本人の対局名 1"]').focus());
    await input('input[aria-label="本人の対局名 1"]','オーナー');
    await evaluate(()=>document.querySelector('input[aria-label="本人の対局名 1"]').blur());
    await home();
    assert(await evaluate(()=>{const icons=[...document.querySelectorAll('.mobile-home-menu .home-mode-icon')];return icons.length===8&&icons.every(icon=>icon.tagName.toLowerCase()==='svg'&&icon.querySelector('path')&&icon.getBoundingClientRect().width>0&&getComputedStyle(icon).maskImage==='none');}),'all menu icons render without external icon/catalog requests');
    await capture('home-inline-icons-mobile');
    for(const [width,height] of [[390,844],[360,740]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      await layout();
      assert(await evaluate(()=>{const cards=[...document.querySelectorAll('.mobile-home-menu button')];return cards.length===8&&cards.every(card=>{const box=card.getBoundingClientRect();return box.height>=44&&box.top>=0&&box.bottom<=innerHeight;});}),'all eight mobile menus fit in the viewport with usable touch targets');
      assert(await evaluate(()=>document.querySelector('.mobile-home-screen').getBoundingClientRect().top-document.querySelector('.home-screen').getBoundingClientRect().top<=12),'mobile home starts directly below the account bar');
      await capture(`home-compact-${width}`);
    }
    for(const width of [390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<900});
      await home();await click('自由検討','.mobile-home-menu button');await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-review-menu'))),'normal setup');
      await click('棋譜を入力','.normal-review-methods button');await until(()=>evaluate(()=>Boolean(document.querySelector('.manual-kifu-fields'))),'manual metadata');
      await input('.manual-kifu-fields label:nth-child(2) input','手入力テスト'+width);await click('指し手の入力へ','.manual-kifu-actions button');await layout();
      await play('7g7f','.manual-kifu-editor');await play('3c3d','.manual-kifu-editor');await click('一手戻す','.manual-kifu-actions button');await play('3c3d','.manual-kifu-editor');
      await click('入力完了','.manual-kifu-actions button');await click('棋譜履歴に保存','.manual-kifu-actions button');await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-review-menu'))),'manual saved');
      for(const [w,h] of [[390,844],[320,640]]) {
        await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:w<900});
        assert(await evaluate(()=>{const cards=[...document.querySelector('.normal-review-methods').children];return cards.length===5&&cards.every(card=>card.querySelector('strong')&&card.querySelector('small'))&&document.querySelector('.normal-review-start').getBoundingClientRect().bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth&&(innerWidth<=900||new Set(cards.map(card=>Math.round(card.getBoundingClientRect().top))).size===1);}),`five equal menu choices and start fit at ${w}x${h}`);
      }
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<900});
      assert(await evaluate(()=>{const preview=document.querySelector('.normal-review-preview'),cells=preview.querySelectorAll('.research-start-cell');return preview.dataset.previewPly==='1'&&preview.textContent.includes('1手目の局面')&&cells[47].textContent==='歩'&&cells[56].textContent==='';}),'selected kifu preview uses automatic opening position instead of the initial board');
      const games=(await data(owner,'/api/kifu-history-v2')).filter(r=>r.whiteName==='手入力テスト'+width);assert.equal(games.length,1);assert.equal(games[0].source,'対面・手入力');assert.equal(games[0].moves,2);
      await click('棋譜履歴','.normal-review-methods button');await evaluate(name=>{const row=[...document.querySelectorAll('.history-entry')].find(r=>r.textContent.includes(name));[...row.querySelectorAll('button')].find(b=>b.textContent==='棋譜を訂正').click();},'手入力テスト'+width);
      await until(()=>evaluate(()=>Boolean(document.querySelector('.manual-kifu-turn'))),'manual correction');await play('2g2f','.manual-kifu-editor');await click('入力完了','.manual-kifu-actions button');await click('棋譜履歴に保存','.manual-kifu-actions button');await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-review-menu'))),'manual updated');
      const revised=(await data(owner,'/api/kifu-history-v2')).filter(r=>r.whiteName==='手入力テスト'+width);assert.equal(revised.length,1);assert.equal(revised[0].id,games[0].id);assert.equal(revised[0].moves,3);
      await click('検討を開始','.normal-review-start');await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-workspace'))),'manual review');await layout();assert.equal(await evaluate(()=>document.querySelectorAll('.normal-workspace .board-grid .square').length),81);
      await until(()=>evaluate(()=>scrollY>20&&document.querySelector('.app-mode-header').getBoundingClientRect().bottom<=0),'review starts below the menu bar');
    }
    for (const [side,width] of [['black',1440],['white',390]]) {
      const start='lnsgkgsnl/1r5b1/pppppppp1/9/9/9/PPPPPPPP1/1B5R1/LNSGKGSNL '+(side==='white'?'w':'b')+' Pp 71';
      writeFileSync(join(dir,'endgame-dojo.json'),JSON.stringify([{id:'dojo-'+side,sfen:start,side,score:1500,thirdScore:100,ruleVersion:1,source:{type:'pro',id:'hidden'}}]));
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<900});
      await home();await evaluate(id=>{localStorage.removeItem(`user:${id}:shogi-endgame-dojo-match-v1`);},owner.id);await home();
      if(width===1440)await capture('home-desktop-raised');
      await click('終盤道場','.mobile-home-menu button');await until(()=>evaluate(()=>document.querySelector('.pc-match-primary')?.disabled===false),'dojo is ready to start');
      assert(await evaluate(()=>!document.querySelector('.pc-match-setup')?.textContent.includes('初期局面・駒落ち')));
      if(width<=720) assert(await evaluate(()=>{const setup=document.querySelector('.pc-match-setup');return getComputedStyle(setup).gridTemplateColumns.split(' ').length===1&&document.querySelector('.pc-match-primary').getBoundingClientRect().bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth;}),'mobile dojo setup uses full width and keeps start visible');
      await capture('dojo-setup-'+side);
      await click('対局開始','.pc-match-primary');
      await until(()=>evaluate(side=>Boolean(document.querySelector('.pc-match-mobile-controls'))||document.querySelector('.pc-match-sidebar')?.textContent.includes('あなたは'+(side==='white'?'後手':'先手')),side),'dojo player side');await layout();await capture('dojo-'+side);
      if(width<=720) {
        assert(await evaluate(()=>{const button=document.querySelector('.pc-match-board .board-toolbar button').getBoundingClientRect(),hand=document.querySelector('.pc-match-board .hand-top').getBoundingClientRect();return button.height>=36&&button.height<=40&&button.bottom<=hand.top&&Math.abs(button.right-hand.right)<2;}),'mobile flip button sits at the top right above the board');
        const orientation=await evaluate(()=>document.querySelector('.pc-match-board .board-wrap').classList.contains('flipped'));
        await click('盤面反転','.pc-match-board button');
        assert.equal(await evaluate(()=>document.querySelector('.pc-match-board .board-wrap').classList.contains('flipped')),!orientation);
        await click('盤面反転','.pc-match-board button');
      }
      assert(await evaluate(()=>document.querySelector('.pc-match-status,.pc-match-mobile-status')?.textContent==='あなたの手番'));
      const from=side==='white'?'73':'77',to=side==='white'?'74':'76';
      await evaluate(from=>document.querySelector(`.pc-match-board [data-square="${from}"]`).click(),from);
      await until(()=>evaluate(to=>{const square=document.querySelector(`.pc-match-board [data-square="${to}"].legal`);if(!square)return false;square.click();return true;},to),'dojo legal move');
      await until(()=>evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-endgame-dojo-match-v1`))?.game.moves.length>=2,owner.id),'PC replied in dojo');
      const saved=await evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-endgame-dojo-match-v1`)),owner.id);assert.equal(saved.game.player,side);assert(saved.game.moves.length>=2);
      await home();await click('終盤道場','.mobile-home-menu button');await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-sidebar,.pc-match-mobile-controls,.practice-history-toggle'))),'dojo or archived history');if(await evaluate(()=>Boolean(document.querySelector('.pc-match .practice-history-toggle')))){await click('対戦履歴','.pc-match .practice-history-toggle');await evaluate(()=>document.querySelector('.pc-match-saved button')?.click());}await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-sidebar,.pc-match-mobile-controls'))),'dojo resumes');
      assert.equal((await evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-endgame-dojo-match-v1`)),owner.id)).game.initialSfen,start);
      await until(()=>evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-endgame-dojo-match-v1`))?.game.evaluations?.length>0,owner.id),'match evaluation samples persist');assert(await evaluate(()=>!document.querySelector('.pc-match-evaluation')),'live game does not reveal evaluations');
      if(width<=720) {
        assert(await evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1),'mobile match fits without page scrolling');
        await click('棋譜','.pc-match-mobile-controls button');
        assert(await evaluate(()=>{const dialog=document.querySelector('dialog[open]'),box=dialog.getBoundingClientRect(),list=dialog.querySelector('.pc-match-moves');return Math.abs(box.top+box.height/2-innerHeight/2)<2&&list.getBoundingClientRect().height>=300&&getComputedStyle(list.querySelector('button')).opacity==='1';}),'mobile kifu opens centered with a tall list and readable disabled rows');
        await evaluate(()=>document.querySelector('dialog[open] header>button').click());

        await click('投了','.pc-match-mobile-actions button');await click('投了する','dialog button');
        await until(()=>evaluate(()=>document.querySelector('dialog[open]')?.textContent.includes('対局終了')),'result popup opens automatically');
        assert(await evaluate(()=>Boolean(document.querySelector('dialog[open] .pc-match-evaluation .eval-graph'))),'result immediately shows recorded evaluation graph');
        assert(await evaluate(()=>document.querySelector('dialog[open] select').value==='0'&&!document.querySelector('dialog[open] .pc-mobile-primary').disabled),'dojo resignation selects the starting position by default');
        await evaluate(()=>{const select=document.querySelector('dialog select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'0');select.dispatchEvent(new Event('change',{bubbles:true}));});
        await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-mobile-preview'))),'selected position preview');
        await click('この局面から再対局','dialog button');await until(()=>evaluate(()=>!document.querySelector('dialog[open]')),'resume closes result popup');
        await click('投了','.pc-match-mobile-actions button');await click('投了する','dialog button');await until(()=>evaluate(()=>document.querySelector('dialog[open]')?.textContent.includes('対局終了')),'second result popup');
        await click('次の対局を始める','dialog button');
      } else { await click('投了','.pc-match-actions button');assert(await evaluate(()=>Boolean(document.querySelector('.pc-match-evaluation .eval-graph'))),'desktop result immediately shows evaluation graph');await reviewWithKeys(`user:${owner.id}:shogi-endgame-dojo-match-v1`);await click('出題設定に戻る','.app-menu-button'); }

      await click('対戦履歴','.pc-match .practice-history-toggle');await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-saved button'))),'dojo saved game is available');await layout();await capture('dojo-saved-'+side);
      assert.equal(await evaluate(()=>document.querySelector('.pc-match-saved h3')?.textContent),'対戦履歴');
      if(width>720) {
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:5,y:5});
        await evaluate(()=>document.querySelector('.pc-match-saved button').focus({preventScroll:true}));
        await until(()=>evaluate(()=>document.querySelector('.research-start-preview .research-start-board')?.children.length===81),'saved match keyboard preview');
        assert(await evaluate(()=>document.querySelector('.research-start-preview')?.textContent.includes('開始局面')),'dojo history preview describes the starting position');
      }
      if(width<=720) {
        assert(await evaluate(()=>{const card=document.querySelector('.pc-match-history-card');return card.textContent.includes('負け')&&Boolean(card.querySelector('time')?.dateTime)&&card.querySelector('.research-start-board')?.children.length===81;}),'mobile history shows initial-position cards and compact result/date metadata');
        await evaluate(()=>document.querySelector('.pc-match-history-card').click());
      }
      else await click('終盤道場','.pc-match-saved button');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-sidebar,.pc-match-mobile-controls'))),'saved dojo game opens');
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await home();await click('PCと対戦','.mobile-home-menu button');
    for(const width of [1440,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
      await evaluate(()=>{const e=document.querySelector('.pc-match-setup>label select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'custom');e.dispatchEvent(new Event('change',{bubbles:true}));});
      await until(()=>evaluate(()=>!!document.querySelector('.pc-position-editor .board-grid')),'custom board editor');await layout();await capture('pc-position-editor-'+width);
      if(width===390){
        await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
        await click('','button[data-editor-target="77"]');await click('','button[data-editor-target="76"]');
        assert(await evaluate(()=>!document.querySelector('[data-editor-target="77"] .piece')&&!!document.querySelector('[data-editor-target="76"] .piece')),'touch editor selects then moves a piece');
        await evaluate(()=>{const e=document.querySelector('select[aria-label="駒の操作"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'promote');e.dispatchEvent(new Event('change',{bubbles:true}));});
        await click('','button[data-editor-target="76"]');assert(await evaluate(()=>document.querySelector('[data-editor-target="76"] .piece').classList.contains('promoted')),'touch editor promotes explicitly');
        await evaluate(()=>{const e=document.querySelector('select[aria-label="駒の操作"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'flip');e.dispatchEvent(new Event('change',{bubbles:true}));});
        await click('','button[data-editor-target="76"]');assert(await evaluate(()=>document.querySelector('[data-editor-target="76"] .piece').classList.contains('gote')),'touch editor changes side explicitly');

        await send('Emulation.setTouchEmulationEnabled',{enabled:false});
      }

      await evaluate(()=>{const e=document.querySelector('.pc-match-setup>label select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,e.options[0].value);e.dispatchEvent(new Event('change',{bubbles:true}));});
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await click('対局開始','.pc-match-primary');
    await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-kifu'))),'PC match shares dojo layout');await layout();
    assert(await evaluate(()=>{const rect=selector=>document.querySelector(selector).getBoundingClientRect(),kifu=rect('.pc-match-kifu'),board=rect('.pc-match-board'),actions=rect('.pc-match-sidebar');return kifu.right<=board.left&&board.right<=actions.left&&document.querySelectorAll('.pc-match-moves').length===1&&document.documentElement.scrollHeight<=innerHeight+1;}),'PC match places kifu, board and controls side by side without page scrolling');
    await capture('pc-match-shared-layout');
    await play('7g7f','.pc-match-board');await until(()=>evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-pc-match-v1`))?.game.moves.length>=2,owner.id),'PC reply before keyboard review');
    await click('投了','.pc-match-actions button');await reviewWithKeys(`user:${owner.id}:shogi-pc-match-v1`);
    assert(await evaluate(()=>document.querySelector('.app-menu-button').textContent.includes('出題設定に戻る')&&!document.querySelector('.pc-match-actions').textContent.includes('戻る')),'PC return action is consolidated in the header');
    await click('出題設定に戻る','.app-menu-button');
    await until(()=>evaluate(()=>Boolean(document.querySelector('.pc-match-setup'))),'PC header returns to settings and archives game');
    await until(()=>evaluate(()=>document.querySelector('.app-menu-button').textContent.includes('メニューへ戻る')),'PC setup header returns to menu');

    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await home();await click('研究モード','.mobile-home-menu button');await click('新しい研究','.research-list-primary .new-research');
    await until(()=>evaluate(()=>Boolean(document.querySelector('.create-research-dialog'))),'creation dialog');
    await click('棋譜を入力して作成','.create-research-dialog button');await input('.research-kifu-input textarea','invalid');await click('入力を確認','.create-research-dialog button');
    assert(await evaluate(()=>Boolean(document.querySelector('.research-create-error'))));
    await input('.research-kifu-input textarea',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));await click('入力を確認','.create-research-dialog button');await until(()=>evaluate(()=>document.querySelector('.research-create-preview')?.textContent.includes('2手')),'parsed two moves');
    await input('.create-research-dialog input:not([type="file"])','Browser saved study');
    await evaluate(()=>{const original=window.fetch.bind(window);let fail=true;window.fetch=async(input,init)=>{if(fail&&String(input)==='/api/research'&&init?.method==='POST'){fail=false;return new Response('{"error":"injected save failure"}',{status:500,headers:{'content-type':'application/json'}});}return original(input,init);};});
    await click('研究を作成','.create-research-dialog .primary');await until(()=>evaluate(()=>document.querySelector('.research-create-error')?.textContent.includes('injected')),'save failure');
    assert.equal(await evaluate(()=>document.querySelector('.create-research-dialog input:not([type="file"])').value),'Browser saved study');
    await click('研究を作成','.create-research-dialog .primary');await until(()=>evaluate(()=>!document.querySelector('.create-research-dialog')),'successful creation');
    const saved=(await data(owner,'/api/research')).find(project=>project.name==='Browser saved study');assert(saved);
    const study=await data(owner,`/api/research/${saved.id}`);assert.equal(study.sourceKifu.length,1);assert.equal(study.sourceKifu[0].sfen,study.startSfen);assert.equal(study.sourceInfo.originalText,readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8')); assert.equal(Object.keys(study.nodes).length,3);
    assert.equal((await request(owner,'/api/public-research','POST',{projectId:saved.id})).status,201);
    const checkResearchHover=async selector=>{
      assert(await evaluate(()=>![...document.querySelectorAll('.research-library button')].some(button=>button.textContent.trim()==='盤面を見る')),'research cards have no separate preview button');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await evaluate(selector=>document.querySelector(selector).scrollIntoView({block:'center'}),selector);
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const point=await evaluate(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};},selector);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
      await until(()=>evaluate(()=>document.querySelector('.research-start-preview .research-start-board')?.children.length===81),'hover shows research preview');
      assert(await evaluate(()=>!document.querySelector('.research-start-preview button')),'hover preview needs no close button');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await until(()=>evaluate(()=>!document.querySelector('.research-start-preview')),'leaving research card hides preview');
      await evaluate(selector=>document.querySelector(selector).focus(),selector);
      await until(()=>evaluate(()=>!!document.querySelector('.research-start-preview')),'keyboard focus shows research preview');
      await evaluate(selector=>document.querySelector(selector).blur(),selector);
      await until(()=>evaluate(()=>!document.querySelector('.research-start-preview')),'leaving keyboard focus hides preview');
    };
    const publicationCheck=async(menuSelector,publishLabel,published)=>{
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const before=await evaluate(selector=>{const r=document.querySelector(selector).closest('article').getBoundingClientRect();return {top:r.top,scroll:scrollY};},menuSelector);
      await click('',menuSelector);await click(publishLabel,'.research-folder-menu button');
      await until(()=>evaluate((selector,published)=>Boolean(document.querySelector(selector).closest('article').querySelector('.research-public-badge'))===published,menuSelector,published),'publication badge updates');
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert(await evaluate(()=>!document.querySelector('.research-library-notice')),'successful publication does not insert a notification');
      const after=await evaluate(selector=>({top:document.querySelector(selector).closest('article').getBoundingClientRect().top,scroll:scrollY}),menuSelector);
      assert(Math.abs(after.top-before.top)<=1&&Math.abs(after.scroll-before.scroll)<=1,'publication does not shift the card or page');
    };
    await home();await click('研究モード','.mobile-home-menu button');await click('未分類','.research-folder-entries button');
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await checkResearchHover('.open-research');
    await publicationCheck('[aria-label="Browser saved studyの操作メニュー"]','公開を取りやめる',false);
    await publicationCheck('[aria-label="Browser saved studyの操作メニュー"]','公開・公開内容を更新',true);
    const folderResponse=await request(owner,'/api/research/folders','POST',{name:'Publication folder'});assert.equal(folderResponse.status,201);
    await home();await click('研究モード','.mobile-home-menu button');await click('マイフォルダー','.research-library-tabs button');
    await publicationCheck('[aria-label="Publication folderの操作メニュー"]','公開',true);
    await publicationCheck('[aria-label="Publication folderの操作メニュー"]','公開を取りやめる',false);

    const reader=await form('/register',{id:'board-reader',name:'盤面確認',password:'Board-reader-secret',passphrase:'fixture-invite-code'});
    const [readerName,readerValue]=reader.cookie.split('=');await send('Network.setCookie',{name:readerName,value:readerValue,url:origin});
    for(const width of [1440,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
      await home();await click('研究モード','.mobile-home-menu button');await click('公開フォルダー','.research-library-tabs button');await until(()=>evaluate(()=>!!document.querySelector('.research-public-grid .research-public-open .research-kifu-title')),'public research cards');if(width===1440)await checkResearchHover('.research-public-grid .research-public-open');await click('Browser saved study','.research-public-open');
      await until(()=>evaluate(()=>!!document.querySelector('.research-workspace .board-grid')),'published research board');await layout();await capture('public-research-board-'+width);
    }
    await send('Network.setCookie',{name,value,url:origin});
    await load('Page.reload');await home();await click('研究モード','.mobile-home-menu button');await click('未分類');await click('Browser saved study');await until(()=>evaluate(()=>Boolean(document.querySelector('.research-workspace'))),'saved research reload');await layout();
    for(const [width,height] of [[320,568]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      assert(await evaluate(()=>document.querySelector('.research-workspace .board-grid').getBoundingClientRect().width>=230),'short mobile screen keeps a readable research board');
      assert(await evaluate(()=>document.querySelector('.research-workspace .board-grid').getBoundingClientRect().width>=innerWidth-60),'mobile research uses the available width');
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await home();await click('研究モード','.mobile-home-menu button');await click('未分類');await click('Browser saved study');
    for(const [width,height] of [[1440,900],[1280,720]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const expanded=()=>evaluate(()=>{const panel=document.querySelector('.research-panel');if(!panel)return false;const map=panel.querySelector('.research-tab-tree').getBoundingClientRect(),bounds=panel.getBoundingClientRect(),ai=panel.querySelector('.research-tab-ai').getBoundingClientRect();return ai.height===0&&Math.abs(map.bottom-bounds.bottom)<=1&&map.height>bounds.height-2;});
      await until(expanded,'AI closed expands variation map to the full panel');
      const boardBefore=await evaluate(()=>document.querySelector('.research-workspace>.board-panel').getBoundingClientRect().width);
      await click('AI検討','.research-analysis-button');
      await until(()=>evaluate(()=>!document.querySelector('.research-panel').classList.contains('ai-closed')&&document.querySelector('.research-tab-ai').getBoundingClientRect().height>0),'starting AI restores the candidate panel');
      await click('検討停止','.research-analysis-button');await until(expanded,'stopping AI expands the map again');
      assert.equal(await evaluate(()=>document.querySelector('.research-workspace>.board-panel').getBoundingClientRect().width),boardBefore,'map expansion keeps board width');
      await capture('research-map-ai-closed-'+width);
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await click('メモ','.research-memo-button');await input('.research-comment-popup textarea','UI memo');await click('保存','.research-comment-popup button');
    await until(async()=>Object.values((await data(owner,`/api/research/${saved.id}`)).nodes).some(node=>node.comment==='UI memo'),'memo saved');
    assert(await evaluate(()=>!document.querySelector(".research-comment-popup")),"saving closes the memo");
    await click('変化マップ表示','.research-map-toggle');assert(await evaluate(()=>!document.querySelector('.research-comment-popup')),'closed memo must stay closed after render');
    // A stored edited position extends beyond the original KIF; opening the editor must keep it.
    const source=Object.values(study.nodes).sort((a,b)=>a.ply-b.ply).map(node=>({sfen:node.sfen,move:node.moveDisplay||'開始局面',moveUsi:node.moveUsi||undefined}));
    const extra=applyUsiMove(parsePosition(source.at(-1).sfen),'2g2f');assert(extra);const extraSfen=extra.getSFEN(4);
    const reset=await request(owner,`/api/research/${saved.id}/start-position`,'POST',{sfen:extraSfen,ply:3,sourceKifu:[...source,{sfen:extraSfen,move:'保存済みの編集手順',moveUsi:'2g2f'}]});assert.equal(reset.status,200);
    const edited=await reset.json();await home();await click('研究モード','.mobile-home-menu button');await click('未分類');await click('Browser saved study');
    await click('変化マップ表示','.research-map-toggle');
    assert(await evaluate(id=>{const button=[...document.querySelectorAll(`[data-variation-node="${id}"]`)].find(element=>element.getBoundingClientRect().height);button?.click();return !!button;},edited.rootNodeId));
    await click('開始局面を編集','.research-map-action-menu button');await until(()=>evaluate(()=>document.querySelector('.start-position-selected')?.textContent.includes('3手目')),'preserved edited history');
    for(const [key,ply] of [['ArrowLeft',2],['ArrowUp',1],['ArrowRight',2],['ArrowDown',3]]){
      await send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key});await until(()=>evaluate(ply=>document.querySelector('.start-position-selected')?.textContent.includes(ply+'手目'),ply),'start editor keys');
    }
    await click('キャンセル','.start-position-editor button');assert.deepEqual((await data(owner,`/api/research/${saved.id}`)).sourceKifu,edited.sourceKifu);
    const parent=await(await request(owner,'/api/research/folders','POST',{name:'タグ対象'})).json();
    const child=await(await request(owner,'/api/research/folders','POST',{name:'タグ対象の子',parentId:parent.id})).json();
    await request(owner,`/api/research/folders/${parent.id}`,'PATCH',{tags:['元タグ']});
    await request(owner,`/api/research/${saved.id}`,'PATCH',{folderId:child.id,tags:['既存']});
    const unrelated=await(await request(owner,'/api/research','POST',{name:'無関係',startSfen:sfen,tags:['対象外']})).json();
    await home();await click('研究モード','.mobile-home-menu button');
    for(const tag of ['#居飛車','#右玉','#居飛車']){
      await until(()=>evaluate(()=>{const button=document.querySelector('[aria-label="タグ対象の操作メニュー"]');button?.click();return !!button;}),"folder actions are ready");
      await click('タグを追加','.research-folder-menu button');await input('.research-edit-dialog input',tag);await click('追加','.research-edit-dialog .primary');await click('はい','.research-edit-dialog .primary');
      await click('閉じる','.research-edit-dialog button');
    }
    assert.deepEqual((await data(owner,`/api/research/${saved.id}`)).tags,['既存','居飛車','右玉']);
    assert.deepEqual((await data(owner,`/api/research/${unrelated.id}`)).tags,['対象外']);
    assert.deepEqual((await data(owner,'/api/research/folders')).find(folder=>folder.id===parent.id).tags,['元タグ','居飛車','右玉']);
    const promotionSfen='7k1/9/4P4/9/9/9/9/9/K8 b - 1';
    assert.equal((await request(owner,'/api/saved-kifu','POST',{id:'promotion-fixture',title:'成り選択の確認',positions:[{sfen:promotionSfen,move:'開始局面'}]})).status,200);
    for(const promoted of [true,false]) {
      await home();await click('自由検討','.mobile-home-menu button');await click('お気に入りの棋譜');await click('成り選択の確認','.saved-kifu-entry button');await click('検討を開始','.normal-review-start');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-workspace [data-square="53"]'))),'promotion board');
      await evaluate(()=>document.querySelector('.normal-workspace [data-square="53"]').click());
      await until(()=>evaluate(()=>{const square=document.querySelector('.normal-workspace [data-square="52"].legal');if(!square)return false;square.click();return true;}),'promotion destination');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.promotion-dialog'))),'promotion choice');
      assert.deepEqual(await evaluate(()=>[...document.querySelectorAll('.promotion-dialog .promotion-piece')].map(piece=>piece.textContent)),['歩','と']);
      assert(await evaluate(promoted=>{const button=document.querySelector(promoted?'.promotion-dialog .promote':'.promotion-dialog button:not(.promote)');button?.click();return !!button;},promoted));
      await until(()=>evaluate(promoted=>{const piece=document.querySelector('.normal-workspace [data-square="52"] .piece');return piece&&piece.classList.contains('promoted')===promoted;},promoted),'promotion result');await layout();
    }
    const judgementSfen='ln1g2+L2/1r1s1k3/p1p1pp3/3p1sBNb/5Np2/2P2P3/P+pSPP4/5SG2/LN1GK1P1r b GLP4p 49';
    assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'timer-next',sourceType:'kifu',sourceId:'timer',sfen:judgementSfen,side:'black',ply:48,extractionCondition:'swing'},{id:'research-next',sourceType:'research',sourceId:'study',sfen:sfen,side:'black',ply:1}])).status,201);
    for(const width of [1440]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<900});
      await home();
      if(width===1440){await evaluate(id=>{localStorage.setItem(`user:${id}:shogi-settings`,JSON.stringify({analysisPreset:"30"}));},owner.id);await home();await evaluate(()=>{window.delayNextCompletion=true;});}
      await click('次の一手','.mobile-home-menu button');
      await until(()=>evaluate(()=>document.querySelector('.next-filters')?.textContent.includes('出題可能件数: 1')),'only past-game problem is available');
      assert(await evaluate(()=>!document.querySelector('.next-empty-state')),'available next-move problems hide the empty guidance');
      assert(await evaluate(()=>!document.querySelector('.next-filters')?.textContent.includes('出題元')&&document.querySelectorAll('.next-filters [role=radio]').length===4&&document.querySelector('.next-filters [role=radio][aria-checked=true]')?.textContent.includes('すべて')));
      await click('正解済み','.next-filters [role=radio]');
      await until(()=>evaluate(()=>document.querySelector('.next-setup-section>button.primary')?.disabled),'empty status disables issue');
      assert(await evaluate(()=>document.querySelector('.next-empty-state')?.textContent.includes('挑戦状況を「すべて」に')),'empty status explains how to broaden the filter');
      await click('未挑戦','.next-filters [role=radio]');
      await until(()=>evaluate(count=>document.querySelector('.next-filters')?.textContent.includes('出題可能件数: '+count),width===1440?1:0),'unattempted status respects the answer from the earlier viewport');
      await evaluate(()=>document.querySelector('.next-filters [role=radio][aria-checked=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true})));
      await until(()=>evaluate(()=>document.querySelector('.next-filters [role=radio][aria-checked=true]')?.textContent.includes('すべて')),'keyboard selects first status');
      await click('この条件で出題');
      await until(()=>evaluate(()=>document.querySelector('.next-thinking-time')?.textContent==='00:00'),'new question clock');
      assert.equal(await evaluate(()=>window.nextQuestionBudget),5000,'practice does not inherit the free-review time setting');
      await until(()=>evaluate(()=>document.querySelector('.next-thinking-time')?.dateTime!=='PT0S'),'clock ticks');await layout();await capture(`next-clock-${width}`);
      await click('出題設定に戻る','.app-mode-header button');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.next-setup-screen'))),'next header returns to setup');
      assert.equal(await evaluate(()=>document.querySelector('.next-thinking-time')),null,'returning to setup ends the question clock');
      await click('メニューへ戻る','.app-mode-header button');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.mobile-home-menu')?.getBoundingClientRect().height)),'menu visible');
      await new Promise(resolve=>setTimeout(resolve,1800));
      await click('次の一手','.mobile-home-menu button');if(width===1440)await evaluate(()=>{window.delayNextCompletion=true;});await click('この条件で出題');
      await until(()=>evaluate(()=>document.querySelector('.next-thinking-time')?.textContent==='00:00'),'new question resets its clock');
      const afterMenu=0;
      await until(()=>evaluate(seconds=>Number(document.querySelector('.next-thinking-time').dateTime.match(/\d+/)[0])>seconds,afterMenu),'clock resumes');
      assert(await evaluate(()=>{const button=document.querySelector('.next-board-column .hand-pieces button[aria-label*="持ち駒 金"]');button?.click();return !!button;}));
      await until(()=>evaluate(()=>{const square=document.querySelector('.next-board-column [data-square="33"].legal');if(!square)return false;square.click();return true;}),'next-move answer');
      await until(()=>evaluate(()=>Boolean(document.querySelector('.next-result-card'))),'answer submitted');
      assert(await evaluate(()=>![...document.querySelectorAll('.next-result-card button')].some(button=>button.textContent==='もう一度')),'answer does not offer another attempt');
      const stopped=await evaluate(()=>document.querySelector('.next-thinking-time').dateTime);
      await new Promise(resolve=>setTimeout(resolve,1100));assert.equal(await evaluate(()=>document.querySelector('.next-thinking-time').dateTime),stopped,'judging time excluded');
      if(width===1440){
        await until(()=>evaluate(()=>['不正解','判定保留'].includes(document.querySelector('.next-result-card strong')?.textContent)),'late completion finishes the judgement',45_000);
        if(await evaluate(()=>document.querySelector('.next-result-card strong')?.textContent==='判定保留'))assert(await evaluate(()=>document.body.innerText.includes('上下限')||document.body.innerText.includes('解析結果が不足')),'bounded engine scores explain why judgement is deferred');
      }
      assert(await evaluate(()=>document.querySelector('.app-menu-button').textContent.includes('出題設定に戻る')&&!document.querySelector('.next-question-header button')),'next-move return action is consolidated in the header');
      await click('出題設定に戻る','.app-menu-button');
      await click('回答履歴','.practice-history-toggle');
      assert(await evaluate(()=>{const row=document.querySelector('.next-answer-history-entry');return row&&row.textContent.includes('回答')&&row.textContent.includes('挑戦')&&row.querySelector('time')?.dateTime&&row.querySelectorAll('.research-start-cell').length===81;}),'answer history shows result, date, attempts and the question board');
      await click('回答履歴','.practice-history-toggle');assert(await evaluate(()=>!document.querySelector('.next-answer-history')),'history collapses back to compact setup');
      await click('この条件で出題');assert.equal(await evaluate(()=>document.querySelector('.next-thinking-time').textContent),'00:00');
    }
    // Use the same DOM interaction for mobile and desktop; rules and proof are tested below the UI.
    for(const [width,height] of [[390,844],[1440,900]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<900});
      await home();await click('詰将棋','.mobile-home-menu button');await setupPuzzle();await layout();await capture('tsume-setup-'+width);
      if(width<900) {
        await click('','button[aria-label^="出題元：詰将棋"]');
        await until(()=>evaluate(()=>document.querySelector('.tsume-mobile-start button')?.disabled),'empty source prevents issuing a problem');
      }
      await click('','button[aria-label^="出題元：実戦詰将棋"]');
      assert.equal(await evaluate(()=>document.querySelector('.tsume-mobile-setup .tsume-public-import')),null,'problem management is removed from practice setup');
      assert(await evaluate(()=>Array.from(document.querySelectorAll('.tsume-mobile-mate-options button')).some(button=>button.textContent?.includes('13')&&button.textContent?.includes('以上'))));
      await click('選択解除','.tsume-choice-tools button');await click(width<900?'1':'3','.tsume-mobile-mate-options button');
      await click('この条件でランダム出題','.tsume-mobile-start button');await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-problem'))),'puzzle');await layout();await capture(`puzzle-${width}`);
      await until(()=>evaluate(()=>document.querySelector('.app-mode-header .app-menu-button')?.textContent.includes('出題設定に戻る')),'puzzle header returns to setup');
      assert(await evaluate(()=>![...document.querySelectorAll('.tsume-actions button')].some(button=>button.textContent==='出題設定')),'only the header provides setup navigation');
      if(width>900){
        for(const viewport of [1920]) {
          await send('Emulation.setDeviceMetricsOverride',{width:viewport,height,deviceScaleFactor:1,mobile:false});await layout();
        }
        await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
        const original=await evaluate(()=>document.querySelector('.tsume-problem').getAttribute('data-current-sfen'));
        await click('出題設定に戻る','.app-mode-header button');await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-mobile-mate-options'))),'header returns to setup');
        await click('問題に戻る','.tsume-mobile-setup-header button');const clock=await evaluate(()=>document.querySelector('.tsume-problem-info time').dateTime);
        await until(()=>evaluate(clock=>document.querySelector('.tsume-problem-info time')?.dateTime!==clock,clock),'same problem resumes its clock');
        assert.equal(await evaluate(()=>document.querySelector('.tsume-problem').getAttribute('data-current-sfen')),original);
      }
      const before=await evaluate(()=>document.querySelector('.tsume-problem').getAttribute('data-current-sfen'));
      await click('自由検討','.tsume-actions button');await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-investigation-panel'))),'free investigation');
      await click('詰将棋へ戻る','.app-mode-header > .app-menu-button');await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-problem'))),'return to puzzle');assert.equal(await evaluate(()=>document.querySelector('.tsume-problem').getAttribute('data-current-sfen')),before);
      if(width<900){
        await click('出題設定に戻る','.tsume-mobile-puzzle-bar button');
        await until(()=>evaluate(()=>document.querySelector('.tsume-mobile-setup')?.getBoundingClientRect().height>0),'mobile puzzle returns to setup after investigation');
        assert.equal(await evaluate(()=>!!document.querySelector('.mobile-home-menu')),false,'setup does not navigate to home');
        await click('この条件でランダム出題','.tsume-mobile-start button');await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.getBoundingClientRect().height>0),'new puzzle');
      }
      await click('解答','.tsume-actions button');await until(()=>evaluate(()=>Boolean(document.querySelector('.tsume-ai-analysis .tsume-analysis-summary'))),'answer retrieval');
      await layout();
      await click('最初から','.tsume-actions button');
      if(width<900){
        await play('R*5b');
        await until(()=>evaluate(()=>document.querySelector('.tsume-incorrect-dialog')?.textContent.includes('ヒントまたはAI解析')),'assisted mate explains why it is not recorded as correct');
        assert(await evaluate(()=>{const dialog=document.querySelector('.tsume-incorrect-dialog');return dialog.textContent.includes('不正解')&&['最初から解く','次の問題'].every(label=>[...dialog.querySelectorAll('button')].some(button=>button.textContent.includes(label)));}),'completed incorrect mate offers restart and next problem');
        await click('最初から解く','.tsume-incorrect-dialog button');
        await until(()=>evaluate(()=>!document.querySelector('.tsume-incorrect-dialog')&&document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='0'),'restart closes dialog and restores the initial position');
        await play('R*5b');
      }
      else {
        await evaluate(()=>{window.failDefense=true;});await play('4e3f');
        await until(()=>evaluate(()=>document.body.innerText.includes('injected retry')),'defense error');
        await layout();
        const paused=await evaluate(()=>document.querySelector('.tsume-problem').getAttribute('data-current-sfen'));
        assert.notEqual(paused,before);assert.equal(await evaluate(()=>window.failedTsumeCount),1);
        await click('応手を再解析');await until(()=>evaluate(()=>document.querySelector('.tsume-problem')?.getAttribute('data-move-count')==='2'),'defense retry');
        await play('1c1d');
      }
      await until(()=>evaluate(()=>document.body.innerText.includes('正解')),'puzzle result');
      const record=await data(owner,`/api/tsume/random?matePly=${width<900?1:3}`);assert.equal(record.solutionUsed,true);
      await click('出題設定');await home();await click('詰将棋','.mobile-home-menu button');await setupPuzzle();await until(()=>evaluate(ply=>document.querySelector('.tsume-mobile-mate-options button[aria-pressed="true"] .mate-value')?.textContent===String(ply),width<900?1:3), 'settings restored');await layout();
    }
    const club=await form('/register',{id:'club-reader',name:'一般ユーザー',password:'Owner-secret',passphrase:'fixture-invite-code'});
    const [clubCookie,clubValue]=club.cookie.split('=');await send('Network.setCookie',{name:clubCookie,value:clubValue,url:origin});
    await home();await click('マイページ','.mobile-home-menu button');
    assert(await evaluate(()=>!document.querySelector('.settings-tabs')?.textContent.includes('管理者設定')));
    await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を貼り付け','.normal-review-methods button');
    assert(await evaluate(()=>window.clipboardReads===0&&document.querySelector('.clipboard-fallback textarea')?.value===''),'opening paste does not read the clipboard or import text');
    await click('棋譜を読み込む','.clipboard-fallback button');
    assert(await evaluate(()=>{const field=document.querySelector('.clipboard-fallback textarea'),error=document.querySelector('#clipboard-kifu-error');return !!error&&error.getAttribute('role')==='alert'&&error.textContent.includes('貼り付け欄が空です')&&field.getAttribute('aria-describedby')===error.id&&field.getAttribute('aria-invalid')==='true';}),'empty paste error is associated with the input');
    await input('.clipboard-fallback textarea',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));await click('棋譜を読み込む','.clipboard-fallback button');await click('検討を開始','.normal-review-start');
    await until(()=>evaluate(()=>Boolean(document.querySelector('.normal-workspace'))),'guest analysis');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await layout();
    await click('検討停止');
    await evaluate(()=>{window.holdNextAnalysis=true;});await click('検討再開');
    assert(await evaluate(()=>document.querySelector('.mobile-board-analysis-toggle')?.textContent.includes('検討停止')&&!document.querySelector('.analysis-operation-status')),'mobile analysis starts without the removed status banner');
    await until(()=>evaluate(()=>document.querySelector('.account-connection-error')?.textContent.includes('自動で再接続')),'missing analysis output triggers recovery');
    await until(()=>evaluate(()=>!document.querySelector('.account-connection-error')&&!!document.querySelector('.mobile-analysis-card')),'analysis reconnects and restores candidate readings');
    // A normal conflict must keep the page, an expired session must return to login.
    await evaluate(async()=>{const response=await fetch('/logout',{method:'POST'});return response.status;});
    await load('Page.reload');await until(()=>evaluate(()=>location.pathname==='/login'),'session expiry');

});
