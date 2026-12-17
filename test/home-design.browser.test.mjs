import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

test('home designs: animation, switching, persistence and reduced motion',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    const wait=ms=>evaluate(ms=>new Promise(resolve=>setTimeout(resolve,ms)),ms);
    const image=()=>evaluate(()=>document.querySelector('.home-ocean-canvas').toDataURL());
    const common=async()=>{await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');await until(()=>evaluate(()=>!!document.querySelector('.home-design-settings')),'design settings');assert(await evaluate(()=>{const settings=document.querySelector('.home-design-settings');return !settings.closest('details')&&[...settings.querySelectorAll('.home-design-options button')].every(button=>button.checkVisibility({checkVisibilityCSS:true}));}),'home designs are visible without opening a disclosure');};
    const choose=async label=>{await click(label,'.home-design-options button');await until(()=>evaluate(()=>document.querySelector('.home-design-actions [role="status"]').textContent==='保存しました'),'design saved');};
    await home();assert.equal(await evaluate(()=>!!document.querySelector('canvas')),false,'new account defaults to classic');
    await common();
    assert(await evaluate(()=>document.querySelector('#settings-tabpanel-common .setting-row strong').textContent==='本人の対局名'),'identity remains the first common setting');
    const movedLabels=['エンジン状態','接続確認','解析ソフト情報','データ管理','初期設定に戻す'];
    assert(await evaluate(labels=>labels.every(label=>!document.querySelector('#settings-tabpanel-common').textContent.includes(label)),movedLabels),'maintenance controls are removed from common settings');
    await click('管理者設定','.settings-tabs button');
    await until(()=>evaluate(labels=>labels.every(label=>document.querySelector('#settings-tabpanel-admin')?.textContent.includes(label)),movedLabels),'maintenance controls are available in admin settings');
    await click('解析ソフト情報','.engine-info-card summary');await click('情報を更新','.engine-info-card button');
    await click('バックアップを管理','.backup-controls summary');
    await until(()=>evaluate(()=>document.querySelector('.backup-controls').open),'backup controls open');
    await click('共通設定','.settings-tabs button');
    await choose('泳ぐサメ');await click('ホームで確認','.home-design-actions button');
    for(const [width,height] of [[1440,900],[320,568]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});await home();
      await until(()=>evaluate(()=>!!document.querySelector('.home-ocean-canvas')),'ocean home');await evaluate(()=>document.fonts.ready.then(()=>true));await wait(100);
      const info=await evaluate(()=>{const canvas=document.querySelector('canvas'),pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;let drawn=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i-3]>30||pixels[i-2]>30||pixels[i-1]>30)drawn++;return {drawn,overflow:document.documentElement.scrollWidth>innerWidth,buttons:[...document.querySelectorAll('.mobile-home-menu button')].map(e=>{const r=e.getBoundingClientRect();return {height:r.height,top:r.top,bottom:r.bottom,left:r.left,right:r.right};})};});
      assert(info.drawn>0,'ASCII animals are rendered');assert(!info.overflow);assert(info.buttons.every(r=>r.height>=44&&r.top>=0&&r.bottom<=height&&r.left>=0&&r.right<=width),'all menus remain visible');console.log('Ocean layout',width,JSON.stringify(info));
      if(width===1440){
      const before=await image();await wait(300);assert.notEqual(await image(),before,'sharks move');await capture('ocean-'+width);
      assert.equal(await evaluate(()=>!!document.querySelector('.home-ocean-toggle')),false,'manual background toggle is removed');
      await evaluate(()=>{window.retiredCanvas=document.querySelector('canvas');});
      await click('自由検討','.mobile-home-menu button');await until(()=>evaluate(()=>!!document.querySelector('.normal-review-menu')),'menu navigation');assert.equal(await evaluate(()=>!!document.querySelector('.home-ocean-canvas')),false,'canvas is limited to home');
      const stopped=await evaluate(()=>window.retiredCanvas.toDataURL());await wait(300);assert.equal(await evaluate(()=>window.retiredCanvas.toDataURL()),stopped,'animation stops after leaving home');
      }
    }
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await home();await common();await capture('design-settings');
    await evaluate(()=>{const original=window.fetch.bind(window);let fail=true;window.fetch=async(input,init)=>{if(fail&&String(input)==='/api/home-design'&&init?.method==='POST'){fail=false;return new Response('{}',{status:503});}return original(input,init);};});
    await click('通常デザイン','.home-design-options button');await until(()=>evaluate(()=>!!document.querySelector('.home-design-settings [role="alert"]')),'save error is visible');
    assert(await evaluate(()=>document.querySelector('.home-design-options button[aria-pressed="true"]').textContent.includes('泳ぐサメ')),'failed save keeps active theme');
    await choose('通常デザイン');await click('ホームで確認','.home-design-actions button');await until(()=>evaluate(()=>!!document.querySelector('.mobile-home-menu')),'classic preview');assert.equal(await evaluate(()=>!!document.querySelector('canvas')),false);await capture('classic-restored');
    await home();assert.equal(await evaluate(()=>!!document.querySelector('.home-screen-ocean')),false,'classic choice survives reload');
    await common();await choose('泳ぐサメ');await click('ホームで確認','.home-design-actions button');await until(()=>evaluate(()=>!!document.querySelector('canvas')),'ocean restored');
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await wait(100);
    const still=await image();await wait(350);assert.equal(await image(),still,'reduced motion draws a still frame');await capture('ocean-reduced-motion');
    const guest=await form('/register',{id:'ocean-guest',name:'背景確認',password:'Owner-secret',passphrase:'fixture-invite-code'}),[guestName,guestValue]=guest.cookie.split('=');
    await send('Network.setCookie',{name:guestName,value:guestValue,url:origin});await home();
    assert.equal(await evaluate(()=>!!document.querySelector('canvas')),false,'guest defaults to classic independently');
    await common();assert(await evaluate(()=>![...document.querySelectorAll('.settings-tabs button')].some(b=>b.textContent==='管理者設定')),'guest has no admin tab');
    await choose('泳ぐサメ');await click('ホームで確認','.home-design-actions button');await until(()=>evaluate(()=>!!document.querySelector('canvas')),'guest can choose ocean');
    await home();await until(()=>evaluate(()=>!!document.querySelector('canvas')),'guest theme survives reload');
    await common();await choose('通常デザイン');
    await send('Network.setCookie',{name,value,url:origin});await home();await until(()=>evaluate(()=>!!document.querySelector('canvas')),'owner ocean remains unchanged by guest');
    await common();await choose('夜の海とクラゲ');
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.clear();requestAnimationFrame(()=>window.firstPaintWasNight=document.documentElement.classList.contains('theme-night'));`});
    await home();assert.equal(await evaluate(()=>window.firstPaintWasNight),true,'server theme applies before the first paint on a fresh device');
    await until(()=>evaluate(()=>!!document.querySelector('.home-screen-jellyfish-ascii .home-ocean-canvas')),'jellyfish background');
    assert.deepEqual(await evaluate(()=>performance.getEntriesByType('resource').map(entry=>new URL(entry.name).pathname).filter(path=>path==='/api/home-design'||path.startsWith('/home-art/'))),[],'jellyfish loads without a theme lookup or classic artwork');



});

test('retired kifu design falls back cleanly and resume bar stays compact at the top across all designs', {
  skip: process.env.TEST_BROWSER !== '1',
  timeout: 120_000,
}, async t => {
  const {dir,origin,form,request,data} = await startServer(t, {
    prepare: async dir => {
      writeFileSync(join(dir, 'home-design-user.json'), JSON.stringify({design: 'kifu'}) + '\n');
    },
  });
  const owner = await form('/login', {id:'owner',password:'Owner-secret'});
  assert.deepEqual(await data(owner, '/api/home-design'), {design: 'classic'});
  const rejected = await request(owner, '/api/home-design', 'POST', {design: 'kifu'});
  assert.equal(rejected.status, 400);

  const {send,evaluate,click,input,capture,home} = await startBrowser(t,{dir,origin});
  const [name,value] = owner.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  await send('Network.setCookie',{name:'shogi_ui',value:'kifu',url:origin});

  await home();
  assert.equal(await evaluate(() => document.documentElement.dataset.homeDesign), 'classic');
  assert.equal(await evaluate(() => document.cookie.includes('shogi_ui=kifu')), false);

  await click('マイページ','.mobile-home-menu button');
  await click('共通設定','.settings-tabs button');
  await until(() => evaluate(() => !!document.querySelector('.home-design-options')), 'home design options');
  assert.deepEqual(
    await evaluate(() => [...document.querySelectorAll('.home-design-options button strong')].map(el => el.textContent)),
    ['通常デザイン', '泳ぐサメ', '夜の海とクラゲ'],
  );

  // 続きからの導線を作るために自由検討を開く
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:675,deviceScaleFactor:1,mobile:true});
  await home();
  await click('自由検討','.mobile-home-menu button');
  await click('棋譜を貼り付け','.normal-review-methods button');
  await input('.clipboard-fallback textarea', readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8'));
  await click('棋譜を読み込む','.clipboard-fallback button');
  await click('検討を開始','.normal-review-start');
  const board = () => evaluate(() => {
    const workspace = document.querySelector('.normal-workspace');
    const grid = workspace?.querySelector('.board-grid');
    if (!grid) return null;
    return {flipped: grid.closest('.board-wrap').classList.contains('flipped')};
  });
  await until(board, 'analysis board');

  for (const [label, design] of [['通常デザイン', 'classic'], ['泳ぐサメ', 'ocean'], ['夜の海とクラゲ', 'jellyfish-ascii']]) {
    await home();
    await click('マイページ','.mobile-home-menu button');
    await click('共通設定','.settings-tabs button');
    await click(label,'.home-design-options button');
    await until(() => evaluate(d =>
      document.documentElement.dataset.homeDesign === d &&
      document.querySelector('.home-design-actions [role="status"]').textContent === '保存しました', design
    ), 'saved design ' + design);
    for (const [width, height, mobile] of [[1280, 900, false], [375, 812, true]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
      await home();
      const layout = await evaluate(() => {
        const bar = document.querySelector('.home-resume-bar');
        const btn = document.querySelector('.home-resume-button');
        const menu = document.querySelector('.mobile-home-menu');
        const btnRect = btn?.getBoundingClientRect();
        const menuRect = menu?.getBoundingClientRect();
        return {
          hasBar: Boolean(bar && btn),
          legacyInsideMenu: Boolean(document.querySelector('.mobile-home-menu .home-menu-resume')),
          menuButtons: document.querySelectorAll('.mobile-home-menu .home-menu-group:not(.home-menu-resume)>button').length,
          aboveMenu: Boolean(btnRect && menuRect && btnRect.bottom <= menuRect.top + 1),
          topOk: Boolean(btnRect && btnRect.top >= 0 && btnRect.left >= 0 && btnRect.right <= innerWidth + 1),
          height: btnRect?.height ?? 0,
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      assert.equal(layout.hasBar, true, `${design} ${width}`);
      assert.equal(layout.legacyInsideMenu, false, `${design} ${width}`);
      assert.equal(layout.menuButtons, 8, `${design} ${width}`);
      assert.equal(layout.aboveMenu, true, `${design} ${width}`);
      assert.equal(layout.topOk, true, `${design} ${width}`);
      assert.ok(layout.height >= 44 && layout.height <= 96, `${design} ${width} height=${layout.height}`);
      assert.equal(layout.overflow, false, `${design} ${width}`);
      await capture(`resume-top-${design}-${width}`);
    }
  }
  await click('続きから', '.home-resume-button');
  await until(board, 'resume button returns to analysis board');
});
