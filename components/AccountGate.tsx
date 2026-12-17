"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { monitorAccountSession } from "../lib/account-session-monitor.mjs";
import { startPracticeSettingsSync, refreshPracticeSettings } from "../lib/practice-settings-sync.mjs";
import { setBrowserAccount } from "../lib/browser-account.mjs";

type Account = { id:string; username:string; name:string; role:string };
const AccountContext = createContext<Account|null>(null);
export const useAccount = () => useContext(AccountContext);
const ConnectionContext = createContext<(message:string, retry:()=>void)=>void>(()=>{});
export const useReportAnalysisConnection = () => useContext(ConnectionContext);
export function AccountGate({ children, initialAccount = null }: { children:ReactNode; initialAccount?:Account|null }) {
  const [account,setAccount] = useState<Account|null>(() => {
    if (initialAccount && typeof window !== "undefined") setBrowserAccount(initialAccount.id, initialAccount.name);
    return initialAccount;
  });
  const [error,setError] = useState("");
  const [checking,setChecking] = useState(false);
  const [reconnecting,setReconnecting] = useState(false);
  const [hydrated,setHydrated] = useState(false);
  const [practiceReady,setPracticeReady] = useState(false);
  const [practiceError,setPracticeError] = useState("");
  const [analysisError,setAnalysisError] = useState("");
  const analysisRetry = useRef<()=>void>(()=>{});
  const reportAnalysis = useRef((message:string,retry:()=>void)=>{analysisRetry.current=retry;setAnalysisError(message);}).current;
  const accountId=account?.id;
  useEffect(()=>{
    if(!accountId)return;
    let active=true;setPracticeReady(false);
    const sync=startPracticeSettingsSync(setPracticeError);
    void sync.ready.catch(()=>{}).finally(()=>{if(active)setPracticeReady(true);});
    return()=>{active=false;sync.stop();};
  },[accountId]);
  const sessionMonitor = useRef<ReturnType<typeof monitorAccountSession> | null>(null);
  useEffect(()=>{
    setHydrated(true);
    sessionMonitor.current = monitorAccountSession({
      onAccount:user=>{
        setBrowserAccount(user.id,user.name);
        try { window.localStorage.setItem("active-shogi-user",user.id); } catch {}
        setAccount(user);
      },
      onError:setError,
      onChecking:setChecking,
    });
    const switched=(event:StorageEvent)=>{if(event.key==="active-shogi-user" && event.newValue)window.location.replace("/login");};
    window.addEventListener("storage",switched);
    return()=>{sessionMonitor.current?.dispose();window.removeEventListener("storage",switched);};
  },[]);
  const reconnect = async () => {
    if(checking||reconnecting)return;
    setReconnecting(true);
    try { if(await sessionMonitor.current?.check()) { await refreshPracticeSettings().catch(()=>{}); if(analysisError) analysisRetry.current(); } }
    finally { setReconnecting(false); }
  };
  const connectionMessage = error&&practiceError
    ? "未接続・端末のデータを表示中"
    : error||practiceError||analysisError;
  const connectionBusy=checking||reconnecting;
  if(!hydrated || !account || !practiceReady)return <main className="account-loading"><p>{error||"画面を読み込み中…"}</p><p>表示されない場合は、再読み込みしてください。</p><a href="/">再読み込み</a> · <a href="/login">ログイン画面へ</a></main>;
  return <AccountContext.Provider value={account}><ConnectionContext.Provider value={reportAnalysis}><div className="account-bar"><div className="kifu-account-brand" hidden><span aria-hidden="true">王</span><strong>KIFU</strong><small>将棋解析</small></div><span><strong>{account.name}</strong></span><a className="account-guide-link" href="/guide">使い方</a><form action="/logout" method="post" onSubmit={event=>{if(!window.confirm("ログアウトしてユーザーを切り替えますか？"))event.preventDefault();}}><button type="submit">ユーザー切替</button></form></div>{(connectionMessage||reconnecting)&&<div className="account-connection-error" role="alert" aria-busy={connectionBusy}><p>{connectionBusy?"接続を確認中…":connectionMessage}</p><button type="button" disabled={connectionBusy} onClick={()=>void reconnect()}>{connectionBusy?"確認中…":"再接続"}</button></div>}{children}</ConnectionContext.Provider></AccountContext.Provider>;
}
