"use client";
import { useState, type FormEvent } from "react";
import { accountFetch } from "../lib/browser-account.mjs";

export function PasswordChange({username}:{username:string}) {
  const [currentPassword,setCurrentPassword]=useState(""),[passphrase,setPassphrase]=useState("");
  const [newPassword,setNewPassword]=useState(""),[confirmPassword,setConfirmPassword]=useState("");
  const [visible,setVisible]=useState<Record<string,boolean>>({});
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[saved,setSaved]=useState(false);
  const clear=()=>{setCurrentPassword("");setPassphrase("");setNewPassword("");setConfirmPassword("");setVisible({});};
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(busy)return;
    setError("");setSaved(false);
    if(newPassword!==confirmPassword){setError("新しいパスワードが一致しません。");return;}
    setBusy(true);
    try{
      const response=await accountFetch("/api/account/password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({currentPassword,passphrase,newPassword,confirmPassword})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error||"パスワードを変更できませんでした。");
      clear();setSaved(true);
    }catch(cause){setError(cause instanceof Error&&!(cause instanceof TypeError)?cause.message:"通信できませんでした。接続を確認して再試行してください。");}
    finally{setBusy(false);}
  };
  return <details className="password-change mp-disclosure" onToggle={event=>{if(!event.currentTarget.open){clear();setError("");setSaved(false);}}}>
    <summary><span className="mp-row-text"><strong className="mp-row-title">パスワード</strong><small className="mp-row-help">ログインに使うパスワードを変更します。</small></span><span className="mp-button mp-when-closed" aria-hidden="true">変更する</span><span className="mp-button mp-when-open" aria-hidden="true">閉じる</span></summary>
    <form onSubmit={submit} aria-label="パスワード変更" aria-busy={busy}>
      <p className="settings-note" id="password-change-help">登録時の合言葉と、8〜200文字の新しいパスワードを入力してください。</p>
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden/>
      <div className="password-change-fields">
        {[
          {name:"currentPassword",label:"現在のパスワード",value:currentPassword,setValue:setCurrentPassword,autoComplete:"current-password"},
          {name:"passphrase",label:"合言葉",value:passphrase,setValue:setPassphrase,autoComplete:"off"},
          {name:"newPassword",label:"新しいパスワード",value:newPassword,setValue:setNewPassword,autoComplete:"new-password",minLength:8},
          {name:"confirmPassword",label:"新しいパスワード（確認）",value:confirmPassword,setValue:setConfirmPassword,autoComplete:"new-password",minLength:8},
        ].map(field=><div className="password-change-field" key={field.name}>
          <label htmlFor={`password-change-${field.name}`}>{field.label}</label>
          <div className="password-input"><input id={`password-change-${field.name}`} name={field.name} type={visible[field.name]?"text":"password"} autoComplete={field.autoComplete} required minLength={field.minLength} maxLength={200} aria-describedby="password-change-help" autoCapitalize="none" autoCorrect="off" spellCheck={false} disabled={busy} value={field.value} onChange={event=>field.setValue(event.target.value)}/>
            <button type="button" className="password-visibility" disabled={busy} aria-label={`${field.label}を${visible[field.name]?"隠す":"表示"}`} aria-controls={`password-change-${field.name}`} aria-pressed={!!visible[field.name]} onClick={()=>setVisible(current=>({...current,[field.name]:!current[field.name]}))}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible[field.name]&&<path d="m3 3 18 18"/>}</svg>
            </button>
          </div>
        </div>)}
      </div>
      <p className="settings-note">変更後、他の端末では新しいパスワードでログインし直してください。</p>
      <button type="submit" className="mp-button primary" disabled={busy}>{busy?"変更中…":"パスワードを変更"}</button>
      <p className={`password-change-result ${error?"error":""}`} role={error?"alert":"status"}>{error||(saved?"パスワードを変更しました。":"")}</p>
    </form>
  </details>;
}
