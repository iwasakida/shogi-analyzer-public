import { accountFetch } from "./browser-account.mjs";

export function monitorAccountSession({ onAccount, onError, onChecking = () => {} }) {
  let active = true, pending = null, controller = null;
  const check = () => {
    if (!active || document.visibilityState === "hidden") return Promise.resolve(false);
    if (pending) return pending;
    onChecking(true);
    controller = new AbortController();
    const timeout = window.setTimeout(() => controller?.abort(), 8000);
    pending = (async () => {
      try {
        const response = await accountFetch("/api/account", { cache:"no-store", signal:controller.signal });
        if (!active || response.status === 401 || response.status === 409) return false;
        if (!response.ok) throw new Error("Account unavailable");
        const user = await response.json();
        if (!user?.id || !user?.name) throw new Error("Invalid account");
        if (active) { onAccount(user); onError(""); return true; }
        return false;
      } catch {
        if (active) onError("ログイン状態を確認できません");
        return false;
      } finally {
        window.clearTimeout(timeout);
        pending = null;
        if (active) onChecking(false);
      }
    })();
    return pending;
  };
  const onMenu = event => { if (event.target?.closest?.(".mobile-home-menu")) void check(); };
  const resume = () => { void check(); };
  for (const event of ["pageshow", "focus", "online"]) window.addEventListener(event, resume);
  document.addEventListener("visibilitychange", resume);
  document.addEventListener("click", onMenu, true);
  const timer = window.setInterval(resume, 60000);
  void check();
  return { check, dispose() {
    active = false;
    controller?.abort();
    window.clearInterval(timer);
    for (const event of ["pageshow", "focus", "online"]) window.removeEventListener(event, resume);
    document.removeEventListener("visibilitychange", resume);
    document.removeEventListener("click", onMenu, true);
  } };
}
