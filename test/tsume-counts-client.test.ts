import test from "node:test";
import assert from "node:assert/strict";
import { loadTsumeCounts, clearTsumeCounts } from "../lib/tsume-counts-client";
import { setBrowserAccount } from "../lib/browser-account.mjs";

test("問題数は60秒だけタブ内・ユーザー別に再利用し、期限切れ・再試行・進捗変更で再取得する", async () => {
  const storage = new Map<string,string>();
  const originalFetch = globalThis.fetch;
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let requests = 0;
  Object.defineProperty(globalThis, "window", { configurable:true, value:{
    location:{href:"http://localhost:3000/"}, sessionStorage:{
      getItem:(key:string)=>storage.get(key)??null,
      setItem:(key:string,value:string)=>storage.set(key,value),
      removeItem:(key:string)=>storage.delete(key)
    }
  }});
  globalThis.fetch = async () => { requests++; return new Response(JSON.stringify({counts:{total:requests},providers:[]}),{headers:{"content-type":"application/json"}}); };
  try {
    setBrowserAccount("test-a");
    assert.equal((await loadTsumeCounts()).counts.total,1);
    assert.equal((await loadTsumeCounts()).counts.total,1);
    assert.equal(requests,1,"再表示はネットワーク要求を行わない");
    setBrowserAccount("test-b");
    assert.equal((await loadTsumeCounts()).counts.total,2);
    setBrowserAccount("test-a");
    assert.equal((await loadTsumeCounts()).counts.total,1);
    assert.equal((await loadTsumeCounts(true)).counts.total,3);
    clearTsumeCounts();
    assert.equal((await loadTsumeCounts()).counts.total,4);
    const value=JSON.parse(storage.get("tsume-counts:test-a")!);
    value.savedAt=Date.now()-60_001;
    storage.set("tsume-counts:test-a",JSON.stringify(value));
    assert.equal((await loadTsumeCounts()).counts.total,5);
    storage.set("tsume-counts:test-a","broken");
    assert.equal((await loadTsumeCounts()).counts.total,6);
    clearTsumeCounts();
    globalThis.fetch=async()=>{throw new TypeError("offline");};
    await assert.rejects(loadTsumeCounts(),/接続/);
    assert.equal(storage.has("tsume-counts:test-a"),false);
  } finally {
    globalThis.fetch=originalFetch;
    setBrowserAccount(null);
    if(originalWindow)Object.defineProperty(globalThis,"window",originalWindow);
    else Reflect.deleteProperty(globalThis,"window");
  }
});
