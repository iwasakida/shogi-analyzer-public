"use client";
import { useId } from "react";
import { parseSavedKifuTags, validateSavedKifuTags } from "../lib/saved-kifu-tags.mjs";
export function KifuTagInput({tags,onChange,input,onInput,busy=false,onError}:{tags:string[];onChange:(tags:string[])=>void;input:string;onInput:(value:string)=>void;busy?:boolean;onError:(error:string)=>void}) {
  const id=useId();
  const add=()=>{try{onChange(validateSavedKifuTags(Array.from(new Set([...tags,...parseSavedKifuTags(input)]))));onInput("");onError("");}catch(error){onError(error instanceof Error?error.message:"タグを追加できませんでした。");}};
  return <div className="history-tag-editor">
    <div className="history-tag-heading"><strong>戦型タグ</strong></div>
    <div className="history-tag-chips">{tags.length?tags.map(tag=><button key={tag} type="button" disabled={busy} aria-label={`${tag}を削除`} onClick={()=>onChange(tags.filter(value=>value!==tag))}>#{tag}<span aria-hidden="true">×</span></button>):<span className="history-tag-empty">タグなし</span>}</div>
    <div className="history-tag-add"><input aria-label="タグを追加" value={input} disabled={busy} onChange={event=>onInput(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();add();}}} list={id} placeholder="タグを入力・選択"/><button type="button" disabled={busy||!input.trim()} onClick={add}>追加</button></div>
    <datalist id={id}>{["居飛車","振り飛車","角換わり","矢倉","雁木","相掛かり","横歩取り","中飛車","四間飛車","三間飛車","向かい飛車","石田流","美濃囲い","穴熊","腰掛け銀","右玉"].map(tag=><option key={tag} value={tag}/>)}</datalist>
  </div>;
}
