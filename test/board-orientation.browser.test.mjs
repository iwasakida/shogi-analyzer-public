import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {exportJKFString,importKIF} from 'tsshogi';
import {startServer} from './helpers/server.mjs';

test('棋譜ファイルを一括で読み込み、正常な棋譜を履歴に残す', {skip:process.env.TEST_BROWSER!=='1',timeout:60_000}, async t => {
  const {dir,origin,form,data}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const page=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await page.send('Network.setCookie',{name,value,url:origin});
  const fixture=readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8');

  for(const width of [1280,375]) {
    await page.send('Emulation.setDeviceMetricsOverride',{width,height:812,deviceScaleFactor:1,mobile:width<721});
    await page.home();
    await page.click('自由検討','.mobile-home-menu button');
    const first=fixture.replace('テスト先手',`先手の棋譜${width}`);
    const second=importKIF(fixture.replace('テスト先手',`後手の棋譜${width}`));
    assert(!(second instanceof Error));
    await page.evaluate((first,second,retry) => {
      if(retry) {
        const fetch=window.fetch;
        window.fetch=(input,options) => {
          if(input==='/api/kifu-history-v2' && options?.method==='POST') {
            window.fetch=fetch;
            return Promise.reject(new TypeError('Test connection failure'));
          }
          return fetch(input,options);
        };
      }
      const field=document.querySelector('[aria-label="棋譜ファイルを開く"]');
      if(!field.multiple) throw new Error('ファイル入力が複数選択に対応していません');
      const files=new DataTransfer();
      for(const [text,name] of [['{}','不正.jkf'],[first,'先手.kif'],[second,'後手.jkf'],[first,'重複.kif']]) files.items.add(new File([text],name));
      field.files=files.files;
      field.dispatchEvent(new Event('change',{bubbles:true}));
    }, first, exportJKFString(second), width===375);
    await until(()=>page.evaluate(width=>document.querySelector('.review-player-names')?.textContent.includes(`先手の棋譜${width}`) &&
      document.querySelector('.normal-review-message')?.textContent.includes('2局の棋譜を読み込みました。 読み込めなかったファイル：不正.jkf'),width),'最初に読めた棋譜と読み込み結果');
    if(width===375) await until(()=>page.evaluate(()=>document.querySelector('.normal-review-message')?.textContent.includes('未送信は2局')),'未送信の案内');
    await until(async()=> (await data(owner,'/api/kifu-history-v2')).filter(game=>game.blackName?.endsWith(String(width))).length===2,'重複を除いて両方の棋譜を保存');
    await page.click('検討を開始','.normal-review-start');
    await until(()=>page.evaluate(()=>Boolean(document.querySelector('.normal-workspace'))),'読み込んだ棋譜で検討を開始');
  }
});

test('board orientation: research persistence, previews and personal kifu',{skip:process.env.TEST_BROWSER!=='1',timeout:90_000},async(t)=>{
  const {dir,origin,form,request,data}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    const board = async (scope,flipped,name) => {
      await until(()=>evaluate((scope,flipped,name)=>{const b=document.querySelector(scope+' .board-wrap');return b&&b.classList.contains('flipped')===flipped&&b.querySelector('.square')?.dataset.square===(flipped?'19':'91')&&(!name||b.querySelector('.hand-bottom .hand-owner strong')?.textContent===name);},scope,flipped,name),'board orientation: '+scope+' '+flipped+' '+(name||''));
    };
    const library = async () => {await home();await click('研究モード','.mobile-home-menu button');await click('マイフォルダー','.research-library-tabs button');await click('未分類','.research-folder-entries button');await until(()=>evaluate(()=>!!document.querySelector('.open-research')),'research list');};
    const openStudy = async name => {await library();await click(name,'.open-research');await until(()=>evaluate(()=>!!document.querySelector('.research-workspace')),'research workspace');};
    const preview = async (selector,flipped,label) => {
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await evaluate(selector=>document.querySelector(selector).scrollIntoView({block:'center'}),selector);
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const point=await evaluate(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};},selector);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',...point});
      await until(()=>evaluate(flipped=>{const p=document.querySelector('.research-start-preview');return p&&p.querySelector('.research-start-hand:last-child')?.textContent.includes(flipped?'後手':'先手')&&p.querySelectorAll('.research-start-cell').length===81;},flipped),'preview orientation: '+label);
      if(label.startsWith('research-'))assert.equal(await evaluate(index=>document.querySelectorAll('.research-start-preview .research-start-cell')[index].textContent,flipped?8:72),'飛','preview pieces rotate with the saved view');
      await capture(label);
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      await until(()=>evaluate(()=>!document.querySelector('.research-start-preview')),'preview closes');
    };
    const startSfen='4k4/9/9/9/9/9/9/9/R3K4 b - 1';
    const created=await request(owner,'/api/research','POST',{name:'Study A',startSfen,boardFlipped:false});assert.equal(created.status,201);const a=await created.json();
    const b=await(await request(owner,'/api/research','POST',{name:'Study B',startSfen,boardFlipped:false})).json();
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await openStudy('Study A');await board('.research-workspace',false);
    await click('盤面反転','.research-workspace .board-toolbar button');await board('.research-workspace',true);
    await until(async()=>(await data(owner,'/api/research/'+a.id)).boardFlipped===true,'toolbar flip persisted');
    await openStudy('Study B');await board('.research-workspace',false);
    await openStudy('Study A');await board('.research-workspace',true);
    await click('反転','.research-board-controls button');await board('.research-workspace',false);
    await until(async()=>(await data(owner,'/api/research/'+a.id)).boardFlipped===false,'navigation flip persisted');
    await evaluate(()=>document.activeElement?.blur());
    await send('Input.dispatchKeyEvent',{type:'keyDown',key:'f',code:'KeyF',text:'f'});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'f',code:'KeyF'});
    await board('.research-workspace',true);await until(async()=>(await data(owner,'/api/research/'+a.id)).boardFlipped===true,'keyboard flip persisted');
    await evaluate(()=>{const originalFetch=window.fetch.bind(window);window.fetch=async(url,init)=>{const response=await originalFetch(url,init);if(String(url).includes('/nodes/')&&init?.method==='PATCH'){window.nodeResponseHeld=true;await new Promise(resolve=>window.releaseNodeResponse=resolve);}return response;};});
    await click('メモ','.research-memo-button');await input('.research-comment-popup textarea','Memo saved before the flip');
    await until(()=>evaluate(()=>window.nodeResponseHeld),'memo response held after server save');
    await click('盤面反転','.research-workspace .board-toolbar button');await board('.research-workspace',false);
    await until(async()=>(await data(owner,'/api/research/'+a.id)).boardFlipped===false,'flip saved while older memo response is in transit');
    await evaluate(()=>window.releaseNodeResponse());
    await evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
    await board('.research-workspace',false);
    await click('','[aria-label="局面メモを閉じる"]');
    await click('盤面反転','.research-workspace .board-toolbar button');await board('.research-workspace',true);
    await until(async()=>(await data(owner,'/api/research/'+a.id)).boardFlipped===true,'flip after memo');
    await library();await preview('.open-research',true,'research-saved-preview');
    await openStudy('Study A');await board('.research-workspace',true);
    // A delayed save must finish before reopening; earlier replies must not undo later flips.
    await evaluate(()=>{const fetchOriginal=window.fetch.bind(window);window.fetch=async(url,init)=>{if(String(url).includes('/api/research/')&&init?.method==='PATCH'&&JSON.parse(init.body).boardFlipped!==undefined)await new Promise(resolve=>setTimeout(resolve,300));return fetchOriginal(url,init);};});
    await click('反転','.research-board-controls button');await board('.research-workspace',false);
    await click('盤面反転','.research-workspace .board-toolbar button');await board('.research-workspace',true);
    await click('棋譜一覧に戻る','.app-menu-button');await click('Study A','.open-research');await board('.research-workspace',true);
    assert.equal((await data(owner,'/api/research/'+a.id)).boardFlipped,true);
    await library();await click('','[aria-label="Study Aの操作メニュー"]');await click('複製','.research-folder-menu button');await board('.research-workspace',true);
    const copy=(await data(owner,'/api/research')).find(p=>p.name==='Study A（複製）');assert.equal(copy.boardFlipped,true);
    for(const width of [1440,390]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
      await openStudy('Study B');await board('.research-workspace',false);
      await openStudy('Study A');await board('.research-workspace',true);
      await capture('research-reopened-'+width);
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await home();await click('研究モード','.mobile-home-menu button');
    await click('棋譜検索','.research-library-tabs button');
    await click('マイフォルダー','.research-scope-options button');
    await input('.research-public-tools input','Study B');
    await until(()=>evaluate(()=>document.querySelectorAll('.research-search-results button').length===1),'private search result');
    await preview('.research-search-results button',false,'research-private-search-preview');
    assert.equal((await request(owner,'/api/public-research','POST',{projectId:a.id})).status,201);
    const guest=await form('/register',{id:'orientation-reader',name:'Reader',password:'Reader-secret',passphrase:'fixture-invite-code'}),[guestName,guestValue]=guest.cookie.split('=');
    await send('Network.setCookie',{name:guestName,value:guestValue,url:origin});
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await home();await click('研究モード','.mobile-home-menu button');
    await click('棋譜検索','.research-library-tabs button');
    await click('公開フォルダー','.research-scope-options button');
    await input('.research-public-tools input','Study A');
    await until(()=>evaluate(()=>document.querySelectorAll('.research-search-results button').length===1),'public search result');
    await preview('.research-search-results button',true,'research-public-search-preview');
    await click('公開フォルダー','.research-library-tabs button');
    await until(()=>evaluate(()=>!!document.querySelector('.research-public-grid .research-public-open .research-kifu-title')),'public card');
    await preview('.research-public-grid .research-public-open',true,'research-public-preview');
    await click('Study A','.research-public-open');await board('.research-workspace',true);
    await click('盤面反転','.research-workspace .board-toolbar button');await board('.research-workspace',false);
    await click('公開一覧へ戻る','.app-menu-button');await click('Study A','.research-public-open');await board('.research-workspace',true);
    assert.equal((await data(owner,'/api/research/'+a.id)).boardFlipped,true,'public reader cannot change owner orientation');
    await send('Network.setCookie',{name,value,url:origin});
    await home();await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');
    for(const [i,name]of ['オーナー','SampleWarsName','棋譜用の名前'].entries()){
      const selector=`input[aria-label="本人の対局名 ${i+1}"]`;
      await evaluate(selector=>document.querySelector(selector).focus(),selector);
      await input(selector,name);
      await evaluate(selector=>document.querySelector(selector).blur(),selector);
    }
    await until(()=>evaluate(id=>JSON.parse(localStorage.getItem(`user:${id}:shogi-settings`)).userPreferences.playerName.includes('棋譜用の名前'),owner.id),'player names saved');
    await until(async()=>(await data(owner,'/api/practice-settings'))['shogi-player-names-v1']==='オーナー\nSampleWarsName\n棋譜用の名前','player names synchronized');
    await evaluate(id=>{localStorage.removeItem(`user:${id}:shogi-settings`);localStorage.removeItem(`user:${id}:shogi-player-names-v1`);},owner.id);
    await home();await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');
    await until(()=>evaluate(()=>[...document.querySelectorAll('.player-name-fields input')].map(input=>input.value).join('\n').replace(/\n+$/,'')==='オーナー\nSampleWarsName\n棋譜用の名前'),'player names restored on a fresh device');
    const original=readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8');
    const checkPhoneBoard=()=>evaluate(()=>{
      const grid=document.querySelector('.normal-workspace .board-grid');
      const {x,y,width,height}=grid.getBoundingClientRect();
      const labelsFit=[...grid.querySelectorAll('.rank-label')].every(label=>{
        const {left,right}=label.getBoundingClientRect();
        return left>=2&&right<=innerWidth-2;
      });
      const piecesFit=[...grid.querySelectorAll('.piece')].every(piece=>{
        const glyph=document.createRange();
        glyph.selectNodeContents(piece);
        const text=glyph.getBoundingClientRect();
        const shape=piece.getBoundingClientRect();
        return text.width<=shape.width*.8&&text.height<=shape.height*.8;
      });
      return {geometry:[x,y,width,height],labelsFit,piecesFit};
    });
    for(const [width,blackName,whiteName,flipped] of [[1440,'SampleWarsName','相手',false],[390,'相手','棋譜用の名前',true]]) {
      const self=flipped?whiteName:blackName,fixture=original.replace('テスト先手',blackName).replace('テスト後手',whiteName);
      const mobile=width<721;
      await send('Emulation.setDeviceMetricsOverride',{width,height:mobile?675:900,deviceScaleFactor:1,mobile});
      await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を貼り付け','.normal-review-methods button');await input('.clipboard-fallback textarea',fixture);await click('棋譜を読み込む','.clipboard-fallback button');
      await until(()=>evaluate(()=>!document.querySelector('.clipboard-fallback')),'kifu imported');
      assert(await evaluate(flipped=>document.querySelector('.normal-review-preview .research-start-hand:last-child').textContent.includes(flipped?'後手':'先手'),flipped),'normal menu preview places self at bottom');
      await capture('normal-preview-'+width);
      await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
      const beforeFlip=mobile?await checkPhoneBoard():null;
      await click('盤面反転','.normal-workspace .board-toolbar button');await board('.normal-workspace',!flipped);
      if(beforeFlip){
        const [,,boardWidth,boardHeight]=beforeFlip.geometry;
        assert(boardWidth>=width-30&&Math.abs(boardWidth-boardHeight)<1,'the board fills the width of a short phone screen');
        assert(beforeFlip.labelsFit&&beforeFlip.piecesFit,'rank labels and piece glyphs fit');
        assert.deepEqual(await checkPhoneBoard(),beforeFlip,'flipping keeps geometry and legibility');
      }
      await home();await click('自由検討','.mobile-home-menu button');await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
      await home();await click('自由検討','.mobile-home-menu button');await click('棋譜履歴','.normal-review-methods button');
      const selector='.history-entry-open';
      // The latest imported game is first; history uses the same identity and orientation policy.
      await preview(selector,flipped,'history-preview-'+width);
      await click(self,selector);await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
      if(width<721){await click('その他','.app-more-button');await click('お気に入りに追加','.mobile-sheet-grid button');}
      else await click('お気に入りに追加','.save-kifu-button');
      await click('お気に入りに追加','.save-kifu-dialog .confirm');
      await until(()=>evaluate(()=>!document.querySelector('.save-kifu-dialog')),'favorite saved');
      await home();await click('自由検討','.mobile-home-menu button');await click('お気に入りの棋譜','.normal-review-methods button');await click(self,'.saved-kifu-entry button');await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
      await home();await click('自由検討','.mobile-home-menu button');await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
      await capture('normal-self-bottom-'+width);
      await home();await click('自由検討','.mobile-home-menu button');
      await evaluate(text=>{const files=new DataTransfer();files.items.add(new File([text],'personal-view.kif',{type:'text/plain'}));const field=document.querySelector('[aria-label="棋譜ファイルを開く"]');field.files=files.files;field.dispatchEvent(new Event('change',{bubbles:true}));},fixture);
      await until(()=>evaluate(self=>document.querySelector('.review-player-names')?.textContent.includes(self),self),'file imported');
      await click('検討を開始','.normal-review-start');await board('.normal-workspace',flipped,self);
    }
    // The previous game is viewed from white; an unrelated game defaults to black.
    await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を貼り付け','.normal-review-methods button');
    await input('.clipboard-fallback textarea',original);await click('棋譜を読み込む','.clipboard-fallback button');
    await until(()=>evaluate(()=>!document.querySelector('.clipboard-fallback')),'unrelated kifu imported');
    assert(await evaluate(()=>document.querySelector('.normal-review-preview .research-start-hand:last-child').textContent.includes('先手')),'unrelated game preview places black at bottom');
    await click('検討を開始','.normal-review-start');await board('.normal-workspace',false,'テスト先手');
    await click('盤面反転','.normal-workspace .board-toolbar button');await board('.normal-workspace',true,'テスト後手');
    console.log('Verified research toolbar, navigation and keyboard flips; separate studies; quick reopen; reload; duplicate; private/public previews; public reader; normal paste, restore, history and favorites; 1440px and 390px.');

});

test('manual kifu board stays in place while entering moves and flipping',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async(t)=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});

  const measure=()=>evaluate(()=>{
    const rect=document.querySelector('.manual-kifu-board .board-grid').getBoundingClientRect();
    return [rect.x,rect.y,rect.width,rect.height];
  });
  for(const [width,height] of [[1440,900],[375,812],[434,943]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<720});
    await home();
    await click('自由検討','.mobile-home-menu button');
    await click('棋譜を入力','.normal-review-methods button');
    await click('指し手の入力へ','.manual-kifu-actions button');
    const initial=await measure();
    await click('','.manual-kifu-board [data-square="77"]');
    await click('','.manual-kifu-board [data-square="76"]');
    await until(()=>evaluate(()=>document.querySelector('.manual-kifu-turn')?.textContent.startsWith('後手')),'white to move');
    assert.deepEqual(await measure(),initial);
    await click('盤面反転','.manual-kifu-board .board-toolbar button');
    await until(()=>evaluate(()=>!!document.querySelector('.manual-kifu-board .board-wrap.flipped')),'flipped');
    assert.deepEqual(await measure(),initial);
    await click('一手戻す','.manual-kifu-actions button');
    assert.deepEqual(await measure(),initial);
  }
});
