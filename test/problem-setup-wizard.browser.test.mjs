import assert from 'node:assert/strict';
import test from 'node:test';
import { startServer } from './helpers/server.mjs';
import { startBrowser, until } from './helpers/browser.mjs';

test('問題系（詰将棋・次の一手・終盤道場）の設定画面が共通のカード型ウィザードで揃う', {
  skip: process.env.TEST_BROWSER !== '1',
  timeout: 120_000,
}, async (t) => {
  const { dir, origin, form } = await startServer(t);
  const owner = await form('/login', { id: 'owner', password: 'Owner-secret' });
  const { send, evaluate, click, home } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split('=');
  await send('Network.setCookie', { name, value, url: origin });

  const modes = [
    { menu: '詰将棋', root: '.tsume-mobile-setup', expectedSteps: ['1', '2', '3', '4'] },
    { menu: '次の一手', root: '.next-setup-screen', expectedSteps: ['1', '2', '3'] },
    { menu: '終盤道場', root: '.pc-match.dojo:not(.playing)', expectedSteps: ['1', '2', '3', '4'] },
  ];

  for (const [width, height] of [[1280, 900], [375, 812], [844, 390]]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 721,
    });

    const snapshots = [];
    for (const { menu, root, expectedSteps } of modes) {
      await home();
      await click(menu, '.mobile-home-menu button');
      await until(
        () => evaluate((selector) => Boolean(document.querySelector(`${selector} .problem-wizard-surface`)), root),
        `${menu} wizard mounted at ${width}x${height}`,
      );
      await evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

      const metrics = await evaluate((selector) => {
        const page = document.querySelector(selector);
        const heading = page.querySelector('.ui-page-heading');
        const surface = page.querySelector('.problem-wizard-surface');
        const nums = [...surface.querySelectorAll('.problem-wizard-step-num')].map((el) => ({
          text: el.textContent.trim(),
          width: Math.round(el.getBoundingClientRect().width),
          height: Math.round(el.getBoundingClientRect().height),
          radius: getComputedStyle(el).borderRadius,
        }));
        const startBtn = surface.querySelector('.problem-wizard-start button.primary');
        const pageRect = page.getBoundingClientRect();
        const headRect = heading.getBoundingClientRect();
        const surfRect = surface.getBoundingClientRect();
        const btnRect = startBtn.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          pageWidth: Math.round(pageRect.width),
          headingAligned: Math.abs(headRect.left - surfRect.left) < 1 && Math.abs(headRect.right - surfRect.right) < 1,
          surfaceWidth: Math.round(surfRect.width),
          surfaceBorder: getComputedStyle(surface).borderTopWidth,
          surfaceRadius: getComputedStyle(surface).borderRadius,
          steps: nums.map((n) => n.text),
          badgeSizes: nums.map((n) => `${n.width}x${n.height}`),
          startHeight: Math.round(btnRect.height),
          startWidth: Math.round(btnRect.width),
        };
      }, root);

      assert.equal(metrics.overflow, false, `${menu} ${width}x${height}: no horizontal overflow`);
      assert.equal(metrics.headingAligned, true, `${menu} ${width}x${height}: heading aligns with card`);
      assert.deepEqual(metrics.steps, expectedSteps, `${menu} ${width}x${height}: numbered steps`);
      assert.ok(metrics.startHeight >= 48, `${menu} ${width}x${height}: start button >= 48px`);
      snapshots.push({ menu, ...metrics });
    }

    const [tsume, next, dojo] = snapshots;
    assert.equal(tsume.surfaceWidth, next.surfaceWidth, `same surface width at ${width}x${height}`);
    assert.equal(tsume.surfaceWidth, dojo.surfaceWidth, `same surface width (dojo) at ${width}x${height}`);
    assert.equal(tsume.surfaceRadius, next.surfaceRadius, `same card radius at ${width}x${height}`);
    assert.equal(tsume.surfaceRadius, dojo.surfaceRadius, `same card radius (dojo) at ${width}x${height}`);
    assert.equal(tsume.badgeSizes[0], next.badgeSizes[0], `same step badge size at ${width}x${height}`);
    assert.equal(tsume.badgeSizes[0], dojo.badgeSizes[0], `same step badge size (dojo) at ${width}x${height}`);
  }
});

test('次の一手の問題形式は同じ幅で並び、切り替えても形が変わらない', {
  skip: process.env.TEST_BROWSER !== '1', timeout: 60_000,
}, async t => {
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [344,375,434,1100,1280,1440,1920]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
    await home();await click('次の一手','.mobile-home-menu button');
    const group='[aria-label="次の一手の問題形式"]';
    const metrics=()=>evaluate(group=>{
      const buttons=[...document.querySelectorAll(group+' button')];
      return buttons.map(button=>{
        const rect=button.getBoundingClientRect(),title=button.querySelector('span:not(.choice-check)').getBoundingClientRect(),description=button.querySelector('small'),small=description.getBoundingClientRect();
        return {x:rect.x,y:rect.y,width:rect.width,titleBottom:title.bottom,descriptionTop:small.top,descriptionVisible:getComputedStyle(description).display!=='none'};
      });
    },group);
    const before=await until(async()=>{const rows=await metrics();return rows.length===3&&rows.every(row=>row.width>0)&&rows;},'problem choices appear');
    assert(before.every(row=>Math.abs(row.y-before[0].y)<1),'choices occupy the same row');
    assert(before.every(row=>Math.abs(row.width-before[0].width)<1),'choices have equal widths');
    if(width>720)assert(before.every(row=>row.descriptionVisible&&row.descriptionTop>=row.titleBottom),'descriptions are below titles');
    else assert(before.every(row=>!row.descriptionVisible),'mobile labels fit in one row');
    for(const label of ['好手問題','必死問題','棋譜からの問題']){
      await click(label,group+' button');
      const after=await metrics();
      assert(after.every(row=>Math.abs(row.y-after[0].y)<1),'choices stay in one row after switching');
      assert(after.every((row,index)=>Math.abs(row.width-before[index].width)<1),'choice widths stay the same after switching');
    }
  }
});
