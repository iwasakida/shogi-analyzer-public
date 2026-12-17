import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('PC対戦・終盤道場はPCとスマホで7種類の思考時間を選択できる',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async t=>{
  const {dir,origin,form}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [1440,390]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<721});
    for(const label of ['PCと対戦','終盤道場']) {
      await home();await click(label,'.mobile-home-menu button');
      await until(()=>evaluate(()=>[...document.querySelectorAll('label')].some(l=>l.textContent.includes('PCの思考時間'))),'thinking time select');
      assert.deepEqual(await evaluate(()=>[...[...document.querySelectorAll('label')].find(l=>l.textContent.includes('PCの思考時間')).querySelector('select').options].map(o=>Number(o.value))),[1,2,3,5,10,30,60]);
      await evaluate(()=>{const select=[...document.querySelectorAll('label')].find(l=>l.textContent.includes('PCの思考時間')).querySelector('select');select.value='2';select.dispatchEvent(new Event('change',{bubbles:true}));});
      await until(()=>evaluate(()=>[...document.querySelectorAll('label')].find(l=>l.textContent.includes('PCの思考時間')).querySelector('select').value==='2'),'2 seconds selected');
    }
  }
});
