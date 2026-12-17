"use client";
import {useState} from "react";
import {accountFetch} from "../lib/browser-account.mjs";
export type HomeDesign = "classic" | "ocean" | "whales" | "pond" | "shallows" | "jellyfish" | "goldfish" | "goldfish-ascii" | "whale-ascii" | "turtle-ascii" | "manta-ascii" | "jellyfish-ascii";
const designs = [
  ["classic", "通常デザイン", "明るい背景に動物と将棋の駒"],
  ["ocean", "泳ぐサメ", "文字で描くサメと小魚"],
  ["jellyfish-ascii", "夜の海とクラゲ", "青緑と紫のクラゲが漂う"],
] as const;
export function isAvailableHomeDesign(value: unknown): value is typeof designs[number][0] {
  return designs.some(([design]) => design === value);
}
export function HomeDesignSettings({value,onChange,onPreview}:{value:HomeDesign;onChange:(value:HomeDesign)=>void;onPreview:()=>void}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[saved,setSaved]=useState(false);
  async function save(design:HomeDesign) {
    setBusy(true);setError("");setSaved(false);
    try {
      const response=await accountFetch('/api/home-design',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({design})});
      if(!response.ok)throw Error('デザインを保存できませんでした。もう一度お試しください。');
      onChange((await response.json()).design);setSaved(true);
    }catch(error){setError(error instanceof Error?error.message:'保存できませんでした。');}finally{setBusy(false);}
  }
  return <section className="home-design-settings mp-card" aria-label="画面のデザイン">
    <h3>画面のデザイン</h3>
    <p className="settings-note">同じユーザーでログインした端末に、選んだデザインが適用されます。</p>
    <div className="home-design-options" role="group" aria-label="デザインの選択">
      {designs.map(([design,title,description])=><button key={design} type="button" disabled={busy} aria-pressed={value===design} onClick={()=>void save(design)}><span className={`home-design-swatch ${design}`} aria-hidden="true"><img src={`/home-previews/${design}.webp`} alt="" width="640" height="336" loading="lazy"/></span><strong>{title}</strong><small>{description}</small></button>)}
    </div>
    <div className="home-design-actions"><button type="button" disabled={busy} onClick={onPreview}>ホームで確認</button><span role="status">{busy?'保存中…':saved?'保存しました':''}</span></div>
    {error&&<p role="alert">{error}</p>}
  </section>;
}
