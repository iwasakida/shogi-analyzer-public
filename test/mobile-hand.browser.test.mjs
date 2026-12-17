import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

const sfen='4k4/9/9/9/9/9/9/9/4K4 b RB2G2S2N2L10Prb2g2s2n2l8p 1';
const mate='3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b Rr2b3g4s4n2l16p 1';
test('mobile hands share readable sizes on every interactive board', {skip:process.env.TEST_BROWSER!=='1',timeout:120000},async t=>{
  const {dir,origin,form,request}=await startServer(t,{prepare:dir=>{
    const store=createTsumeStore(join(dir,'tsume.sqlite'));
    store.upsertProblem({sfen:mate,matePly:1,sourceType:'history',verifiedStatus:'verified',solution:['R*5b']});store.close();
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const study=await(await request(owner,'/api/research','POST',{name:'持ち駒確認',startSfen:sfen,startPly:0,tags:[]})).json();
  assert(study.id);assert.equal((await request(owner,'/api/public-research','POST',{projectId:study.id})).status,201);
  assert.equal((await request(owner,'/api/next-move-problems','POST',[{id:'hands',sourceType:'kifu',sourceId:'hands',sfen,side:'black',ply:0,playedMove:'P*5e',extractionCondition:'swing'}])).status,201);
  const {send,evaluate,click,input,home,capture}=await startBrowser(t,{dir,origin,acceptDialogs:true});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await home();
  await evaluate((id,sfen)=>{
    const set=(key,value)=>localStorage.setItem(`user:${id}:${key}`,JSON.stringify(value));
    const positions=[{sfen,move:'開始局面'}];
    set('shogi-normal-kifu-state-v1',{version:1,text:'持ち駒確認',mainline:positions,positions,index:0,blackName:'長い名前の先手プレイヤー',whiteName:'長い名前の後手プレイヤー'});
    set('manual-kifu-draft-v1',{id:'manual:hands',initialSfen:sfen,moves:[],blackName:'先手',whiteName:'後手',date:'2026-11-18',event:'',place:'',note:'',result:'unknown'});
    for(const key of ['shogi-pc-match-v1','shogi-endgame-dojo-match-v1'])set(key,{version:1,game:{id:key,sfen,initialSfen:sfen,player:'black',seconds:1,moves:[]},flipped:false});
  },owner.id,sfen);
  const results=[];
  const inspect=async(label,root)=>{
    await until(()=>evaluate(root=>document.querySelectorAll(root+' .hand').length===2,root),label+' hands');
    for(const [width,height] of [[320,740],[375,812],[430,932],[720,960]]){
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
      for(const flipped of label==='next'?[false]:[false,true]){
        await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const metrics=await evaluate(root=>[...document.querySelectorAll(root+' .hand')].map(hand=>{
          const row=hand.querySelector('.hand-pieces'),owner=hand.querySelector('.hand-owner');
          const buttons=[...row.querySelectorAll('button')];
          row.scrollLeft=row.scrollWidth;
          const last=buttons.at(-1)?.getBoundingClientRect(),bounds=row.getBoundingClientRect();
          const lastReachable=!last||last.right<=bounds.right+1;
          row.scrollLeft=0;
          return {height:hand.getBoundingClientRect().height,owner:owner.getBoundingClientRect().width,overflow:hand.scrollWidth>hand.clientWidth+1,lastReachable,
            pieces:buttons.map(button=>{const piece=button.querySelector('.hand-piece-shape'),count=button.querySelector('strong');return {width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height,pieceWidth:piece.getBoundingClientRect().width,pieceHeight:piece.getBoundingClientRect().height,font:getComputedStyle(piece).fontSize,count:getComputedStyle(count).fontSize};})};
        }),root);
        await capture(`check-${label}-${width}-${flipped}`);
        if(['normal','manual','research','public','next','pc','dojo','position-editor'].includes(label))assert(metrics.every(row=>row.pieces.length===7),label+' has seven piece types');
        if(label==='tsume')assert(metrics.some(row=>row.pieces.length===7),'tsume defender has seven piece types');
        for(const row of metrics){
          assert.equal(row.height,48,label+' row height');assert.equal(row.owner,42,label+' label width');
          assert(!row.overflow,label+' '+width+' hand fits its panel '+JSON.stringify(metrics));assert(row.lastReachable,label+' last piece can scroll into view');
          for(const p of row.pieces){assert(p.width>=44&&p.height>=44,label+' touch size');assert.equal(p.pieceWidth,30);assert.equal(p.pieceHeight,36);assert.equal(p.font,'17px');assert.equal(p.count,'14px');}
        }
        assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' page fits');
        if(width===375){
          for(const night of [false,true]){
            await evaluate(night=>document.documentElement.classList.toggle('theme-night',night),night);
            await evaluate(()=>new Promise(resolve=>setTimeout(resolve,200)));
            await capture(`hands-${label}-${flipped?'flipped':'normal'}-${night?'night':'day'}`);
          }
        }
        results.push({label,width,flipped,metrics});
        if(label!=='next')await evaluate(root=>{
          const flip=document.querySelector(root+' button[aria-label="盤面を反転"]')||document.querySelector(root+' .pc-editor-controls button');
          if(!flip)throw new Error('Flip control not found: '+root);flip.click();
        },root);
      }
    }
  };
  await send('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await home();await click('自由検討','.mobile-home-menu button');await click('検討を開始','.normal-review-start');await inspect('normal','.normal-workspace');
  // A legal drop still selects a destination after resizing and scrolling.
  await evaluate(()=>document.querySelector('.normal-workspace .hand-pieces button:not(:disabled)').click());
  await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace .hand-pieces button.selected')&&!!document.querySelector('.normal-workspace .square.legal')),'normal hand selection');
  await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を入力','.normal-review-methods button');await click('指し手の入力へ','.manual-kifu-actions button');await inspect('manual','.manual-kifu-board');
  await home();await click('研究モード','.mobile-home-menu button');await click('未分類','.research-folder-entries button');await click('持ち駒確認','.open-research');await inspect('research','.research-workspace');
  const reader=await form('/register',{id:'hand-reader',name:'持ち駒閲覧',password:'Reader-secret',passphrase:'fixture-invite-code'});
  const [readerName,readerValue]=reader.cookie.split('=');await send('Network.setCookie',{name:readerName,value:readerValue,url:origin});
  await home();await click('研究モード','.mobile-home-menu button');await click('公開フォルダー','.research-library-tabs button');await click('持ち駒確認','.research-public-open');await inspect('public','.research-workspace');
  await send('Network.setCookie',{name,value,url:origin});
  await home();await click('次の一手','.mobile-home-menu button');await click('この条件で出題');await inspect('next','.next-board-column');
  await home();await click('次の一手','.mobile-home-menu button');await click('必死問題','[aria-label="次の一手の問題形式"] button');await click('この条件で出題');await inspect('hisshi','.hisshi-practice');
  await home();await click('詰将棋','.mobile-home-menu button');await until(()=>evaluate(()=>!!document.querySelector('.tsume-mobile-mate-options button:not(:disabled)')),'tsume counts');
  await click('選択解除','.tsume-choice-tools button');await click('1','.tsume-mobile-mate-options button');await click('この条件でランダム出題');await inspect('tsume','.tsume-problem');
  for(const [mode,label] of [['PCと対戦','pc'],['終盤道場','dojo']]){
    await home();await click(mode,'.mobile-home-menu button');await inspect(label,'.pc-match-board');
  }
  // The position editor uses its own hand renderer and must use the same row.
  await home();await evaluate((id,sfen)=>{localStorage.removeItem(`user:${id}:shogi-pc-match-v1`);localStorage.setItem(`user:${id}:shogi-pc-match-settings-v1`,JSON.stringify({initialSfen:'custom',customSfen:sfen,playerSide:'black',seconds:1,blunder:0}));},owner.id,sfen);
  await home();await click('PCと対戦','.mobile-home-menu button');
  await until(()=>evaluate(()=>!!document.querySelector('.pc-match-setup>label select')),'pc settings');
  await evaluate(()=>{const select=document.querySelector('.pc-match-setup>label select');select.value='custom';select.dispatchEvent(new Event('change',{bubbles:true}));});
  await until(()=>evaluate(()=>!!document.querySelector('.pc-position-editor .board-grid')),'position editor');
  await click('詳細設定・駒の追加','.pc-position-editor summary');
  await input('.pc-position-editor input[placeholder="局面データを貼り付け"]',sfen);await click('局面を読み込む','.pc-position-editor button');
  await until(()=>evaluate(()=>document.querySelectorAll('.pc-position-editor .hand-pieces button').length===14),'editor hand fixture');
  await click('詳細設定・駒の追加','.pc-position-editor summary');
  await inspect('position-editor','.pc-position-editor');
  writeFileSync(join(process.env.BROWSER_CAPTURE_DIR||dir,'hand-metrics.json'),JSON.stringify(results,null,2));
});
