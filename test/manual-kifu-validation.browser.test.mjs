import test from 'node:test';
import assert from 'node:assert/strict';
import {startBrowser,until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('manual kifu validation updates when the user corrects names',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form}=await startServer(t);
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  for(const width of [390,1280]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});
    await home();await click('自由検討','.mobile-home-menu button');await click('棋譜を入力','.normal-review-methods button');
    const black='.manual-kifu-fields label:nth-child(1) input',white='.manual-kifu-fields label:nth-child(2) input';
    await until(()=>evaluate(s=>!!document.querySelector(s),black),'manual fields');
    await input('.manual-kifu-fields input[type="date"]','2999-12-13');
    assert.match(await evaluate(()=>document.querySelector('#manual-date-warning')?.textContent),/未来の日付/);
    await input(black,'');await input(white,'');await click('指し手の入力へ','.manual-kifu-actions button');
    await until(()=>evaluate(()=>document.querySelector('.manual-kifu-error')?.textContent.includes('対局者名')),'validation error');
    await input(black,'先手');
    assert(await evaluate(()=>document.querySelector('.manual-kifu-error')?.textContent.includes('対局者名')),'error remains while the other name is empty');
    await input(white,'後手');
    await until(()=>evaluate(()=>!document.querySelector('.manual-kifu-error')),'error clears when both names are corrected');
    await click('指し手の入力へ','.manual-kifu-actions button');
    assert(await evaluate(()=>!!document.querySelector('.manual-kifu-board')),'corrected information can proceed');
    await click('','.manual-kifu-board [data-square="77"]');await click('','.manual-kifu-board [data-square="76"]');
    await click('対局情報','.manual-kifu-actions button');
    assert.match(await evaluate(()=>[...document.querySelectorAll('.manual-kifu-fields label')].find(label=>label.textContent.includes('開始局面'))?.textContent),/指し手の入力後は開始局面を変更できません/);
    await click('指し手の入力へ','.manual-kifu-actions button');await click('一手戻す','.manual-kifu-actions button');
    await click('下書きを残して戻る','.manual-kifu-editor header button');
  }
});
