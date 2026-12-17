// 画面側: 端末の記録とサーバーの記録を合わせる（lib/user-records.mjs）。
// サーバーにつながらないときは端末の記録だけで動き、次に開いたときに送り直す。
import { accountFetch, accountStorage } from "./browser-account.mjs";
import { USER_RECORD_KINDS, emptyUserRecord, mergeUserRecord } from "./user-records.mjs";

const readLocal = (kind) => {
  try { return JSON.parse(accountStorage.getItem(USER_RECORD_KINDS[kind].storageKey) || "null") ?? emptyUserRecord(kind); }
  catch { return emptyUserRecord(kind); }
};
const queues = new Map();

/**
 * 端末の記録（value を渡したらそれも足す）をサーバーへ送り、合わせた結果を端末に保存して返す。
 * 失敗したら端末の記録を返す（例外は投げない）。
 */
export function syncUserRecord(kind, value) {
  const run = (queues.get(kind) || Promise.resolve()).catch(() => {}).then(async () => {
    const local = mergeUserRecord(kind, readLocal(kind), value);
    try {
      const response = await accountFetch(`/api/user-records/${kind}`, { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: local }) });
      if (!response.ok) return { value: local, synced: false };
      const remote = (await response.json())?.value;
      // 送っている間に増えた端末の記録も残す
      const merged = mergeUserRecord(kind, readLocal(kind), local, remote);
      try { accountStorage.setItem(USER_RECORD_KINDS[kind].storageKey, JSON.stringify(merged)); } catch { /* 端末に入らなくてもサーバーにはある */ }
      return { value: merged, synced: true };
    } catch { return { value: local, synced: false }; }
  });
  queues.set(kind, run);
  return run;
}
