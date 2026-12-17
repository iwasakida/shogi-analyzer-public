import assert from 'node:assert/strict';
import {test} from 'node:test';
import {monitorAccountSession} from '../lib/account-session-monitor.mjs';
import {setBrowserAccount,accountFetch} from '../lib/browser-account.mjs';

function setup() {
  const old={window:globalThis.window,document:globalThis.document,fetch:globalThis.fetch};
  const window=new EventTarget(),document=new EventTarget(),timeouts=new Map(),intervals=new Map();
  let id=0; const redirects=[];
  Object.assign(window,{location:{href:'http://localhost/',origin:'http://localhost',replace:path=>redirects.push(path)},setTimeout:fn=>{timeouts.set(++id,fn);return id;},clearTimeout:id=>timeouts.delete(id),setInterval:fn=>{intervals.set(++id,fn);return id;},clearInterval:id=>intervals.delete(id)});
  document.visibilityState='visible';globalThis.window=window;globalThis.document=document;setBrowserAccount('owner');
  const accounts=[],errors=[],checking=[];
  return {window,document,timeouts,intervals,redirects,accounts,errors,checking,start:()=>monitorAccountSession({onAccount:user=>accounts.push(user),onError:message=>errors.push(message),onChecking:value=>checking.push(value)}),restore(){Object.assign(globalThis,old);setBrowserAccount(null);}};
}
const user={id:'owner',name:'オーナー',role:'admin',username:'owner'};
test('checks initially, on resume and menu taps; deduplicates pending requests and cleans up',async()=>{
  const env=setup();let finish,requests=0;
  globalThis.fetch=async()=>{requests++;return new Promise(resolve=>{finish=()=>resolve(Response.json(user));});};
  const monitor=env.start();
  try {
    env.window.dispatchEvent(new Event('pageshow'));env.window.dispatchEvent(new Event('focus'));
    assert.equal(requests,1);assert.deepEqual(env.checking,[true]);finish();await monitor.check();assert.equal(env.accounts.length,1);assert.deepEqual(env.checking,[true,false]);
    env.document.visibilityState='hidden';env.document.dispatchEvent(new Event('visibilitychange'));assert.equal(requests,1);
    env.document.visibilityState='visible';env.document.dispatchEvent(new Event('visibilitychange'));assert.equal(requests,2);finish();await monitor.check();
    const tap=new Event('click');Object.defineProperty(tap,'target',{value:{closest:selector=>selector==='.mobile-home-menu'}});env.document.dispatchEvent(tap);assert.equal(requests,3);finish();await monitor.check();
    monitor.dispose();env.window.dispatchEvent(new Event('pageshow'));assert.equal(requests,3);assert.equal(env.intervals.size,0);assert.equal(env.timeouts.size,0);
  } finally {monitor.dispose();env.restore();}
});
test('expired and changed sessions replace the stale page with login',async()=>{
  for(const status of [401,409]) {
    const env=setup();globalThis.fetch=async()=>Response.json({code:'ACCOUNT_CHANGED'},{status});const monitor=env.start();
    try {await monitor.check();assert.deepEqual(env.redirects,['/login']);assert.equal(env.accounts.length,0);assert.equal(env.errors.length,0);}finally{monitor.dispose();env.restore();}
  }
});
test('network failure times out with a retry message without logging out; retry recovers',async()=>{
  const env=setup();globalThis.fetch=async(input,init)=>new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>reject(new Error('aborted'))));const monitor=env.start();
  try {
    for(const fn of env.timeouts.values())fn();await monitor.check();
    assert.match(env.errors.at(-1),/ログイン状態を確認できません/);assert.deepEqual(env.redirects,[]);assert.deepEqual(env.checking,[true,false]);
    globalThis.fetch=async()=>Response.json(user);assert.equal(await monitor.check(),true);assert.equal(env.accounts.length,1);assert.equal(env.errors.at(-1),'');assert.deepEqual(env.checking,[true,false,true,false]);
  } finally {monitor.dispose();env.restore();}
});

test('ordinary conflict keeps login; account change alone redirects',async()=>{
  const env=setup();
  try {
    globalThis.fetch=async()=>Response.json({code:'FOLDER_CYCLE'},{status:409});
    const response=await accountFetch('/api/research');assert.equal((await response.json()).code,'FOLDER_CYCLE');assert.deepEqual(env.redirects,[]);
    globalThis.fetch=async()=>Response.json({code:'ACCOUNT_CHANGED'},{status:409});
    await accountFetch('/api/research');assert.deepEqual(env.redirects,['/login']);
  }finally{env.restore();}
});
