import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('shared screen controls: every menu, settings tabs, history and narrow layouts', {skip:process.env.TEST_BROWSER!=='1',timeout:120000}, async t=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home,capture}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [1280,375]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
    const inspect=async name=>{
      await until(()=>evaluate(()=>![...document.querySelectorAll('.lazy-loading')].some(e=>e.getBoundingClientRect().height)),'screen content: '+name);
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+': no horizontal overflow');
      const navigation=await evaluate(()=>{
        const header=document.querySelector('main>header.app-mode-header,main>header.mobile-screen-header,.research-library-header');
        const button=header?.querySelector('button');
        if(!header||!button)return null;
        const rect=button.getBoundingClientRect();
        return {left:rect.left,height:rect.height,headerHeight:header.getBoundingClientRect().height,fontSize:getComputedStyle(button).fontSize,research:header.matches('.research-library-header')};
      });
      if (navigation?.research) assert(navigation.height>=44,name+': compact research navigation');
      else assert.deepEqual(navigation,{left:width<721?16:32,height:44,headerHeight:width<721?52:56,fontSize:'13px',research:false},name+': shared navigation geometry');
      for(const night of [false,true]){
        await evaluate(night=>document.documentElement.classList.toggle('theme-night',night),night);
        await evaluate(()=>new Promise(resolve=>setTimeout(resolve,200)));
        await capture(`ui-${width}-${name}-${night?'night':'light'}`);
      }
    };
    const history=async label=>{
      await until(()=>evaluate(()=>!!document.querySelector('.practice-history-toggle')),'history toggle');
      const before=await evaluate(()=>{const b=document.querySelector('.practice-history-toggle'),s=getComputedStyle(b);return {height:b.getBoundingClientRect().height,font:s.fontSize,padding:s.padding,border:s.borderRadius};});
      assert(before.height>=44);
      await click(label,'.practice-history-toggle');
      assert(await evaluate(()=>{const b=document.querySelector('.practice-history-toggle');return b.getAttribute('aria-expanded')==='true'&&!!document.getElementById(b.getAttribute('aria-controls'));}));
      await inspect(label==='回答履歴'&&await evaluate(()=>!!document.querySelector('.hisshi-practice'))?'hisshi-history':label==='回答履歴'?'next-history':'match-history');
      await click(label,'.practice-history-toggle');
      assert(await evaluate(()=>document.querySelector('.practice-history-toggle').getAttribute('aria-expanded')==='false'));
      return before;
    };
    for(const mode of ['自由検討','詰将棋','研究モード','次の一手','終盤道場','PCと対戦','盤外散歩','マイページ']){
      await home();await click(mode,'.mobile-home-menu button');
      await until(()=>evaluate(()=>!![...document.querySelectorAll('.ui-page-heading,.research-library-header')].find(e=>e.getBoundingClientRect().height)),'heading: '+mode);
      await inspect(mode);
      if(mode!=='研究モード')assert.equal(await evaluate(()=>getComputedStyle(document.querySelector('.ui-page-heading h1')).fontSize),width<721?'22px':'28px',mode+': shared heading size');
      if(mode==='詰将棋')assert(await evaluate(()=>!document.querySelector('.tsume-mobile-count-summary')&&document.querySelector('.tsume-mobile-setup-main>section')?.getAttribute('aria-labelledby')==='mobile-source-heading'),'problem setup begins with source choices');
      if(mode==='次の一手'){
        const normal=await history('回答履歴');
        await click('必死問題','[aria-label="次の一手の問題形式"] button');
        await until(()=>evaluate(()=>!!document.querySelector('.hisshi-practice .practice-history-toggle')),'hisshi setup');
        await inspect('hisshi-setup');assert.deepEqual(await history('回答履歴'),normal,'same history button geometry');
        await click('回答履歴','.practice-history-toggle');
        assert(await evaluate(()=>document.querySelector('.practice-history-empty').textContent.includes('回答すると')));
      }
      if(mode==='PCと対戦'||mode==='終盤道場')await history('対戦履歴');
      if(mode==='盤外散歩'){await click('プロ棋士棋譜','.information-tabs button');await inspect('pro-kifu');}
      if(mode==='研究モード'){await click('公開フォルダー','.research-library-tabs button');await inspect('public-research');}
      if(mode==='マイページ')for(const tab of ['対戦レポート','共通設定','自由検討','研究','詰将棋','管理者設定']){
        await click(tab,'.settings-tabs button');await inspect('settings-'+tab);
      }
      if(mode==='自由検討'){
        for(const [label,selector] of [['棋譜履歴','.history-dialog'],['お気に入りの棋譜','.history-dialog']]){
          await click(label,'.normal-review-methods button');await until(()=>evaluate(s=>!!document.querySelector(s),selector),label);await inspect(label);
          await evaluate(s=>document.querySelector(s+' .history-heading button').click(),selector);
        }
        await click('棋譜を入力','.normal-review-methods button');
        await until(()=>evaluate(()=>!!document.querySelector('.manual-kifu-fields')),'manual fields');await inspect('manual-kifu');
      }
    }
  }
});

test('マイページの詰将棋設定は owner に表示し、一般ユーザーも出題設定を開ける', {
  skip: process.env.TEST_BROWSER !== '1', timeout: 60_000,
}, async t => {
  const {dir, origin, form} = await startServer(t);
  const owner = await form('/login', {id: 'owner', password: 'Owner-secret'});
  const member = await form('/register', {id: 'tsume-settings-reader', name: '一般ユーザー', password: 'Owner-secret', passphrase: 'fixture-invite-code'});
  const page = await startBrowser(t, {dir, origin});
  for (const [account, isAdmin] of [[owner, true], [member, false]]) {
    const [name, value] = account.cookie.split('=');
    await page.send('Network.setCookie', {name, value, url: origin});
    await page.home();
    await page.click('マイページ', '.mobile-home-menu button');
    await until(() => page.evaluate(() => Boolean(document.querySelector('.mp-tabs[role=tablist]'))), 'マイページの表示');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.mp-tabs .mp-tab-group')].map(group => ({
      label: group.querySelector('.mp-tab-group-label')?.textContent,
      tabs: [...group.querySelectorAll('[role=tab]')].map(tab => tab.textContent),
    }))), [
      {label: 'マイデータ（成績・棋力）', tabs: ['対戦レポート', '練習レポート', 'あなたの棋力']},
      {label: '設定', tabs: isAdmin ? ['共通設定', '自由検討', '研究', '詰将棋', '管理者設定'] : ['共通設定', '自由検討', '研究']},
    ]);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('#settings-tab-tsume'))), isAdmin);
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('#settings-tab-admin'))), isAdmin);

    if (isAdmin) {
      await page.click('詰将棋', '#settings-tab-tsume');
      await until(() => page.evaluate(() => Boolean(document.querySelector('#settings-tabpanel-tsume .tsume-settings-management'))), '管理者の詰将棋設定');
    }
    for (const [width, height] of [[375, 812], [434, 943], [844, 390], [1100, 768], [1200, 800], [1280, 900], [1400, 900], [1920, 1080]]) {
      await page.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 721});
      assert(await page.evaluate(() => {
        const tabs = [...document.querySelectorAll('.settings-tabs [role=tab]')];
        return tabs.every(tab => tab.getBoundingClientRect().height >= 44 && tab.scrollWidth <= tab.clientWidth + 1) &&
          document.documentElement.scrollWidth <= innerWidth + 1;
      }), `マイページのタブが収まる ${width}×${height}`);
      if (isAdmin && (width === 375 || width === 1280)) {
        for (const night of [false, true]) {
          await page.evaluate(night => document.documentElement.classList.toggle('theme-night', night), night);
          const adminColors = selected => page.evaluate(selected => {
            const active = document.querySelector(`#settings-tab-${selected}`);
            const other = document.querySelector('[data-admin-only][aria-selected=false]');
            const regular = document.querySelector('#settings-tab-common');
            const ctx = document.createElement('canvas').getContext('2d');
            const luminance = color => {
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
              const rgb = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(channel => {
                const value = channel / 255;
                return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
              });
              return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
            };
            const colors = [active, other].map(tab => {
              const { color, backgroundColor } = getComputedStyle(tab);
              const lightness = [luminance(color), luminance(backgroundColor)];
              return { color, backgroundColor, contrast: (Math.max(...lightness) + 0.05) / (Math.min(...lightness) + 0.05) };
            });
            return { colors, regular: getComputedStyle(regular).backgroundColor };
          }, selected);
          await page.click('詰将棋', '#settings-tab-tsume');
          const tsume = await adminColors('tsume');
          await page.click('管理者設定', '#settings-tab-admin');
          const admin = await adminColors('admin');
          assert.deepEqual(admin, tsume);
          assert(admin.colors.every(({ contrast, backgroundColor }) => contrast >= 4.5 && backgroundColor !== admin.regular));
          assert.notEqual(admin.colors[0].backgroundColor, admin.colors[1].backgroundColor);
          await page.capture(`admin-tabs-${width}-${night ? 'night' : 'day'}`);
        }
      }
    }
  }
  await page.home();
  await page.click('詰将棋', '.mobile-home-menu button');
  await until(() => page.evaluate(() => Boolean(document.querySelector('.tsume-mobile-setup'))), '一般ユーザーの出題設定');
});
