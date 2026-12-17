"use client";
import { useEffect, useState } from "react";
import { accountFetch } from "../lib/browser-account.mjs";
type State = { enabled:boolean; status:string; current:string; error:string; processed:number; next:number; tsume:number; dojo?:number; proProcessed?:number };
export function IdleAnalysisSettings() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => { try { const response = await accountFetch("/api/idle-analysis"); if (!response.ok) throw new Error("自動解析の状態を取得できませんでした。"); const value = await response.json(); if (live) { setState(value); setError(""); } } catch (cause) { if (live) setError(cause instanceof Error ? cause.message : "状態を取得できませんでした。"); } };
    void load(); const timer = window.setInterval(load, 5000);
    return () => { live = false; window.clearInterval(timer); };
  }, []);
  const toggle = async (enabled:boolean) => {
    setBusy(true);
    try { const response = await accountFetch("/api/idle-analysis", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({enabled})}); const value = await response.json(); if (!response.ok) throw new Error(value.error); setState(value); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "設定を保存できませんでした。"); }
    finally { setBusy(false); }
  };
  const status = !state?.enabled ? "オフ" : state.status === "running" ? "解析中" : state.status === "waiting-history" ? "他ユーザーの過去棋譜を優先しています" : state.status === "complete" ? "対象の解析が完了" : state.status === "error" ? "解析を休止しています" : "Macが操作されなくなるのを待っています";
  return <section className="idle-analysis-settings" aria-label="未操作中の自動解析">
    <div className="setting-row"><div><strong>未操作中に問題を自動作成</strong><small>Macを5分間操作しないと始まり、操作すると休止します。</small></div><input type="checkbox" aria-label="未操作中に問題を自動作成" checked={state?.enabled || false} disabled={!state || busy} onChange={event => void toggle(event.target.checked)} /></div>
    <p className="settings-note" role="status">{status}{state?.enabled && state.current ? ` · ${state.current}` : ""}{state ? `／処理済み ${state.processed}局面 · 次の一手 ${state.next}問 · 詰将棋 ${state.tsume}問 · 終盤道場 ${state.dojo || 0}局面 · プロ棋譜 ${state.proProcessed || 0}局面処理` : ""}</p>
    <p className="settings-note">各ユーザーの過去棋譜を先に、続いてプロ棋譜を解析します。次の一手は本人専用で、詰将棋と終盤道場は全員で共有します。</p>
    <p className="settings-note">アプリを閉じても、サーバーが動いている間は続き、中断した所から再開できます。Macのスリープ中は休止します。</p>
    <details className="settings-note"><summary>出題の条件</summary>
      <p>詰将棋：21手まで。1局面最大15秒で詰みを確認（探索上限で早期終了）。</p>
      <p>終盤道場：70手以降、歩以外の駒取り2回以上または成り1回以上。最善手+1000〜+2000・上位3手0以上を、3秒・15秒の両方で確認。</p>
    </details>
    {(error || state?.error) && <p role="alert" className="settings-note">{error || state?.error}</p>}
  </section>;
}
