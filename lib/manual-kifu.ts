import { InitialPositionSFEN, Move, Position, Record as ShogiRecord, RecordMetadataKey as Key, exportKIF, importKIF } from "tsshogi";
import { listLegalMoves } from "./tsume-client";

export type ManualKifuDraft = { title?:string; id:string; initialSfen:string; moves:string[]; blackName:string; whiteName:string; date:string; event:string; place:string; note:string; result:"black"|"white"|"draw"|"ongoing"|"unknown" };
export const manualStarts = [["平手",InitialPositionSFEN.STANDARD],["香落ち",InitialPositionSFEN.HANDICAP_LANCE],["角落ち",InitialPositionSFEN.HANDICAP_BISHOP],["飛車落ち",InitialPositionSFEN.HANDICAP_ROOK],["二枚落ち",InitialPositionSFEN.HANDICAP_2PIECES],["四枚落ち",InitialPositionSFEN.HANDICAP_4PIECES],["六枚落ち",InitialPositionSFEN.HANDICAP_6PIECES]] as const;

export function manualRecord(draft: ManualKifuDraft, ply = draft.moves.length) {
  const start=Position.newBySFEN(draft.initialSfen);
  if(!start || !Number.isInteger(ply) || ply<0 || ply>draft.moves.length || draft.moves.length>999) throw new Error("棋譜の手順が不正です。");
  const record=new ShogiRecord(start);
  for(const usi of draft.moves.slice(0,ply)) {
    const move=record.position.createMoveByUSI(usi);
    if(!move || !listLegalMoves(record.position as Position).some(candidate=>candidate.usi===usi) || !record.append(move)) throw new Error("不正な指し手が含まれています。");
  }
  return record;
}

export function manualKifuText(draft: ManualKifuDraft) {
  for(const key of ["blackName","whiteName","date","event","place"] as const) {
    const value=draft[key];
    if(typeof value!=="string" || value.length>100 || /[\r\n\uFFFD]/.test(value)) throw new Error("対局情報は改行を含めず100文字以内で入力してください。");
  }
  if(!draft.blackName.trim() || !draft.whiteName.trim()) throw new Error("先手・後手の対局者名を入力してください。");
  if(!["black","white","draw","ongoing","unknown"].includes(draft.result)) throw new Error("対局結果が不正です。");
  const record=manualRecord(draft);
  if(draft.title){if(draft.title.length>100 || /[\r\n\uFFFD]/.test(draft.title))throw new Error("保存名は改行を含めず100文字以内で入力してください。");record.metadata.setStandardMetadata(Key.TITLE,draft.title);}
  for(const [key,value] of [[Key.BLACK_NAME,draft.blackName.trim()],[Key.WHITE_NAME,draft.whiteName.trim()],[Key.START_DATETIME,draft.date],[Key.TOURNAMENT,draft.event],[Key.PLACE,draft.place],[Key.NOTE,draft.note.slice(0,2000).replace(/[\r\n]+/g," ")]] as const) record.metadata.setStandardMetadata(key,value);
  let text=exportKIF(record);
  if(draft.result==="black" || draft.result==="white") text+=`\nまで${draft.moves.length}手で${draft.result==="black"?"先手":"後手"}の勝ち\n`;
  else if(draft.result==="draw") text+="\n*結果：引き分け\n";
  else text+=`\n*結果：${draft.result==="ongoing"?"対局途中":"結果不明"}\n`;
  return text+`*対面対局結果：${draft.result}\n`;
}

export function manualDraftFromText(id:string,text:string):ManualKifuDraft {
  const record=importKIF(text);
  if(record instanceof Error) throw record;
  record.goto(0);const initialSfen=record.position.sfen,moves:string[]=[];
  while(record.goForward()) { if(record.current.move instanceof Move) moves.push(record.current.move.usi); }
  const get=(key:Key)=>record.metadata.getStandardMetadata(key)||"";
  const explicitResult=text.match(/^\*対面対局結果：(black|white|draw|ongoing|unknown)$/m)?.[1] as ManualKifuDraft["result"]|undefined;
  const winner=text.match(/まで\s*\d+\s*手で\s*(先手|後手)の勝ち/);
  return {...(get(Key.TITLE)?{title:get(Key.TITLE)}:{}),id,initialSfen,moves,blackName:get(Key.BLACK_NAME)||get(Key.SHITATE_NAME),whiteName:get(Key.WHITE_NAME)||get(Key.UWATE_NAME),date:get(Key.START_DATETIME).slice(0,10).replace(/\//g,"-"),event:get(Key.TOURNAMENT),place:get(Key.PLACE),note:get(Key.NOTE),result:explicitResult || (winner?(winner[1]==="先手"?"black":"white"):text.includes("結果：引き分け")?"draw":text.includes("結果：対局途中")?"ongoing":"unknown")};
}

export function restoreManualDraft(value:unknown):ManualKifuDraft|null {
  try {
    if(!value || typeof value!=="object") return null;
    const draft=value as ManualKifuDraft;
    if(typeof draft.id!=="string" || !draft.id.startsWith("manual:") || draft.id.length>100 || !Array.isArray(draft.moves) || typeof draft.note!=="string" || draft.note.length>2000) return null;
    if(typeof draft.blackName!=="string" || typeof draft.whiteName!=="string") return null;
    manualKifuText({...draft,blackName:draft.blackName.trim()?draft.blackName:"先手",whiteName:draft.whiteName.trim()?draft.whiteName:"後手"});return draft;
  } catch { return null; }
}
