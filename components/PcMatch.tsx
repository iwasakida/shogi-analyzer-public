"use client";
import { refreshPracticeSettings } from "../lib/practice-settings-sync.mjs";
import { accountFetch, accountStorage, currentBrowserAccount } from "../lib/browser-account.mjs";
import { syncUserRecord } from "../lib/user-records-client.mjs";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Color, InitialPositionSFEN, PieceType, Position, Square, unpromotedPieceType, type Move } from "tsshogi";
import { snapshotFromSFEN } from "../lib/analyze-kifu";
import { displayMove, nameWithRank } from "../lib/shogi-notation";
import { listLegalMoves } from "../lib/tsume-client";
import { PcPositionEditor } from "./PcPositionEditor";
import { PositionPreview } from "./PositionPreview";
import { PositionHoverPreview } from "./PositionHoverPreview";
import { EvaluationGraph } from "./EvaluationGraph";
import { recordMatchEvaluation, restoreMatchEvaluations, matchGraphPoints, type MatchEvaluation } from "../lib/pc-match-evaluation";
import { pcMatchHintMoves } from "../lib/pc-match-hint";
import { BLUNDER_LEVELS, BLUNDER_MULTI_PV, normalizeBlunderLevel, blunderCooldownActive, chooseBlunder } from "../lib/pc-blunder.mjs";
import { PromotionChoiceDialog } from "./PromotionChoiceDialog";
import { PracticeHistoryToggle } from "./PracticeHistoryToggle";
import { ChoiceCard } from "./ChoiceCard";
import { ProblemSetupStep } from "./ProblemSetupWizard";
import type { TsumeBoardRendererProps } from "./tsume/TsumePractice";

const positions = [
  ["平手", InitialPositionSFEN.STANDARD],
  ["香落ち", InitialPositionSFEN.HANDICAP_LANCE],
  ["右香落ち", InitialPositionSFEN.HANDICAP_RIGHT_LANCE],
  ["角落ち", InitialPositionSFEN.HANDICAP_BISHOP],
  ["飛車落ち", InitialPositionSFEN.HANDICAP_ROOK],
  ["飛香落ち", InitialPositionSFEN.HANDICAP_ROOK_LANCE],
  ["二枚落ち", InitialPositionSFEN.HANDICAP_2PIECES],
  ["四枚落ち", InitialPositionSFEN.HANDICAP_4PIECES],
  ["六枚落ち", InitialPositionSFEN.HANDICAP_6PIECES],
  ["八枚落ち", InitialPositionSFEN.HANDICAP_8PIECES],
  ["十枚落ち", InitialPositionSFEN.HANDICAP_10PIECES],
] as const;

type PlayedMove = { usi: string; label: string };
export type PcMatchPosition = { sfen: string; move: string; moveUsi?: string; last?: string };
type DojoSource = { event: string; blackName: string; whiteName: string; blackRank?: string; whiteRank?: string; type?: string };
type Game = { evaluations?:MatchEvaluation[]; id: string; sfen: string; initialSfen: string; player: Color; seconds: number; blunder?: number; blunderPlies?: number[]; moves: PlayedMove[]; last?: string; result?: string; dojoId?: string; dojoSource?: DojoSource; startedAt?: string };
const CUSTOM_POSITION = "custom";
export function pcInitialPositionError(sfen: string): string {
  const position = Position.newBySFEN(sfen);
  if (!position) return "局面の形式が正しくありません。";
  const limits: Record<string, number> = {pawn:18,lance:4,knight:4,silver:4,gold:4,bishop:2,rook:2,king:2};
  const counts: Record<string, number> = {};
  for (const color of [Color.BLACK, Color.WHITE]) {
    let kings = 0; const pawnFiles = new Set<number>();
    for (let file=1;file<=9;file++) for (let rank=1;rank<=9;rank++) {
      const piece=position.board.at(new Square(file,rank));
      if (!piece || piece.color!==color) continue;
      const type=unpromotedPieceType(piece.type); counts[type]=(counts[type]||0)+1;
      if (piece.type===PieceType.KING) kings++;
      if (piece.type===PieceType.PAWN) { if(pawnFiles.has(file))return "二歩になっています。"; pawnFiles.add(file); }
      const end=color===Color.BLACK?rank:10-rank;
      if (([PieceType.PAWN,PieceType.LANCE].includes(piece.type)&&end===1)||(piece.type===PieceType.KNIGHT&&end<=2)) return "動けない位置に未成の駒があります。";
    }
    if(kings!==1)return "先手・後手の玉を1枚ずつ配置してください。";
    for(const {type,count} of position.hand(color).counts) counts[type]=(counts[type]||0)+count;
  }
  if(Object.entries(counts).some(([type,count])=>count>(limits[type]||0)))return "駒の枚数が上限を超えています。";
  if(position.board.isChecked(position.color===Color.BLACK?Color.WHITE:Color.BLACK))return "手番ではない側の玉が王手されています。手番か配置を変更してください。";
  return "";
}

type Pending = { id: string; gameId: string; sfen: string; candidates?: Map<number,{multipv:number;score?:{type:"cp"|"mate";value:number};pv?:string[]}> };
const newId = () => typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function restorePcMatchSettings(value: unknown) {
  const saved = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    initialSfen: (saved.initialSfen === CUSTOM_POSITION || positions.some(([, sfen]) => sfen === saved.initialSfen)) ? saved.initialSfen as string : InitialPositionSFEN.STANDARD,
    customSfen: typeof saved.customSfen === "string" && saved.customSfen.length <= 1000 && Position.newBySFEN(saved.customSfen) ? saved.customSfen : InitialPositionSFEN.STANDARD,
    playerSide: saved.playerSide === Color.WHITE ? Color.WHITE : Color.BLACK,
    seconds: typeof saved.seconds === "number" && [1, 2, 3, 5, 10, 30, 60].includes(saved.seconds) ? saved.seconds : 3,
    blunder: normalizeBlunderLevel(saved.blunder) as number,
  };
}

export function replayPcMatch(initialSfen: string, moves: PlayedMove[], ply: number) {
  const position = Position.newBySFEN(initialSfen);
  if (!position || ply < 0 || ply > moves.length) return null;
  let last: string | undefined;
  for (const { usi } of moves.slice(0, ply)) {
    const move = position.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move) || !position.doMove(move)) return null;
    last = `${move.to.file}${move.to.rank}`;
  }
  return { sfen: position.sfen, last };
}

function restoreDojoSource(value: unknown): DojoSource | undefined {
  if (!value || typeof value !== "object") return;
  const source = value as Record<string,unknown>;
  if (!["event","blackName","whiteName"].every(key => typeof source[key] === "string" && (source[key] as string).length <= 200) || !source.blackName || !source.whiteName) return;
  const optional = (key:string) => typeof source[key] === "string" && (source[key] as string).length <= 100 ? source[key] as string : undefined;
  const blackRank=optional("blackRank"),whiteRank=optional("whiteRank"),type=optional("type");
  return {event:source.event as string,blackName:source.blackName as string,whiteName:source.whiteName as string,...(blackRank?{blackRank}:{}),...(whiteRank?{whiteRank}:{}),...(type?{type}:{})};
}

export function restorePcMatch(value: unknown): Game | null {
  if (!value || typeof value !== "object") return null;
  const saved = value as Partial<Game>;
  if (typeof saved.id !== "string" || !saved.id || typeof saved.initialSfen !== "string" || Boolean(pcInitialPositionError(saved.initialSfen))
    || (saved.player !== Color.BLACK && saved.player !== Color.WHITE)
    || ![1, 2, 3, 5, 10, 30, 60].includes(Number(saved.seconds))
    || !Array.isArray(saved.moves) || saved.moves.length > 1000 || typeof saved.sfen !== "string"
    || (saved.result !== undefined && (typeof saved.result !== "string" || saved.result.length > 100))) return null;
  const position = Position.newBySFEN(saved.initialSfen);
  if (!position) return null;
  const moves: PlayedMove[] = [];
  const sfens=[saved.initialSfen];
  let last: string | undefined;
  for (const entry of saved.moves) {
    if (!entry || typeof entry.usi !== "string") return null;
    const move = position.createMoveByUSI(entry.usi);
    if (!move || !position.isValidMove(move)) return null;
    const label = displayMove(position, move);
    if (!position.doMove(move)) return null;
    moves.push({ usi: move.usi, label });
    sfens.push(position.sfen);
    last = `${move.to.file}${move.to.rank}`;
  }
  if (position.sfen !== saved.sfen) return null;
  return { evaluations:restoreMatchEvaluations(saved.evaluations,sfens), id: saved.id, initialSfen: saved.initialSfen, sfen: position.sfen, player: saved.player, seconds: Number(saved.seconds), blunder: normalizeBlunderLevel(saved.blunder) as number, blunderPlies: Array.isArray(saved.blunderPlies) ? saved.blunderPlies.filter((ply): ply is number => Number.isInteger(ply) && ply >= 0 && ply <= 1000).slice(-500) : [], moves, last, result: saved.result, dojoSource:restoreDojoSource(saved.dojoSource), ...(typeof saved.dojoId === "string" ? {dojoId:saved.dojoId} : {}), ...(typeof saved.startedAt === "string" && Number.isFinite(Date.parse(saved.startedAt)) ? {startedAt:new Date(saved.startedAt).toISOString()} : {}) };
}

export function takeBackPcMatch(game: Game): Game | null {
  if (game.result) return null;
  const current = Position.newBySFEN(game.sfen);
  if (!current) return null;
  const ply = game.moves.length - (current.color === game.player ? 2 : 1);
  const restored = replayPcMatch(game.initialSfen, game.moves, ply);
  if (!restored || Position.newBySFEN(restored.sfen)?.color !== game.player) return null;
  return {...game, ...restored, moves:game.moves.slice(0,ply),evaluations:game.evaluations?.filter(point=>point.ply<=ply)};
}

export function PcMatch({ renderBoard, onInvestigate, dojo = false, onSetupNavigationChange }: { onSetupNavigationChange?:(back:(()=>void)|null,fromHistory?:boolean)=>void; dojo?:boolean; renderBoard: (props: Omit<TsumeBoardRendererProps, "attacker"> & { interactionDisabled?: boolean; helpText?: string; candidatePvs?: string[][]; unrankedCandidates?: boolean; toolbarActions?:React.ReactNode }) => React.ReactNode; onInvestigate: (positions: PcMatchPosition[], index: number, player: Color, flipped: boolean) => void }) {
  const currentMatchKey = dojo ? "shogi-endgame-dojo-match-v1" : "shogi-pc-match-v1";
  const matchSettingsKey = dojo ? "shogi-endgame-dojo-settings-v1" : "shogi-pc-match-settings-v1";
  const matchHistoryKey = dojo ? "shogi-endgame-dojo-history-v1" : "shogi-pc-match-history-v1";
  const [dojoCount, setDojoCount] = useState<number | null>(null);
  const [dojoSourceFilter,setDojoSourceFilter]=useState("all");
  const [dojoProgressFilter,setDojoProgressFilter]=useState("unseen");
  const [dojoResultsVersion,setDojoResultsVersion]=useState(0);
  const [drawing, setDrawing] = useState(false);
  const lastDojoId = useRef("");
  const [initialSfen, setInitialSfen] = useState<string>(InitialPositionSFEN.STANDARD);
  const [customSfen, setCustomSfen] = useState<string>(InitialPositionSFEN.STANDARD);
  const [customInputInvalid, setCustomInputInvalid] = useState(false);
  const [playerSide, setPlayerSide] = useState<Color>(Color.BLACK);
  const [seconds, setSeconds] = useState(3);
  const [blunder, setBlunder] = useState(0);
  const [game, setGame] = useState<Game | null>(null);
  const gameRef = useRef<Game | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const evaluationRequestRef = useRef<Pending | null>(null);
  const moveListRef = useRef<HTMLDivElement | null>(null);
  const [connected, setConnected] = useState(false);
  const [engineReady, setEngineReady] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState("");
  const [hint, setHint] = useState<{gameId:string;sfen:string;moves:string[]} | null>(null);
  const [hintLoading, setHintLoading] = useState(false);
  const [hintError, setHintError] = useState("");
  const hintRequestRef = useRef<Pending | null>(null);
  const hintCandidatesRef = useRef<string[]>([]);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHint = useCallback(() => {
    hintRequestRef.current = null; hintCandidatesRef.current = [];
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    hintTimerRef.current = null;
    setHint(null); setHintLoading(false); setHintError("");
  }, []);
  useEffect(() => { clearHint(); }, [game?.id, game?.sfen, game?.result, clearHint]);
  const [storageError, setStorageError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ unpromoted: Move; promoted: Move } | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [reviewPly, setReviewPly] = useState<number | null>(null);
  const flippedRef = useRef(false);
  const reviewPlyRef = useRef<number | null>(null);
  const [restored, setRestored] = useState(false);
  const [savedGames, setSavedGames] = useState<Game[]>([]);
  const [deleteGameId, setDeleteGameId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fromHistory, setFromHistory] = useState(false);
  const [savedPreview, setSavedPreview] = useState<{game:Game;anchor:HTMLButtonElement} | null>(null);
  const [mobile, setMobile] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<"moves" | "result" | "resign" | null>(null);
  const mobileDialog = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(max-width:720px), (max-width:900px) and (max-height:500px)");
    const update = () => { setMobile(media.matches); if (!media.matches) setMobileSheet(null); };
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => { if (mobile && game?.result) setMobileSheet("result"); }, [mobile, game?.id, game?.result]);
  useEffect(() => {
    const dialog = mobileDialog.current;
    if (!dialog) return;
    if (mobileSheet && !dialog.open) dialog.showModal();
    else if (!mobileSheet && dialog.open) dialog.close();
  }, [mobileSheet, mobile, game?.id]);


  useEffect(() => {
    const restoreSettings = () => { try {
      const settings = restorePcMatchSettings(JSON.parse(accountStorage.getItem(matchSettingsKey) || "null"));
      setInitialSfen(settings.initialSfen);
      setCustomSfen(settings.customSfen);
      setPlayerSide(settings.playerSide);
      setSeconds(settings.seconds);
      setBlunder(settings.blunder);
    } catch { /* Invalid settings must not block a new game. */ } };
    restoreSettings();
    window.addEventListener("practice-settings-restored",restoreSettings);
    void refreshPracticeSettings().catch(()=>{});
    return()=>window.removeEventListener("practice-settings-restored",restoreSettings);
  }, [matchSettingsKey]);
  useEffect(() => {
    if (!restored) return;
    try { accountStorage.setItem(matchSettingsKey, JSON.stringify({initialSfen, customSfen, playerSide, seconds, blunder})); }
    catch { setStorageError("対局設定をこの端末に保存できませんでした。空き容量を確認してください。"); }
  }, [restored, initialSfen, customSfen, playerSide, seconds, blunder, matchSettingsKey]);

  useEffect(() => {
    try {
      const current = JSON.parse(accountStorage.getItem(currentMatchKey) || "null");
      if (current?.version === 1) {
        const next = restorePcMatch(current.game);
        if (next) {
          lastDojoId.current = next.dojoId || "";
          gameRef.current = next;
          setGame(next);
          setFlipped(current.flipped === true);
          flippedRef.current=current.flipped===true;
          if (Number.isInteger(current.reviewPly) && current.reviewPly >= 0 && current.reviewPly <= next.moves.length && next.result) setReviewPly(current.reviewPly);
          if (Number.isInteger(current.reviewPly) && current.reviewPly >= 0 && current.reviewPly <= next.moves.length && next.result) reviewPlyRef.current=current.reviewPly;
        }
      }
      const history = JSON.parse(accountStorage.getItem(matchHistoryKey) || "null");
      if (history?.version === 1 && Array.isArray(history.games)) setSavedGames(history.games.slice(0, 20).map(restorePcMatch).filter((item: Game | null): item is Game => Boolean(item)));
    } catch { /* Broken saved data must not block a new game. */ }
    setRestored(true);
    // 対局履歴はサーバーにも置き、ほかの端末の対局と合わせる（lib/user-records.mjs）
    let active = true;
    void syncUserRecord<{ version: number; games: unknown[] }>(dojo ? "dojo-match-history" : "pc-match-history").then(({ value }) => {
      if (active && Array.isArray(value?.games)) setSavedGames(value.games.slice(0, 20).map(restorePcMatch).filter((item: Game | null): item is Game => Boolean(item)));
    });
    return () => { active = false; };
  }, [currentMatchKey, matchHistoryKey, dojo]);
  useEffect(() => {
    if (!restored) return;
    try { accountStorage.setItem(currentMatchKey, JSON.stringify({ version: 1, game, flipped, reviewPly })); }
    catch { setStorageError("対局をこの端末に保存できませんでした。空き容量を確認してください。"); }
  }, [restored, game, flipped, reviewPly, currentMatchKey]);
  useEffect(() => {
    if (!dojo || game) return;
    let active = true;
    void accountFetch(`/api/endgame-dojo/random?source=${dojoSourceFilter}&progress=${dojoProgressFilter}`).then(async response => {
      const value = await response.json();
      if (!response.ok) throw new Error(value.error || "局面を取得できませんでした。");
      if (active) { setDojoCount(value.count); setError(""); }
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : "局面を取得できませんでした。"); });
    return () => { active = false; };
  }, [dojo, game, dojoSourceFilter, dojoProgressFilter, dojoResultsVersion]);
  const lostDojoId = (item:Game) => item.result?.startsWith("あなたの負け") || item.result?.startsWith("PCの勝ち") ? item.dojoId : undefined;
  const currentLostId = game && lostDojoId(game);
  useEffect(()=>{
    if(!dojo || !restored)return;
    const lostIds=savedGames.map(lostDojoId).filter(Boolean);
    if(currentLostId)lostIds.push(currentLostId);
    if(!lostIds.length)return;
    let active=true;
    const save=()=>void accountFetch("/api/endgame-dojo/random",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({lostIds})}).then(response=>{if(!response.ok)throw new Error();if(active){setStorageError(value=>value==="対戦結果を同期できません。再接続後にもう一度開いてください。"?"":value);setDojoResultsVersion(value=>value+1);}}).catch(()=>{if(active)setStorageError("対戦結果を同期できません。再接続後にもう一度開いてください。");});
    save();window.addEventListener("online",save);return()=>{active=false;window.removeEventListener("online",save);};
  },[dojo,restored,savedGames,currentLostId]);
  useEffect(()=>{flippedRef.current=flipped;reviewPlyRef.current=reviewPly;},[flipped,reviewPly]);
  const archive = (current: Game) => {
    const next = [current, ...savedGames.filter((item) => item.id !== current.id)].slice(0, 20);
    setSavedGames(next);
    let deletedIds:string[]=[];
    try { const saved=JSON.parse(accountStorage.getItem(matchHistoryKey)||"null"); if(Array.isArray(saved?.deletedIds))deletedIds=saved.deletedIds; accountStorage.setItem(matchHistoryKey, JSON.stringify({ version: 1, games: next, deletedIds })); }
    catch { setStorageError("対局履歴をこの端末に保存できませんでした。空き容量を確認してください。"); }
    void syncUserRecord(dojo ? "dojo-match-history" : "pc-match-history", { version: 1, games: next, deletedIds });
  };
  const deleteSavedGame = async (id:string) => {
    const next=savedGames.filter(item=>item.id!==id);
    let deletedIds:string[]=[];
    try { const saved=JSON.parse(accountStorage.getItem(matchHistoryKey)||"null"); if(Array.isArray(saved?.deletedIds))deletedIds=saved.deletedIds; }
    catch { /* Ignore malformed local history. */ }
    const value={version:1,games:next,deletedIds:[...new Set([...deletedIds,id])]};
    try { accountStorage.setItem(matchHistoryKey,JSON.stringify(value)); }
    catch { setStorageError("対局履歴をこの端末に保存できませんでした。空き容量を確認してください。");return; }
    setSavedGames(next);setDeleteGameId(null);setSavedPreview(null);
    const result=await syncUserRecord(dojo ? "dojo-match-history" : "pc-match-history",value);
    if(!result.synced)setStorageError("削除を同期できませんでした。接続後にもう一度開いてください。");
  };

  const publish = useCallback((next: Game | null) => {
    gameRef.current = next;setGame(next);
    try { accountStorage.setItem(currentMatchKey,JSON.stringify({version:1,game:next,flipped:flippedRef.current,reviewPly:next?.result?reviewPlyRef.current:null})); }
    catch { setStorageError("対局をこの端末に保存できませんでした。空き容量を確認してください。"); }
  },[currentMatchKey]);
  const stopSearch = () => {
    evaluationRequestRef.current=null;
    clearHint();
    pendingRef.current = null;
    setThinking(false);
    if (socketRef.current?.readyState === WebSocket.OPEN) socketRef.current.send(JSON.stringify({ type: "stop" }));
  };

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${location.host}/ws?userId=${encodeURIComponent(currentBrowserAccount() || "")}&sessionId=${encodeURIComponent(`pc-match-${newId()}`)}`);
      socketRef.current = ws;
      ws.onopen = () => setConnected(true);
      ws.onmessage = (event) => {
        let message: { type?: string; engineConnected?: boolean; bestmove?: string; sfen?: string; requestId?: string; message?: string; score?:unknown;depth?:number;candidates?: {pv?:string[];multipv?:number;score?:unknown;depth?:number}[] };
        try { message = JSON.parse(event.data); } catch { return; }
        if (message.type === "status" && typeof message.engineConnected === "boolean") setEngineReady(message.engineConnected);
        const currentGame=gameRef.current;
        const scoreRequest=[pendingRef.current,evaluationRequestRef.current,hintRequestRef.current].find(request=>request&&request.id===message.requestId&&request.sfen===message.sfen&&request.gameId===currentGame?.id&&request.sfen===currentGame.sfen);
        if(message.type==="analysis"&&scoreRequest&&currentGame&&!currentGame.result){
          const best=message.candidates?.find(candidate=>candidate.multipv===1);
          const previous=currentGame.evaluations||[];
          const evaluations=recordMatchEvaluation(previous,currentGame.moves.length,currentGame.sfen,message.score||best?.score,message.depth??best?.depth);
          if(evaluations!==previous){
            const updated={...currentGame,evaluations};gameRef.current=updated;
            try{accountStorage.setItem(currentMatchKey,JSON.stringify({version:1,game:updated,flipped:flippedRef.current,reviewPly:null}));}catch{setStorageError("評価値を端末に保存できませんでした。");}
          }
        }
        const pcRequest=pendingRef.current;
        if(message.type==="analysis"&&pcRequest?.candidates&&pcRequest.id===message.requestId&&pcRequest.sfen===message.sfen)
          for(const candidate of message.candidates||[])if(Number.isInteger(candidate.multipv)&&candidate.pv?.[0])pcRequest.candidates.set(candidate.multipv!,candidate as {multipv:number;score?:{type:"cp"|"mate";value:number};pv?:string[]});
        if((message.type==="bestmove"||message.type==="error")&&evaluationRequestRef.current?.id===message.requestId)evaluationRequestRef.current=null;
        const hintRequest = hintRequestRef.current;
        const hintGame = gameRef.current;
        if (hintRequest && hintGame?.id === hintRequest.gameId && hintGame.sfen === hintRequest.sfen && !hintGame.result && message.requestId === hintRequest.id && message.sfen === hintRequest.sfen) {
          if (message.type === "analysis" && message.candidates?.length) hintCandidatesRef.current = Array.from(new Set([...message.candidates.flatMap(candidate => candidate.pv?.[0] ? [candidate.pv[0]] : []),...hintCandidatesRef.current])).slice(0,3);
          if (message.type === "bestmove") {
            const moves = pcMatchHintMoves(hintGame.sfen, hintCandidatesRef.current.length ? hintCandidatesRef.current : [message.bestmove || ""]);
            clearHint();
            if (moves.length) setHint({gameId:hintGame.id,sfen:hintGame.sfen,moves});
            else setHintError("ヒントを取得できませんでした。もう一度お試しください。");
          }
        }
        if (message.type === "error" && hintRequest && (!message.requestId || message.requestId === hintRequest.id)) {
          clearHint(); setHintError("ヒントを取得できませんでした。もう一度お試しください。");
        }
        if (message.type === "bestmove") {
          const pending = pendingRef.current;
          const current = gameRef.current;
          if (!pending || !current || current.result || current.id !== pending.gameId || message.requestId !== pending.id || message.sfen !== pending.sfen) return;
          pendingRef.current = null;
          setThinking(false);
          const position = Position.newBySFEN(current.sfen);
          if (message.bestmove === "resign") { publish({ ...current, result: "あなたの勝ち（PC投了）" }); return; }
          if (message.bestmove === "win") { publish({ ...current, result: "PCの勝ち（入玉宣言）" }); return; }
          if (["none", "(none)", "0000"].includes(message.bestmove || "")) {
            if (position && listLegalMoves(position).length === 0) publish({ ...current, result: position.checked ? "あなたの勝ち（詰み）" : "引き分け（合法手なし）" });
            else setError("PCの指し手を取得できませんでした。再試行してください。");
            return;
          }
          let usi = message.bestmove || "";
          let blundered = false;
          if (pending.candidates && pending.candidates.get(1)?.pv?.[0] === usi) {
            const alt = chooseBlunder({ candidates: Array.from(pending.candidates.values()), level: current.blunder ?? 0, ply: current.moves.length, gameId: current.id, blunderPlies: current.blunderPlies });
            if (alt && position?.createMoveByUSI(alt)) { usi = alt; blundered = true; }
          }
          const move = position?.createMoveByUSI(usi);
          if (!position || !move || !position.isValidMove(move) || !listLegalMoves(position).some((candidate) => candidate.usi === move.usi)) {
            setError("PCの指し手を適用できませんでした。再試行してください。");
            return;
          }
          const label = displayMove(position, move);
          if (!position.doMove(move)) { setError("PCの指し手を適用できませんでした。再試行してください。"); return; }
          const moves = [...current.moves, { usi: move.usi, label }];
          const noMoves = listLegalMoves(position).length === 0;
          publish({ ...current, ...(blundered ? { blunderPlies: [...(current.blunderPlies || []), current.moves.length].slice(-500) } : {}), sfen: position.sfen, last: `${move.to.file}${move.to.rank}`, moves,
            result: noMoves ? position.checked ? "あなたの負け（詰み）" : "引き分け（合法手なし）" : undefined });
        }
        if (message.type === "error" && pendingRef.current && (!message.requestId || message.requestId === pendingRef.current.id)) {
          pendingRef.current = null;
          setThinking(false);
          setError(message.message || "PCの思考を開始できませんでした。再試行してください。");
        }
      };
      ws.onclose = () => {
        if (socketRef.current !== ws) return;
        setConnected(false); setEngineReady(false); setThinking(false);
        const interruptedHint = Boolean(hintRequestRef.current);
        clearHint();
        if (interruptedHint) setHintError("接続が切れました。再接続後にヒントを押してください。");
        pendingRef.current = null;evaluationRequestRef.current=null;
        if (!closed) retry = setTimeout(connect, 1500);
      };
      ws.onerror = () => ws.close();
    };
    connect();
    return () => { closed = true; if (hintTimerRef.current) clearTimeout(hintTimerRef.current); hintRequestRef.current = null; if (retry) clearTimeout(retry); socketRef.current?.close(); socketRef.current = null; pendingRef.current = null;evaluationRequestRef.current=null; };
  }, [publish, clearHint, currentMatchKey]);

  useEffect(() => {
    if (!game || game.result || error || !connected || !engineReady || pendingRef.current) return;
    const position = Position.newBySFEN(game.sfen);
    if (!position || position.color === game.player) return;
    const id = newId();
    const level = normalizeBlunderLevel(game.blunder);
    const wide = level > 0 && !blunderCooldownActive(game.blunderPlies, game.moves.length);
    pendingRef.current = { id, gameId: game.id, sfen: game.sfen, ...(wide ? { candidates: new Map() } : {}) };
    setThinking(true);
    socketRef.current?.send(JSON.stringify({ type: "analyze", sfen: game.sfen, durationMs: game.seconds * 1000, multiPv: wide ? BLUNDER_MULTI_PV : 1,
      context: { purpose: "pc-match", requestId: id, analysisSessionId: id, positionKey: game.sfen } }));
  }, [game, error, connected, engineReady]);

  useEffect(()=>{
    if(!game||game.result||!connected||!engineReady||Position.newBySFEN(game.sfen)?.color!==game.player)return;
    const id=newId();
    evaluationRequestRef.current={id,gameId:game.id,sfen:game.sfen};
    socketRef.current?.send(JSON.stringify({type:"analyze",sfen:game.sfen,durationMs:10000,multiPv:1,context:{purpose:"pc-match-evaluation",requestId:id,analysisSessionId:id,positionKey:game.sfen}}));
    return()=>{if(evaluationRequestRef.current?.id===id){evaluationRequestRef.current=null;socketRef.current?.send(JSON.stringify({type:"stop"}));}};
  // Evaluation samples update gameRef without restarting the search on the same position.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[game?.id,game?.sfen,game?.result,connected,engineReady]);

  const position = useMemo(() => game ? Position.newBySFEN(game.sfen) : null, [game]);
  const reviewed = useMemo(() => game && reviewPly !== null ? replayPcMatch(game.initialSfen, game.moves, reviewPly) : null, [game, reviewPly]);
  const snapshot = useMemo(() => {
    if (!game) return null;
    const ply = reviewPly ?? game.moves.length;
    return { ...snapshotFromSFEN(reviewed?.sfen || game.sfen, game.moves[ply - 1]?.label || "開始局面", {
      blackName: game.player === Color.BLACK ? "あなた" : "PC", whiteName: game.player === Color.WHITE ? "あなた" : "PC",
    }), last: reviewPly === null ? game.last : reviewed?.last };
  }, [game, reviewPly, reviewed]);
  const canTakeBack = Boolean(game && !game.result && game.moves.length > (Position.newBySFEN(game.initialSfen)?.color === game.player ? 0 : 1));
  const canMove = Boolean(game && !game.result && !thinking && position?.color === game.player);
  const hintMoves = hint && canMove && hint.gameId === game?.id && hint.sfen === game?.sfen ? hint.moves : [];
  const requestHint = () => {
    if (!game || !canMove || !connected || !engineReady || hintRequestRef.current || pendingRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
    if (hintMoves.length) { clearHint(); return; }
    if(evaluationRequestRef.current){evaluationRequestRef.current=null;socketRef.current?.send(JSON.stringify({type:"stop"}));}
    clearHint();
    const id = newId();
    hintRequestRef.current = {id,gameId:game.id,sfen:game.sfen};
    setHintLoading(true);
    hintTimerRef.current = setTimeout(() => {
      if (hintRequestRef.current?.id !== id) return;
      clearHint(); socketRef.current?.send(JSON.stringify({type:"stop"}));
      setHintError("ヒントの取得が進みませんでした。もう一度お試しください。");
    }, 15000);
    socketRef.current.send(JSON.stringify({type:"analyze",sfen:game.sfen,durationMs:1500,multiPv:3,context:{purpose:"pc-match-hint",requestId:id,analysisSessionId:id,positionKey:game.sfen}}));
  };
  const hintButton = <button type="button" className="pc-match-hint-button" onClick={requestHint} disabled={!canMove || !connected || !engineReady || hintLoading} aria-busy={hintLoading} aria-pressed={Boolean(hintMoves.length)} title={hintMoves.length ? "ヒントを隠す" : "ヒントを表示"}>{hintLoading ? "ヒント…" : hintMoves.length && !mobile ? "ヒントを隠す" : "ヒント"}</button>;
  const hintView = (hintMoves.length > 0 || hintError) && <section className="pc-match-hint" aria-label="ヒント" aria-live="polite">{hintError ? <p>{hintError}</p> : <><p>候補手（順不同）</p><ul>{hintMoves.map(usi => <li key={usi}>{position && displayMove(position, position.createMoveByUSI(usi)!)}</li>)}</ul></>}</section>;
  useEffect(() => {
    if (!game?.result) return;
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || target?.isContentEditable || target?.closest('input,textarea,select,[role="slider"],[role="textbox"]') || document.querySelector('dialog[open],[aria-modal="true"]')) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      setReviewPly(ply => Math.max(0, Math.min(game.moves.length, (ply ?? game.moves.length) + step)));
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [game]);
  useEffect(() => {
    const list = moveListRef.current, current = list?.querySelector('[aria-current="step"]');
    if (!list || !current || reviewPly === null) return;
    const row = current.getBoundingClientRect(), viewport = list.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  }, [reviewPly]);
  useEffect(() => { if (moveListRef.current) moveListRef.current.scrollTop = moveListRef.current.scrollHeight; }, [game?.moves.length, mobileSheet]);
  useEffect(() => {
    const showLatest = () => { if (moveListRef.current) moveListRef.current.scrollTop = moveListRef.current.scrollHeight; };
    window.addEventListener("resize", showLatest);
    return () => window.removeEventListener("resize", showLatest);
  }, []);
  const candidates = useMemo(() => !canMove || !position || !selected ? [] : listLegalMoves(position).filter((move) =>
    selected.startsWith("hand:") ? typeof move.from === "string" && move.from === selected.slice(5) :
      typeof move.from !== "string" && `${move.from.file}${move.from.rank}` === selected), [position, selected, canMove]);
  const legalSquares = new Set(candidates.map((move) => `${move.to.file}${move.to.rank}`));

  const refreshedDojoGame = useRef<string | null>(null);
  useEffect(() => {
    if (!dojo || !game?.dojoId || game.dojoSource?.type || refreshedDojoGame.current===game.id) return;
    refreshedDojoGame.current=game.id;
    let cancelled = false;
    const gameId = game.id;
    void accountFetch(`/api/endgame-dojo/random?id=${encodeURIComponent(game.dojoId)}`).then(async response => {
      if (!response.ok) return;
      const value = await response.json(), source = restoreDojoSource(value.position?.source);
      const current = gameRef.current;
      if (!cancelled && source && current?.id === gameId) publish({...current,dojoSource:source});
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [dojo, game?.id, game?.dojoId, game?.dojoSource, publish]);
  const sourcePlayers = game?.dojoSource ? `${nameWithRank(game.dojoSource.blackName,game.dojoSource.blackRank)} 対 ${nameWithRank(game.dojoSource.whiteName,game.dojoSource.whiteRank)}` : "";
  const historySettings = (saved:Game) => `${saved.player === Color.BLACK ? "先手" : "後手"} · PC ${saved.seconds}秒/手 · うっかり ${BLUNDER_LEVELS.find((level:{id:number;label:string})=>level.id===(saved.blunder ?? 0))?.label || "なし"}`;
  const historyDate = (saved:Game) => saved.startedAt ? new Date(saved.startedAt).toLocaleString("ja-JP", {timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}) : "日時不明";
  const historyDeleteControls = (saved:Game) => deleteGameId === saved.id
    ? <div className="pc-history-delete-confirm" role="group" aria-label="対戦履歴の削除確認"><span>この対戦履歴を削除しますか？</span><button type="button" onClick={()=>void deleteSavedGame(saved.id)}>削除する</button><button type="button" onClick={()=>setDeleteGameId(null)}>キャンセル</button></div>
    : <button type="button" className="pc-history-delete" aria-label={`${saved.moves.length}手の対戦履歴を削除`} onClick={()=>setDeleteGameId(saved.id)}>削除</button>;
  const sourceView = dojo && game?.dojoSource && <div className="pc-match-source">
    {game.dojoSource.event && <span>{game.dojoSource.event}</span>}
    <p>{sourcePlayers} から出題</p>
  </div>;

  const start = async () => {
    stopSearch(); setError(""); setSelected(null); setPromotion(null);
    setReviewPly(null);
    let startSfen = initialSfen === CUSTOM_POSITION ? customSfen : initialSfen;
    let player = initialSfen === CUSTOM_POSITION || initialSfen === InitialPositionSFEN.STANDARD ? playerSide : Color.BLACK;
    let dojoId: string | undefined;
    let dojoSource: DojoSource | undefined;
    if (dojo) {
      setDrawing(true);
      try {
        const response = await accountFetch(`/api/endgame-dojo/random?draw=1&source=${dojoSourceFilter}&progress=${dojoProgressFilter}&exclude=${encodeURIComponent(lastDojoId.current)}`);
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "局面を取得できませんでした。");
        setDojoCount(value.count);
        if (!value.position) throw new Error("選択した条件に合う局面がありません。出題条件を変更してください。");
        startSfen = value.position.sfen;
        const root = Position.newBySFEN(startSfen);
        if (!root || root.color !== value.position.side) throw new Error("開始局面が不正です。");
        player = root.color; dojoId = value.position.id; dojoSource = restoreDojoSource(value.position.source);
      } catch (cause) { setError(cause instanceof Error ? cause.message : "局面を取得できませんでした。"); return; }
      finally { setDrawing(false); }
    }
    const validationError = pcInitialPositionError(startSfen);
    if (validationError) { setError(validationError); return; }
    flippedRef.current=player===Color.WHITE;reviewPlyRef.current=null;
    lastDojoId.current = dojoId || "";
    publish({ id: newId(), startedAt: new Date().toISOString(), initialSfen: startSfen, sfen: startSfen, player, seconds, blunder, blunderPlies: [], moves: [], dojoSource, ...(dojoId ? {dojoId} : {}) });
    setFlipped(player === Color.WHITE);
  };
  const returnToSetup = () => {
    if (gameRef.current && (gameRef.current.moves.length > 0 || gameRef.current.result)) archive(gameRef.current);
    if (fromHistory) setHistoryOpen(true);
    setFromHistory(false);
    reviewPlyRef.current=null;
    stopSearch(); publish(null); setSelected(null); setReviewPly(null); setMobileSheet(null);
  };
  const returnToSetupRef = useRef(returnToSetup);
  returnToSetupRef.current = returnToSetup;
  const playing = Boolean(game);
  useEffect(() => {
    onSetupNavigationChange?.(playing ? () => returnToSetupRef.current() : null, fromHistory);
    return () => onSetupNavigationChange?.(null);
  }, [playing, fromHistory, onSetupNavigationChange]);
  const commit = (move: Move) => {
    const current = gameRef.current;
    const before = current && Position.newBySFEN(current.sfen);
    if (!current || current.result || !before || before.color !== current.player || !before.isValidMove(move)) return;
    const label = displayMove(before, move);
    if (!before.doMove(move)) return;
    if (hintRequestRef.current||evaluationRequestRef.current) stopSearch();
    const moves = [...current.moves, { usi: move.usi, label }];
    const noMoves = listLegalMoves(before).length === 0;
    publish({ ...current, sfen: before.sfen, last: `${move.to.file}${move.to.rank}`, moves,
      result: noMoves ? before.checked ? "あなたの勝ち（詰み）" : "引き分け（合法手なし）" : undefined });
    setSelected(null); setPromotion(null);
  };
  const choose = (key: string) => {
    if (!canMove || !position || !snapshot) return;
    const piece = snapshot.pieces[key];
    if (piece?.color === position.color) { setSelected(key); return; }
    const matching = candidates.filter((move) => `${move.to.file}${move.to.rank}` === key);
    if (!matching.length) { setSelected(null); return; }
    const unpromoted = matching.find((move) => !move.promote);
    const promoted = matching.find((move) => move.promote);
    if (unpromoted && promoted) { setPromotion({ unpromoted, promoted }); return; }
    commit(matching[0]);
  };
  const hand = (type: PieceType) => { if (canMove) setSelected(`hand:${type}`); };
  const takeBack = () => {
    const current = gameRef.current;
    const restored = current && takeBackPcMatch(current);
    if (!restored) return;
    stopSearch(); setError(""); setSelected(null); setPromotion(null);
    reviewPlyRef.current = null; setReviewPly(null); setMobileSheet(null);
    publish(restored);
  };
  const takeBackButton = <button type="button" className="pc-match-take-back" onClick={takeBack} disabled={!canTakeBack} title="自分の直前の手まで戻して指し直す">待った</button>;
  const resign = () => { const current=gameRef.current;if (!current || current.result) return; stopSearch(); if (dojo) { reviewPlyRef.current = 0; setReviewPly(0); } publish({ ...current, result: "あなたの負け（投了）" }); };
  const resume = () => {
    if (!game?.result || reviewPly === null || !reviewed) return;
    stopSearch(); setError(""); setSelected(null); setPromotion(null); setReviewPly(null); setMobileSheet(null);
    publish({ ...game, id: newId(), startedAt: new Date().toISOString(), sfen: reviewed.sfen, last: reviewed.last, moves: game.moves.slice(0, reviewPly), evaluations:game.evaluations?.filter(point=>point.ply<=reviewPly), result: undefined });
  };
  const investigate = () => {
    if (!game?.result) return;
    const position = Position.newBySFEN(game.initialSfen);
    if (!position) { setError("対局の開始局面を読み込めませんでした。"); return; }
    const history: PcMatchPosition[] = [{ sfen: position.sfen, move: "開始局面" }];
    for (const { usi, label } of game.moves) {
      const move = position.createMoveByUSI(usi);
      if (!move || !position.isValidMove(move) || !position.doMove(move)) { setError("対局の棋譜を検討画面へ引き継げませんでした。"); return; }
      history.push({ sfen: position.sfen, move: label, moveUsi: usi, last: `${move.to.file}${move.to.rank}` });
    }
    onInvestigate(history, reviewPly ?? game.moves.length, game.player, flipped);
  };

  const openSavedGame = (saved: Game) => {
    setFromHistory(true); setHistoryOpen(false); setSavedPreview(null); stopSearch(); setError("");
    flippedRef.current = saved.player === Color.WHITE; reviewPlyRef.current = null;
    lastDojoId.current = saved.dojoId || "";
    publish(saved); setReviewPly(null); setFlipped(saved.player === Color.WHITE);
  };

  const evaluationPoints=game?.result?matchGraphPoints(game.evaluations||[],game.moves):[];
  const evaluationGraph=game?.result&&<section className="pc-match-evaluation" aria-label="対局の評価値グラフ">
    <header><h2>評価値グラフ</h2><span>{game.evaluations?.length||0}/{game.moves.length+1}局面</span></header>
    {game.evaluations?.length?<EvaluationGraph compact={mobile} points={evaluationPoints} totalPly={game.moves.length} activePly={reviewPly??game.moves.length} onSelect={point=>setReviewPly(point.ply)}/>:<p>この対局には評価値の記録がありません。</p>}
  </section>;

  const kifu = game && <>
        <div className="panel-title"><div><h2>棋譜</h2></div><span>{game.moves.length}手</span></div>
        <div ref={moveListRef} className="kifu-move-list pc-match-moves" role="list" aria-label="対局の指し手一覧">
          <button type="button" disabled={!game.result} className={`pc-match-move ${reviewPly === 0 || reviewPly === null && game.moves.length === 0 ? "active" : ""}`} onClick={() => setReviewPly(0)} aria-current={reviewPly === 0 || reviewPly === null && game.moves.length === 0 ? "step" : undefined}><span>—</span><strong>開始局面</strong></button>
          {game.moves.map((move, index) => <button type="button" disabled={!game.result} key={index} className={`pc-match-move ${reviewPly === index + 1 || reviewPly === null && index === game.moves.length - 1 ? "active" : ""}`} onClick={() => setReviewPly(index + 1)} aria-current={reviewPly === index + 1 || reviewPly === null && index === game.moves.length - 1 ? "step" : undefined}><span>{index + 1}</span><strong>{move.label}</strong></button>)}
        </div>
  </>;

  return <section className={`pc-match ${dojo ? "dojo" : ""} ${game ? "playing" : ""} ${mobile ? "mobile-match" : ""}`}>
    <div className="pc-match-heading ui-page-heading"><h1>{dojo ? "終盤道場" : "PCと対戦"}</h1>{!game&&<PracticeHistoryToggle label="対戦履歴" count={savedGames.length} open={historyOpen} controls={dojo?"dojo-match-history":"pc-match-history"} onToggle={()=>setHistoryOpen(open=>!open)}/>}</div>
    {!game ? <div className={`pc-match-setup panel ui-surface ${dojo ? "problem-wizard-surface dojo-wizard-surface" : ""}`}>
      {dojo ? <>
        <p className="next-setup-description dojo-wizard-description">実戦の終盤から、PCと対局します。</p>
        <ProblemSetupStep step={1} title="出題する棋譜" headingId="dojo-source-label" className="dojo-choice-group">
          <div className="dojo-choice-options" role="radiogroup" aria-labelledby="dojo-source-label">{[["all", "すべて"], ["own", "自分の棋譜"], ["pro", "プロ棋士の棋譜"]].map(([value, label]) => <ChoiceCard key={value} radio label={label} className="dojo-choice" selected={dojoSourceFilter === value} onClick={() => setDojoSourceFilter(value)}>{label}</ChoiceCard>)}</div>
        </ProblemSetupStep>
        <ProblemSetupStep step={2} title="レベル・思考時間" headingId="dojo-level-label" className="dojo-level-step">
          <div className="dojo-level-fields">
            <div className="pc-blunder-field"><span id="pc-blunder-label" className="pc-field-title">PCのうっかり</span><div className="dojo-choice-options four" role="radiogroup" aria-labelledby="pc-blunder-label">{BLUNDER_LEVELS.map((level: {id:number;label:string}) => <ChoiceCard key={level.id} radio label={level.label} className="dojo-choice" selected={blunder === level.id} onClick={() => setBlunder(level.id)}>{level.label}</ChoiceCard>)}</div></div>
            <label className="dojo-seconds-field">PCの思考時間（1手ごと）<select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>{[1, 2, 3, 5, 10, 30, 60].map((value) => <option key={value} value={value}>{value}秒</option>)}</select></label>
          </div>
        </ProblemSetupStep>
        <ProblemSetupStep step={3} title="出題履歴" headingId="dojo-progress-label" className="dojo-choice-group">
          <div className="dojo-choice-options" role="radiogroup" aria-labelledby="dojo-progress-label">{[["all", "すべて"], ["lost", "負けた対局をリベンジ"], ["unseen", "未出題"]].map(([value, label]) => <ChoiceCard key={value} radio label={label} className="dojo-choice" selected={dojoProgressFilter === value} onClick={() => setDojoProgressFilter(value)}>{label}</ChoiceCard>)}</div>
        </ProblemSetupStep>
        <footer className="problem-wizard-step problem-wizard-start dojo-start">
          <div className="dojo-start-info">
            {dojoCount !== null && dojoCount > 0 && <p className="problem-wizard-count tsume-available-count" role="status">出題対象 <strong>{dojoCount.toLocaleString()}局面</strong></p>}
            <p className="dojo-side-note">有利な側で対局します。先後は局面に合わせて決まります。</p>
          </div>
            {dojoCount === null ? <p className="problem-wizard-notice" role="status">候補局面を確認中…</p> : dojoCount === 0 ? <p className="problem-wizard-notice error" role="status">選択した条件に合う局面がありません。</p> : null}
            {(!connected || !engineReady) && <p className="problem-wizard-notice" role="status">{!connected ? "対局サーバーに接続中…" : "将棋エンジンに接続中…"}</p>}
            {(error || storageError) && <p className="problem-wizard-notice error" role="alert">{error || storageError}</p>}
          <button type="button" className="pc-match-primary primary" onClick={() => void start()} disabled={!connected || !engineReady || drawing}>{drawing ? "局面を選んでいます…" : "対局開始"}</button>
        </footer>
      </> : <>
      <label>初期局面・駒落ち<select value={initialSfen} onChange={(event) => setInitialSfen(event.target.value)}>{positions.map(([name, sfen]) => <option key={name} value={sfen}>{name}</option>)}<option value={CUSTOM_POSITION}>自由設定</option></select></label>
      {initialSfen === CUSTOM_POSITION && <PcPositionEditor sfen={customSfen} onChange={setCustomSfen} error={pcInitialPositionError(customSfen)} onInvalidChange={setCustomInputInvalid} />}
      {initialSfen === CUSTOM_POSITION || initialSfen === InitialPositionSFEN.STANDARD ? <label>あなたは<select value={playerSide} onChange={(event) => setPlayerSide(event.target.value as Color)}><option value={Color.BLACK}>先手</option><option value={Color.WHITE}>後手</option></select></label> : <p className="pc-match-note pc-field-hint">駒落ちではPCが上手です。PCが先に指します。</p>}
      <div className="pc-blunder-field"><h3 id="pc-blunder-label" className="pc-field-title">PCのうっかり</h3><div className="dojo-choice-options four" role="radiogroup" aria-labelledby="pc-blunder-label">{BLUNDER_LEVELS.map((level: {id:number;label:string}) => <ChoiceCard key={level.id} radio label={level.label} className="dojo-choice" selected={blunder === level.id} onClick={() => setBlunder(level.id)}>{level.label}</ChoiceCard>)}</div></div>
      <label>PCの思考時間（1手ごと）<select value={seconds} onChange={(event) => setSeconds(Number(event.target.value))}>{[1, 2, 3, 5, 10, 30, 60].map((value) => <option key={value} value={value}>{value}秒</option>)}</select></label>
      {(!connected || !engineReady) && <p className="pc-match-note">{!connected ? "対局サーバーに接続中…" : "将棋エンジンに接続中…"}</p>}
      {(error || storageError) && <p className="pc-match-note" role="alert">{error || storageError}</p>}
      <button type="button" className="pc-match-primary" onClick={() => void start()} disabled={!connected || !engineReady || drawing || (initialSfen === CUSTOM_POSITION && (customInputInvalid || Boolean(pcInitialPositionError(customSfen))))}>{drawing ? "局面を選んでいます…" : "対局開始"}</button>
      </>}
      {historyOpen && <div className="pc-match-saved practice-history-panel" id={dojo?"dojo-match-history":"pc-match-history"}><h3>対戦履歴</h3>
        {!savedGames.length && <p className="practice-history-empty">対戦履歴はまだありません。対局すると、ここに記録されます。</p>}
        {mobile ? <div className="pc-match-history">
          <div className="pc-match-history-grid">{savedGames.map(saved => {
            const result = saved.result?.startsWith("あなたの勝ち") ? "勝ち" : saved.result?.startsWith("あなたの負け") || saved.result?.startsWith("PCの勝ち") ? "負け" : saved.result?.startsWith("引き分け") ? "引き分け" : "対局途中";
            return <div className="pc-history-item" key={saved.id}><button type="button" className="pc-match-history-card" onClick={() => openSavedGame(saved)}>
              <strong>{saved.moves.length}手{result === "対局途中" ? "・" : "で"}{result}</strong>
              {saved.startedAt ? <time dateTime={saved.startedAt}>{historyDate(saved)}</time> : <span className="pc-match-history-date">日時不明</span>}
              <small>{historySettings(saved)}</small>
              <div className="pc-match-history-preview"><PositionPreview position={snapshotFromSFEN(saved.initialSfen)} flipped={saved.player === Color.WHITE} label="開始局面" /></div>
            </button>{historyDeleteControls(saved)}</div>;
          })}</div>
        </div> : savedGames.map((saved) => <div className="pc-history-item" key={saved.id}><button type="button" onMouseEnter={event => { if (!mobile) setSavedPreview({game:saved,anchor:event.currentTarget}); }} onMouseLeave={() => setSavedPreview(null)} onFocus={event => { if (!mobile) setSavedPreview({game:saved,anchor:event.currentTarget}); }} onBlur={() => setSavedPreview(null)} onClick={() => openSavedGame(saved)}><span>{dojo ? "終盤道場" : positions.find(([, sfen]) => sfen === saved.initialSfen)?.[0] || "自由設定"} · {saved.moves.length}手</span><small>{historyDate(saved)} · {historySettings(saved)} · {saved.result || "対局を再開"}</small></button>{historyDeleteControls(saved)}</div>)}
      </div>}
    </div> : <div className="pc-match-layout">
      <div className="pc-match-board">{snapshot && renderBoard({ position: snapshot, selected, legalSquares, flipped,
        onSquare: choose, onHand: hand, onDragSource: (source) => { if (canMove) setSelected(source); },
        onDropPiece: (_source, destination) => choose(destination), onFlip: () => setFlipped(!flipped),
        candidatePvs:hintMoves.map(move => [move]), unrankedCandidates:true, toolbarActions:mobile && dojo && game.dojoSource ? <div className="pc-match-mobile-source" title={`${game.dojoSource.event} ${sourcePlayers} から出題`}><span>{game.dojoSource.event}</span><span>{sourcePlayers} から出題</span></div> : undefined, interactionDisabled: !canMove, helpText: game.result || (thinking ? "PCが思考中…" : canMove ? "あなたの手番です。駒を選んで指してください。" : "PCの手番です。") })}</div>
      {mobile ? <aside className="pc-match-mobile-controls" aria-label="対局操作">
        <p role="status" aria-live="polite" className="pc-match-mobile-status">{storageError || error || game.result || (!connected ? "再接続中…" : thinking ? "PCが思考中…" : canMove ? "あなたの手番" : "PCの手番")}</p>
        {hintView}
        {error && !game.result && <button type="button" onClick={() => setError("")}>PCの手を再試行</button>}
        <div className={`pc-match-mobile-actions ${game.result ? "finished" : ""}`}><button type="button" onClick={() => setMobileSheet("moves")}>棋譜 <small>{game.moves.length}手</small></button>{game.result ? <button type="button" onClick={() => setMobileSheet("result")}>局面を選んで再開</button> : <>{hintButton}{takeBackButton}<button type="button" onClick={() => setMobileSheet("resign")}>投了</button></>}</div>
      </aside> : <aside className="pc-match-sidebar panel">
        <strong className="pc-match-game-title">{dojo ? `終盤道場 · あなたは${game.player === Color.BLACK ? "先手" : "後手"}` : positions.find(([, sfen]) => sfen === game.initialSfen)?.[0] || "自由設定"} · PC {game.seconds}秒/手</strong>
        {sourceView}
        <p className="pc-match-status" role="status" aria-live="polite">{reviewPly !== null ? reviewPly === 0 ? "開始局面" : `${reviewPly}手目の局面` : game.result || (error ? error : !connected ? "再接続中…" : thinking ? "PCが思考中…" : canMove ? "あなたの手番" : "PCの手番")}</p>
        {storageError && <p role="alert">{storageError}</p>}
        {error && <button type="button" onClick={() => setError("")}>PCの手を再試行</button>}
        <div className="pc-match-actions">{!game.result && hintButton}{takeBackButton}<button type="button" onClick={resign} disabled={Boolean(game.result)}>投了</button></div>
        {hintView}
        {game.result && <div className="pc-match-resume"><p>棋譜から戻したい局面を選んでください。</p><button type="button" onClick={resume} disabled={reviewPly === null || !reviewed}>この局面から再開</button><button type="button" onClick={investigate}>自由検討で開く</button></div>}
        {evaluationGraph}

      </aside>}
      {!mobile && <section className="pc-match-kifu panel" aria-label={dojo ? "終盤道場の棋譜" : "PC対戦の棋譜"}>{kifu}</section>}
    </div>}
    {!game && !mobile && savedPreview && <PositionHoverPreview title={`${dojo ? "終盤道場" : "PC対戦"}・${savedPreview.game.moves.length}手`} sfen={dojo ? savedPreview.game.initialSfen : savedPreview.game.sfen} anchor={savedPreview.anchor} flipped={savedPreview.game.player === Color.WHITE} positionLabel={!dojo && savedPreview.game.moves.length ? `${savedPreview.game.moves.length}手目の局面` : "開始局面"} />}
    {mobile && game && <dialog ref={mobileDialog} className={`pc-mobile-dialog ${mobileSheet === "moves" ? "pc-mobile-kifu-dialog" : ""}`} aria-labelledby="pc-mobile-dialog-title" onCancel={event => { event.preventDefault(); setMobileSheet(null); }}>
      <header><div><h2 id="pc-mobile-dialog-title">{mobileSheet === "result" ? "対局終了" : mobileSheet === "moves" ? `棋譜 · ${game.moves.length}手` : mobileSheet === "resign" ? "投了しますか？" : "対局の操作"}</h2></div><button type="button" aria-label="閉じて盤面に戻る" onClick={() => setMobileSheet(null)}>×</button></header>
      {mobileSheet === "moves" ? <>{kifu}{game.result && <button type="button" className="pc-mobile-primary" onClick={() => setMobileSheet("result")}>選んだ局面で再対局・自由検討</button>}</> : mobileSheet === "result" ? <>
        <p className="pc-mobile-result">{game.result}</p>
        <label className="pc-mobile-position-select">振り返る局面<select value={reviewPly ?? ""} onChange={event => setReviewPly(event.target.value === "" ? null : Number(event.target.value))}><option value="" disabled>局面を選んでください</option><option value={0}>開始局面</option>{game.moves.map((move,index) => <option value={index + 1} key={index}>{index + 1}手目：{move.label}</option>)}</select></label>
        {reviewed && snapshot && <div className="pc-mobile-preview"><PositionPreview position={snapshot} flipped={flipped} label="再開・自由検討する局面" /></div>}
        <div className="pc-mobile-result-actions"><button type="button" className="pc-mobile-primary" disabled={!reviewed} onClick={resume}>この局面から再対局</button><button type="button" disabled={!reviewed} onClick={investigate}>自由検討で開く</button><button type="button" onClick={returnToSetup}>{fromHistory ? "対戦履歴に戻る" : dojo ? "次の対局を始める" : "対局設定に戻る"}</button></div>
      {evaluationGraph}
      </> : mobileSheet === "resign" ? <><p>この対局を終了します。終了後に棋譜を振り返れます。</p><div className="pc-mobile-result-actions"><button type="button" className="pc-mobile-primary" onClick={() => { setMobileSheet(null); resign(); }}>投了する</button><button type="button" onClick={() => setMobileSheet(null)}>対局を続ける</button></div></> : null}
    </dialog>}
    {promotion && <PromotionChoiceDialog pieceType={promotion.unpromoted.pieceType} onCancel={() => setPromotion(null)} onUnpromoted={() => commit(promotion.unpromoted)} onPromoted={() => commit(promotion.promoted)} />}
  </section>;
}
