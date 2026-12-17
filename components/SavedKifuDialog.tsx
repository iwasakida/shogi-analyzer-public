"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { KifuHistoryDialog } from "./KifuHistoryDialog";
import type { HistoryMetadata } from "../lib/kifu-history-edit.mjs";
import { savedKifuTags } from "../lib/saved-kifu-tags.mjs";
// @ts-expect-error Existing ESM helper is shared with the node tests.
import { playerSide } from "../lib/next-move.mjs";
type Item={id:string;title:string;blackName?:string;whiteName?:string;metadataOverride?:HistoryMetadata;tags?:string[];label?:string;savedAt:number;positions:{sfen:string}[]};
export function SavedKifuDialog<T extends Item>({items,playerName,loading=false,loadError="",onRetry,onClose,onOpen,onSave,onDelete}:{items:T[];playerName:string;loading?:boolean;loadError?:string;onRetry?:()=>void;onClose:()=>void;onOpen:(item:T)=>void;onSave:(item:T,metadata:HistoryMetadata)=>Promise<void>;onDelete:(item:T,confirmed?:boolean)=>Promise<void>}) {
  const [editing,setEditing]=useState<T|null>(null);
  const [deleteError,setDeleteError]=useState("");
  const [deleting,setDeleting]=useState(false);
  const closeRef=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>{if(!editing)closeRef.current?.focus({preventScroll:true});},[editing]);
  const remove=async(item:T)=>{if(deleting)return;setDeleteError("");setDeleting(true);try{await onDelete(item);}catch(cause){setDeleteError(cause instanceof Error?cause.message:"保存棋譜を削除できませんでした。");}finally{setDeleting(false);}};
  if(editing){
    const tags=savedKifuTags(editing);
    const opponent=playerSide(editing,playerName)==="black"?"whiteStrategy":"blackStrategy";
    return <KifuHistoryDialog collection="favorites" items={[{...editing,tags,moves:Math.max(0,editing.positions.length-1),[opponent]:tags.join("・")}]} playerName={playerName} initialEditId={editing.id} onClose={()=>setEditing(null)} onOpen={()=>{}} onSave={(_id,metadata)=>onSave(editing,metadata)} onDelete={()=>onDelete(editing,true)}/>;
  }
  return <div className="history-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget&&!deleting)onClose();}}><div className={`history-dialog`} role="dialog" aria-modal="true" aria-labelledby="saved-kifu-title" onKeyDown={event=>{if(event.key==="Escape"&&!event.nativeEvent.isComposing&&!deleting){event.preventDefault();event.stopPropagation();onClose();}}}>
    <div className="history-heading"><div><h2 id="saved-kifu-title">お気に入りした棋譜</h2></div><button ref={closeRef} type="button" disabled={deleting} onClick={onClose} aria-label="お気に入りした棋譜を閉じる">×</button></div>
    {deleteError&&<p role="alert">{deleteError}</p>}
    {loading?<p role="status">棋譜を読み込み中…</p>:loadError?<div role="alert"><p>{loadError}</p><button type="button" onClick={onRetry}>再試行</button></div>:items.length?<div className="history-list saved-kifu-list">{items.map(item=><div className="saved-kifu-entry" key={item.id}><button type="button" onClick={()=>onOpen(item)}><strong>{item.title}</strong><span className="history-date">{new Date(item.savedAt).toLocaleString("ja-JP",{year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}</span><span>{Math.max(0,item.positions.length-1)}手</span><span className="history-strategy history-strategy-tags">{savedKifuTags(item).map(tag=><em className="history-strategy-tag" key={tag}>#{tag}</em>)}</span></button><div className="saved-kifu-controls"><button type="button" onClick={()=>setEditing(item)} aria-label={`${item.title}の棋譜を編集`}>棋譜編集</button><button type="button" className="delete-saved-kifu" disabled={deleting} onClick={()=>void remove(item)}>削除</button></div></div>)}</div>:<div className="history-empty"><strong>お気に入りした棋譜はまだありません</strong><p>お気に入りに追加した棋譜がここに表示されます。</p></div>}
  </div></div>;
}
