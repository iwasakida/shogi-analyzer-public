"use client";
import {useState} from "react";
import {accountFetch} from "../lib/browser-account.mjs";
type Entry={time?:string;date:string;event?:string;status?:string;before?:number;after?:number;added?:number;latest?:string;attempts?:number;attempt?:number;error?:string;failures?:{url:string;reason:string}[]};
type Log={state:Entry|null;events:Entry[];invalidLines:number};
const statuses:Record<string,string>={success:"成功",partial:"一部未取得",failed:"失敗",interrupted:"中断",started:"開始",attempt:"取得結果", "attempt-failed":"取得失敗",finished:"終了","scheduler-error":"更新処理エラー"};
const PAGE_SIZE=50;
const dateTime=new Intl.DateTimeFormat("ja-JP",{dateStyle:"short",timeStyle:"medium",timeZone:"Asia/Tokyo"});
const time=(value?:string)=>{
  const date=new Date(value ?? "");
  return Number.isFinite(date.getTime())?dateTime.format(date):"日時不明";
};
export function ProKifuUpdateLog(){
  const [log,setLog]=useState<Log|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [open,setOpen]=useState(false);
  const [page,setPage]=useState(0);
  const offset=page*PAGE_SIZE;
  const total=log?.events.length ?? 0;
  async function load(){
    setBusy(true);
    setError("");
    try{
      const res=await accountFetch("/api/pro-kifu/updates");
      if(!res.ok)throw new Error("更新記録を取得できませんでした。");
      setLog(await res.json());
      setPage(0);
    }catch(e){setError(e instanceof Error?e.message:"更新記録を取得できませんでした。");}
    finally{setBusy(false);}
  }
  return <details className="pro-kifu-update-log" onToggle={event=>{
    if(event.target!==event.currentTarget)return;
    const expanded=event.currentTarget.open;
    setOpen(expanded);
    if(expanded&&!log&&!busy)void load();
  }}>
    <summary><strong>プロ棋譜の日次更新記録</strong></summary>
    <p className="settings-note">毎日22:30（日本時間）に新着を確認します。今月と前月の記録です。対象日は予定日、日時は実行した時刻です。終了の記録がなければ、実行中か中断した可能性があります。</p>
    <button type="button" disabled={busy} onClick={()=>void load()}>{busy?"読込中…":"更新記録を再読込"}</button>
    {error&&<p role="alert">{error}</p>}
    {log?.state&&<p className="settings-note">直近の結果：{log.state.date} · {statuses[log.state.status||""]||log.state.status} · 保存 {log.state.before} → {log.state.after}局 · 追加 {log.state.added}局 · 最新日 {log.state.latest||"なし"}</p>}
    {log?.invalidLines? <p role="alert">読み込めない記録が{log.invalidLines}行あります。再読込しても続く場合はログの確認が必要です。</p>:null}
    {log&&!log.events.length&&<p className="settings-note">この期間の更新記録はありません。</p>}
    {open&&total>PAGE_SIZE&&<div className="pro-kifu-update-pagination">
      <button type="button" className="mp-button" disabled={busy||page===0} onClick={()=>setPage(page-1)}>前の50件</button>
      <button type="button" className="mp-button" disabled={busy||offset+PAGE_SIZE>=total} onClick={()=>setPage(page+1)}>次の50件</button>
      <span role="status">{total}件中 {offset+1}〜{Math.min(offset+PAGE_SIZE,total)}件</span>
    </div>}
    {open&&log?.events.slice(offset,offset+PAGE_SIZE).map((row,i)=><details key={offset+i} className="settings-note">
      <summary>{time(row.time)} · 対象日 {row.date} · {statuses[row.status||row.event||""]||row.event}{row.attempt?`（${row.attempt}回目）`:""}{row.added!==undefined?` · 追加 ${row.added}局`:""}</summary>
      {row.before!==undefined&&<p>保存件数：{row.before}{row.after!==undefined?` → ${row.after}`:""}局{row.latest?` · 最新日 ${row.latest}`:""}{row.attempts?` · 試行 ${row.attempts}回`:""}</p>}
      {row.error&&<p>{row.error}</p>}
      {row.failures?.map((failure,j)=><p key={j}>{failure.reason} · <a href={/^https:\/\/shogidb2\.com\/games\//.test(failure.url)?failure.url:undefined} target="_blank" rel="noreferrer">取得元の棋譜</a></p>)}
    </details>)}
  </details>;
}
