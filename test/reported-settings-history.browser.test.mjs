import test from 'node:test';
import assert from 'node:assert/strict';
import {InitialPositionSFEN} from 'tsshogi';
import {startBrowser,until,sleep} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('対局名のエラー修正と長すぎる入力の通知',{skip:process.env.TEST_BROWSER!=='1',timeout:45_000},async t=>{
 const {dir,origin,form}=await startServer(t);const user=await form('/login',{id:'owner',password:'Owner-secret'});
 const {send,evaluate,click,input,home}=await startBrowser(t,{dir,origin});const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 await home();await click('マイページ','.mobile-home-menu button');await click('共通設定','[role="tab"]');
 await sleep(500);
 const field=n=>`input[aria-label="本人の対局名 ${n}"]`;
 const enter=async(n,text)=>{await evaluate(selector=>{const e=document.querySelector(selector);e.focus();e.select();},field(n));await send('Input.insertText',{text});await evaluate(selector=>document.querySelector(selector).blur(),field(n));await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
 await enter(1,'fixture');assert.equal(await evaluate(selector=>document.querySelector(selector).value,field(1)),'fixture');await enter(2,'fixture');
 assert.match(await evaluate(()=>document.querySelector('#player-name-error')?.textContent || JSON.stringify([...document.querySelectorAll('.player-name-fields input')].map(x=>x.value))),/同じ対局名/);
 await enter(2,'different');assert.equal(await evaluate(()=>!!document.querySelector('#player-name-error')),false);
 await enter(3,'a'.repeat(500));
 assert.equal(await evaluate(selector=>document.querySelector(selector).value.length,field(3)),500);
 assert.match(await evaluate(()=>document.querySelector('#player-name-error')?.textContent),/100文字以内/);
});

test('0手で離脱した対局を保存せず履歴削除が別端末との同期でも残る',{skip:process.env.TEST_BROWSER!=='1',timeout:45_000},async t=>{
 const {dir,origin,form,request,data}=await startServer(t);const user=await form('/login',{id:'owner',password:'Owner-secret'});
 const zero={id:'zero',initialSfen:InitialPositionSFEN.STANDARD,sfen:InitialPositionSFEN.STANDARD,player:'black',seconds:1,moves:[]};
 const old={...zero,id:'old',result:'あなたの負け（投了）'};
 assert((await request(user,'/api/user-records/pc-match-history','POST',{value:{version:1,games:[old]}})).ok);
 const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 await home();await evaluate((id,game)=>localStorage.setItem(`user:${id}:shogi-pc-match-v1`,JSON.stringify({version:1,game})),user.id,zero);
 await click('PCと対戦','.mobile-home-menu button');await until(()=>evaluate(()=>!!document.querySelector('.pc-match.playing')),'0手対局');
 await click('出題設定に戻る','.app-menu-button');await click('対戦履歴','.pc-match .practice-history-toggle');
 await until(()=>evaluate(()=>document.querySelectorAll('.pc-history-item').length===1),'履歴の読み込み');
 assert.match(await evaluate(()=>document.querySelector('.pc-history-item').textContent),/日時不明.*先手.*1秒\/手.*うっかり なし/);
 await click('削除','.pc-history-delete');await click('削除する','.pc-history-delete-confirm button');
 await until(async()=>!(await data(user,'/api/user-records/pc-match-history')).value.games.length,'履歴の削除');
 const stale=await request(user,'/api/user-records/pc-match-history','POST',{value:{version:1,games:[old]}});
 assert.equal((await stale.json()).value.games.length,0);
});
