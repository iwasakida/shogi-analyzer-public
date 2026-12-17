import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';
import {createTsumeStore} from '../lib/tsume-store.mjs';

for(const [width,height] of [[1920,959],[390,844]])test(`settings, search and list controls at ${width}×${height}`,{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
  const {dir,origin,form}=await startServer(t,{prepare:async dir=>{
    const store=createTsumeStore(join(dir,'tsume.sqlite'));
    store.upsertProblem({sfen:'3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1',matePly:1,sourceType:'composed',verifiedStatus:'verified',solution:['R*5b'],conditions:{composed:true,tags:['捨て駒']}});
    store.close();
    await writeFile(join(dir,'pro-kifu.json'),JSON.stringify([
      {id:'a',blackName:'棋士甲',whiteName:'棋士乙',event:'確認戦',date:'2026-12-09',moves:1,text:'fixture',source:'fixture',opening:{sides:{black:{tags:['四間飛車']},white:{tags:[]}}}},
      {id:'b',blackName:'棋士甲',whiteName:'棋士丙',event:'確認戦',date:'2026-12-08',moves:1,text:'fixture',source:'fixture'},
    ]));
  }});
  const user=await form('/login',{id:'owner',password:'Owner-secret'});
  const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});
  const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<721});
  const edit=async(selector,value)=>{
    await evaluate(s=>document.querySelector(s).focus(),selector);
    await evaluate(s=>document.querySelector(s).select(),selector);
    if(value)await send('Input.insertText',{text:value});
    else {
      await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
      await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8});
    }
    await evaluate(s=>document.querySelector(s).blur(),selector);
  };
  const press=async(selector,key)=>evaluate((selector,key)=>{
    const button=document.querySelector(selector);button.focus();
    button.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  },selector,key);
  await home();await click('PCと対戦','.mobile-home-menu button');
  await until(()=>evaluate(()=>[...document.querySelectorAll('.pc-match select option')].some(x=>x.textContent==='自由設定')),'PC settings');
  await evaluate(()=>{const option=[...document.querySelectorAll('.pc-match select option')].find(x=>x.textContent==='自由設定');option.parentElement.value=option.value;option.parentElement.dispatchEvent(new Event('change',{bubbles:true}));});
  await click('詳細設定・駒の追加','.pc-position-editor summary');
  await input('.pc-editor-controls input','5五');await click('配置する','.pc-editor-controls button');
  assert(await evaluate(()=>document.querySelector('[data-editor-target="55"] .piece')?.textContent==='歩'));
  await input('.pc-editor-controls input','00');await click('配置する','.pc-editor-controls button');
  assert.match(await evaluate(()=>document.querySelector('.pc-position-editor [role=alert]').textContent),/配置先/);
  const hand='.pc-editor-hands input[aria-label="先手の持ち駒 歩"]';await edit(hand,'999');
  assert.equal(await evaluate(s=>document.querySelector(s).value,hand),'0');
  assert.match(await evaluate(s=>document.querySelector(s).parentElement.textContent,hand),/0〜18の整数/);
  for(const value of ['99','-5']){await edit(hand,value);assert.equal(await evaluate(s=>document.querySelector(s).value,hand),'0');assert.equal(await evaluate(s=>document.querySelector(s).getAttribute('aria-invalid'),hand),'true');}
  await edit(hand,'');assert.equal(await evaluate(s=>document.querySelector(s).value,hand),'0');
  await edit(hand,'2');assert.equal(await evaluate(s=>document.querySelector(s).value,hand),'2');
  await home();await click('マイページ','.mobile-home-menu button');await click('共通設定','.settings-tabs button');
  const first='.player-name-fields input:nth-child(1)',second='.player-name-fields input:nth-child(2)';
  await edit(first,'  棋士甲  ');await edit(second,'　 ');
  assert.match(await evaluate(()=>document.querySelector('#player-name-error')?.textContent || ''),/空白/);
  await edit(second,'棋士 甲');
  assert.match(await evaluate(()=>document.querySelector('#player-name-error')?.textContent || ''),/すでに登録/);
  assert.equal(await evaluate(s=>document.querySelector(s).value,first),'棋士甲');
  if(width===1920)assert(await evaluate(()=>{
    const tabs=[...document.querySelectorAll('.mp-tabs button[role=tab]')];
    const painted=tabs.filter(tab=>getComputedStyle(tab).backgroundColor!=='rgba(0, 0, 0, 0)');
    const list=document.querySelector('.home-design-options');
    const card=list.children[2].getBoundingClientRect(), bounds=list.getBoundingClientRect();
    return painted.length===1 && card.right<=bounds.right && card.top===list.children[0].getBoundingClientRect().top;
  }));
  await click('研究','.settings-tabs button');
  const widthInput='input[aria-label="研究の盤面幅比率"]';
  const beforeWidth=await evaluate(s=>document.querySelector(s).value,widthInput);
  for(const invalid of ['999','0','-1','']){
    await edit(widthInput,invalid);
    assert.equal(await evaluate(s=>document.querySelector(s).value,widthInput),beforeWidth);
    assert.match(await evaluate(s=>document.querySelector(s).parentElement.textContent,widthInput),/22〜55の整数/);
    assert(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'範囲の警告が画面からはみ出さない');
  }
  await home();await click('研究モード','.mobile-home-menu button');
  await press('.research-library-tabs [aria-selected=true]','ArrowRight');
  assert.match(await evaluate(()=>document.activeElement.textContent),/公開フォルダー/);
  await press('.research-library-tabs [aria-selected=true]','End');
  assert.match(await evaluate(()=>document.activeElement.textContent),/棋譜検索/);
  await home();await click('盤外散歩','.mobile-home-menu button');await click('プロ棋士棋譜','.information-tabs button');
  await until(()=>evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length===2),'pro library');
  await input('.pro-kifu-library input','棋士甲 ＃四間飛車 20261209');
  assert.equal(await evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length),1);
  await input('.pro-kifu-library input','12月9日');
  assert.equal(await evaluate(()=>document.querySelectorAll('.pro-kifu-list article').length),1);
  await home();await click('詰将棋','.mobile-home-menu button');await click('詰将棋一覧');
  assert(await evaluate(()=>[...document.querySelectorAll('.tsume-library-source-filter button')].every(button=>button.scrollWidth<=button.clientWidth+1)),'出題元の文字が収まる');
  if(width<721)await click('手数・タグ・並び順','.tsume-library-advanced-toggle');
  await click('すべての手数','[aria-labelledby="tsume-library-ply-label"] button');
  await click('加点項目のタグで探す','.tsume-library-tag-row button');
  await click('捨て駒','.tsume-library-tag-groups button');
  await press('.tsume-library-tag-groups button','Escape');
  assert.equal(await evaluate(()=>!!document.querySelector('.tsume-library-tag-groups')),false);
  assert.equal(await evaluate(()=>document.activeElement.getAttribute('aria-expanded')),'false');
  await click('古典','.tsume-library-source-filter button');
  assert.equal(await evaluate(()=>document.querySelectorAll('.tsume-library-tag-row .selected.tag').length),0);
});
