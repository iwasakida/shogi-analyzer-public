import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {freePort} from './server.mjs';

export const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function until(predicate,label,timeout=15_000) {
  const deadline=Date.now()+timeout;
  while(Date.now()<deadline){const value=await predicate();if(value)return value;await sleep(50);}
  throw new Error(label);
}
export async function connectCdp(url) {
  const socket=new WebSocket(url),pending=new Map();let sequence=0;
  const close=()=>{for(const job of pending.values())job.reject(new Error('Browser closed'));pending.clear();socket.terminate();};
  socket.on('message',raw=>{
    const message=JSON.parse(raw),job=pending.get(message.id);
    if(job){pending.delete(message.id);message.error?job.reject(new Error(message.error.message)):job.resolve(message.result);}
  });
  socket.on('close',()=>{for(const job of pending.values())job.reject(new Error('Browser disconnected'));pending.clear();});
  await once(socket,'open');
  const send=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++sequence,timer=setTimeout(()=>{pending.delete(id);reject(new Error('CDP timeout: '+method));},15_000);
    pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value);},reject:error=>{clearTimeout(timer);reject(error);}});
    socket.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async(fn,...args)=>{
    let result;
    try {result=await send('Runtime.evaluate',{expression:`(${fn})(...${JSON.stringify(args)})`,awaitPromise:true,returnByValue:true});}
    catch(error){error.message+='\nEvaluation: '+String(fn).slice(0,800);throw error;}
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);
    return result.result.value;
  };
  const click=(text,selector='button')=>until(()=>evaluate((text,selector)=>{
    const button=[...document.querySelectorAll(selector)].find(button=>button.getBoundingClientRect().height>0&&!button.disabled&&button.textContent.trim().includes(text));
    if(!button)return false;button.click();return true;
  },text,selector),'button: '+text);
  const input=(selector,value)=>until(()=>evaluate((selector,value)=>{
    const element=document.querySelector(selector);if(!element)return false;
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(element,value);
    element.dispatchEvent(new Event('input',{bubbles:true}));return true;
  },selector,value),'input: '+selector);
  const load=async(method,params={})=>{
    const loaded=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{socket.off('message',listener);reject(new Error('Page load timeout'));},15_000);
      const listener=raw=>{if(JSON.parse(raw).method==='Page.loadEventFired'){clearTimeout(timer);socket.off('message',listener);resolve();}};
      socket.on('message',listener);
    });
    await send(method,params);await loaded;
  };
  const capture=async name=>{if(!process.env.BROWSER_CAPTURE_DIR)return;mkdirSync(process.env.BROWSER_CAPTURE_DIR,{recursive:true});const shot=await send('Page.captureScreenshot',{format:'png'});writeFileSync(join(process.env.BROWSER_CAPTURE_DIR,name+'.png'),Buffer.from(shot.data,'base64'));};
  return {socket,send,evaluate,click,input,load,capture,close};
}
export async function startChrome(t,dir) {
  const path=process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert(existsSync(path),'Set CHROME_PATH to an installed Chrome browser');
  const profile=await mkdtemp(join(tmpdir(),'shogi-chrome-'));
  const port=await freePort(),origin=`http://127.0.0.1:${port}`;
  const chrome=spawn(path,['--headless=new','--no-first-run','--no-default-browser-check',`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'about:blank'],{stdio:'ignore'});
  t.after(async()=>{
    if(chrome.exitCode===null&&chrome.signalCode===null){
      const exited=once(chrome,'exit');
      chrome.kill('SIGTERM');
      await exited;
    }
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  await until(async()=>{if(chrome.exitCode!==null)throw new Error('Chrome exited');try{return (await fetch(origin+'/json/version')).ok;}catch{return false;}},'Chrome startup');
  return origin;
}
export async function startBrowser(t,{dir,origin,acceptDialogs=false}) {
  const chrome=await startChrome(t,dir),target=await(await fetch(chrome+'/json/new?about:blank',{method:'PUT'})).json();
  const page=await connectCdp(target.webSocketDebuggerUrl);t.after(page.close);
  const {send,evaluate,load}=page;
  if(acceptDialogs)page.socket.on('message',raw=>{if(JSON.parse(raw).method==='Page.javascriptDialogOpening')void send('Page.handleJavaScriptDialog',{accept:true});});
  await send('Page.enable');await send('Runtime.enable');await send('Network.enable');
  return {...page,home:()=>openHome(page,origin)};
}
export async function openHome({load,evaluate},origin) {
    await load('Page.navigate',{url:origin});
    await until(()=>evaluate(()=>{
      if(!history.state?.shogiAppView)return false;
      if(history.state.shogiAppView==='home'&&document.querySelector('.mobile-home-menu')?.getBoundingClientRect().height)return true;
      [...document.querySelectorAll('button')].find(button=>button.getBoundingClientRect().height&&/メニューへ戻る|出題設定に戻る|自由検討メニューに戻る|棋譜一覧に戻る|盤外散歩へ戻る|マイページへ戻る|PC対戦へ戻る|終盤道場へ戻る|詰将棋へ戻る|次の一手へ戻る/.test(button.textContent))?.click();return false;
    }),'home');
    await evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }
