import test from 'node:test';
import assert from 'node:assert/strict';
import {Position} from 'tsshogi';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('variation map traces the main line and the selected branch',{skip:process.env.TEST_BROWSER!=='1',timeout:90_000},async(t)=>{
  const {dir,origin,form,request}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home,capture}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const startSfen=new Position().sfen;
  const created=await request(owner,'/api/research','POST',{name:'Route study',startSfen,boardFlipped:false});
  assert.equal(created.status,201);
  const project=await created.json();
  const nodes=new Map();
  for(const moves of [['7g7f','3c3d'],['5g5f'],['2g2f','8c8d'],['2g2f','3c3d','2f2e']]){
    const position=Position.newBySFEN(startSfen);
    let parentId=project.rootNodeId;
    for(const [index,moveUsi] of moves.entries()){
      assert(position.doMove(position.createMoveByUSI(moveUsi)));
      const response=await request(owner,`/api/research/${project.id}/nodes`,'POST',{
        parentId,moveUsi,moveDisplay:moveUsi,sfen:position.sfen,ply:index+1,turn:index%2?'black':'white',
      });
      assert([200,201].includes(response.status));
      const {node}=await response.json();
      parentId=node.id;
      nodes.set(moves.slice(0,index+1).join(' '),parentId);
    }
  }
  const card=moves=>`[data-variation-node="${moves?nodes.get(moves):project.rootNodeId}"]`;
  const select=moves=>click('',card(moves));
  for (const [moves, comment] of [['7g7f', 'メモ一'], ['7g7f 3c3d', 'メモ二']]) {
    const response = await request(owner, `/api/research/${project.id}/nodes/${nodes.get(moves)}`, 'PATCH', {comment});
    assert.equal(response.status, 200);
  }
  const rootPreview = (await (await request(owner, '/api/research')).json()).find(item => item.id === project.id).preview;
  assert.equal(rootPreview.ply, 0);
  assert.equal((await request(owner, '/api/public-research', 'POST', {projectId: project.id})).status, 201);
  const publishedPreview = (await (await request(owner, '/api/public-research')).json()).find(item => item.projectId === project.id).project.preview;
  assert.deepEqual(publishedPreview, rootPreview);
  const edge=moves=>evaluate(selector=>{
    const node=document.querySelector(selector), branch=node?.closest('.variation-child');
    if(!branch)return null;
    const line=getComputedStyle(branch,'::before');
    const junction=branch.querySelector(':scope>.variation-junction');
    const turn= junction && {
      above:getComputedStyle(junction,'::before').borderLeftStyle,
      below:getComputedStyle(junction,'::after').borderLeftStyle,
    };
    const scale=node.closest('.variation-map-canvas').getBoundingClientRect().width/node.closest('.variation-map-canvas').offsetWidth;
    const centerError=Math.abs(branch.getBoundingClientRect().top+parseFloat(line.top)*scale-(node.getBoundingClientRect().top+node.getBoundingClientRect().height/2));
    return {route:branch.dataset.route??null,style:line.borderTopStyle,width:line.borderTopWidth,color:line.borderTopColor,turn,centerError};
  },card(moves));
  const assertEdge=async(moves,route,style,width)=>{
    const line=await edge(moves);
    assert.deepEqual([line?.route,line?.style,line?.width],[route,style,width],moves);
    assert(line.centerError<1,moves+' connects at the center of its card');
    return line;
  };

  for(const [width,height,night] of [[1440,900,false],[375,812,false],[434,943,true],[812,375,true]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    assert.equal((await request(owner,`/api/research/${project.id}/selection`,'POST',{nodeId:project.rootNodeId})).status,200);
    await home();
    await click('研究モード','.mobile-home-menu button');
    await click('マイフォルダー','.research-library-tabs button');
    await click('未分類','.research-folder-entries button');
    await click('Route study','.open-research');
    if(width<720)await click('棋譜・分岐','.research-tabs button');
    await until(()=>evaluate(selector=>!!document.querySelector(selector),card('7g7f 3c3d')),'full main line is initially visible');
    await select('7g7f');
    await click('メモ', '.research-memo-button');
    await until(()=>evaluate(()=>document.querySelector('.research-comment-popup')?.textContent.includes('メモ一')),'first memo');
    await evaluate(()=>{
      window.memoBefore = document.querySelector('.research-comment-popup');
      window.memoRemoved = false;
      window.memoObserver = new MutationObserver(() => { if (!window.memoBefore.isConnected) window.memoRemoved = true; });
      window.memoObserver.observe(document.body, {childList:true, subtree:true});
      document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
    });
    await until(()=>evaluate(()=>document.querySelector('.research-comment-popup')?.textContent.includes('メモ二')),'second memo');
    assert(await evaluate(()=>{window.memoObserver.disconnect();return !window.memoRemoved && document.querySelector('.research-comment-popup') === window.memoBefore;}), 'adjacent memos retain the same card');
    assert.equal(await evaluate(()=>document.querySelector('.research-comment-popup-header span')?.textContent ?? ''), '');
    await click('', '[aria-label="局面メモを閉じる"]');
    await evaluate(()=>document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true})));
    await until(()=>evaluate(()=>!document.querySelector('.research-comment-popup')),'memo remains hidden');
    await evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
    assert.equal(await evaluate(()=>!!document.querySelector('.research-comment-popup')), false);
    await click('メモ', '.research-memo-button');
    await until(()=>evaluate(()=>document.querySelector('.research-comment-popup')?.textContent.includes('メモ一')),'memo reopened');
    await evaluate(night=>document.documentElement.classList.toggle('theme-night',night),night);
    const main=await assertEdge('7g7f','main','solid','4px');
    await assertEdge('7g7f 3c3d','main','solid','4px');
    await assertEdge('2g2f',null,'solid','2px');
    await select('2g2f');
    await select('2g2f 3c3d');
    await select('2g2f 3c3d 2f2e');
    const selected=await assertEdge('2g2f','selected','dashed','3px');
    assert.notEqual(main.color,selected.color);
    assert.equal(selected.turn.above,'dashed');
    assert.equal((await assertEdge('5g5f',null,'solid','2px')).turn.below,'dashed');
    assert.equal((await assertEdge('2g2f 3c3d','selected','dashed','3px')).turn.above,'dashed');
    await assertEdge('2g2f 3c3d 2f2e','selected','dashed','3px');
    await assertEdge('2g2f 8c8d',null,'solid','2px');
    await assertEdge('7g7f 3c3d','main','solid','4px');
    await evaluate(()=>{
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));
      document.querySelector('.variation-map-legend').scrollIntoView({block:'center'});
    });
    await evaluate(()=>new Promise(resolve=>setTimeout(resolve,170)));
    await capture(`variation-routes-${width}`);
    await select('7g7f');
    await assertEdge('2g2f',null,'solid','2px');
    await assertEdge('2g2f 3c3d 2f2e',null,'solid','2px');
  }
});

test('creates a study with multiple branches from a book file',{skip:process.env.TEST_BROWSER!=='1',timeout:90_000},async(t)=>{
  const {dir,origin,form,data}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home,input,capture}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const position=new Position();
  const start=position.getSFEN(1);
  assert(position.doMove(position.createMoveByUSI('7g7f')));
  const white=position.getSFEN(2);

  for(const [width,height,whiteStart] of [[1440,900,false],[375,812,true],[812,375,false]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<720});
    const path=join(dir,`book-${width}.db`);
    await writeFile(path,`#YANEURAOU-DB2016 1.00\nsfen ${start}\n7g7f none 10 22 30\n2g2f none 20 30 12\nsfen ${white}\n3c3d none 10 15 7\n8c8d none 5 15 2\n`);
    await home();
    await click('研究モード','.mobile-home-menu button');
    await click('新しい研究','.research-list-primary .new-research');
    await click('定跡ファイル','.create-research-dialog button');
    const {root}=await send('DOM.getDocument');
    const {nodeId}=await send('DOM.querySelector',{nodeId:root.nodeId,selector:'.research-book-input input[type="file"]'});
    await send('DOM.setFileInputFiles',{nodeId,files:[path]});
    if(whiteStart)await input('.research-book-input input:not([type])',white);
    if(width!==812){
      await click('取り込む範囲を確認','.research-book-input button');
      await until(()=>evaluate(()=>document.querySelector('.research-book-input [role="status"]')?.textContent.includes('取り込みます')),'book preview');
      assert.equal(await evaluate(()=>document.querySelector('.research-book-input [role="status"]').textContent.includes('後手番')),whiteStart);
    }
    if(width===1440){
      await input('.research-book-input input[type="number"]','1');
      assert.equal(await evaluate(()=>!!document.querySelector('.research-book-input [role="status"]')),false);
    }
    assert.equal(await evaluate(()=>document.querySelector('.create-research-dialog .primary').disabled),false);
    assert(await evaluate(()=>{
      const dialog=document.querySelector('.create-research-dialog').getBoundingClientRect();
      return dialog.left>=0&&dialog.right<=innerWidth+1&&dialog.top>=0&&dialog.bottom<=innerHeight+1;
    }),'the import dialog fits the viewport');
    await evaluate(()=>document.querySelector('.create-research-dialog .primary').scrollIntoView({block:'nearest'}));
    await capture(`research-book-${width}`);
    await click('研究を作成','.create-research-dialog .primary');
    await until(()=>evaluate(()=>document.querySelector('.variation-card.selected')?.textContent.includes('開始局面')),'opens the imported study at its root');
    const study=(await data(owner,'/api/research')).find(item=>item.name===`book-${width}`);
    assert(study);
    const saved=await data(owner,`/api/research/${study.id}`);
    assert.equal(saved.startSfen,whiteStart?white:start);
    assert.equal(saved.nodes[saved.rootNodeId].childIds.length,2);
    assert.equal(Object.keys(saved.nodes).length,whiteStart||width===1440?3:5);
  }
});

// 研究モード（PC）: 盤と変化マップの境目を動かして盤の列を広げると、盤も大きくなる。盤は列の幅と画面の高さの両方に収まる。
test('research board grows with its column and fits the viewport height',{skip:process.env.TEST_BROWSER!=='1',timeout:90_000},async(t)=>{
  const {dir,origin,form,request}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  const created=await request(owner,'/api/research','POST',{name:'Size study',startSfen:'lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1',boardFlipped:false});
  assert.equal(created.status,201);
  const measure=()=>evaluate(()=>{
    const ws=document.querySelector('.research-workspace'),panel=ws.querySelector('.board-panel'),grid=panel.querySelector('.board-grid');
    const p=panel.getBoundingClientRect(),g=grid.getBoundingClientRect();
    const bottom=Math.max(...[...panel.children].map(el=>el.getBoundingClientRect().bottom));
    return {panelWidth:p.width,panelBottom:p.bottom,board:g.width,square:Math.abs(g.width-g.height)<2,contentBottom:bottom,viewport:innerHeight,overflowX:g.right>p.right+1};
  });
  for(const [width,height,night] of [[2000,1050,false],[1440,900,false],[2000,1050,true]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
    await home();await click('研究モード','.mobile-home-menu button');await click('マイフォルダー','.research-library-tabs button');await click('未分類','.research-folder-entries button');
    await until(()=>evaluate(()=>!!document.querySelector('.open-research')),'research list');await click('Size study','.open-research');
    await until(()=>evaluate(()=>!!document.querySelector('.research-workspace .board-grid')),'research workspace');
    await evaluate(night=>document.documentElement.classList.toggle('theme-night',night),night);
    const sizes=[];
    for(const percent of [30,40,50]){
      await evaluate(percent=>document.querySelector('.research-workspace').style.setProperty('--research-board-width',percent+'%'),percent);
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      sizes.push({percent,...await measure()});
    }
    console.log(width,height,night?'night':'day',JSON.stringify(sizes.map(({percent,board,panelBottom,contentBottom})=>({percent,board:Math.round(board),spare:Math.round(panelBottom-contentBottom)}))));
    for(const s of sizes){assert.ok(s.square,'square board');assert.ok(!s.overflowX,`board fits its column at ${s.percent}%`);assert.ok(s.contentBottom<=s.panelBottom+1,`board panel fits the viewport at ${s.percent}%`);}
    // 列を広げたら、高さに余裕がある限り盤も大きくなる
    assert.ok(sizes[1].board>sizes[0].board+20||sizes[0].contentBottom>=sizes[0].panelBottom-40,`board grows 30%→40% (${sizes[0].board}→${sizes[1].board})`);
    // A position without branches retains the space for the branch controls.
    const widest=sizes[2];assert.ok(widest.panelBottom-widest.contentBottom<50||widest.board>=widest.panelWidth-40,`little unused height at 50% (${widest.panelBottom-widest.contentBottom}px)`);
  }
});

test('research replay keeps the board still across turns, branches, and flips',{skip:process.env.TEST_BROWSER!=='1',timeout:90_000},async(t)=>{
  const {dir,origin,form,request,data}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home,capture}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const startSfen='4k4/9/9/9/4p4/4R4/9/9/4K4 b - 1';
  const created=await request(owner,'/api/research','POST',{name:'Replay layout',startSfen,boardFlipped:false});
  assert.equal(created.status,201);
  const project=await created.json();
  for(const moveUsi of ['5f5e','5f6f']){
    const position=Position.newBySFEN(startSfen);
    assert(position.doMove(position.createMoveByUSI(moveUsi)));
    const branch=await request(owner,`/api/research/${project.id}/nodes`,'POST',{
      parentId:project.rootNodeId,moveUsi,moveDisplay:moveUsi,sfen:position.sfen,ply:1,turn:'white',
    });
    assert.equal(branch.status,201);
  }
  assert.equal((await request(owner,`/api/research/${project.id}/selection`,'POST',{nodeId:project.rootNodeId})).status,200);

  const dimensions=[[1100,810],[1200,810],[1280,810],[1440,786],[1920,990],[820,900],[375,812],[434,943],[812,375],[932,430]];
  const measure=(scope='.research-workspace')=>evaluate(async scope=>{
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const grid=document.querySelector(scope+' .board-grid');
    const {x,y,width,height}=grid.getBoundingClientRect();
    const letteringFits=[...grid.querySelectorAll('.piece')].every(piece=>{
      const glyph=document.createRange();
      glyph.selectNodeContents(piece);
      const text=glyph.getBoundingClientRect(),shape=piece.getBoundingClientRect();
      return text.width<=shape.width*.8&&text.height<=shape.height*.8;
    });
    const ranksFit=[...grid.querySelectorAll('.rank-label')].every(label=>{
      const bounds=label.getBoundingClientRect();
      return bounds.left>=0&&bounds.right<=innerWidth+1&&bounds.width>0;
    });
    return {x,y,width,height,ranksFit,letteringFits,firstSquare:grid.querySelector('.square').dataset.square};
  },scope);
  const geometry=({x,y,width,height})=>[x,y,width,height].map(value=>Math.round(value*100)/100);
  const failures=[];
  for(const [width,height] of dimensions){
    const mobile=width<=900||height<=500;
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
    await send('Emulation.setTouchEmulationEnabled',{enabled:mobile});
    await home();
    await click('研究モード','.mobile-home-menu button');
    await click('マイフォルダー','.research-library-tabs button');
    await click('未分類','.research-folder-entries button');
    await click('Replay layout','.open-research');
    await until(()=>evaluate(()=>document.querySelectorAll('.research-branch-chooser button').length===2),'branching start');
    const initial=await measure();
    await until(()=>evaluate(()=>!!document.querySelector('.research-panel .variation-map-shell')),'variation map loaded');
    const loaded=await measure();
    await click('5f5e','.research-branch-chooser button');
    await until(()=>evaluate(()=>!document.querySelector('.research-branch-chooser')),'single line');
    const afterMove=await measure();
    if(width<=720||height<=500){
      await click('⋯','.research-mobile-more summary');
      await click('盤面を反転','.research-mobile-more-menu button');
    }else{
      await click('盤面反転','.research-workspace .board-toolbar button');
    }
    const flipped=await measure();
    assert.notEqual(flipped.firstSquare,initial.firstSquare,'pieces turn with the board');
    const visibleControl=width<=720||height<=500?'.research-mobile-bar':'.research-board-controls';
    await click('',visibleControl+' [aria-label="1手戻る"]');
    await until(()=>evaluate(()=>!!document.querySelector('.research-branch-chooser')),'return to branch');
    const afterBack=await measure();
    const samples=[initial,loaded,afterMove,flipped,afterBack].map(geometry);
    if(width===1440){
      await click('変化マップ表示','.research-map-toggle');
      samples.push(geometry(await measure()));
      await click('通常表示','.research-map-toggle');
      await click('メモ','.research-memo-button');
      await until(()=>evaluate(()=>!!document.querySelector('.research-comment-popup')),'memo opened');
      samples.push(geometry(await measure()));
      await click('×','.research-comment-popup-header button');
      await until(()=>evaluate(()=>!document.querySelector('.research-comment-popup')),'memo closed');
      samples.push(geometry(await measure()));
    }
    if(width===375){
      await click('棋譜・分岐','.research-tabs button');
      await until(()=>evaluate(()=>!!document.querySelector('.research-panel.sheet-half')),'research sheet expanded');
      samples.push(geometry(await measure()));
    }
    if([1440,820,375].includes(width)){
      await click('開始局面','.variation-card.selected');
      await click('開始局面を編集','.research-map-action-menu button');
      await until(()=>evaluate(()=>!!document.querySelector('.research-workspace.start-editing')),'start editor opened');
      samples.push(geometry(await measure()));
      await click('キャンセル','.start-position-actions button');
      await until(()=>evaluate(()=>!document.querySelector('.research-workspace.start-editing')),'start editor closed');
      samples.push(geometry(await measure()));
    }
    if(width===812){
      await evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
      const scrolled=geometry(await measure());
      await capture('research-landscape-branches');
      await click('5f5e','.research-branch-chooser button');
      await until(()=>evaluate(()=>!document.querySelector('.research-branch-chooser')),'branch collapses after scrolling');
      assert.deepEqual(geometry(await measure()),scrolled,'branch selection retains the scroll position in landscape');
      await click('',visibleControl+' [aria-label="1手戻る"]');
      await evaluate(()=>window.scrollTo(0,0));
    }
    if(width===1440||width===375)console.log(`Replay at ${width}×${height}: ${JSON.stringify(samples)}`);
    assert(initial.letteringFits&&flipped.letteringFits,`piece text fits at ${width}×${height}`);
    assert(initial.ranksFit&&flipped.ranksFit,`rank labels fit at ${width}×${height}`);
    assert(samples.every(([, ,w,h])=>w>0&&Math.abs(w-h)<0.5),`the board stays square at ${width}×${height}`);
    if(samples.some(sample=>sample.some((value,i)=>Math.abs(value-samples[0][i])>0.5))){
      failures.push({viewport:[width,height],samples});
    }
    assert.equal((await request(owner,`/api/research/${project.id}`,'PATCH',{boardFlipped:false})).status,200);
  }
  assert.equal((await request(owner,'/api/public-research','POST',{projectId:project.id})).status,201);
  const reader=await form('/register',{id:'replay-reader',name:'Replay reader',password:'Reader-secret',passphrase:'fixture-invite-code'});
  const [readerName,readerValue]=reader.cookie.split('=');
  await send('Network.setCookie',{name:readerName,value:readerValue,url:origin});
  for(const width of [1440,375]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:812,deviceScaleFactor:1,mobile:width<720});
    await send('Emulation.setTouchEmulationEnabled',{enabled:width<720});
    await home();
    await click('研究モード','.mobile-home-menu button');
    await click('公開フォルダー','.research-library-tabs button');
    await click('Replay layout','.research-public-open');
    await until(()=>evaluate(()=>!!document.querySelector('.research-workspace .board-grid')),'published board');
    const publishedBoard=await measure();
    assert(publishedBoard.letteringFits,`public piece text fits at ${width}px`);
    const initial=geometry(publishedBoard);
    await until(()=>evaluate(()=>!!document.querySelector('.variation-map-shell')),'published research uses the standard variation map');
    assert.equal(await evaluate(()=>getComputedStyle(document.querySelector('.variation-child[data-route="main"]'),'::before').borderTopWidth),'4px');
    assert.equal(await evaluate(()=>!!document.querySelector('.research-temporary-notice')),false);
    await click('', '.research-workspace [data-square="56"]');
    await until(()=>evaluate(()=>document.querySelector('[data-square="46"]').classList.contains('legal')),'new temporary move is legal');
    await click('', '.research-workspace [data-square="46"]');
    await until(()=>evaluate(()=>document.querySelector('.research-temporary-notice')?.textContent.includes('保存されません')),'the first edit warns the reader');
    const afterMove=geometry(await measure());
    const back=width<720 ? '.research-mobile-bar' : '.research-board-controls';
    await click('',back+' [aria-label="1手戻る"]');
    await until(()=>evaluate(()=>document.querySelectorAll('.research-branch-chooser button').length===3),'temporary branch appears in the project tree');
    if (width < 720) {
      await click('⋯','.research-mobile-more summary');
      await click('盤面を反転','.research-mobile-more-menu button');
    } else {
      await click('盤面反転','.research-workspace .board-toolbar button');
    }
    const flipped=geometry(await measure('.research-workspace'));
    assert([initial,afterMove,flipped].every(([, ,w,h])=>Math.abs(w-h)<0.5),`the published board stays square at ${width}px`);
    if([afterMove,flipped].some(sample=>sample.some((value,i)=>Math.abs(value-initial[i])>0.5))){
      failures.push({published:width,samples:[initial,afterMove,flipped]});
    }
    await click('公開一覧へ戻る','.app-menu-button');
    await click('Replay layout','.research-public-open');
    await until(()=>evaluate(()=>document.querySelectorAll('.research-branch-chooser button').length===2),'reopening discards the temporary branch');
    assert.equal(await evaluate(()=>!!document.querySelector('.research-temporary-notice')),false);
  }
  const anotherReader=await form('/register',{id:'another-replay-reader',name:'Another replay reader',password:'Reader-secret',passphrase:'fixture-invite-code'});
  const [otherName,otherValue]=anotherReader.cookie.split('=');
  await send('Network.setCookie',{name:otherName,value:otherValue,url:origin});
  await home();
  await click('研究モード','.mobile-home-menu button');
  await click('公開フォルダー','.research-library-tabs button');
  await click('Replay layout','.research-public-open');
  await until(()=>evaluate(()=>document.querySelectorAll('.research-branch-chooser button').length===2),'another reader sees only the published branches');
  await send('Network.setCookie',{name:readerName,value:readerValue,url:origin});
  const authorStudy=await data(owner,`/api/research/${project.id}`);
  assert.equal(Object.keys(authorStudy.nodes).length,3);
  assert.deepEqual(await data(reader,'/api/research'),[]);
  const destinationResponse=await request(reader,'/api/research/folders','POST',{name:'Reader copies'});
  assert.equal(destinationResponse.status,201);
  const destination=await destinationResponse.json();
  // The destination list is loaded when entering research from the menu.
  await home();
  await click('研究モード','.mobile-home-menu button');
  await click('公開フォルダー','.research-library-tabs button');
  await click('⋯','.research-public-studies .research-kifu-actions>button');
  await click('マイフォルダーに複製','.research-public-copy');
  await until(()=>evaluate(id=>{
    const select=document.querySelector('.research-public-copy-form select');
    if(![...(select?.options||[])].some(option=>option.value===id))return false;
    select.value=id;select.dispatchEvent(new Event('change',{bubbles:true}));return true;
  },destination.id),'copy destination is available');
  await click('複製する','.research-public-copy-form button');
  await click('Replay layout（複製）','.open-research');
  const [copy]=await data(reader,'/api/research');
  assert.equal(copy.nodeCount,3);
  assert.equal(copy.folderId,destination.id);
  assert.notEqual(copy.id,project.id);
  assert.deepEqual(failures,[],'board x, y, width and height stay fixed');
});

test('deleting a variation keeps active analysis on the restored position', {skip:process.env.TEST_BROWSER!=='1',timeout:90_000}, async t => {
  const previous={...process.env};
  const server=await startServer(t,{engine:true,prepare:dir=>{
    process.env.USI_ENGINE_PATH=process.execPath;
    process.env.USI_ENGINE_ARGS=JSON.stringify([join(process.cwd(),'test/fixtures/concurrent-engine.mjs'),join(dir,'engine-trace.jsonl')]);
    process.env.USI_ENGINE_OPTIONS='{"Threads":1,"USI_Hash":64,"MultiPV":1}';
  }});
  t.after(()=>{for(const key of ['USI_ENGINE_PATH','USI_ENGINE_ARGS','USI_ENGINE_OPTIONS'])if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];});
  const user=await server.form('/login',{id:'owner',password:'Owner-secret'});
  const position=new Position();
  const project=await (await server.request(user,'/api/research','POST',{name:'削除後の検討',startSfen:position.sfen})).json();
  position.doMove(position.createMoveByUSI('7g7f'));
  const child=await (await server.request(user,`/api/research/${project.id}/nodes`,'POST',{parentId:project.rootNodeId,moveUsi:'7g7f',moveDisplay:'▲７六歩',sfen:position.sfen,ply:1,turn:'white'})).json();
  const {send,evaluate,click,home}=await startBrowser(t,{dir:server.dir,origin:server.origin});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:server.origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`{
    const original=window.fetch;
    window.fetch=(url,options)=>window.failResearchDelete && options?.method==='DELETE' && String(url).includes('/api/research/')
      ? Promise.resolve(new Response('{}',{status:500,headers:{'Content-Type':'application/json'}}))
      : original(url,options);
  }`});
  await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await home();await click('研究モード','.mobile-home-menu button');await click('未分類','.research-folder-entries button');await click('削除後の検討','.open-research');
  await click('',`[data-variation-node="${child.node.id}"]`);
  await click('AI検討','.research-analysis-button');
  await until(()=>evaluate(()=>!!document.querySelector('.research-ai-candidates article')),'analysis starts');
  await click('',`[data-variation-node="${child.node.id}"]`);
  await click('この手以降の手順を削除','.research-map-action-menu button');
  await evaluate(()=>{window.failResearchDelete=true;});
  await click('削除','.research-map-action-menu button.danger');
  await until(()=>evaluate(()=>!!document.querySelector('.research-map-action-menu [role=alert]')),'failed deletion is reported');
  assert(await evaluate(()=>document.querySelector('.research-analysis-button')?.textContent.includes('検討停止')),'analysis continues after a failed deletion');
  await evaluate(()=>{window.failResearchDelete=false;});
  await click('削除','.research-map-action-menu button.danger');
  await until(()=>evaluate(id=>!!document.querySelector(`[data-variation-node="${id}"].selected`),project.rootNodeId),'parent position selected');
  await until(()=>evaluate(()=>document.querySelector('.research-analysis-button')?.textContent.includes('検討停止')&&!!document.querySelector('.research-ai-candidates article')),'analysis resumes at parent');
});
