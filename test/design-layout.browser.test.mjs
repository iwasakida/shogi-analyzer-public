import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

test('shared design: setup controls remain visible across desktop and mobile viewports',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const sfen='3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1';
  const {dir,origin,form}=await startServer(t,{engine:true,prepare:dir=>{
    writeFileSync(join(dir,'pro-kifu.json'),JSON.stringify([{id:'pro-ui',blackName:'Professional Black',whiteName:'Professional White',date:'2000-01-01',event:'Pro UI fixture',moves:2,source:'GSDB',sourceUrl:'https://japanesechess.net/gsdb/',text:readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8')}]));
    const store=createTsumeStore(join(dir,'tsume.sqlite'));store.upsertProblem({sfen,matePly:1,sourceType:'history',verifiedStatus:'verified',solution:['R*5b']});const three=JSON.parse(readFileSync(new URL('./fixtures/tsume-positions.json',import.meta.url))).threePly;store.upsertProblem({sfen:three.sfen,attacker:'white',matePly:3,sourceType:'public',verifiedStatus:'verified',solution:three.pv});store.close();
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,load,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    const fixture=readFileSync(new URL('./fixtures/research-create.kif',import.meta.url),'utf8');
    const issues=[];
    const check=async(name,selector,{fit=true,heading=true}={})=>{
      await until(()=>evaluate(selector=>!!document.querySelector(selector),selector),name+' mounted');
      await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const info=await evaluate((selector,heading)=>{
        const e=document.querySelector(selector),h=e.querySelector('.ui-page-heading'),surface=e.querySelector('.ui-surface');
        const visible=[...e.querySelectorAll('button,input[type=file],select')].filter(b=>{const r=b.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(b).visibility!=='hidden'&&!b.closest('details:not([open])');});
        return {width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollHeight,headingTop:h?h.getBoundingClientRect().top+scrollY:undefined,headingVisible:!!h&&h.getBoundingClientRect().height>0&&getComputedStyle(h).clipPath==="none",heading:h?.querySelector('h1')?.textContent,headingSize:h&&getComputedStyle(h.querySelector('h1')).fontSize,headingBg:h&&getComputedStyle(h).backgroundColor,headingAligned:!surface||Math.abs(h.getBoundingClientRect().left-surface.getBoundingClientRect().left)<1&&Math.abs(h.getBoundingClientRect().right-surface.getBoundingClientRect().right)<1,surfaceBg:surface&&getComputedStyle(surface).backgroundColor,overflow:document.documentElement.scrollWidth>innerWidth+1,covered:visible.filter(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.top>=0&&r.bottom<=innerHeight&&!b.contains(hit);}).map(b=>b.textContent.trim().slice(0,30)),outside:visible.filter(b=>{const r=b.getBoundingClientRect();return r.left<0||r.right>innerWidth+1;}).map(b=>b.textContent.trim().slice(0,30))};
      },selector,heading);
      if(fit) {
        const unreachable=await evaluate(async selector=>{
          const buttons=[...document.querySelector(selector).querySelectorAll('button,select')].filter(button=>button.getBoundingClientRect().height&&!button.closest('details:not([open])'));
          const failures=[];
          for(const button of buttons) {
            button.scrollIntoView({block:'center',behavior:'instant'});
            await new Promise(resolve=>requestAnimationFrame(resolve));
            const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
            if(r.top<0||r.bottom>innerHeight+1||!button.contains(hit))failures.push(button.textContent.trim().slice(0,30));
          }
          window.scrollTo({top:0,behavior:'instant'});return failures;
        },selector);
        if(unreachable.length)issues.push({name,unreachable});
      }
      if(info.overflow||fit&&(info.outside.length||info.covered.length)||heading&&(!info.heading||!info.headingVisible))issues.push({name,...info});
      console.log('Layout',name,JSON.stringify(info));await capture(name.replace('自由検討','free-analysis').replace('詰将棋','tsume').replace('次の一手','next').replace('終盤道場','dojo').replace('PCと対戦','pc').replace('マイページ','settings'));return info;
    };
    await send('Network.clearBrowserCookies');
    await send('Emulation.setDeviceMetricsOverride',{width:375,height:600,deviceScaleFactor:1,mobile:true});
    for(const path of ['/login','/register']) {
      await load('Page.navigate',{url:origin+path});
      await check(path.slice(1)+'-375x600','main',{heading:false});
    }
    const newcomer=await form('/register',{id:'new-player',name:'新規ユーザー',password:'New-player-secret',passphrase:'fixture-invite-code'});
    const [newName,newValue]=newcomer.cookie.split('=');
    await send('Network.setCookie',{name:newName,value:newValue,url:origin});
    await home();
    assert.equal(await evaluate(()=>document.querySelector('.home-profile-prompt')?.textContent),'本人の対局名を登録');
    await click('マイページ','.mobile-home-menu button');
    assert(await evaluate(()=>document.querySelector('.settings-panel .setting-row')?.classList.contains('player-names-setting')),'identity is the first common setting');
    assert.equal(await evaluate(()=>[...document.querySelectorAll('.player-name-fields input')].map(input=>input.value).join('\n').replace(/\n+$/,'')),'','registration leaves identity blank');
    const enterName=async(selector,value)=>{
      await evaluate(selector=>document.querySelector(selector).focus(),selector);
      await input(selector,value);
      await evaluate(selector=>document.querySelector(selector).blur(),selector);
    };
    await enterName('input[aria-label="本人の対局名 1"]','SampleWarsName');await enterName('input[aria-label="本人の対局名 2"]','棋譜用の名前');
    await click('メニューへ戻る','.app-mode-header button');await home();
    assert.equal(await evaluate(()=>!!document.querySelector('.home-profile-prompt')),false,'configured names remove home prompt after reload');
    await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');
    assert.equal(await evaluate(()=>[...document.querySelectorAll('.player-name-fields input')].map(input=>input.value).join('\n').replace(/\n+$/,'')),'SampleWarsName\n棋譜用の名前','both identities survive reload');
    for(const n of [1,2])await enterName(`input[aria-label="本人の対局名 ${n}"]`,'');
    await click('メニューへ戻る','.app-mode-header button');await home();
    assert(await evaluate(()=>!!document.querySelector('.home-profile-prompt')),'clearing names restores the prompt');
    await send('Network.setCookie',{name,value,url:origin});
    for(const [width,height] of [[1440,900],[390,664],[320,568]]) {
      await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});
      const suffix=width+'x'+height;
      await home();await check('home-'+suffix,'.mobile-home-screen',{heading:false});
      for(const [label,selector] of [['自由検討','.normal-review-menu'],['詰将棋','.tsume-mobile-setup'],['次の一手','.next-setup-screen'],['終盤道場','.pc-match.dojo:not(.playing)'],['PCと対戦','.pc-match:not(.dojo):not(.playing)'],['研究モード','.research-library'],['盤外散歩','.information-hub'],['マイページ','.settings-panel']]) {
        await home();await click(label,'.mobile-home-menu button');
        if(label==='自由検討'){
          await click('棋譜を貼り付け','.normal-review-methods button');await input('.clipboard-fallback textarea',fixture);await click('棋譜を読み込む','.clipboard-fallback button');
          await until(()=>evaluate(()=>!document.querySelector('.clipboard-fallback')),'import');
        }
        if(label==='詰将棋'){await until(()=>evaluate(()=>!!document.querySelector('.tsume-mobile-mate-options button:not(:disabled)')),'counts loaded');assert(await evaluate(()=>!document.querySelector('.tsume-mobile-count-summary')),'setup starts with choices, without database totals');}
        await check(label+'-'+suffix,selector,{fit:!['研究モード','盤外散歩','マイページ'].includes(label)});
        if(label==='PCと対戦') {
          await evaluate(()=>{const e=document.querySelector('.pc-match-setup>label select');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(e,'custom');e.dispatchEvent(new Event('change',{bubbles:true}));});
          await until(()=>evaluate(()=>!!document.querySelector('.pc-position-editor')),'custom position editor');
          await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          assert(await evaluate(()=>{const r=document.querySelector('.pc-match-primary').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}),'custom position start stays visible');
          await evaluate(()=>{const e=document.querySelector('.pc-match-setup>label select');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(e,e.options[0].value);e.dispatchEvent(new Event('change',{bubbles:true}));});
        }
        if(label==='マイページ'){
          await click('共通設定','.settings-tabs button');
          if(width===1440){
          await click('パスワードを変更','.password-change>summary');
          for(const name of ['currentPassword','passphrase','newPassword','confirmPassword']) {
            await input(`.password-change [name="${name}"]`,'Visibility-check');
            await click('',`.password-visibility[aria-controls="password-change-${name}"]`);
            assert(await evaluate(name=>{const e=document.querySelector(`.password-change [name="${name}"]`);return e.type==='text'&&e.value==='Visibility-check'&&[...document.querySelectorAll('.password-input input')].filter(input=>input!==e).every(input=>input.type==='password');},name),'reveal only the selected password field without changing its value');
            await click('',`.password-visibility[aria-controls="password-change-${name}"]`);
            assert.equal(await evaluate(name=>document.querySelector(`.password-change [name="${name}"]`).type,name),'password');
          }
          await click('パスワードを変更','.password-change>summary');
          await until(()=>evaluate(()=>[...document.querySelectorAll('.password-input input')].every(input=>input.value===''&&input.type==='password')),'closing clears and hides passwords');
          }
          const toggle=await evaluate(()=>{const e=document.querySelector('label.setting-row input[type=checkbox]');const before=e.checked;e.closest('label').click();return {before,after:e.checked,label:!!e.closest('label')};});
          assert(toggle.label&&toggle.before!==toggle.after,'setting description toggles the checkbox');
          await click('研究','.settings-tabs button');
          assert(await evaluate(()=>document.querySelector('input[aria-label="研究の盤面幅比率"]').getBoundingClientRect().width>=70),'research numeric field remains editable');

          for(const tab of ['共通設定','自由検討','研究','詰将棋','管理者設定']) {await click(tab,'.settings-tabs button');await check('settings-tab-'+tab+'-'+suffix,selector,{fit:false});}
        }
      }
    }
    if(process.env.BROWSER_CAPTURE_DIR)writeFileSync(join(process.env.BROWSER_CAPTURE_DIR,'issues.json'),JSON.stringify(issues,null,2));
    assert.equal(issues.length,0,'Layout issues: '+JSON.stringify(issues));

});
