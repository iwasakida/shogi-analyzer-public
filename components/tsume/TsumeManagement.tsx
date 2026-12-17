"use client";
import { BoundedNumberInput } from "../BoundedNumberInput";
import { useState } from "react";
import { useTsumeApi } from "../../hooks/use-tsume";
import { TsumeSettings } from "./TsumeSettings";
import { SettingSwitch } from "../SettingsUi";

export function TsumeManagement() {
  const { counts, providers, publicImport, startPublicImport, cancelPublicImport } = useTsumeApi();
  const [publicPlies,setPublicPlies]=useState<number[]>([7,9,11]),[publicCount,setPublicCount]=useState(1000),[publicImportOpen,setPublicImportOpen]=useState(false);
  const publicLongRegistered = [7,9,11].every((ply) => (counts.byMatePly?.[String(ply)]?.public || 0) >= 1000);
  return <div className="tsume-settings-management mp-card"><h3>探索・保存設定</h3><TsumeSettings/>
      <details className="tsume-public-import" open={publicImportOpen||publicImport.status==="running"||publicImport.status==="cancelling"} onToggle={event=>setPublicImportOpen(event.currentTarget.open)}>
        <summary>{publicLongRegistered?"公開問題（登録済み）":"公開問題を追加"}</summary>
        <p><strong>{providers[0]?.name || "やねうら王 詰将棋500万問"}</strong></p><p>公開データを取得して問題を登録します。<a href={providers[0]?.sourceUrl || "https://yaneuraou.yaneu.com/2020/12/25/christmas-present/"} target="_blank" rel="noreferrer">出典・利用条件</a></p>
        <fieldset><legend>取得する手数</legend>{[3,5,7,9,11].map(n=><SettingSwitch key={n} title={`${n}手詰`}><input type="checkbox" checked={publicPlies.includes(n)} disabled={publicImport.status==="running"||publicImport.status==="cancelling"} onChange={e=>setPublicPlies(old=>e.target.checked?[...old,n].sort((a,b)=>a-b):old.filter(x=>x!==n))}/></SettingSwitch>)}</fieldset>
        <label>今回抽出する件数（選択した手数ごと）<BoundedNumberInput label="今回抽出する件数" min={1} max={1000} value={publicCount} disabled={publicImport.status==="running"||publicImport.status==="cancelling"} onCommit={setPublicCount} /></label>
        <p>{publicLongRegistered?"7・9・11手は各1000問登録済みです。通常はここで操作する必要はありません。":"公式分類としてすぐ登録し、解答手順は問題を開いたときだけ解析します。"}</p>
        <button className="primary" onClick={()=>startPublicImport({plies:publicPlies,count:publicCount})} disabled={publicImport.status==="running"||publicImport.status==="cancelling"||!publicPlies.length}>{publicImport.status==="cancelled"?"中断した取り込みを再開":publicLongRegistered?"選択した手数の問題を確認する":"選択した手数を取り込む"}</button>{publicImport.status==="running"&&<button onClick={cancelPublicImport}>キャンセル</button>}
        {(publicImport.status!=="idle"||!publicLongRegistered)&&<><progress max={publicImport.phase==="downloading"?(publicImport.totalBytes||1):(publicImport.targetCount||1)} value={publicImport.phase==="downloading"?(publicImport.downloadedBytes||0):publicImport.phase==="done"?(publicImport.targetCount||1):publicImport.phase==="importing"?(publicImport.providerTrusted||0):undefined}/><div className="tsume-import-stats"><span>状態: {({starting:"準備中",downloading:"取得中",downloaded:"取得済み",extracting:"展開中",sampling:"抽出中",importing:"登録中",verifying:"検証中",done:"完了",cancelled:"中断",cancelling:"中断中"} as Record<string,string>)[publicImport.phase||""]||"未取得"}</span><span>読込行: {(publicImport.readLines||0).toLocaleString()}</span><span>有効SFEN: {(publicImport.validLines||0).toLocaleString()}</span><span>破損: {(publicImport.brokenLines||0).toLocaleString()}</span><span>登録: {publicImport.providerTrusted||0}</span></div></>}{publicImport.error&&<p className="error">エラー：{publicImport.error}</p>}
      </details>
  </div>;
}
