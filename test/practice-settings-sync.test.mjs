import test from 'node:test';
import assert from 'node:assert/strict';
import {accountStorage,setBrowserAccount} from '../lib/browser-account.mjs';
import {startPracticeSettingsSync,refreshPracticeSettings} from '../lib/practice-settings-sync.mjs';

test('setting sync preserves offline edits, ignores stale migration, and refreshes another device without overwriting new input',async t=>{
  const original={window:globalThis.window,fetch:globalThis.fetch,CustomEvent:globalThis.CustomEvent};
  const storage=new Map(),win=new EventTarget();
  win.localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  win.location={href:'http://test/',origin:'http://test/'};
  globalThis.window=win;globalThis.CustomEvent=class extends Event{constructor(type,options){super(type);this.detail=options.detail;}};
  let offline=false,hold=null,started=null,remote={'shogi-next-move-status-filter':'correct'};
  globalThis.fetch=async(_url,options)=>{
    if(offline)throw new Error('offline');
    if(!options.method&&hold){started?.();await hold;hold=null;}
    if(options.method==='POST'){
      const body=JSON.parse(options.body);
      for(const [key,value] of Object.entries(body.settings))if(!body.initialize||remote[key]===undefined)remote[key]=value;
    }
    return new Response(JSON.stringify(remote),{status:200});
  };
  setBrowserAccount('sync-test');accountStorage.setItem('shogi-next-move-status-filter','all');
  let resumed;let notice='';const sync=startPracticeSettingsSync(message=>notice=message);
  t.after(()=>{sync.stop();resumed?.stop();Object.assign(globalThis,original);setBrowserAccount(null);});
  await sync.ready;assert.equal(accountStorage.getItem('shogi-next-move-status-filter'),'correct');
  offline=true;accountStorage.setItem('shogi-next-move-status-filter','incorrect');await assert.rejects(refreshPracticeSettings());assert(notice);assert.equal(accountStorage.getItem('shogi-next-move-status-filter'),'incorrect');
  sync.stop();resumed=startPracticeSettingsSync(message=>notice=message);offline=false;await refreshPracticeSettings();await resumed.ready.catch(()=>{});assert.equal(remote['shogi-next-move-status-filter'],'incorrect');assert.equal(notice,'');
  remote['shogi-next-move-status-filter']='all';await refreshPracticeSettings();assert.equal(accountStorage.getItem('shogi-next-move-status-filter'),'all');
  let release;hold=new Promise(resolve=>release=resolve);const begun=new Promise(resolve=>started=resolve);const refreshing=refreshPracticeSettings();await begun;
  accountStorage.setItem('shogi-next-move-status-filter','unanswered');release();await refreshing;await refreshPracticeSettings();assert.equal(remote['shogi-next-move-status-filter'],'unanswered');assert.equal(accountStorage.getItem('shogi-next-move-status-filter'),'unanswered');
});
