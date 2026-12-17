import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {InitialPositionSFEN} from 'tsshogi';
import {startServer} from './helpers/server.mjs';
import {startBrowser,until} from './helpers/browser.mjs';

test('dojo shows historical pro ranks in desktop and mobile and restores legacy games',{skip:process.env.TEST_BROWSER!=='1',timeout:60000},async t=>{
 const {dir,origin,form}=await startServer(t,{prepare:async dir=>{
  await writeFile(join(dir,'endgame-dojo.json'),JSON.stringify([{id:'rank-test',sfen:InitialPositionSFEN.STANDARD,side:'black',score:1500,thirdScore:0,ruleVersion:1,source:{type:'pro',id:'rank-game'}}]));
  await writeFile(join(dir,'pro-kifu.json'),JSON.stringify([{id:'rank-game',blackName:'村山聖',whiteName:'三浦弘行',blackRank:'八段',whiteRank:'五段',date:'1997-01-01',event:'ＮＨＫ杯戦',text:'先手：村山聖八段\n後手：三浦弘行五段\n'}]));
 }});
 const user=await form('/login',{id:'owner',password:'Owner-secret'});
 const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
 const [name,value]=user.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
 for(const width of [1280,390]){
  await send('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<500});await home();
  const game={id:'legacy-'+width,initialSfen:InitialPositionSFEN.STANDARD,sfen:InitialPositionSFEN.STANDARD,player:'black',seconds:1,moves:[],dojoId:'rank-test',dojoSource:{event:'ＮＨＫ杯戦',blackName:'村山聖',whiteName:'三浦弘行'}};
  await evaluate((id,game)=>localStorage.setItem(`user:${id}:shogi-endgame-dojo-match-v1`,JSON.stringify({version:1,game,flipped:false,reviewPly:null})),user.id,game);
  await click('終盤道場','.mobile-home-menu button');
  const selector=width<500?'.pc-match-mobile-source':'.pc-match-source';
  await until(()=>evaluate(s=>document.querySelector(s)?.textContent.includes('村山聖八段 対 三浦弘行五段'),selector),'ranked source');
  assert.match(await evaluate(s=>document.querySelector(s).textContent,selector),/村山聖八段 対 三浦弘行五段/);
 }
});
