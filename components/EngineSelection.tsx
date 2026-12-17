"use client";
import {useEffect,useState} from 'react';
import {accountFetch} from '../lib/browser-account.mjs';
type Selection={selected:string;switching:boolean;profiles:Array<{id:string;label:string;available:boolean;reason?:string}>};
export function EngineSelection({onChanged}:{onChanged:()=>void}) {
  const [settings,setSettings]=useState<Selection|null>(null),[selected,setSelected]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
  useEffect(()=>{
    let active=true;
    void accountFetch('/api/engine-selection',{cache:'no-store'}).then(async response=>{if(!response.ok)throw Error('将棋ソフトの設定を取得できませんでした。');return response.json();}).then(value=>{if(active){setSettings(value);setSelected(value.selected);}}).catch(cause=>{if(active)setError(cause.message);});
    return()=>{active=false;};
  },[]);
  async function change(){
    setBusy(true);setError('');setSaved(false);
    try{
      const response=await accountFetch('/api/engine-selection',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:selected})});
      const value=await response.json();if(!response.ok)throw Error(value.error||'切り替えできませんでした。');
      setSettings(value);setSelected(value.selected);setSaved(true);onChanged();
    }catch(cause){setError(cause instanceof Error?cause.message:'切り替えできませんでした。');}
    finally{setBusy(false);}
  }
  return <section className="engine-selection" aria-label="将棋ソフトの切り替え">
    <div className="setting-row"><div><strong>使用する将棋ソフト</strong><small>全ユーザー共通です。起動を確認してから切り替え、盤面は自動で再接続します。</small></div>
      <select aria-label="使用する将棋ソフト" value={selected} disabled={!settings||busy||settings.switching} onChange={event=>{setSelected(event.target.value);setSaved(false);}}>
        {!settings&&<option value="">読み込み中…</option>}
        {settings?.profiles.map(profile=><option key={profile.id} value={profile.id} disabled={!profile.available}>{profile.label}{profile.available?'':'（未導入）'}</option>)}
      </select>
    </div>
    <div className="engine-selection-actions"><button type="button" disabled={!settings||busy||settings.switching||selected===settings.selected} onClick={()=>void change()}>{busy?'起動を確認中…':'切り替える'}</button><span role="status">{saved?'切り替えました。':busy?'起動を確認しています。失敗した場合は現在のソフトを継続します。':''}</span></div>
    {settings?.profiles.some(profile=>!profile.available)&&<p className="settings-note">導入していないソフトは選べません。本体と評価関数が必要です。</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
