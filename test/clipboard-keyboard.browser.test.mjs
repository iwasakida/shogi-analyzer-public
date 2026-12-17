import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('clipboard dialog focuses input and restores its opener when dismissed',{skip:process.env.TEST_BROWSER!=='1',timeout:60_000},async t=>{
  const {dir,origin,form}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');
  await send('Network.setCookie',{name,value,url:origin});
  const key=async(key,code,keyCode)=>{
    await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:keyCode,...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});
    await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:keyCode});
  };
  for(const width of [1280,390]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
    await home();
    await click('自由検討','.mobile-home-menu button');
    await until(()=>evaluate(()=>!!document.querySelector('.normal-review-methods button')),'review menu');
    for(const dismissal of ['Escape','button','backdrop']){
      await evaluate(()=>{const button=[...document.querySelectorAll('.normal-review-methods button')].find(button=>button.getBoundingClientRect().height>0&&button.textContent.includes('棋譜を貼り付け'));button.focus({preventScroll:true});window.clipboardOpener=button;window.scrollBeforeClipboard=scrollY;});
      await key('Enter','Enter',13);
      await until(()=>evaluate(()=>document.activeElement?.id==='clipboard-kifu'),'focus on clipboard input');
      if(dismissal==='Escape')await key('Escape','Escape',27);
      else if(dismissal==='button')await click('閉じる','.clipboard-fallback button');
      else await evaluate(()=>document.querySelector('.clipboard-fallback-backdrop').dispatchEvent(new MouseEvent('mousedown',{bubbles:true})));
      await until(()=>evaluate(()=>!document.querySelector('.clipboard-fallback')&&document.activeElement===window.clipboardOpener),'focus returned to opener');
      assert.equal(await evaluate(()=>scrollY),await evaluate(()=>window.scrollBeforeClipboard),'scroll position preserved');
    }
  }
});
