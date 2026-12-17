"use client";
import { BoundedNumberInput } from "./BoundedNumberInput";
import { useEffect, useRef, useState } from "react";
import { Color, InitialPositionSFEN, Piece, PieceType, Position, Square, handPieceTypes, pieceTypes, standardPieceName } from "tsshogi";
import { editPcPosition } from "../lib/pc-position-edit";

type DragPiece = {source:string;label:string;className:string;width:number;height:number;font:string;paddingTop:string};
type Props = { sfen:string; onChange:(sfen:string)=>void; error:string; onInvalidChange:(invalid:boolean)=>void };
export function PcPositionEditor({sfen,onChange,error,onInvalidChange}:Props) {
  const [tapMode,setTapMode]=useState<"move"|"promote"|"flip">("move");
  const [color,setColor]=useState(Color.BLACK);
  const [piece,setPiece]=useState<PieceType|"remove">(PieceType.PAWN);
  const [flipped,setFlipped]=useState(false);
  const [input,setInput]=useState("");
  const [squareInput,setSquareInput]=useState("");
  const [inputError,setInputError]=useState("");
  const [numberRevision,setNumberRevision]=useState(0);
  const [selected,setSelected]=useState<string|null>(null);
  const [ghost,setGhost]=useState<(DragPiece & {x:number;y:number})|null>(null);
  const pointer=useRef<(DragPiece & {id:number;x:number;y:number;moved:boolean})|null>(null);
  const pending=useRef<{key:string;timer:ReturnType<typeof setTimeout>}|null>(null);
  const latest=useRef({sfen,onChange}); latest.current={sfen,onChange};
  const invalidHands=useRef(new Set<string>());
  const clearInvalidHands=()=>{invalidHands.current.clear();onInvalidChange(false);setNumberRevision(value=>value+1);};
  useEffect(()=>()=>onInvalidChange(false),[onInvalidChange]);
  useEffect(()=>()=>{if(pending.current)clearTimeout(pending.current.timer);},[]);
  const position=Position.newBySFEN(sfen)!;
  const cancelClick=()=>{if(pending.current)clearTimeout(pending.current.timer);pending.current=null;};
  const edit=(source:string,action:"promote"|"flip"|"move",destination?:string)=>{
    try { latest.current.onChange(editPcPosition(latest.current.sfen,source,action,destination));setInputError(""); }
    catch(e){setInputError(e instanceof Error?e.message:"駒を移動できませんでした。");}
  };
  const tap=(source:string)=>{
    if(window.matchMedia("(pointer:coarse)").matches){
      cancelClick();
      if(tapMode!=="move"&&!source.startsWith("hand:")){edit(source,tapMode);return;}
      if(selected===source){setSelected(null);return;}
      if(selected){edit(selected,"move",source);setSelected(null);}else setSelected(source);
      return;
    }
    if(source.startsWith("hand:")){cancelClick();setSelected(source);return;}
    if(selected){cancelClick();edit(selected,"move",source);setSelected(null);return;}
    if(pending.current?.key===source){cancelClick();edit(source,"flip");return;}
    cancelClick();
    // Wait for a second tap so double-click only changes the side, not promotion.
    pending.current={key:source,timer:setTimeout(()=>{pending.current=null;edit(source,"promote");},350)};
  };
  const down=(event:React.PointerEvent<HTMLButtonElement>,source:string,label:string)=>{
    if(event.button!==0)return;
    const shape=event.currentTarget.querySelector<HTMLElement>(".piece,.hand-piece-shape");
    if(!shape)return;
    const rect=shape.getBoundingClientRect(),style=getComputedStyle(shape);
    pointer.current={id:event.pointerId,source,x:event.clientX,y:event.clientY,moved:false,label:shape.textContent||label,className:shape.className,width:rect.width,height:rect.height,font:style.font,paddingTop:style.paddingTop};
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move=(event:React.PointerEvent<HTMLButtonElement>)=>{
    const start=pointer.current;if(!start||start.id!==event.pointerId)return;
    if(Math.hypot(event.clientX-start.x,event.clientY-start.y)>8){start.moved=true;cancelClick();setGhost({...start,x:event.clientX,y:event.clientY});}
  };
  const up=(event:React.PointerEvent<HTMLButtonElement>)=>{
    const start=pointer.current;pointer.current=null;setGhost(null);
    if(!start||start.id!==event.pointerId)return;
    if(start.moved){
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>("[data-editor-target]");
      if(target&&event.currentTarget.closest(".pc-position-editor")?.contains(target))edit(start.source,"move",target.dataset.editorTarget);
      setSelected(null);
    }else tap(start.source);
  };
  const events=(source:string,label:string)=>({onPointerDown:(e:React.PointerEvent<HTMLButtonElement>)=>down(e,source,label),onPointerMove:move,onPointerUp:up,onPointerCancel:()=>{pointer.current=null;setGhost(null);},onClick:(e:React.MouseEvent<HTMLButtonElement>)=>{if(e.detail===0)tap(source);}});
  const hand=(side:Color)=><div className="hand pc-editor-hand" data-editor-target={`hand:${side}`} aria-label={`${side===Color.BLACK?"先手":"後手"}の駒台`} onClick={e=>{if(!(e.target as HTMLElement).closest("button")&&selected){edit(selected,"move",`hand:${side}`);setSelected(null);}}}>
    <div className="hand-owner">{side===Color.BLACK?"☗ 先手":"☖ 後手"}<small className="pc-editor-drag-hint">ここへドラッグすると持ち駒になります</small></div>
    <div className="hand-pieces">{handPieceTypes.filter(type=>position.hand(side).count(type)>0).map(type=>{
      const source=`hand:${side}:${type}`,label=standardPieceName(type),count=position.hand(side).count(type);
      return <button type="button" key={type} {...events(source,label)} className={`${selected===source?"selected":""} ${ghost?.source===source?"pc-editor-drag-source":""}`} aria-label={`${side===Color.BLACK?"先手":"後手"}の持ち駒 ${label}${count}枚`}><span className="hand-piece-shape">{label}</span><strong>{count}</strong></button>;
    })}{!handPieceTypes.some(type=>position.hand(side).count(type))&&<span className="no-hand">なし</span>}</div>
  </div>;
  const files=flipped?[1,2,3,4,5,6,7,8,9]:[9,8,7,6,5,4,3,2,1],ranks=flipped?[9,8,7,6,5,4,3,2,1]:[1,2,3,4,5,6,7,8,9];
  return <section className="pc-position-editor" aria-label="初期局面の自由設定">
    <div className="touch-editor-tools"><label>駒の操作<select aria-label="駒の操作" value={tapMode} onChange={e=>{setTapMode(e.target.value as typeof tapMode);setSelected(null);}}><option value="move">選んで移動</option><option value="promote">成り・不成</option><option value="flip">先後を反転</option></select></label><p>駒を選び、移動先のマスか駒台を押してください。</p></div><p className="pc-editor-guide"><strong>ドラッグで移動</strong><span>1回クリック：成り／不成</span><span>2回クリック：先手／後手を反転</span><span>駒台へドラッグ：持ち駒にする</span><small>駒があるマスでは入れ替えます。金・玉は成りません。</small></p>
    <div className="pc-editor-controls"><label>開始時の手番<select value={position.color} onChange={e=>{cancelClick();position.setColor(e.target.value as Color);onChange(position.sfen);}}><option value={Color.BLACK}>先手番</option><option value={Color.WHITE}>後手番</option></select></label><button type="button" onClick={()=>setFlipped(!flipped)}>↻ 盤面反転</button></div>
    <div className="pc-editor-board board-wrap" aria-label="自由設定の将棋盤">
      {hand(flipped?Color.BLACK:Color.WHITE)}
      <div className="file-labels">{files.map(file=><span key={file}>{file}</span>)}</div>
      <div className="board-grid">{ranks.flatMap(rank=>files.map(file=>{
        const key=`${file}${rank}`,p=position.board.at(new Square(file,rank)),label=p?standardPieceName(p.type):"";
        const display=({成香:"杏",成桂:"圭",成銀:"全"} as Record<string,string>)[label]||label;
        return <button type="button" key={key} data-editor-target={key} className={`square ${selected===key?"selected":""} ${ghost?.source===key?"pc-editor-drag-source":""}`} aria-label={`${key}${p?` ${label}`:""}`} {...(p?events(key,label):{onClick:()=>{if(selected){edit(selected,"move",key);setSelected(null);}}})}>
          {file===1&&<span className={`rank-label ${flipped?"left":""}`}>{"一二三四五六七八九"[rank-1]}</span>}
          {p&&<span className={`piece ${(flipped?p.color===Color.BLACK:p.color===Color.WHITE)?"gote":""} ${[PieceType.PROM_PAWN,PieceType.PROM_LANCE,PieceType.PROM_KNIGHT,PieceType.PROM_SILVER,PieceType.HORSE,PieceType.DRAGON].includes(p.type)?"promoted":""}`}>{display}</span>}
        </button>;
      }))}</div>
      {hand(flipped?Color.WHITE:Color.BLACK)}
      {selected&&<p className="board-help">持ち駒を置くマスを押してください</p>}
    </div>
    {ghost&&<span className="pc-editor-drag-ghost" style={{left:ghost.x,top:ghost.y,width:ghost.width,height:ghost.height}} aria-hidden="true"><span className={ghost.className} style={{width:"100%",height:"100%",font:ghost.font,paddingTop:ghost.paddingTop}}>{ghost.label}</span></span>}
    <div className="pc-editor-controls"><button type="button" onClick={()=>{cancelClick();clearInvalidHands();setSelected(null);setInputError("");onChange(InitialPositionSFEN.STANDARD);}}>平手に戻す</button><button type="button" onClick={()=>{cancelClick();clearInvalidHands();setSelected(null);setInputError("");onChange("9/9/9/9/9/9/9/9/9 b - 1");}}>盤面を空にする</button></div>
    <details><summary>詳細設定・駒の追加</summary>
      <div className="pc-editor-controls"><label>配置する側<select value={color} onChange={e=>setColor(e.target.value as Color)}><option value={Color.BLACK}>先手</option><option value={Color.WHITE}>後手</option></select></label><label>配置する駒<select value={piece} onChange={e=>setPiece(e.target.value as PieceType|"remove")}>{pieceTypes.map(type=><option key={type} value={type}>{standardPieceName(type)}</option>)}<option value="remove">削除</option></select></label><label>配置先<input placeholder="例：5五、55" maxLength={2} value={squareInput} onChange={e=>{setSquareInput(e.target.value);setInputError("");}}/></label><button type="button" onClick={()=>{const coordinate = squareInput.trim().normalize("NFKC").replace(/[一二三四五六七八九]/g, rank => String("一二三四五六七八九".indexOf(rank)+1));
        if(!/^[1-9]{2}$/.test(coordinate)){setInputError("配置先は「5五」または「55」の形式で入力してください。");return;}
        cancelClick();setInputError("");const square=new Square(Number(coordinate[0]),Number(coordinate[1]));if(piece==="remove")position.board.remove(square);else position.board.set(square,new Piece(color,piece));onChange(position.sfen);}}>配置する</button></div>
      <div className="pc-editor-hands">{[Color.BLACK,Color.WHITE].map(side=><fieldset key={side}><legend>{side===Color.BLACK?"先手":"後手"}の持ち駒</legend><div>{handPieceTypes.map(type=><label key={`${type}:${numberRevision}`}>{standardPieceName(type)}<BoundedNumberInput label={`${side===Color.BLACK?"先手":"後手"}の持ち駒 ${standardPieceName(type)}`} min={0} max={type===PieceType.PAWN?18:[PieceType.ROOK,PieceType.BISHOP].includes(type)?2:4}
        value={position.hand(side).count(type)} onInvalidChange={invalid=>{const key=`${side}:${type}`;if(invalid)invalidHands.current.add(key);else invalidHands.current.delete(key);onInvalidChange(invalidHands.current.size>0);}} onCommit={count=>{cancelClick();position.hand(side).set(type,count);onChange(position.sfen);}} /></label>)}</div></fieldset>)}</div>
      <label>局面データ（SFEN）<input value={input} onChange={e=>setInput(e.target.value)} placeholder="局面データを貼り付け" /></label><button type="button" onClick={()=>{const next=Position.newBySFEN(input.trim());if(!next){setInputError("局面データの形式が正しくありません。");return;}cancelClick();clearInvalidHands();onChange(next.sfen);setInputError("");}}>局面を読み込む</button>
    </details>
    {(inputError||error)&&<p className="pc-match-note" role="alert">{inputError||error}</p>}
  </section>;
}
