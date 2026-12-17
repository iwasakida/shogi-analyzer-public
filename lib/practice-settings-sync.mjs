import { NORMAL_KIFU_STATE_KEY } from "./normal-kifu-state.mjs";
import { accountFetch, accountStorage, currentBrowserAccount } from "./browser-account.mjs";
import { PLAYER_NAMES_KEY, PRACTICE_SETTING_KEYS, legacyPlayerNames, validatePracticeSettings } from "./practice-settings.mjs";

let pending = new Map(), queue = Promise.resolve(), account = null, applying = false, report = () => {};
const journalKey = id => `user:${id}:practice-settings-pending-v1`;
const savePending = () => {
  try { window.localStorage.setItem(journalKey(account), JSON.stringify(Object.fromEntries(pending))); }
  catch { report("設定を端末に保存できません。空き容量を確認してください。"); }
};
async function request(id, body) {
  if (currentBrowserAccount() !== id) throw new Error("account changed");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await accountFetch("/api/practice-settings", {cache:"no-store",signal:controller.signal,...(body?{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
    if (!response.ok) throw new Error("settings request failed");
    return await response.json();
  } finally { clearTimeout(timer); }
}
async function sync(id) {
  if (!id || id !== account || id !== currentBrowserAccount()) return;
  try {
    let remote = await request(id);
    const missing = {};
    for (const key of PRACTICE_SETTING_KEYS) {
      const value = accountStorage.getItem(key) ?? (key === PLAYER_NAMES_KEY ? legacyPlayerNames({"shogi-settings":accountStorage.getItem("shogi-settings")}) : null);
      if (remote[key] === undefined && value !== null && !pending.has(key)) {
        try { validatePracticeSettings({[key]:value}); missing[key] = value; } catch {}
      }
    }
    if (Object.keys(missing).length) remote = await request(id, {settings:missing,initialize:true});
    // Changes made while a request is in flight remain pending for the next save.
    for (const initialize of [true,false]) {
      const entries = [...pending].filter(([,entry]) => entry.initialize === initialize);
      if (!entries.length) continue;
      remote = await request(id, {settings:Object.fromEntries(entries.map(([key,entry])=>[key,entry.value])),initialize});
      if (id !== account || id !== currentBrowserAccount()) return;
      for (const [key,entry] of entries) if (pending.get(key) === entry) pending.delete(key);
    }
    if (id !== account || id !== currentBrowserAccount()) return;
    applying = true;
    try { for (const key of PRACTICE_SETTING_KEYS) if (remote[key] !== undefined && !pending.has(key)) accountStorage.setItem(key, remote[key]); }
    finally { applying = false; }
    savePending();
    window.dispatchEvent(new Event("practice-settings-restored"));
    report("");
  } catch (error) {
    if (id === account) report("同期できません・端末のデータを表示中");
    throw error;
  }
}
export function refreshPracticeSettings() {
  const id = account;
  queue = queue.catch(()=>{}).then(()=>sync(id));
  return queue;
}
export function startPracticeSettingsSync(onError) {
  account = currentBrowserAccount(); report = onError; pending = new Map();
  try {
    const saved = JSON.parse(window.localStorage.getItem(journalKey(account)) || "{}");
    for (const [key,entry] of Object.entries(saved)) {
      try { validatePracticeSettings({[key]:entry.value}); pending.set(key,{value:entry.value,initialize:entry.initialize===true}); } catch {}
    }
  } catch {}
  let normalSaveTimer;
  const changed = event => {
    if (applying || !PRACTICE_SETTING_KEYS.includes(event.detail.key)) return;
    const {key,value,previous} = event.detail;
    try { validatePracticeSettings({[key]:value}); } catch { return; }
    pending.set(key,{value,initialize:key!==NORMAL_KIFU_STATE_KEY&&previous===null&&!pending.has(key)});
    savePending();
    if (key === NORMAL_KIFU_STATE_KEY) {
      clearTimeout(normalSaveTimer);
      normalSaveTimer = setTimeout(()=>void refreshPracticeSettings().catch(()=>{}),300);
    } else void refreshPracticeSettings().catch(()=>{});
  };
  const refresh = () => { void refreshPracticeSettings().catch(()=>{}); };
  window.addEventListener("practice-setting-change",changed);
  window.addEventListener("focus",refresh);
  window.addEventListener("online",refresh);
  return {ready:refreshPracticeSettings(),stop:()=>{
    clearTimeout(normalSaveTimer);
    window.removeEventListener("practice-setting-change",changed);
    window.removeEventListener("focus",refresh);
    window.removeEventListener("online",refresh);
  }};
}
