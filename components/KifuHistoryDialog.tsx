"use client";
import { matchesSearchTerm, searchTerms } from "../lib/list-search";
import React, { useLayoutEffect, useRef, useState } from "react";
// @ts-expect-error Existing ESM helper is shared with the node tests.
import { playerSide } from "../lib/next-move.mjs";
import { PositionHoverPreview } from "./PositionHoverPreview";
import { analyzeKifu } from "../lib/analyze-kifu";
import { kifuOutcome } from "../lib/kifu-result";
import { kifuStartPosition } from "../lib/kifu-start-position";
import { importedBoardFlipped, importedPositionIndex, type UserPreferences } from "../lib/user-preferences";
import type { HistoryMetadata } from "../lib/kifu-history-edit.mjs";
type Item = { positions?:{sfen:string;move?:string;moveUsi?:string}[]; source?:string; text?:string; id:string; blackName?:string; whiteName?:string; moves:number; savedAt:number; blackStrategy?:string; whiteStrategy?:string; metadataOverride?:HistoryMetadata; playerResult?:"win"|"loss"|"draw"|"unknown"; tags:string[] };
const resultLabels = { win: "勝利", loss: "敗北", draw: "引き分け", black: "先手の勝ち", white: "後手の勝ち", unknown: "結果不明" };
function HistoryResult({ item }: { item: Item }) {
 const result = item.playerResult ?? kifuOutcome(item.text || "", item.positions);
 const label = resultLabels[result];
 const tone = result === "black" || result === "white" ? "draw" : result;
 return <b className={`history-result ${tone}`}>{label}</b>;
}
export function KifuHistoryDialog({onEditMoves,items,playerName,importOrientation="player",importPosition="source",flipped=false,onClose,onOpen,onSave,onDelete,initialEditId,collection="history",loading=false,loadError=""}:{collection?:"history"|"favorites";onEditMoves?:(id:string)=>void;items:Item[];playerName:string;importOrientation?:UserPreferences["importOrientation"];importPosition?:UserPreferences["importPosition"];flipped?:boolean;initialEditId?:string;loading?:boolean;loadError?:string;onDelete:(id:string)=>Promise<void>;onClose:()=>void;onOpen:(id:string)=>void;onSave:(id:string,metadata:HistoryMetadata)=>Promise<void>}) {
 const initial=items.find(item=>item.id===initialEditId);
 const draftFor=(item?:Item)=>({blackName:item?.blackName||"先手",whiteName:item?.whiteName||"後手",blackTags:item?.metadataOverride?.blackTags ?? item?.blackStrategy?.split("・") ?? [],whiteTags:item?.metadataOverride?.whiteTags ?? item?.whiteStrategy?.split("・") ?? []});
 const targetFor=(item?:Item):"black"|"white"=>item&&playerSide(item,playerName)==="black"?"white":"black";
 const [editing,setEditing]=useState<Item|null>(initial||null);
 const firstNameRef=useRef<HTMLInputElement>(null);
 useLayoutEffect(()=>{if(collection==="favorites"&&editing)firstNameRef.current?.focus({preventScroll:true});},[collection,editing]);
 const [draft,setDraft]=useState(()=>draftFor(initial));
 const [target,setTarget]=useState<"black"|"white">(()=>targetFor(initial));
 const [tagInput,setTagInput]=useState("");
 const [busy,setBusy]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState(false);
 const [error,setError]=useState("");
 const [query,setQuery]=useState("");
 const words=searchTerms(query);
 const visible=items.filter(item=>{const date=new Date(item.savedAt);const text=[item.blackName,item.whiteName,item.blackStrategy,item.whiteStrategy,date.getFullYear(),date.toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}),item.text?.match(/^開始日時[：:]([^\r\n]+)/m)?.[1]].join(" ");return words.every(word=>matchesSearchTerm(word.startsWith("#")&&word.length>1?word.slice(1):word,text,item.tags));});
 const [preview,setPreview]=useState<React.ComponentProps<typeof PositionHoverPreview>|null>(null);
 const showPreview=(item:Item,anchor:HTMLButtonElement)=>{
  try {
   const positions=item.positions?.length?item.positions:analyzeKifu(item.text||"");
   if(!positions.length){setPreview(null);return;}
   const ply=importedPositionIndex(positions.length,importPosition,kifuStartPosition(positions));
   setPreview({anchor,title:`${item.blackName||"先手"} 対 ${item.whiteName||"後手"}`,sfen:positions[ply].sfen,flipped:importedBoardFlipped(item,{playerName,importOrientation},flipped),positionLabel:ply?`${ply}手目の局面`:"開始局面"});
  } catch {setPreview(null);}
 };
 const edit=(item:Item)=>{setPreview(null);setEditing(item);setError("");setDraft(draftFor(item));setTarget(targetFor(item));setTagInput("");};
 const tagKey=target==="black"?"blackTags":"whiteTags";
 const currentTags=draft[tagKey];
 const mergedTags=()=>Array.from(new Set([...currentTags,...tagInput.split(/[\s,、・#＃]+/).filter(Boolean)]));
 const validTags=(tags:string[])=>{
  if(tags.length>12||tags.some(tag=>tag.length>30)){setError("タグは各30文字以内・12個までです。");return false;}
  setError("");return true;
 };
 const addTags=()=>{const tags=mergedTags();if(validTags(tags)){setDraft({...draft,[tagKey]:tags});setTagInput("");}};
 const save=async(event:React.FormEvent)=>{
  event.preventDefault(); if(!editing||busy)return;
  const tags=mergedTags();if(!validTags(tags))return;
  setBusy(true);setError("");
  try {await onSave(editing.id,{blackName:draft.blackName,whiteName:draft.whiteName,blackTags:target==="black"?tags:draft.blackTags,whiteTags:target==="white"?tags:draft.whiteTags});setEditing(null);if(initialEditId)onClose();} catch(cause){setError(cause instanceof Error?cause.message:"保存できませんでした。");} finally{setBusy(false);}
 };
 const remove=async()=>{
  if(!editing||busy)return;
  setBusy(true);setError("");
  try{await onDelete(editing.id);setConfirmDelete(false);setEditing(null);if(initialEditId)onClose();}catch(cause){setError(cause instanceof Error?cause.message:"削除できませんでした。");}finally{setBusy(false);}
 };
 return <div className="history-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose();}}><div className={`history-dialog ${editing?"history-editor":""}`} role="dialog" aria-modal="true" aria-labelledby="history-title" onKeyDown={event=>{if(event.key==="Escape"&&!event.nativeEvent.isComposing&&!busy){event.preventDefault();event.stopPropagation();if(confirmDelete)setConfirmDelete(false);else if(editing&&!initialEditId&&collection!=="favorites")setEditing(null);else onClose();}}}>
  <div className="history-heading"><div><h2 id="history-title">{editing?"棋譜を編集":<>棋譜の履歴{!loading&&!loadError&&<span className="history-total">全{items.length.toLocaleString("ja-JP")}件</span>}</>}</h2></div><button type="button" disabled={busy} onClick={onClose} aria-label="履歴を閉じる">×</button></div>
  {editing?<form className="history-edit-form" onSubmit={save}>
   <div className="history-edit-names">
    {([['black','先手'],['white','後手']] as const).map(([side,label])=><label key={side}>{label}の対局者名<input ref={side==="black"?firstNameRef:undefined} disabled={busy} required maxLength={100} value={draft[`${side}Name`]} onChange={event=>setDraft({...draft,[`${side}Name`]:event.target.value})}/></label>)}
   </div>
   <div className="history-tag-editor">
    <div className="history-tag-heading"><strong>戦型タグ</strong>{editing&&playerSide(editing,playerName)?<span>相手：{draft[`${target}Name`]}</span>:<label>対象<select disabled={busy} value={target} onChange={event=>{setTarget(event.target.value as "black"|"white");setTagInput("");setError("");}}><option value="black">先手：{draft.blackName}</option><option value="white">後手：{draft.whiteName}</option></select></label>}</div>
    <div className="history-tag-chips">{currentTags.length?currentTags.map(tag=><button key={tag} type="button" disabled={busy} onClick={()=>setDraft({...draft,[tagKey]:currentTags.filter(value=>value!==tag)})} aria-label={`${tag}を削除`}>#{tag}<span aria-hidden="true">×</span></button>):<span className="history-tag-empty">タグなし</span>}</div>
    <div className="history-tag-add"><input aria-label="タグを追加" disabled={busy} value={tagInput} onChange={event=>setTagInput(event.target.value)} onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();addTags();}}} list="history-tag-suggestions" placeholder="タグを入力・選択"/><button type="button" disabled={busy||!tagInput.trim()} onClick={addTags}>追加</button></div>
    <datalist id="history-tag-suggestions">{["居飛車","振り飛車","角換わり","矢倉","雁木","相掛かり","横歩取り","中飛車","四間飛車","三間飛車","向かい飛車","石田流","美濃囲い","穴熊","腰掛け銀"].map(tag=><option key={tag} value={tag}/>)}</datalist>
   </div>
   <small>タグは1個30文字まで、最大12個です。「×」で削除できます。<br/>手動のタグは自動判定より優先します。{editing&&!playerSide(editing,playerName)&&<><br/>本人を特定できないため、タグを編集する対局者を選んでください。</>}</small>
   {error&&<p className="history-edit-error" role="alert">{error}</p>}
   {confirmDelete&&<div role="alert" className="history-delete-confirm"><p>{collection==="favorites"?"この棋譜をお気に入りから削除しますか？":"この棋譜を履歴から削除しますか？対戦レポートからも除外されます。"}</p><button type="button" className="danger" disabled={busy} onClick={()=>void remove()}>削除する</button><button type="button" disabled={busy} onClick={()=>setConfirmDelete(false)}>削除をやめる</button></div>}
   <div className="history-edit-actions"><button type="button" className="danger" disabled={busy} onClick={()=>setConfirmDelete(true)}>{collection==="favorites"?"お気に入りから削除":"履歴から削除"}</button><button type="button" disabled={busy} onClick={()=>{setConfirmDelete(false);if(initialEditId)onClose();else setEditing(null);}}>キャンセル</button><button type="submit" className="primary" disabled={busy}>{busy?"保存中…":"変更を保存"}</button></div>
  </form>:loading&&!items.length?<p role="status">棋譜を読み込み中…</p>:loadError&&!items.length?<p role="alert">{loadError}</p>:<>{loadError&&<p role="alert">{loadError}</p>}{items.length>0&&<input className="history-search" type="search" aria-label="棋譜履歴を検索" placeholder="対局者名・タグで検索" value={query} onChange={event=>{setPreview(null);setQuery(event.target.value);}}/>}{visible.length?<div className="history-list">{visible.map(item=><div className="history-entry" key={item.id} onPointerLeave={()=>setPreview(null)}><button type="button" className="history-entry-open" onPointerEnter={event=>{if(event.pointerType==="mouse")showPreview(item,event.currentTarget);}} onFocus={event=>{if(event.currentTarget.matches(":focus-visible"))showPreview(item,event.currentTarget);}} onBlur={()=>setPreview(null)} onClick={()=>{setPreview(null);onOpen(item.id);}}><strong>{item.blackName||"先手"} <i>対</i> {item.whiteName||"後手"}</strong><span className="history-date">{item.source==="対面・手入力"&&<b>対面・手入力 · </b>}{item.source==="対面・手入力"&&item.text?.match(/^開始日時[：:]([^\r\n]+)/m)?.[1] || new Date(item.savedAt).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}</span><span className="history-outcome">{item.moves}手・<HistoryResult item={item}/></span><span className="history-strategy history-strategy-tags">{item.tags.map(tag=><em className="history-strategy-tag" key={tag}>#{tag}</em>)}</span></button><div className="history-entry-controls">{item.source==="対面・手入力"&&onEditMoves&&<button type="button" className="history-entry-edit" onClick={()=>onEditMoves(item.id)}>棋譜を訂正</button>}<button type="button" className="history-entry-edit" onClick={()=>edit(item)} aria-label={`${item.blackName||"先手"} 対 ${item.whiteName||"後手"}の棋譜を編集`}>編集</button></div></div>)}</div>:<div className="history-empty"><strong>{items.length?"条件に合う棋譜がありません":"履歴はまだありません"}</strong>{!items.length&&<p>棋譜を読み込むと、ここに保存されます。</p>}</div>}</>}
  {preview&&!editing&&<PositionHoverPreview {...preview}/>}
 </div></div>;
}
