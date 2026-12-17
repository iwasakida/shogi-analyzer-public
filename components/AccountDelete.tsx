"use client";
// マイページの退会（2026-11-28）。サーバーは lib/access-auth.mjs の /api/account/delete と server.mjs の deleteAccountData
import { useState, type FormEvent } from "react";
import { accountFetch } from "../lib/browser-account.mjs";

export function AccountDelete({username}:{username:string}) {
  const [password,setPassword]=useState(""),[confirm,setConfirm]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const clear=()=>{setPassword("");setConfirm("");setError("");};
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(busy)return;
    setError("");
    if(confirm!=="退会"){setError("確認のため「退会」と入力してください。");return;}
    setBusy(true);
    try{
      const response=await accountFetch("/api/account/delete",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password,confirm})});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||"退会できませんでした。");
      window.location.replace("/login");
    }catch(cause){setError(cause instanceof Error&&!(cause instanceof TypeError)?cause.message:"通信できませんでした。接続を確認して再試行してください。");setBusy(false);}
  };
  return <details className="password-change account-delete mp-disclosure" onToggle={event=>{if(!event.currentTarget.open)clear();}}>
    <summary><span className="mp-row-text"><strong className="mp-row-title">退会</strong><small className="mp-row-help">アカウントと、あなたのデータをすべて削除します。</small></span><span className="mp-button mp-when-closed" aria-hidden="true">退会する</span><span className="mp-button mp-when-open" aria-hidden="true">閉じる</span></summary>
    <form onSubmit={submit} aria-label="退会" aria-busy={busy}>
      <p className="settings-note" id="account-delete-help">棋譜履歴、研究（公開した研究も含む）、次の一手・詰将棋・必死・好手の記録、対局の記録、設定、バックアップを削除し、ログインできなくなります。削除したデータは画面からは戻せません。間違えたときのために30日間だけ控えを残し、そのあと完全に消します。30日以内なら管理者に頼んで戻せます。</p>
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden/>
      <div className="password-change-fields">
        <div className="password-change-field">
          <label htmlFor="account-delete-password">パスワード</label>
          <div className="password-input"><input id="account-delete-password" name="password" type="password" autoComplete="current-password" required maxLength={200} aria-describedby="account-delete-help" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={busy} value={password} onChange={event=>setPassword(event.target.value)}/></div>
        </div>
        <div className="password-change-field">
          <label htmlFor="account-delete-confirm">確認のため「退会」と入力</label>
          <div className="password-input"><input id="account-delete-confirm" name="confirm" type="text" autoComplete="off" required maxLength={10} disabled={busy} value={confirm} onChange={event=>setConfirm(event.target.value)}/></div>
        </div>
      </div>
      <button type="submit" className="mp-button danger" disabled={busy||confirm!=="退会"||!password}>{busy?"削除中…":"退会してデータを削除"}</button>
      <p className={`password-change-result ${error?"error":""}`} role={error?"alert":"status"}>{error}</p>
    </form>
  </details>;
}
