"use client";
import { BoundedNumberInput } from "../BoundedNumberInput";
import { accountStorage } from "../../lib/browser-account.mjs";
import { useEffect, useState } from "react";

const fields = [
  { key:"defenseSeconds", storage:"tsume-defense-seconds", label:"玉方AIの思考時間（秒）", note:"応手がすぐに決まらない場合に、AIが考える時間。確定済みの応手はすぐに指します。", initial:3, min:1, max:60 },
  { key:"timeoutSec", storage:"tsume-analysis-seconds", label:"解答の解析時間（秒）", note:"出題した直後に、この時間までバックグラウンドで解析し、保存済みの読み筋を更新します。", initial:20, min:3, max:60 },
  { key:"problemLimit", storage:"tsume-problem-limit", label:"棋譜から抽出する問題数の上限", note:"過去棋譜から一度に抽出・保存する問題数。", initial:1000, min:1, max:10000 },
] as const;
type Settings = { defenseSeconds:number; timeoutSec:number; problemLimit:number };
const changedEvent="tsume-settings-changed";
export function normalizeTsumeSetting(key:keyof Settings, value:unknown):number {
  const field=fields.find(field=>field.key===key)!;
  const number=typeof value==="string"&&!value.trim()?NaN:Number(value);
  return Number.isFinite(number)?Math.min(field.max,Math.max(field.min,Math.round(number))):field.initial;
}
export function useTsumeSettings() {
  const [settings,setSettings]=useState<Settings>({defenseSeconds:3,timeoutSec:20,problemLimit:1000});
  useEffect(()=>{
    const load=()=>{const next={defenseSeconds:3,timeoutSec:20,problemLimit:1000};
      for(const field of fields){try{const value=accountStorage.getItem(field.storage);if(value!==null)next[field.key]=normalizeTsumeSetting(field.key,value);}catch{}}
      setSettings(next);
    };
    load();window.addEventListener(changedEvent,load);window.addEventListener("storage",load);
    return()=>{window.removeEventListener(changedEvent,load);window.removeEventListener("storage",load);};
  },[]);
  const change=(key:keyof Settings,value:unknown)=>{
    const number=normalizeTsumeSetting(key,value);
    setSettings(current=>({...current,[key]:number}));
    try{accountStorage.setItem(fields.find(field=>field.key===key)!.storage,String(number));window.dispatchEvent(new Event(changedEvent));}catch{}
  };
  return {settings,change};
}
export function TsumeSettings() {
  const {settings,change}=useTsumeSettings();
  return <>{fields.filter(field=>field.key!=="problemLimit").map(field=><div className="setting-row" key={field.key}>
    <div><strong>{field.label}</strong><small>{field.note}</small></div>
    <BoundedNumberInput label={field.label} min={field.min} max={field.max} value={settings[field.key]} onCommit={value=>change(field.key,value)} />
  </div>)}</>;
}
