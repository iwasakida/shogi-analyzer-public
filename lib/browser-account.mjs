import { PRACTICE_SETTING_KEYS } from "./practice-settings.mjs";
let accountId = null;
let accountName = null;
const prefix = () => {
  if (!accountId) throw new Error("ユーザー情報を読み込み中です。");
  return `user:${accountId}:`;
};
const legacyKey = (key) => /^(shogi-|research:|research-board-percent$|tsume-)/.test(key);
export function setBrowserAccount(id, name = null) { accountId = id; accountName = name; }
export function currentBrowserAccount() { return accountId; }
export function currentBrowserName() { return accountName; }
export const accountStorage = {
  getItem(key) {
    const storage = window.localStorage, scoped = prefix() + key;
    const saved = storage.getItem(scoped);
    if (saved !== null || accountId !== "owner" || !legacyKey(key)) return saved;
    const legacy = storage.getItem(key);
    if (legacy !== null) {
      try { storage.setItem(scoped, legacy); storage.removeItem(key); } catch { /* Keep the original if storage is full. */ }
    }
    return legacy;
  },
  setItem(key, value) {
    const previous = window.localStorage.getItem(prefix() + key);
    window.localStorage.setItem(prefix() + key, value);
    if (previous !== value && PRACTICE_SETTING_KEYS.includes(key)) window.dispatchEvent(new CustomEvent("practice-setting-change",{detail:{key,value,previous}}));
  },
  removeItem(key) {
    window.localStorage.removeItem(prefix() + key);
    if (accountId === "owner" && legacyKey(key)) window.localStorage.removeItem(key);
  },
  keys() {
    const own = prefix(), keys = Object.keys(window.localStorage);
    return [...new Set(keys.flatMap(key => key.startsWith(own) ? [key.slice(own.length)] : accountId === "owner" && legacyKey(key) ? [key] : []))];
  },
};
export async function accountFetch(input, init) {
  if (!accountId || typeof window === "undefined") return fetch(input, init);
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, window.location.href);
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return fetch(input, init);
  const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
  headers.set("X-Shogi-User", accountId);
  const response = await fetch(input, { ...init, headers });
  if (response.status === 401) window.location.replace("/login");
  if (response.status === 409 && (await response.clone().json().catch(() => ({}))).code === "ACCOUNT_CHANGED") window.location.replace("/login");
  return response;
}
