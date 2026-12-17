import { currentBrowserAccount } from "./browser-account.mjs";
import { requestTsumeWithTimeout } from "./tsume-response-client";
import type { TsumeCounts, TsumeProviderInfo } from "./tsume-types";

type Setup = { counts: TsumeCounts; providers: TsumeProviderInfo[] };
const keyFor = (account: string) => `tsume-counts:${account}`;

export function clearTsumeCounts() {
  const account = currentBrowserAccount();
  if (!account) return;
  try { window.sessionStorage.removeItem(keyFor(account)); } catch { /* Cache is optional. */ }
}

export async function loadTsumeCounts(force = false): Promise<Setup> {
  const account = currentBrowserAccount();
  if (account && !force) {
    try {
      const cached = JSON.parse(window.sessionStorage.getItem(keyFor(account)) || "null");
      const age = Date.now() - cached?.savedAt;
      if (age >= 0 && age < 60_000 && Number.isFinite(cached?.value?.counts?.total) && Array.isArray(cached?.value?.providers)) return cached.value;
    } catch { /* Missing or damaged cache falls back to the server. */ }
  }
  const value = await requestTsumeWithTimeout("/api/tsume/providers", {}, 8_000) as Setup;
  if (account && currentBrowserAccount() === account) {
    try { window.sessionStorage.setItem(keyFor(account), JSON.stringify({ savedAt: Date.now(), value })); } catch { /* Cache is optional. */ }
  }
  return value;
}
