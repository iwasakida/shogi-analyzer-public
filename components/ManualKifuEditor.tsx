"use client";
// @ts-expect-error Shared existing ESM helper.
import { playerSide, splitPlayerNames } from "../lib/next-move.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Color, Move, PieceType, Position } from "tsshogi";
import { accountStorage } from "../lib/browser-account.mjs";
import { snapshotFromSFEN, type AnalyzedPosition } from "../lib/analyze-kifu";
import { listLegalMoves } from "../lib/tsume-client";
import { manualDraftFromText, manualKifuText, manualRecord, manualStarts, restoreManualDraft, type ManualKifuDraft } from "../lib/manual-kifu";
import { PromotionChoiceDialog } from "./PromotionChoiceDialog";

const draftKey="manual-kifu-draft-v1";
type BoardProps={position:AnalyzedPosition;selected:string|null;legalSquares:Set<string>;flipped:boolean;onSquare:(key:string)=>void;onHand:(type:PieceType)=>void;onFlip:()=>void};
export function ManualKifuEditor({playerName,initial,onSave,onClose,renderBoard}:{playerName:string;initial?:{id:string;text:string};onSave:(draft:ManualKifuDraft,text:string)=>Promise<boolean>;onClose:()=>void;renderBoard:(props:BoardProps)=>ReactNode}) {
  const [draft,setDraft]=useState<ManualKifuDraft|null>(null);
  const [ply,setPly]=useState(0),[step,setStep]=useState<"info"|"moves"|"confirm">("info"),[flipped,setFlipped]=useState(false),[selected,setSelected]=useState<string|null>(null),[promotion,setPromotion]=useState<{plain:Move;promoted:Move}|null>(null),[error,setError]=useState(""),[storageError,setStorageError]=useState(""),[busy,setBusy]=useState(false);
  const [validationError,setValidationError]=useState("");
  const saving=useRef(false);
  const copyRef=useRef<{id:string;title:string}|null>(null);
  useEffect(()=>{
    try {
      const cached=restoreManualDraft(JSON.parse(accountStorage.getItem(draftKey)||"null"));
      const value=initial?manualDraftFromText(initial.id,initial.text):cached||{id:`manual:${crypto.randomUUID()}`,initialSfen:manualStarts[0][1],moves:[],blackName:splitPlayerNames(playerName)[0]||"先手",whiteName:"後手",date:new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date()),event:"",place:"",note:"",result:"unknown" as const};
      setDraft(value);setPly(value.moves.length);if(value.moves.length)setStep("moves");
    }catch {setError("下書きを読み込めませんでした。画面を閉じて再度お試しください。");}
  },[initial,playerName]);
  useEffect(()=>{
    if(!draft)return;
    try{accountStorage.setItem(draftKey,JSON.stringify(draft));setStorageError("");}catch{setStorageError("下書きを保存できません。画面を閉じずに棋譜を保存してください。");}
  },[draft]);
  const record=useMemo(()=>draft?manualRecord(draft,ply):null,[draft?.initialSfen,draft?.moves,ply]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels=useMemo(()=>{
    if(!draft)return [];
    const full=manualRecord(draft),items=["開始局面"];full.goto(0);
    while(full.goForward())items.push(full.current.displayText);
    return items;
  },[draft?.initialSfen,draft?.moves]); // eslint-disable-line react-hooks/exhaustive-deps
  const position=record?.position as Position|undefined;
  const moves=useMemo(()=>position?listLegalMoves(position):[],[position]);
  const candidates=moves.filter(move=>selected?.startsWith("hand:")?move.from===selected.slice(5):typeof move.from!=="string"&&`${move.from.file}${move.from.rank}`===selected);
  const snapshot=draft&&position?snapshotFromSFEN(position.sfen,ply?record!.current.displayText:"開始局面",{blackName:draft.blackName,whiteName:draft.whiteName}):null;
  const commit=(move:Move)=>{
    if(!draft||!position||busy)return;
    if(ply>=999){setError("入力できる指し手は999手までです。");return;}
    if(ply<draft.moves.length&&!window.confirm(`${ply+1}手目以降を削除して、この手に変更しますか？`))return;
    setDraft({...draft,moves:[...draft.moves.slice(0,ply),move.usi]});setPly(ply+1);setSelected(null);setPromotion(null);setError("");
  };
  const square=(key:string)=>{
    if(!position||!snapshot)return;
    if(snapshot.pieces[key]?.color===position.color){setSelected(key);return;}
    const choices=candidates.filter(move=>`${move.to.file}${move.to.rank}`===key);
    if(choices.length===2){setPromotion({plain:choices.find(m=>!m.promote)!,promoted:choices.find(m=>m.promote)!});return;}
    if(choices[0])commit(choices[0]);else{setSelected(null);setError("");}
  };
  const undo=()=>{
    if(!draft||!ply)return;
    if(ply<draft.moves.length&&!window.confirm(`${ply}手目以降を削除しますか？`))return;
    setDraft({...draft,moves:draft.moves.slice(0,ply-1)});setPly(ply-1);setSelected(null);setPromotion(null);
  };
  const save=async(copy=false)=>{
    if(!draft||saving.current)return;
    if(copy&&!copyRef.current){
      const title=window.prompt("別の棋譜として保存する名前",`${draft.blackName} 対 ${draft.whiteName}（コピー）`);
      if(!title?.trim())return;
      copyRef.current={id:`manual:${crypto.randomUUID()}`,title:title.trim()};
    }
    saving.current=true;setBusy(true);setError("");setValidationError("");
    try{
      if(!draft.moves.length){setValidationError("指し手を１手以上入力してください。");return;}
      const target=copy?{...draft,...copyRef.current!}:draft;
      let text:string;
      try{text=manualKifuText(target);}catch(cause){setValidationError(cause instanceof Error?cause.message:"棋譜を保存できませんでした。");return;}
      if(await onSave(target,text)){try{accountStorage.removeItem(draftKey);}catch{}onClose();}
      else setError("棋譜履歴への保存を確認できませんでした。入力内容は残っています。もう一度保存してください。");
    }catch(cause){setError(cause instanceof Error?cause.message:"棋譜を保存できませんでした。");}
    finally{saving.current=false;setBusy(false);}
  };
  if(!draft||!snapshot)return <section className="manual-kifu-editor"><p role="status">{error||"下書きを確認中…"}</p><button onClick={onClose}>自由検討メニューに戻る</button></section>;
  const futureDate = Boolean(draft.date && draft.date > new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date()));
  const updateDraft=(next:ManualKifuDraft)=>{
    setDraft(next);
    if(validationError){try{manualKifuText(next);setValidationError("");}catch(cause){setValidationError(cause instanceof Error?cause.message:validationError);}}
  };
  const patch=(key:keyof ManualKifuDraft,value:string)=>updateDraft({...draft,[key]:value});
  const fields=<div className="manual-kifu-fields">
    <label>先手・下手の名前<input required maxLength={100} value={draft.blackName} onChange={e=>patch("blackName",e.target.value)}/></label>
    <label>後手・上手の名前<input required maxLength={100} value={draft.whiteName} onChange={e=>patch("whiteName",e.target.value)}/></label>
    <label>対局日<input type="date" value={draft.date} onChange={e=>patch("date",e.target.value)} aria-describedby={futureDate?"manual-date-warning":undefined}/>{futureDate&&<small id="manual-date-warning" role="status">未来の日付です。対局日を確認してください。</small>}</label>
    <label>自分の先後<select value={playerSide(draft,playerName)||"other"} onChange={e=>{const side=playerSide(draft,playerName),name=side==="black"?draft.blackName:side==="white"?draft.whiteName:splitPlayerNames(playerName)[0];if(e.target.value==="black")updateDraft({...draft,blackName:name||"先手",whiteName:side==="white"?"後手":draft.whiteName});if(e.target.value==="white")updateDraft({...draft,whiteName:name||"後手",blackName:side==="black"?"先手":draft.blackName});}}><option value="black">先手・下手</option><option value="white">後手・上手</option><option value="other" disabled>対局者名から判定</option></select></label>
    <label>大会・棋戦名（任意）<input maxLength={100} value={draft.event} onChange={e=>patch("event",e.target.value)}/></label>
    <label>場所（任意）<input maxLength={100} value={draft.place} onChange={e=>patch("place",e.target.value)}/></label>
    <label className="manual-kifu-wide">メモ（任意）<textarea maxLength={2000} value={draft.note} onChange={e=>patch("note",e.target.value)}/></label>
    {step==="info"?<label>開始局面<select disabled={Boolean(draft.moves.length)} value={draft.initialSfen} onChange={e=>patch("initialSfen",e.target.value)}>{manualStarts.map(([name,sfen])=><option key={name} value={sfen}>{name}</option>)}</select>{draft.moves.length>0&&<small>指し手の入力後は開始局面を変更できません。</small>}</label>:<label>対局結果<select value={draft.result} onChange={e=>patch("result",e.target.value)}><option value="unknown">結果不明</option><option value="ongoing">対局途中</option><option value="black">先手・下手の勝ち</option><option value="white">後手・上手の勝ち</option><option value="draw">引き分け</option></select></label>}
  </div>;
  return <section className={`manual-kifu-editor ${step==="moves"?"entering-moves":""}`}>
    <header className="ui-page-heading"><div><h1>{step==="info"?"対局情報":step==="moves"?"棋譜を入力":"入力内容を確認"}</h1></div><button disabled={busy} onClick={onClose}>下書きを残して戻る</button></header>
    {(validationError||error||storageError)&&<p role="alert" className="manual-kifu-error">{validationError||error||storageError}</p>}
    {step==="moves"?<div className="manual-kifu-layout"><div className="manual-kifu-board">{renderBoard({position:snapshot,selected,legalSquares:new Set(candidates.map(m=>`${m.to.file}${m.to.rank}`)),flipped,onSquare:square,onHand:type=>{setSelected(`hand:${type}`);setError("");},onFlip:()=>setFlipped(!flipped)})}</div><aside><p className="manual-kifu-turn">{position!.color===Color.BLACK?"先手":"後手"}の手番 · {ply} / {draft.moves.length}手</p><div className="manual-kifu-actions"><button disabled={!ply} onClick={undo}>一手戻す</button><button onClick={()=>setStep("info")}>対局情報</button><button className="primary" disabled={!draft.moves.length} onClick={()=>{setSelected(null);setPromotion(null);setStep("confirm");}}>入力完了</button></div><details className="manual-kifu-record"><summary>入力した棋譜を確認</summary><div>{labels.map((label,i)=><button className={ply===i?"active":""} key={i} onClick={()=>{setPly(i);setSelected(null);}}>{i?`${i}　${label}`:"開始局面"}</button>)}</div></details><small>入力中は自動で下書きを保存します。AI解析は行いません。</small></aside></div>:<>
      <p>{step==="confirm"?`${draft.moves.length}手の棋譜を「対面・手入力」として棋譜履歴に保存します。`:"対面で指した手順を、盤上で１手ずつ再現します。"}</p>{fields}
      <div className="manual-kifu-actions"><button disabled={busy} onClick={()=>{try{manualKifuText(draft);setValidationError("");setError("");setStep("moves");}catch(cause){setValidationError((cause as Error).message);}}}>{step==="info"?"指し手の入力へ":"指し手を訂正"}</button>{step==="confirm"&&initial&&<button disabled={busy} onClick={()=>void save(true)}>別名で保存</button>}{step==="confirm"&&<button className="primary" disabled={busy} onClick={()=>void save()}>{busy?"保存中…":"棋譜履歴に保存"}</button>}</div>
    </>}
    {promotion&&<PromotionChoiceDialog pieceType={promotion.plain.pieceType} onCancel={()=>setPromotion(null)} onUnpromoted={()=>commit(promotion.plain)} onPromoted={()=>commit(promotion.promoted)}/>}
  </section>;
}
