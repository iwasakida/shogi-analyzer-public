import {startBrowser, until} from './helpers/browser.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { readFile,writeFile,mkdir } from "node:fs/promises";
import { join } from "node:path";
import {startServer} from "./helpers/server.mjs";

import { Position,InitialPositionSFEN } from "tsshogi";

test("dojo and PC match expose four mobile actions without an extra menu",{skip:process.env.TEST_BROWSER!=="1",timeout:120_000},async t=>{
  const server=await startServer(t,{engine:true,prepare:async dir=>{
    for(const file of ["engine-profiles.json","engine-selection.json"])await writeFile(join(dir,file),await readFile(join(".data",file)));
  }});
  const owner=await server.form('/login',{id:'owner',password:'Owner-secret'});
  const page=await startBrowser(t,{dir:server.dir,origin:server.origin});
  const [name,value]=owner.cookie.split('=');await page.send('Network.setCookie',{name,value,url:server.origin});
  const home=page.home;
  const initial=InitialPositionSFEN.STANDARD,position=Position.newBySFEN(initial);
  position.doMove(position.createMoveByUSI("7g7f"));position.doMove(position.createMoveByUSI("3c3d"));
  const game={id:"four-buttons",startedAt:new Date().toISOString(),initialSfen:initial,sfen:position.sfen,player:"black",seconds:1,moves:[{usi:"7g7f",label:"▲７六歩"},{usi:"3c3d",label:"△３四歩"}]};
  for(const mode of ["PCと対戦","終盤道場"]){
    for(const [width,height]of [[320,640],[390,844],[844,390],[1280,720]]){
      await page.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<900});
      await home();
      const key=`user:${owner.id}:${mode==="終盤道場"?"shogi-endgame-dojo-match-v1":"shogi-pc-match-v1"}`;
      await page.evaluate((key,game)=>localStorage.setItem(key,JSON.stringify({version:1,game})),key,game);
      await page.click(mode,".mobile-home-menu button");
      await until(()=>page.evaluate(()=>!!document.querySelector(".pc-match.playing")),"restored match");
      if(width===1280){
        assert(await page.evaluate(()=>!!document.querySelector(".pc-match-kifu")&&!document.querySelector(".pc-match-mobile-controls")),"desktop keeps its visible kifu panel");
        continue;
      }
      const layout=await page.evaluate(()=>{
        const buttons=[...document.querySelectorAll(".pc-match-mobile-actions>button")],rects=buttons.map(e=>e.getBoundingClientRect());
        return {labels:buttons.map(e=>e.childNodes[0].textContent.trim()),fit:rects.every(r=>r.left>=0&&r.right<=innerWidth+1&&r.height>=44),horizontal:rects.every(r=>Math.abs(r.top-rects[0].top)<1),overflow:document.documentElement.scrollWidth>innerWidth+1,old:document.body.textContent.includes("終了操作・その他")};
      });
      assert.deepEqual(layout.labels,["棋譜","ヒント","待った","投了"]);assert(layout.fit);assert(!layout.overflow);assert(!layout.old);
      const measureBoard=()=>page.evaluate(()=>{
        const wrap=document.querySelector(".pc-match-board .board-wrap");
        const {x,y,width,height}=wrap.querySelector(".board-grid").getBoundingClientRect();
        const {height:flipHeight}=wrap.querySelector(".board-toolbar button").getBoundingClientRect();
        const {height:handHeight}=wrap.querySelector(".hand-top").getBoundingClientRect();
        return {bounds:[x,y,width,height],flipped:wrap.classList.contains("flipped"),flipHeight,handHeight};
      });
      const before=await measureBoard();
      if(width<720){
        assert(layout.horizontal,"four buttons share a row at "+width);
        assert(before.flipHeight>=36&&before.flipHeight<=40,"the flip button is compact");
        assert.equal(before.handHeight,48,"the hand tray retains its height");
      }
      await page.click("盤面反転",".pc-match-board .board-toolbar button");
      await until(async()=>(await measureBoard()).flipped!==before.flipped,"the view reverses");
      assert.deepEqual(await measureBoard(),{...before,flipped:!before.flipped},"the board stays in place when flipped");
      await page.click("盤面反転",".pc-match-board .board-toolbar button");
      console.log(mode,width,"four actions fit");
      if(width!==390)continue;
      if(process.env.BROWSER_CAPTURE_DIR){await mkdir(process.env.BROWSER_CAPTURE_DIR,{recursive:true});const shot=await page.send("Page.captureScreenshot",{format:"png"});await writeFile(join(process.env.BROWSER_CAPTURE_DIR,mode==="終盤道場"?"dojo-actions.png":"pc-actions.png"),Buffer.from(shot.data,"base64"));}
      await page.click("棋譜",".pc-match-mobile-actions button");
      await until(()=>page.evaluate(()=>document.querySelector("dialog[open] h2")?.textContent.includes("棋譜")),"kifu opens");
      await page.click("×","dialog[open] header button");
      await page.click("ヒント",".pc-match-mobile-actions button");
      await until(()=>page.evaluate(()=>document.querySelectorAll(".pc-match-hint li").length===3),"hint candidates");
      assert.deepEqual((await measureBoard()).bounds,before.bounds,"showing a hint keeps the board in place");
      assert.equal(await page.evaluate(()=>document.querySelectorAll(".pc-match-mobile-actions>button").length),4);
      await page.click("ヒント",".pc-match-mobile-actions button");
      await until(()=>page.evaluate(()=>!document.querySelector(".pc-match-hint")),"hint hides");
      assert.deepEqual((await measureBoard()).bounds,before.bounds,"hiding a hint keeps the board in place");
      await page.click("投了",".pc-match-mobile-actions button");
      await until(()=>page.evaluate(()=>document.querySelector("dialog[open] h2")?.textContent==="投了しますか？"),"resignation confirmation");
      await page.click("対局を続ける","dialog[open] button");
      assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).game.result||null,key),null,"cancel does not resign");
      await page.click("待った",".pc-match-mobile-actions button");
      await until(()=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)).game.moves.length===0,key),"take back removes the last pair of moves");
      assert(await page.evaluate(()=>document.querySelector(".pc-match-mobile-actions .pc-match-take-back").disabled),"take back is disabled at the starting position");
      await page.click("投了",".pc-match-mobile-actions button");await page.click("投了する","dialog[open] button");
      await until(()=>page.evaluate(()=>document.querySelector("dialog[open] h2")?.textContent==="対局終了"),"result opens");
      assert.equal(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)).game.result,key),"あなたの負け（投了）");
    }
  }
});
