import {startBrowser,until} from './helpers/browser.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {startServer} from './helpers/server.mjs';

test('admin engine selection: available profiles, failures, persistence and mobile layout',{skip:process.env.TEST_BROWSER!=='1',timeout:120_000},async(t)=>{
  const previous={...process.env};
  process.env.USI_ENGINE_PATH=process.execPath;
  process.env.USI_ENGINE_ARGS=JSON.stringify([join(process.cwd(),'test/fixtures/switchable-engine.mjs'),'YaneuraOu NNUE V9.00Git 64APPLEM1 TOURNAMENT','ok']);
  process.env.USI_ENGINE_OPTIONS='{"MultiPV":1}';
  t.after(()=>{for(const key of ['USI_ENGINE_PATH','USI_ENGINE_ARGS','USI_ENGINE_OPTIONS']){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}});
  const {dir,origin,form,request}=await startServer(t,{engine:true,prepare:dir=>{
    mkdirSync(join(dir,'eval'));
    writeFileSync(join(dir,'eval','nn.bin'),'test-only evaluation');
    writeFileSync(join(dir,'eval','progress.bin'),'test-only evaluation');
    const profile=(name,mode)=>({path:process.execPath,args:[join(process.cwd(),'test/fixtures/switchable-engine.mjs'),name,mode],options:{EvalDir:join(dir,'eval'),MultiPV:1}});
    writeFileSync(join(dir,'engine-profiles.json'),JSON.stringify({tsuyou11mini:profile('mini browser fixture','ok'),tsuyou11micro:profile('broken browser fixture','fail'),nagisaV4:profile('NAGISA_V4 (YaneuraOu fixture)','ok')}));
  }});
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,capture,home}=await startBrowser(t,{dir,origin,acceptDialogs:true});

    const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
    const admin=async()=>{await home();await click('マイページ','.mobile-home-menu button');await click('管理者設定','.settings-tabs button');await until(()=>evaluate(()=>document.querySelector('.engine-selection option[value="nagisaV4"]')?.textContent==='NAGISA V4'),'engine selection loaded');};
    const select=async id=>{await evaluate(id=>{const select=document.querySelector('.engine-selection select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,id);select.dispatchEvent(new Event('change',{bubbles:true}));},id);};
    await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await admin();
    assert(await evaluate(()=>document.querySelector('.engine-selection option[value="current"]').textContent==='やねうら王 V9.00Git ／ 評価関数未確認'),'actual USI name and version are displayed without inventing an evaluation model');
    await capture('engine-label-current');
    await select('tsuyou11micro');await click('切り替える','.engine-selection-actions button');
    await until(()=>evaluate(()=>document.querySelector('.engine-selection [role="alert"]')?.textContent.includes('現在のソフトを継続')),'startup failure is shown');
    assert.equal((await(await request(owner,'/api/engine-selection')).json()).selected,'current');
    await select('nagisaV4');await click('切り替える','.engine-selection-actions button');
    await until(()=>evaluate(()=>document.querySelector('.engine-selection [role="status"]').textContent==='切り替えました。'),'engine switched');
    await until(()=>evaluate(()=>document.querySelector('.engine-info-card')?.textContent.includes('NAGISA_V4 (YaneuraOu fixture)')),'engine information refreshes');
    await capture('engine-selection-desktop');
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await admin();
    assert.equal(await evaluate(()=>document.querySelector('.engine-selection select').value),'nagisaV4','selection survives page reload');
    assert(await evaluate(()=>{const r=document.querySelector('.engine-selection select').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth;}),'mobile selector fits');
    await capture('engine-selection-mobile');
    const guest=await form('/register',{id:'engine-ui-guest',name:'背景確認',password:'Owner-secret',passphrase:'fixture-invite-code'}),[guestName,guestValue]=guest.cookie.split('=');
    await send('Network.setCookie',{name:guestName,value:guestValue,url:origin});await home();await click('マイページ','.mobile-home-menu button');
    assert(await evaluate(()=>![...document.querySelectorAll('.settings-tabs button')].some(button=>button.textContent==='管理者設定')),'only administrators can open engine controls');


});
