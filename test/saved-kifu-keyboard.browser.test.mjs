import test from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('favorite list closes with keyboard or close button and restores focus',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form,request}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const sfen='lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1';
  assert.equal((await request(user,'/api/saved-kifu','POST',{id:'favorite-keyboard',title:'確認用棋譜',savedAt:Date.now(),positions:[{sfen}],tags:[]})).status,200);
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  const key=async(key,code,n)=>{await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:n,...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:n});};
  for(const width of [1280,390]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});await home();await click('自由検討','.mobile-home-menu button');
    await until(()=>evaluate(()=>!!document.querySelector('.normal-review-methods')),'review menu');
    for(const action of ['Escape','close','backdrop','edit']){
      await evaluate(()=>{const button=[...document.querySelectorAll('.normal-review-methods button')].find(x=>x.textContent.includes('お気に入りの棋譜'));button.focus({preventScroll:true});window.favoriteOpener=button;window.beforeY=scrollY;});
      await key('Enter','Enter',13);
      await until(()=>evaluate(()=>document.activeElement?.getAttribute('aria-label')==='お気に入りした棋譜を閉じる'),'focus moves inside');
      await until(()=>evaluate(()=>!!document.querySelector('.saved-kifu-entry')),'favorite loaded');
      if(action==='edit'){
        await click('棋譜編集','.saved-kifu-controls button');
        await until(()=>evaluate(()=>!!document.activeElement?.closest('.history-editor')),'edit focused');
        await key('Escape','Escape',27);
        await until(()=>evaluate(()=>!!document.querySelector('.saved-kifu-entry')&&document.activeElement?.getAttribute('aria-label')==='お気に入りした棋譜を閉じる'),'escape closes editor only');
        await key('Escape','Escape',27);
      }else if(action==='Escape')await key('Escape','Escape',27);
      else if(action==='close')await click('','[aria-label="お気に入りした棋譜を閉じる"]');
      else await evaluate(()=>document.querySelector('.history-backdrop').dispatchEvent(new MouseEvent('mousedown',{bubbles:true})));
      await until(()=>evaluate(()=>!document.querySelector('#saved-kifu-title')&&document.activeElement===window.favoriteOpener),'focus returns to opener');
      assert.equal(await evaluate(()=>scrollY),await evaluate(()=>window.beforeY),'scroll remains unchanged');
    }
  }
});
