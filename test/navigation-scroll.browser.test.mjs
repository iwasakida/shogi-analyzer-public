import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {startServer} from './helpers/server.mjs';

test('home illustration stays clear of the account bar while scrolling',{skip:process.env.TEST_BROWSER!=='1',timeout:30000},async(t)=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width:1200,height:600,deviceScaleFactor:1,mobile:false});
  await home();
  const measure=()=>evaluate(()=>{
    const illustration=document.querySelector('.home-animal-art svg');
    if(!illustration)return null;
    const gap=illustration.getBoundingClientRect().top-document.querySelector('.account-bar').getBoundingClientRect().bottom;
    return {gap,visible:getComputedStyle(illustration).visibility==='visible'};
  });
  const initial=await until(measure,'illustration is mounted');
  assert(initial.gap>=32 && initial.visible,'the illustration starts below the account bar');
  await evaluate(top=>window.scrollTo({top,behavior:'instant'}),Math.ceil(initial.gap+5));
  await until(async()=>{const art=await measure();return art.gap<0&&!art.visible;},'the illustration is hidden at the account bar');
  await evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await until(async()=>{const art=await measure();return art.gap===initial.gap&&art.visible;},'the illustration returns to the same place');
});

test('shared navigation: manual scrolling is not overridden by content updates',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    for(const [width,height] of [[1440,900],[390,844]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});
      for(const label of ['次の一手','マイページ','自由検討']) {
        await home();await click(label,'.mobile-home-menu button');
        if(label==='自由検討') {
          await click('棋譜を貼り付け','.normal-review-methods button');
          await input('.clipboard-fallback textarea',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));
          await click('棋譜を読み込む','.clipboard-fallback button');
          await click('検討を開始','.normal-review-start');
          await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'normal board');
          await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          assert(await evaluate(()=>{const toolbar=document.querySelector('.normal-workspace .board-toolbar').getBoundingClientRect(),header=document.querySelector('.app-mode-header').getBoundingClientRect();return toolbar.top>=header.bottom-1;}),'sticky header does not cover the board toolbar');
          if(width<721){await evaluate(()=>{const extra=document.createElement('div');extra.id='board-scroll-probe';extra.style.height='1200px';document.querySelector('main').append(extra);window.scrollTo({top:500,behavior:'instant'});});await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert(await evaluate(()=>document.querySelector('.app-mode-header').getBoundingClientRect().bottom<=0),'normal board header scrolls out of view');await evaluate(()=>{document.querySelector('#board-scroll-probe').remove();window.scrollTo(0,0);});}
          await click('自由検討メニューに戻る','.app-menu-button');
          await until(()=>evaluate(()=>!!document.querySelector('.normal-review-menu')),'normal selection restored');
        }

        await evaluate(()=>{window.scrollTrace=[];const old=window.scrollTo.bind(window);window.scrollTo=(...args)=>{window.scrollTrace.push(args);return old(...args);};});
        assert(await evaluate(()=>!document.documentElement.classList.contains('mobile-page-fits')&&getComputedStyle(document.body).position!=='fixed'),'page scrolling remains native');
        await evaluate(()=>{const filler=document.createElement('div');filler.id='scroll-probe';filler.style.height='1200px';document.querySelector('main').append(filler);});
        await evaluate(()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
        await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert(await evaluate(width=>{
          const button=[...document.querySelectorAll('.app-menu-button,.mobile-screen-header>button')].find(e=>e.textContent.includes('メニューへ戻る'));
          const r=button?.getBoundingClientRect();
          return r&&scrollY>0&&(width>=901||r.bottom<=0);
        },width),label+' permits native scrolling at '+width);
        await evaluate(()=>document.querySelector('#scroll-probe').remove());
        await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:100,y:100,deltaX:0,deltaY:-10000});
        await evaluate(()=>new Promise(resolve=>setTimeout(resolve,200)));
        await evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
        await evaluate(()=>{window.scrollTrace=[];for(let i=0;i<4;i++)setTimeout(()=>{const span=document.createElement('span');span.textContent='';document.body.append(span);span.remove();window.dispatchEvent(new Event('resize'));},i*150);});
        await evaluate(()=>new Promise(resolve=>setTimeout(resolve,800)));
        assert.equal(await evaluate(()=>scrollY),0,label+' stays at the top at '+width);
        assert.deepEqual(await evaluate(()=>window.scrollTrace),[],label+' does not issue scrolling commands while idle');
        for(const night of [false,true]) {
          await evaluate(night=>document.documentElement.classList.toggle('theme-night',night),night);
          assert(await evaluate(()=>{const b=[...document.querySelectorAll('.app-menu-button,.mobile-screen-header>button')].find(b=>b.textContent.includes('メニューへ戻る'));const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&getComputedStyle(b).visibility==='visible'&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b;}),label+' menu visible and unobstructed, night='+night);
        }
        await evaluate(()=>document.documentElement.classList.remove('theme-night'));
        const control=await evaluate(()=>{const buttons=[...document.querySelectorAll('.app-menu-button,.mobile-screen-header>button')];const b=buttons.find(b=>b.textContent.includes('メニューへ戻る'));if(!b)return null;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
        assert(control&&control.y>=0&&control.y<height,label+' menu control is visible');
        await send('Input.dispatchMouseEvent',{type:'mouseMoved',...control});await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...control});await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...control});
        await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'menu works from '+label);
        console.log('Manual scroll and menu',width,label);
      }
    }

});

test('mobile free analysis shows every candidate through page scrolling', {skip:process.env.TEST_BROWSER!=='1',timeout:45_000}, async t=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:`(${()=>{
    const Socket=window.WebSocket;
    window.WebSocket=class extends Socket {
      send(raw){
        const request=JSON.parse(raw);
        if(request.type!=='analyze')return super.send(raw);
        const white=request.sfen.split(' ')[1]==='w';
        const firstMoves=white?['8c8d','3c3d','5c5d']:['2g2f','5g5f','9g9f'];
        const continuation=white?['2g2f','6c6d','6g6f','4c4d','4g4f','1c1d','1g1f','9c9d']
          :['3c3d','6g6f','4c4d','4g4f','6c6d','1g1f','1c1d','3g3f'];
        const candidates=firstMoves.map((move,index)=>({
          multipv:index+1,depth:18,score:{type:'cp',value:150-index*50},
          pv:[move,...continuation],
        }));
        window.showCandidateFixture=()=>this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({
          ...request.context,type:'analysis',sfen:request.sfen,score:candidates[0].score,pv:candidates[0].pv,candidates,
        })}));
      }
    };
  }})()`});
  const measure=()=>evaluate(()=>{
    const panel=document.querySelector('.mobile-analysis-candidates');
    const board=document.querySelector('.mobile-normal-board .board-grid').getBoundingClientRect();
    const last=panel.querySelector('.mobile-analysis-card:last-child');
    return {board:[board.x,board.y,board.width,board.height], panelHeight:panel.clientHeight,
      contentHeight:panel.scrollHeight, overflow:getComputedStyle(panel).overflowY,
      innerScroll:panel.scrollTop,lastBottom:last?.getBoundingClientRect().bottom,
      lastMoves:last?.querySelectorAll('.mobile-analysis-line span').length, pageY:scrollY,viewportHeight:innerHeight};
  });
  for(const [width,height] of [[375,640],[434,750],[812,375]]){
    await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
    await send('Emulation.setTouchEmulationEnabled',{enabled:true});
    await home();await click('自由検討','.mobile-home-menu button');
    await click('棋譜を貼り付け','.normal-review-methods button');
    await input('.clipboard-fallback textarea',readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));
    await click('棋譜を読み込む','.clipboard-fallback button');
    await click('検討を開始','.normal-review-start');
    await until(()=>evaluate(()=>!!document.querySelector('.mobile-analysis-candidates')&&typeof window.showCandidateFixture==='function'),'analysis requested');
    const before=await measure();
    await evaluate(()=>window.showCandidateFixture());
    await until(()=>evaluate(()=>document.querySelectorAll('.mobile-analysis-card').length===3),'three candidates');
    const after=await measure();
    assert.deepEqual(after.board,before.board,'candidates arriving keep the board in place');
    assert.equal(after.lastMoves,8);
    assert(after.contentHeight<=after.panelHeight+1 && after.overflow==='visible',JSON.stringify(after));
    await evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
    const end=await measure();
    if(after.lastBottom>after.viewportHeight)assert(end.pageY>0,'the document scrolls');
    assert(end.lastBottom>0 && end.lastBottom<=end.viewportHeight+1,'the final candidate is visible');
    assert.equal(end.innerScroll,0,'the reading list has no inner scroll');
  }
});
