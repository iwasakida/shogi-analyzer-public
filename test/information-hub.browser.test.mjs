import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';

test('information hub: links, pro kifu migration, return state and responsive menus',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const fixture=readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8');
  const dates = ['2026-12-09', '2026-01-01'];
  const opening = {sides:{black:{tags:['四間飛車']},white:{tags:['穴熊']}}};
  const {dir,origin,form,data}=await startServer(t,{prepare:dir=>writeFileSync(join(dir,'pro-kifu.json'),JSON.stringify(Array.from({length:51},(_,i)=>({id:'pro-'+i,blackName:'Professional '+i,whiteName:'対局者',date:dates[i]??'2000-01-01',event:i===2?'2026年 棋戦名':'盤外散歩 fixture',opening:i===0?opening:undefined,moves:2,source:'fixture',sourceUrl:'https://shogidb2.com/latest',text:fixture}))))});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await home();await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');
    await evaluate(()=>{for(const [label,value] of [['棋譜読込時の盤面の向き','white'],['棋譜読込後の局面','last']]){const field=document.querySelector(`[aria-label="${label}"]`);field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));}});
    await until(()=>evaluate(id=>{const settings=JSON.parse(localStorage.getItem(`user:${id}:shogi-settings`)||'{}').userPreferences;return settings?.importOrientation==='white'&&settings?.importPosition==='last';},owner.id),'import settings saved');
    const layout=async()=>{
      await evaluate(()=>document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))));
      assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow');
    };
    for(const [width,height] of [[1440,900],[320,568]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});await home();await layout();
      assert(await evaluate(()=>{const cards=[...document.querySelectorAll('.mobile-home-menu .home-menu-group:not(.home-menu-resume)>button')];return cards.length===8&&cards.every(b=>{const r=b.getBoundingClientRect();return r.height>=44&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth;});}),'all eight mode cards fit '+width);
      await capture('information-home-'+width);
      await click('盤外散歩','.mobile-home-menu button');await until(()=>evaluate(()=>document.querySelector('.information-hub')?.getBoundingClientRect().height),'information hub');await layout();
      assert.equal(await evaluate(()=>document.querySelector('.app-mode-title').textContent),'盤外散歩');
      assert.equal(await evaluate(()=>!!document.querySelector('.normal-workspace')),false,'hub has no analysis workspace');
      assert(await evaluate(()=>['f',' '].every(key=>{const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});document.querySelector('.information-hub h1').dispatchEvent(event);return !event.defaultPrevented;})),'board shortcuts are inactive in the information hub');
      assert(await evaluate(()=>{const links=[...document.querySelectorAll('.information-links a')];return new Set(links.map(a=>a.href)).size===links.length&&links.some(a=>a.href==='https://tsumeshogi.com/'&&a.textContent.includes('詰将棋メーカー'))&&links.every(a=>a.href.startsWith('https://')&&a.target==='_blank'&&a.rel.includes('noopener')&&a.rel.includes('noreferrer')&&a.textContent.trim());}),'distinct safe external links including tsumeshogi.com');
      await capture('information-sites-'+width);
      await click('プロ棋士棋譜','.information-tabs button');await until(()=>evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length===50),'pro kifu loaded');await layout();
      const resultDates = () => evaluate(() => [...document.querySelectorAll('.pro-kifu-list article p')].map(row => row.textContent.split(' · ')[0]).sort());
      for (const tag of ['四間飛車', '#四間飛車', '＃四間飛車', '#穴熊']) {
        await input('.pro-kifu-library input', tag);
        assert.deepEqual(await resultDates(), ['2026-12-09'], tag);
      }
      await input('.pro-kifu-library input', '#未分類');
      assert.equal((await resultDates()).length, 50);
      for (const year of ['2026年', '２０２６年']) {
        await input('.pro-kifu-library input', year);
        assert.deepEqual(await resultDates(), ['2026-01-01', '2026-12-09'], year);
      }
      for (const date of ['2026-12-09', '2026/12/09', '20261209', '２０２６／１２／９']) {
        await input('.pro-kifu-library input', date);
        assert.deepEqual(await resultDates(), ['2026-12-09'], date);
      }
      if(width!==1440)continue;
      // Filter and paginate, then preserve both when opening and returning from analysis.
      await input('.pro-kifu-library input','Professional');
      await click('次へ','.pro-kifu-library>nav button');
      assert.equal(await evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length),1);
      await evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
      const scroll=await evaluate(()=>scrollY),history=await data(owner,'/api/kifu-history-v2');
      await click('棋譜を見る','.pro-kifu-list button');await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'pro game opens for analysis');
      await until(()=>evaluate(()=>{const board=document.querySelector('.normal-workspace .board-wrap');const first=document.querySelector('.normal-workspace .kifu-move-list [role=listitem]');return board&&!board.classList.contains('flipped')&&board.querySelector('.square')?.dataset.square==='91'&&first?.classList.contains('active');}),'pro game starts at initial position with black at bottom');
      await click('盤面反転','.normal-workspace .board-toolbar button');
      await until(()=>evaluate(()=>document.querySelector('.normal-workspace .board-wrap')?.classList.contains('flipped')),'manual flip remains available');
      assert.equal(await evaluate(()=>document.querySelector('.information-hub').getBoundingClientRect().height),0,'hub is hidden during analysis');
      assert.deepEqual(await data(owner,'/api/kifu-history-v2'),history,'shared pro game is not saved in personal history');
      await click('盤外散歩へ戻る','.app-menu-button');await until(()=>evaluate(()=>document.querySelector('.information-hub')?.getBoundingClientRect().height>0),'return to information hub');await layout();
      assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-library input').value),'Professional');
      assert(await evaluate(()=>document.querySelector('.pro-kifu-library>nav').textContent.includes('2 / 2')),'page is preserved');
      assert(await evaluate(expected=>Math.abs(scrollY-expected)<3,scroll),'scroll position is preserved at '+width+' expected '+scroll+' got '+await evaluate(()=>scrollY));
      await capture('information-pro-'+width);
      await evaluate(()=>{const original=window.fetch.bind(window);let failed=false;window.fetch=async(input,options)=>{if(!failed&&String(input).startsWith('/api/pro-kifu?id=')){failed=true;return new Response('{}',{status:503});}return original(input,options);};});
      await click('棋譜を見る','.pro-kifu-list button');await until(()=>evaluate(()=>document.querySelector('.pro-kifu-library [role=alert]')?.textContent.includes('読み込めません')),'kifu error');
      assert(await evaluate(()=>document.querySelector('.information-hub').getBoundingClientRect().height>0),'failed kifu load leaves hub open');
      await click('棋譜を見る','.pro-kifu-list button');await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'retry pro game');
      await until(()=>evaluate(()=>!document.querySelector('.normal-workspace .board-wrap')?.classList.contains('flipped')&&document.querySelector('.normal-workspace .kifu-move-list [role=listitem]')?.classList.contains('active')),'reopening resets orientation and move');
      await click('盤外散歩へ戻る','.app-menu-button');await until(()=>evaluate(()=>document.querySelector('.information-hub')?.getBoundingClientRect().height>0),'return after retry');

      await input('.pro-kifu-library input','no matching fixture');assert(await evaluate(()=>document.querySelector('.pro-kifu-library').textContent.includes('条件に合う棋譜がありません')));
      await input('.pro-kifu-library input','');assert(await evaluate(()=>document.querySelector('.pro-kifu-library>nav').textContent.includes('1 / 2')),'filter resets pagination');
      await click('おすすめサイト','.information-tabs button');assert.equal(await evaluate(()=>document.querySelector('#information-pro').getBoundingClientRect().height),0);
      await click('メニューへ戻る','.app-menu-button');await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'return home');
      await click('マイページ','.mobile-home-menu button');
      assert(await evaluate(()=>![...document.querySelectorAll('.settings-tabs button')].some(b=>b.textContent.includes('プロ棋士棋譜'))),'pro library is removed from My Page');
      await home();await click('盤外散歩','.mobile-home-menu button');
      await evaluate(()=>history.back());await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'browser back to home');
      await evaluate(()=>history.forward());await until(()=>evaluate(()=>document.querySelector('.information-hub')?.getBoundingClientRect().height>0),'browser forward to information hub');
    }
    await home();await click('マイページ','.mobile-home-menu button');await click('管理者設定','.settings-tabs button');
    await until(()=>evaluate(()=>document.querySelector('.pro-kifu-update-log')?.open===false),'update log is initially collapsed');
    await click('プロ棋譜の日次更新記録','.pro-kifu-update-log > summary');
    assert(await evaluate(()=>document.querySelector('.pro-kifu-update-log')?.open&&document.querySelector('.pro-kifu-update-log button')?.getBoundingClientRect().height>0),'update log and reload button expand');
    await click('プロ棋譜の日次更新記録','.pro-kifu-update-log > summary');
    assert.equal(await evaluate(()=>document.querySelector('.pro-kifu-update-log')?.open),false,'update log collapses again');
    const guest=await form('/register',{id:'information-reader',name:'一般ユーザー',password:'Owner-secret',passphrase:'fixture-invite-code'}),[guestName,guestValue]=guest.cookie.split('=');
    await send('Network.setCookie',{name:guestName,value:guestValue,url:origin});await home();await click('盤外散歩','.mobile-home-menu button');
    await click('プロ棋士棋譜','.information-tabs button');await until(()=>evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length===50),'non-admin pro library');
    await click('棋譜を見る','.pro-kifu-list button');await until(()=>evaluate(()=>!!document.querySelector('.normal-workspace')),'non-admin opens pro game');
    assert.deepEqual(await data(guest,'/api/kifu-history-v2'),[],'guest history is unchanged');
    await click('盤外散歩へ戻る','.app-menu-button');await until(()=>evaluate(()=>document.querySelector('.information-hub')?.getBoundingClientRect().height>0),'guest return');
    await click('メニューへ戻る','.app-menu-button');await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'guest home');
    await evaluate(()=>{const original=window.fetch.bind(window);window.fetch=async(input,options)=>String(input)==='/api/pro-kifu'?new Response('{}',{status:503}):original(input,options);});
    await click('盤外散歩','.mobile-home-menu button');await click('プロ棋士棋譜','.information-tabs button');
    await until(()=>evaluate(()=>document.querySelector('.pro-kifu-library [role=alert]')?.textContent.includes('取得できません')),'list error remains visible');
    await click('おすすめサイト','.information-tabs button');assert(await evaluate(()=>[...document.querySelectorAll('.information-links a')].some(link=>link.href==='https://tsumeshogi.com/')),'sites are usable if kifu loading fails');

});
