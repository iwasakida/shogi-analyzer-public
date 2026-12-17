import {startChrome, connectCdp, openHome, until} from './helpers/browser.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import { join } from "node:path";
import {startServer} from "./helpers/server.mjs";

test("two real browser accounts retain different free/research time and MultiPV settings",{skip:process.env.TEST_BROWSER!=="1",timeout:180_000},async t=>{
  const previous={...process.env};
  const server=await startServer(t,{engine:true,prepare:dir=>{
    process.env.USI_ENGINE_PATH=process.execPath;
    process.env.USI_ENGINE_ARGS=JSON.stringify([join(process.cwd(),'test/fixtures/concurrent-engine.mjs'),join(dir,'engine-trace.jsonl')]);
    process.env.USI_ENGINE_OPTIONS='{"Threads":1,"USI_Hash":64,"MultiPV":1}';
  }});
  t.after(()=>{for(const key of ['USI_ENGINE_PATH','USI_ENGINE_ARGS','USI_ENGINE_OPTIONS'])if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];});
  const a=await server.form("/login",{id:"owner",password:"Owner-secret"});
  const b=await server.form("/register",{id:"settings-b",name:"設定確認",password:"Owner-secret",passphrase:"fixture-invite-code"});
  const root="lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
  for(const [user,startSfen] of [[a,root],[b,root.replace(" b "," w ")]])
    assert.equal((await server.request(user,"/api/research","POST",{name:"同時設定確認",startSfen})).status,201);
  const chrome=await startChrome(t,server.dir),connections=[];
  t.after(()=>connections.forEach(client=>client.close()));
  const version=await(await fetch(chrome+'/json/version')).json();
  const browser=await connectCdp(version.webSocketDebuggerUrl);connections.push(browser);
  const pages=[];
  for(const user of [a,b]) {
    const {browserContextId}=await browser.send("Target.createBrowserContext");
    const {targetId}=await browser.send("Target.createTarget",{url:"about:blank",browserContextId});
    const targets=await(await fetch(chrome+"/json/list")).json();
    const page=await connectCdp(targets.find(target=>target.id===targetId).webSocketDebuggerUrl);pages.push(page);connections.push(page);
    await page.send("Page.enable");await page.send("Network.enable");
    const [name,value]=user.cookie.split("=");await page.send("Network.setCookie",{name,value,url:server.origin});
    await page.send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await page.send("Page.addScriptToEvaluateOnNewDocument",{source:`window.analysisTraffic=[];const NativeWS=window.WebSocket;window.WebSocket=class extends NativeWS{constructor(...args){super(...args);this.addEventListener('message',event=>{try{window.analysisTraffic.push({direction:'in',time:Date.now(),...JSON.parse(event.data)});}catch{}});}send(raw){try{window.analysisTraffic.push({direction:'out',time:Date.now(),...JSON.parse(raw)});}catch{}return super.send(raw);}};`});
  }
  const [pa,pb]=pages;
  const home=page=>openHome(page,server.origin);
  const settings=async(page,values)=>{
    await home(page);await page.click("マイページ",".mobile-home-menu button");
    await page.click("自由検討",".settings-tabs button");
    await page.evaluate((time,count)=>{
      const controls=document.querySelectorAll("#settings-tabpanel-normal select"),set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set;
      for(const [index,value]of [[0,time],[1,count]]){set.call(controls[index],String(value));controls[index].dispatchEvent(new Event("change",{bubbles:true}));}
    },values.normalTime,values.normalCount);
    await page.click("研究",".settings-tabs button");
    await page.evaluate((time,count,length)=>{
      const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value").set;
      for(const [label,value]of [["研究の解析時間",time],["研究の候補手数",count],["研究の読み筋手数",length]]){const control=document.querySelector(`select[aria-label="${label}"]`);if(!control)throw Error(label);set.call(control,String(value));control.dispatchEvent(new Event("change",{bubbles:true}));}
    },values.researchTime,values.researchCount,values.length);
    await until(()=>page.evaluate((id,values)=>{const saved=JSON.parse(localStorage.getItem(`user:${id}:shogi-settings`)||"{}");return String(saved.analysisPreset)===String(values.normalTime)&&Number(saved.multiPv)===values.normalCount&&saved.researchSeconds===values.researchTime&&saved.researchMultiPv===values.researchCount&&saved.researchPvLength===values.length;},page===pa?a.id:b.id,values),"settings saved separately");
  };
  const va={normalTime:30,normalCount:1,researchTime:3,researchCount:3,length:4},vb={normalTime:60,normalCount:5,researchTime:10,researchCount:10,length:16};
  await settings(pa,va);await settings(pb,vb);
  const fixture=await readFile(new URL("./fixtures/research-create.kif",import.meta.url),"utf8");
  const normal=async page=>{
    await home(page);await page.click("自由検討",".mobile-home-menu button");
    await page.click("棋譜を貼り付け",".normal-review-methods button");
    await until(()=>page.evaluate(value=>{const control=document.querySelector(".clipboard-fallback textarea");if(!control)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(control,value);control.dispatchEvent(new Event("input",{bubbles:true}));return true;},fixture),"paste kifu");
    await page.click("棋譜を読み込む",".clipboard-fallback button");await page.click("検討を開始",".normal-review-start");
  };
  const research=async page=>{await home(page);await page.click("研究モード",".mobile-home-menu button");await page.click("未分類",".research-folder-entries button");await page.click("同時設定確認",".open-research");await page.click("AI検討");};
  const result=async(page,duration,count,purpose)=>{
    const sent=await until(()=>page.evaluate((duration,count,purpose)=>window.analysisTraffic.filter(m=>m.direction==="out"&&m.type==="analyze"&&m.durationMs===duration&&m.multiPv===count&&(!purpose||m.context?.purpose===purpose)).at(-1),duration,count,purpose),"browser request matches settings "+[duration,count,purpose]);
    await until(()=>page.evaluate((id,count)=>window.analysisTraffic.some(m=>m.direction==="in"&&m.type==="analysis"&&m.requestId===id&&m.candidates?.length===count&&m.multiPv===count),sent.context.requestId,count),"engine candidate count "+count);
    return sent.context.requestId;
  };
  await normal(pa);await normal(pb);
  await result(pa,30_000,1);const bNormal=await result(pb,60_000,5);
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true);
  const va2={...va,normalTime:120,normalCount:2};await settings(pa,va2);await normal(pa);await result(pa,120_000,2);
  assert(await pb.evaluate(id=>!window.analysisTraffic.some(m=>m.requestId===id&&m.type==="bestmove"),bNormal),"a's settings and restart do not stop b");
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true);
  await normal(pb);await result(pb,60_000,5);
  await research(pa);const aResearch=await result(pa,3000,3,"research");
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true,"research settings do not alter b's free analysis");
  await research(pb);const bResearch=await result(pb,10_000,10,"research");
  const readingLayout = () => pb.evaluate(() => {
    const bounds = selector => {
      const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
      return [x,y,width,height];
    };
    return {
      board: bounds('.research-workspace .board-grid'),
      panel: bounds('.research-tab-ai'),
      lines: [...document.querySelectorAll('.research-ai-candidates article p')].map(line=>line.textContent),
    };
  });
  const duringResearch=await readingLayout();
  assert(duringResearch.panel[3]>0,"the readings are visible during analysis");
  assert(duringResearch.lines.length===10&&duringResearch.lines.every(line=>line.startsWith("△")),"the white-to-move position shows White's ten candidates");
  await until(()=>pa.evaluate(id=>window.analysisTraffic.some(m=>m.requestId===id&&m.type==="status"&&m.limitReached),aResearch),"a's own three-second limit");
  await until(()=>pa.evaluate(()=>document.querySelector('.research-analysis-button')?.textContent.includes('追加解析')),"a's research controls show completion");
  assert(await pa.evaluate(()=>{
    const firstLine=document.querySelector('.research-ai-candidates article p');
    return firstLine?.getBoundingClientRect().height>0&&firstLine.textContent.startsWith("▲");
  }),"the black-to-move position keeps its candidates visible");
  assert.equal((await server.data(b,"/api/engine-info")).engine.analyzing,true,"b continues after a finishes");
  assert.equal(await pb.evaluate(()=>document.querySelectorAll(".research-ai-candidates article").length),10,"b renders all ten candidates");
  await normal(pa);const aNormal=await result(pa,120_000,2);
  await until(()=>pb.evaluate(id=>window.analysisTraffic.some(m=>m.requestId===id&&m.type==="status"&&m.limitReached),bResearch),"b's own ten-second limit");
  await until(()=>pb.evaluate(()=>document.querySelector('.research-analysis-button')?.textContent.includes('追加解析')),"the research controls show completion");
  assert.deepEqual(await readingLayout(),duringResearch,"the readings remain visible and the board and panel stay in place after completion");
  await pb.click("変化マップ表示",".research-map-toggle");
  assert.equal((await readingLayout()).panel[3],0,"map-only mode still hides the readings on request");
  await pb.click("通常表示",".research-map-toggle");
  assert.deepEqual(await readingLayout(),duringResearch,"returning to the normal display restores the readings");
  await pb.send("Emulation.setDeviceMetricsOverride",{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await until(()=>pb.evaluate(()=>!!document.querySelector('.research-peek-reading')?.getBoundingClientRect().height),"the mobile reading is visible");
  assert.match(await pb.evaluate(()=>document.querySelector('.research-peek-reading').textContent),/[▲△]/);
  await pb.click("AI",".research-tabs button");
  assert((await readingLayout()).panel[3]>0,"the completed readings are visible in the mobile AI tab");
  await pb.send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  assert.equal((await server.data(a,"/api/engine-info")).engine.analyzing,true,"a continues after b finishes");
  for(const [page,user,values]of [[pa,a,va2],[pb,b,vb]]){
    await home(page);await page.click("マイページ",".mobile-home-menu button");await page.click("自由検討",".settings-tabs button");
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll("#settings-tabpanel-normal select")].map(e=>e.value)),[String(values.normalTime),String(values.normalCount)],"free settings survive reload");
    await page.click("研究",".settings-tabs button");
    assert.deepEqual(await page.evaluate(()=>["研究の解析時間","研究の候補手数","研究の読み筋手数"].map(label=>document.querySelector(`select[aria-label="${label}"]`).value)),[String(values.researchTime),String(values.researchCount),String(values.length)],"research settings survive reload");
    assert(await page.evaluate(otherId=>localStorage.getItem(`user:${otherId}:shogi-settings`)===null,user===a?b.id:a.id),"another account's settings were never written");
  }
});
