"use client";
import { ChoiceCard as MobileChoiceCard } from "../ChoiceCard";
import { formatElapsed } from "../../lib/format-elapsed";
import { refreshPracticeSettings } from "../../lib/practice-settings-sync.mjs";
import { accountFetch, accountStorage } from "../../lib/browser-account.mjs";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Color, PieceType, Position, standardPieceName, type Move } from "tsshogi";
import { snapshotFromSFEN } from "../../lib/analyze-kifu";
import { isTsumeMate, listLegalMoves } from "../../lib/tsume-client";
import { createTsumeSolveSnapshot, rebuildTsumeSfen, resultMatchesTsumeSolveSnapshot, sameTsumeSolveSnapshot, tsumePracticeProblem } from "../../lib/tsume-analysis-snapshot.mjs";
import { tsumeAnalysisKey, tsumeHintNotice, tsumeHintFromLine, hasReusableTsumeAnswer } from "../../lib/tsume-practice-analysis";
import type { TsumeSolveSnapshot } from "../../lib/tsume-analysis-snapshot.mjs";
import { isCompleteTsumeResult, forcedTsumeResponse, composedMainLineResponse, getVerifiedTsumeSolution } from "../../lib/tsume-playback.mjs";
import { displayMove, displayPv } from "../../lib/shogi-notation";
import { useTsumeApi } from "../../hooks/use-tsume";
import { requestTsume, requestTsumeStream, requestTsumeWithTimeout, validateTsumeSolveResponse } from "../../lib/tsume-response-client";
import { useTsumeSettings } from "./TsumeSettings";
import { PromotionChoiceDialog } from "../PromotionChoiceDialog";
import { ProblemSetupStart, ProblemSetupStep } from "../ProblemSetupWizard";
import { TsumeLibrary } from "./TsumeLibrary";
import type { TsumeAnalysisSnapshot, TsumeDiagnostics, TsumeFailure, TsumeProblem as Problem, TsumeProgressStatus, TsumeResult } from "../../lib/tsume-types";

const glyph: Record<string, string> = { 成香: "杏", 成桂: "圭", 成銀: "全", 成角: "馬", 成飛: "龍", 竜: "龍" };
const handOrder = [PieceType.ROOK, PieceType.BISHOP, PieceType.GOLD, PieceType.SILVER, PieceType.KNIGHT, PieceType.LANCE, PieceType.PAWN];
const matePlyOptions = [1, 3, 5, 7, 9, 11, 13] as const;
const matePlyStorageKey = "shogi-analyzer:tsume:mate-plies";
const progressStorageKey = "shogi-analyzer:tsume:progress-filter";
const sourceStorageKey = "shogi-analyzer:tsume:source-filter";
type TsumeSourceFilter = "all" | "practical" | "composed" | "classic";
const sourceOptions: Array<{ value: TsumeSourceFilter; label: string; note: string }> = [
  { value: "all", label: "すべて", note: "全出題元から出題" },
  { value: "practical", label: "実戦詰将棋", note: "対局・公開局面" },
  { value: "composed", label: "詰将棋", note: "自動作成の詰将棋" },
  { value: "classic", label: "古典詰将棋", note: "将棋無双・将棋図巧など" },
];
const tsumeSessionKey = "shogi-analyzer:tsume:session-v1";
const interactiveInternalTimeoutMs = 1_000;
const interactiveDefenseBudgetMs = 5_000;
const interactiveTotalBudgetMs = 15_000;
const interactiveFallbackReserveMs = 8_000;
const defenseFallbackReserveMs = 1_000;
const syncFailureMessage = "局面の同期に失敗しました。自動復旧できない場合は再解析してください。";
const progressOptions: Array<{ value: TsumeProgressStatus; label: string }> = [
  { value: "all", label: "すべて" },
  { value: "unattempted", label: "未挑戦" },
  { value: "wrong", label: "不正解" },
  { value: "correct", label: "正解済み" },
];
type BackgroundAnswer = {snapshot:TsumeSolveSnapshot;promise:Promise<TsumeResult|null>;latest:TsumeResult|null;settled?:boolean;onUpdate?: (result:TsumeResult)=>void};
type MobileScreen = "setup" | "loading" | "puzzle" | "error";
type PreparedDefense = { promise: Promise<TsumeResult | null>; cancel: () => void };
type PendingDefense = { snapshot:TsumeSolveSnapshot; requestId:string };
type TsumeAssistCandidate = { move: string; line: string[]; status?: "mate" | "nomate" | "unknown"; distance?: number; nodes?: number; depth?: number };
type TsumeAssistInfo = { title?:string; status: "mate" | "nomate" | "unknown" | "practice"; verified?:boolean; line: string[]; candidates?: TsumeAssistCandidate[]; distance?: number; nodes?: number; depth?: number; reason?: string; failure?:TsumeFailure; diagnostics?:TsumeDiagnostics; engineName?:string; requestId?:string; problemId?:string; currentSfen?:string; playedPly?:number };
const createRequestId = () => globalThis.crypto?.randomUUID?.() || `tsume-${Date.now()}-${Math.random().toString(16).slice(2)}`;
const savedAttack = (solution: string[] | null, moves: readonly string[]) =>
  solution && moves.every((move, index) => solution[index] === move) ? solution[moves.length] : undefined;
export function tsumeCompletion(assisted:boolean, hadWrong:boolean, playedPly:number, targetPly:number) {
  if(playedPly>targetPly)return {correct:false,message:`詰みましたが、この問題は${targetPly}手で詰む手順があります。正解としては記録しません。`};
  if(assisted)return {correct:false,message:"詰みましたが、ヒントまたはAI解析を使ったため、正解としては記録しません。"};
  if(hadWrong)return {correct:false,message:"詰みましたが、先に不正解の手を指したため、正解としては記録しません。"};
  return {correct:true,message:"正解です。"};
}
const analysisFailureMessage = (failure?:TsumeFailure, reason?:string) => {
  if (failure) return `${failure.code}：${failure.userMessage}`;
  if (reason === "timeout") return "TIMEOUT：制限時間内に読み筋を取得できませんでした。";
  if (reason === "node-limit") return "NODE_LIMIT：探索局面数の上限に達しました。";
  if (reason === "cancelled") return "ABORTED：解析を中断しました。局面を保持したまま再解析できます。";
  return "INVALID_RESPONSE：候補手が0件のため、読み筋を確定できませんでした。";
};
const friendlyProblemError = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  if (/接続できません|network|fetch/i.test(message)) return "サーバーへ接続できません。";
  if (/条件に合う|見つかりません|ありません|NO_MATCHING/i.test(message)) return "この条件に合う問題はありません。";
  if (/解析可能/i.test(message)) return "解析可能な問題が見つかりませんでした。";
  if (/TIMEOUT|タイムアウト/i.test(message)) return "問題の読み込みがタイムアウトしました。もう一度「次の問題」を押してください。";
  return "問題の読み込みに失敗しました。";
};
export type TsumeBoardRendererProps = { position: ReturnType<typeof snapshotFromSFEN>; selected: string | null; legalSquares: Set<string>; flipped: boolean; attacker: "black" | "white"; onSquare: (key: string) => void; onHand: (type: PieceType) => void; onDragSource: (source: string) => void; onDropPiece: (source: string, destination: string) => void; onFlip: () => void; candidatePvs?: string[][]; unrankedCandidates?: boolean };

export function TsumeBoard({ sfen, flipped, attacker, disabled, checkingOnly, onMove, onFlippedChange, onRejectNonCheckingMove, renderBoard }: { sfen: string; flipped: boolean; attacker: "black" | "white"; disabled: boolean; checkingOnly: boolean; onMove: (move: Move, next: Position) => void; onFlippedChange: (flipped: boolean) => void; onRejectNonCheckingMove?: () => void; renderBoard?: (props: TsumeBoardRendererProps) => React.ReactNode }) {
  const position = useMemo(() => Position.newBySFEN(sfen), [sfen]);
  const snapshot = useMemo(() => snapshotFromSFEN(sfen, "実戦詰将棋"), [sfen]);
  const [selected, setSelected] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ unpromoted: Move; promoted: Move } | null>(null);
  const files = flipped ? [1,2,3,4,5,6,7,8,9] : [9,8,7,6,5,4,3,2,1], ranks = flipped ? [9,8,7,6,5,4,3,2,1] : [1,2,3,4,5,6,7,8,9];
  useEffect(() => { setSelected(null); setPendingPromotion(null); }, [sfen]);
  const candidates = useMemo(() => {
    if (!position || !selected) return [] as Move[];
    return listLegalMoves(position, checkingOnly).filter((move) => selected.startsWith("hand:") ? typeof move.from === "string" && move.from === selected.slice(5) : typeof move.from !== "string" && `${move.from.file}${move.from.rank}` === selected);
  }, [position, selected, checkingOnly]);
  const legal = new Set(candidates.map((move) => `${move.to.file}${move.to.rank}`));
  const commitSelectedMove = (move: Move) => {
    if (!position) return;
    const next = position.clone();
    if (next.doMove(move)) {
      if (checkingOnly && !next.checked) { onRejectNonCheckingMove?.(); setSelected(null); setPendingPromotion(null); return; }
      onMove(move, next);
    }
    setSelected(null);
    setPendingPromotion(null);
  };
  const choose = (key: string) => {
    if (!position || disabled) return;
    const piece = snapshot.pieces[key];
    if (!selected) { if (piece?.color === position.color) setSelected(key); return; }
    if (piece?.color === position.color) { setSelected(key); return; }
    const matching = candidates.filter((move) => `${move.to.file}${move.to.rank}` === key);
    if (!matching.length) { if (checkingOnly) onRejectNonCheckingMove?.(); setSelected(null); return; }
    const unpromoted = matching.find((item) => !item.promote);
    const promoted = matching.find((item) => item.promote);
    if (unpromoted && promoted) { setPendingPromotion({ unpromoted, promoted }); return; }
    commitSelectedMove(promoted || unpromoted || matching[0]);
  };
  const hand = (color: Color) => <div className="tsume-hand">{handOrder.map((type) => {
    const count = position?.hand(color).count(type) || 0; if (!count) return null;
    return <button key={type} disabled={disabled || position?.color !== color} className={selected === `hand:${type}` ? "selected" : ""} onClick={() => setSelected(`hand:${type}`)}><b>{standardPieceName(type)}</b>{count > 1 && <span>{count}</span>}</button>;
  })}</div>;
  const top = flipped ? Color.BLACK : Color.WHITE, bottom = flipped ? Color.WHITE : Color.BLACK;
  const flipBoard=()=>{onFlippedChange(!flipped);setSelected(null);};
  const promotionDialog = pendingPromotion && <PromotionChoiceDialog
    pieceType={pendingPromotion.unpromoted.pieceType}
    onCancel={() => setPendingPromotion(null)}
    onUnpromoted={() => commitSelectedMove(pendingPromotion.unpromoted)}
    onPromoted={() => commitSelectedMove(pendingPromotion.promoted)}
  />;
  if (renderBoard) return <>{renderBoard({ position: snapshot, selected, legalSquares: legal, flipped, attacker,
    onSquare: choose, onHand: (type) => { if (!disabled) setSelected(`hand:${type}`); },
    onDragSource: (source) => { if (!disabled) setSelected(source); }, onDropPiece: (_source, destination) => choose(destination), onFlip: flipBoard })}{promotionDialog}</>;
  return <><div className={`tsume-board-shell ${flipped ? "flipped" : ""}`}>
    <div className="tsume-owner">{top === Color.BLACK ? "☗ 先手" : "☖ 後手"}{hand(top)}</div>
    <div className="board-grid">{Array.from({ length: 81 }, (_, i) => { const rank = ranks[Math.floor(i / 9)], file = files[i % 9], key = `${file}${rank}`, piece = snapshot.pieces[key]; return <button key={key} className={`square ${selected === key ? "selected" : ""} ${legal.has(key) ? piece ? "legal capture" : "legal" : ""}`} onClick={() => choose(key)}><span className="tsume-coordinate">{file === files[8] ? "一二三四五六七八九"[rank-1] : ""}</span>{piece && <span className={`piece ${piece.color === bottom ? "" : "gote"} ${["と","成香","成桂","成銀","馬","龍","竜"].includes(piece.label) ? "promoted" : ""}`}>{glyph[piece.label] || piece.label}</span>}</button>; })}</div>
    <div className="tsume-owner">{bottom === Color.BLACK ? "☗ 先手（攻め方）" : "☖ 後手（攻め方）"}{hand(bottom)}</div>
  </div>{promotionDialog}</>;
}

function TsumeAnalysisCard({ info, analysisRef }: { info: TsumeAssistInfo; analysisRef: React.RefObject<HTMLElement | null> }) {
  const complete=info.status!=="unknown";
  const stored=info.reason==="stored-solution";
  const evaluation=info.status==="mate"?`詰み${info.distance?`（${info.distance}手）`:""}`:info.status==="nomate"?"詰みなし":info.status==="practice"?"読み筋":"取得できませんでした";
  const state=complete||info.reason==="awaiting-pv"?null:info.failure?.code==="TIMEOUT"||info.reason==="timeout"?"タイムアウト":"解析失敗";
  return <section ref={analysisRef} className={`tsume-ai-analysis ${info.status}`} data-error-code={info.failure?.code} data-request-id={info.requestId} data-problem-id={info.problemId} data-current-sfen={info.currentSfen} data-played-ply={info.playedPly} aria-live="polite">
    <header><strong className={stored?"tsume-published-title":undefined}>{info.title||"解答"}</strong>{state&&<small>{state}</small>}</header>
    {complete&&<>
      {!stored&&<p className="tsume-analysis-summary">{evaluation}</p>}
      {info.line.length===0&&info.candidates?.[0]&&<p><b>候補手</b><strong>{info.candidates[0].move}</strong></p>}
      {info.candidates&&info.candidates.length>1&&<div><b>候補手一覧</b><ol>{info.candidates.map((candidate,index)=><li key={`${index}-${candidate.move}`}><span>{index+1}</span>{candidate.move} {candidate.status==="mate"?`（詰み${candidate.distance?`・${candidate.distance}手`:""}）`:candidate.status==="nomate"?"（詰みなし）":""}</li>)}</ol></div>}
      {info.line.length>0&&<div><b>読み筋</b><ol>{info.line.map((move,index)=><li key={`${index}-${move}`}><span>{index+1}</span>{move}</li>)}</ol></div>}
    </>}
    {!complete&&<p>{info.reason==="awaiting-pv"?"読み筋を解析中です…":analysisFailureMessage(info.failure,info.reason)}</p>}
  </section>;
}

export function TsumePractice({ renderBoard, onInvestigate, investigationActive = false, onSetupNavigationChange, reviewProblem, onReturnToReport }: { onSetupNavigationChange?:(back:(()=>void)|null, fromLibrary?:boolean)=>void; renderBoard?: (props: TsumeBoardRendererProps) => React.ReactNode; onInvestigate?: (snapshot: TsumeAnalysisSnapshot) => void; investigationActive?: boolean; reviewProblem?: Problem | null; onReturnToReport?: () => void }) {
  const [filterStatus, setFilterStatus] = useState<TsumeProgressStatus>("all");
  const [filterSource, setFilterSource] = useState<TsumeSourceFilter>("all");
  const [preferredMatePlies, setPreferredMatePlies] = useState<number[]>([3]);
  const [matePliesRestored,setMatePliesRestored]=useState(false);
  const {settings:{defenseSeconds,timeoutSec}}=useTsumeSettings();
  const [settingsOpen,setSettingsOpen]=useState(false);
  // 詰将棋一覧（ユーザー判断 2026-11-22）。一覧から選んだ問題はランダム出題と同じ手順で始める
  const [libraryOpen,setLibraryOpen]=useState(false),[libraryOpening,setLibraryOpening]=useState<string|null>(null),[libraryError,setLibraryError]=useState("");
  const [problemFromLibrary,setProblemFromLibrary]=useState(false);
  const [isCompact,setIsCompact]=useState(false),[mobileScreen,setMobileScreen]=useState<MobileScreen>("setup"),[mobileLoadingOrigin,setMobileLoadingOrigin]=useState<"setup"|"puzzle"|null>(null);
  const [problem, setProblem] = useState<Problem | null>(null), [sfen, setSfen] = useState(""), [moves, setMoves] = useState<string[]>([]);
  const [sessionRestored,setSessionRestored]=useState(false);
  const [pendingDefense,setPendingDefense]=useState<PendingDefense|null>(null);
  const [boardFlipped,setBoardFlipped]=useState(false);
  const [reviewPly,setReviewPly]=useState<number|null>(null);
  const [validated, setValidated] = useState(false), [analysisReady,setAnalysisReady]=useState(false);
  const [message, setMessage] = useState("出題条件を選んで、ランダム出題を押してください。"), [busy, setBusy] = useState(false), [problemLoading, setProblemLoading] = useState(false), [hint, setHint] = useState("");
  const [assistBusy,setAssistBusy]=useState<"hint"|"answer"|null>(null);
  const [analysisElapsed,setAnalysisElapsed]=useState(0);
  const [analysisInfo, setAnalysisInfo] = useState<TsumeAssistInfo | null>(null);
  const [answerOutcome, setAnswerOutcome] = useState<"correct" | "wrong" | null>(null), [correctDialogOpen, setCorrectDialogOpen] = useState(false);
  const analysisRef = useRef<HTMLElement>(null);
  const correctDialogRef = useRef<HTMLDivElement>(null);
  const readySolveSnapshotRef=useRef<TsumeSolveSnapshot|null>(null),queuedAssistRef=useRef<"hint"|"answer"|null>(null),activeAssistRequestRef=useRef<string|null>(null);
  const activeDefenseRequestRef=useRef<{snapshot:TsumeSolveSnapshot;requestId:string;epoch:number}|null>(null);
  const positionStateRef=useRef<{problem:Problem;sfen:string;moves:string[]}|null>(null),clientEpochRef=useRef(0);
  const isCompactRef=useRef(false),mobileScreenRef=useRef<MobileScreen>("setup"),problemRef=useRef<Problem|null>(null),problemRequestRef=useRef(false),assistanceUsedRef=useRef(false),wrongAttemptRef=useRef(false);
  const investigationReturnRef=useRef<{elapsedMs:number;timerWasRunning:boolean}|null>(null),investigationWasActiveRef=useRef(false);
  const setupTimerWasRunning = useRef(false);
  const startedAt = useRef(Date.now()), [elapsed, setElapsed] = useState(0), [timerRunning, setTimerRunning] = useState(false);
  const clockPausedAt = useRef<number | null>(null);
  const readElapsed = useCallback(() => Math.max(0, (clockPausedAt.current ?? Date.now()) - startedAt.current), []);
  const startClock = useCallback((previous = 0) => {
    const timestamp = Date.now();
    startedAt.current = timestamp - previous;
    clockPausedAt.current = document.hidden ? timestamp : null;
  }, []);
  const practiceAttemptRef = useRef<{id: string; status: "correct" | "wrong"; outcome: "correct" | "wrong" | "hint" | "answer" | "analysis"; elapsedMs?: number} | null>(null);
  const analysisStartedAt=useRef(0);
  const backgroundSolveRef=useRef<BackgroundAnswer|null>(null);
  const solveResultsRef=useRef(new Map<string,TsumeResult>());
  const preparedDefenses = useRef(new Map<string, PreparedDefense>());
  const practiceBranch = useRef<string[]>([]);
  const { counts, countsLoaded, countsError, engineStatus, engineStatusError, random, solve, progress, refreshCounts, refreshEngineStatus, cancelCurrent } = useTsumeApi();
  const [setupRetrying,setSetupRetrying]=useState(false);
  const setupRetryingRef=useRef(false);
  const setupLoadError=countsError||engineStatusError;
  const retrySetupLoad=async()=>{if(setupRetryingRef.current)return;setupRetryingRef.current=true;setSetupRetrying(true);try{await Promise.allSettled([refreshCounts(),refreshEngineStatus()]);}finally{setupRetryingRef.current=false;setSetupRetrying(false);}};
  const engineWaiting=engineStatus.available&&!engineStatus.ready&&engineStatus.starting;
  const savedAnswer = useMemo(() => problem?.sourceType === "classic" || (problem?.sourceType === "composed" && problem.verifiedStatus === "verified")
    ? getVerifiedTsumeSolution(problem) : null, [problem]);
  const solveReady=analysisReady&&(!engineWaiting||problem?.sourceType==="classic");
  const answerReady=solveReady||reviewPly!==null;
  const commitPosition=useCallback((nextProblem:Problem,nextSfen:string,nextMoves:string[])=>{
    if(problemRef.current?.id!==nextProblem.id||problemRef.current?.sfen!==nextProblem.sfen){
      solveResultsRef.current.clear();backgroundSolveRef.current=null;practiceBranch.current=[];
    }
    positionStateRef.current={problem:nextProblem,sfen:nextSfen,moves:[...nextMoves]};
    problemRef.current=nextProblem;setProblem(nextProblem);setSfen(nextSfen);setMoves([...nextMoves]);
  },[]);
  const invalidateClientAnalysis=useCallback(()=>{
    clientEpochRef.current+=1;activeDefenseRequestRef.current=null;activeAssistRequestRef.current=null;
    readySolveSnapshotRef.current=null;queuedAssistRef.current=null;
    setAnalysisReady(false);setAssistBusy(null);
    return clientEpochRef.current;
  },[]);
  const activePositionMatches=useCallback((snapshot:TsumeSolveSnapshot)=>{
    const active=positionStateRef.current;
    if(!active||active.problem.id!==snapshot.problemId||active.moves.length!==snapshot.playedPly)return false;
    try{return sameTsumeSolveSnapshot(createTsumeSolveSnapshot(active.problem,active.sfen,active.moves),snapshot);}catch{return false;}
  },[]);
  useEffect(()=>{
    try {
      const raw=reviewProblem ? null : accountStorage.getItem(tsumeSessionKey);
      if(reviewProblem || raw){
        const saved=reviewProblem ? { version: 1, problem: reviewProblem } : JSON.parse(raw!);
        if(saved.version!==1||!saved.problem)throw new Error("invalid session");
        const loaded=tsumePracticeProblem(saved.problem as Problem);
        // Reopen the previous problem as a new attempt. Restoring reviewPly or
        // an answer outcome locks the board even when it looks like the start.
        const snapshot=createTsumeSolveSnapshot(loaded,loaded.sfen,[]);
        commitPosition(loaded,snapshot.initialSfen,[]);
        setReviewPly(null);setPendingDefense(null);setAnswerOutcome(null);
        setElapsed(0);startClock();setTimerRunning(true);
        setValidated(true);setBoardFlipped(typeof saved.boardFlipped==="boolean"?saved.boardFlipped:loaded.attacker==="white");
        assistanceUsedRef.current=false;wrongAttemptRef.current=false;
        setMessage("初期局面から開始しました。あなたの手番です。王手を続けてください。");
        setMobileScreen("puzzle");
      }
    }catch{try{accountStorage.removeItem(tsumeSessionKey);}catch{} }
    setSessionRestored(true);
  },[commitPosition,reviewProblem,startClock]);
  useEffect(()=>{
    if(!sessionRestored || reviewProblem)return;
    const save=()=>{
      const active=positionStateRef.current;
      if(!active)return;
      try{accountStorage.setItem(tsumeSessionKey,JSON.stringify({version:1,problem:active.problem,sfen:active.sfen,moves:active.moves,reviewPly,boardFlipped,assistanceUsed:assistanceUsedRef.current,hadWrong:wrongAttemptRef.current,answerOutcome,timerRunning,elapsedMs:timerRunning?readElapsed():elapsed}));}
      catch{setMessage("局面をこの端末に保存できませんでした。空き容量を確認してください。");}
    };
    save();window.addEventListener("pagehide",save);return()=>window.removeEventListener("pagehide",save);
  },[sessionRestored,problem,sfen,moves,reviewPly,boardFlipped,answerOutcome,timerRunning,elapsed,readElapsed,reviewProblem]);
  useEffect(()=>{
    const restoreSettings = () => {
    let restored:number[]=[3];
    try {
      const savedSource=accountStorage.getItem(sourceStorageKey);
      const source=sourceOptions.find(option=>option.value===savedSource);
      if(source)setFilterSource(source.value);
      const savedStatus=accountStorage.getItem(progressStorageKey);
      const status=progressOptions.find(option=>option.value===savedStatus);
      if(status)setFilterStatus(status.value);
    } catch {}
    try {
      const saved=accountStorage.getItem(matePlyStorageKey);
      if(saved!==null){
        const parsed:unknown=JSON.parse(saved);
        if(Array.isArray(parsed))restored=Array.from(new Set(parsed.filter((value):value is number=>typeof value==="number"&&matePlyOptions.includes(value as typeof matePlyOptions[number])))).sort((a,b)=>a-b);
      }
    } catch {}
    setPreferredMatePlies(restored);setMatePliesRestored(true);
    };
    restoreSettings();window.addEventListener("practice-settings-restored",restoreSettings);
    void refreshPracticeSettings().catch(()=>{});
    return()=>window.removeEventListener("practice-settings-restored",restoreSettings);
  },[]);
  useEffect(()=>{
    if(!matePliesRestored)return;
    try {
      accountStorage.setItem(matePlyStorageKey,JSON.stringify(preferredMatePlies));
      accountStorage.setItem(progressStorageKey,filterStatus);
      accountStorage.setItem(sourceStorageKey,filterSource);
    } catch {}
  },[matePliesRestored,preferredMatePlies,filterStatus,filterSource]);
  useEffect(()=>{mobileScreenRef.current=mobileScreen;},[mobileScreen]);
  useEffect(()=>{problemRef.current=problem;},[problem]);
  useEffect(()=>{
    if(investigationWasActiveRef.current&&!investigationActive){
      const saved=investigationReturnRef.current;
      investigationReturnRef.current=null;
      if(saved){setElapsed(saved.elapsedMs);startClock(saved.elapsedMs);if(saved.timerWasRunning)setTimerRunning(true);}
    }
    investigationWasActiveRef.current=investigationActive;
  },[investigationActive,startClock]);
  useEffect(()=>{
    const query=window.matchMedia("(max-width: 900px)");
    const sync=()=>{isCompactRef.current=query.matches;setIsCompact(query.matches);if(query.matches&&mobileScreenRef.current!=="loading")setMobileScreen(positionStateRef.current?"puzzle":"setup");};
    sync();query.addEventListener("change",sync);return()=>query.removeEventListener("change",sync);
  },[]);
  const requestSolve = useCallback(async (snapshot: TsumeSolveSnapshot, maxPly: number, verify = false, force = false, requestedTimeoutMs = timeoutSec * 1000, nodeLimit = 400000, iterative = false, firstProof = false, diagnostics:Record<string,unknown>={}) => {
    const key=tsumeAnalysisKey(snapshot,`${diagnostics.purpose}:${Boolean(diagnostics.training)}:${maxPly}${diagnostics.training?`:${requestedTimeoutMs}`:""}`);
    const cached=solveResultsRef.current.get(key);
    if(!force&&cached)return cached;
    const result=await solve({ sfen:snapshot.currentSfen, attacker:snapshot.attacker, maxPly, timeoutMs:requestedTimeoutMs, nodeLimit, problemId:snapshot.problemId, engineOnly:!verify && diagnostics.purpose !== "defense" && diagnostics.purpose !== "hint",
      useStoredSolution:true,
      verify, iterative:verify || iterative, force, stopAtFirstMate:diagnostics.stopAtFirstMate===undefined ? verify || firstProof : Boolean(diagnostics.stopAtFirstMate),
      targetPly:snapshot.targetPly, playedPly:snapshot.playedPly, initialSfen:snapshot.initialSfen, ...diagnostics });
    if(result&&resultMatchesTsumeSolveSnapshot(result,snapshot)&&problemRef.current?.id===snapshot.problemId
      &&(result.complete===true&&result.status!=="unknown"||diagnostics.training&&result.status==="practice"))solveResultsRef.current.set(key,result);
    return result;
  }, [timeoutSec, solve]);
  const knownHint = useCallback((snapshot: TsumeSolveSnapshot) => {
    const background = backgroundSolveRef.current;
    return solveResultsRef.current.get(tsumeAnalysisKey(snapshot, `hint:false:${snapshot.remainingTargetPly}`))
      ?? (background && tsumeHintFromLine(background.snapshot, background.latest, snapshot));
  }, []);
  const prepareDefense = useCallback((activeProblem: Problem, snapshot: TsumeSolveSnapshot, attack: string) => {
    if (!activePositionMatches(snapshot) || snapshot.remainingTargetPly <= 1) return;
    const position = Position.newBySFEN(snapshot.currentSfen);
    const move = position?.createMoveByUSI(attack);
    if (!position || !move || !position.isValidMove(move) || !position.doMove(move) || !position.checked || isTsumeMate(position)) return;
    const nextMoves = [...snapshot.moves, attack];
    if (forcedTsumeResponse(activeProblem, position.sfen, nextMoves) || composedMainLineResponse(activeProblem, position.sfen, nextMoves)) return;

    const defender = createTsumeSolveSnapshot(activeProblem, position.sfen, nextMoves);
    const key = tsumeAnalysisKey(defender, `defense:false:${defender.remainingTargetPly}`);
    if (solveResultsRef.current.has(key) || preparedDefenses.current.has(key)) return;
    const requestId = createRequestId(), generation = `tsume-background-defense-${requestId}`;
    const controller = new AbortController();
    let pending = true;
    const cancel = () => {
      if (!pending || controller.signal.aborted) return;
      controller.abort();
      void accountFetch("/api/tsume/cancel", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({generation, reason: "position-change"}),
      }).catch(() => {});
    };
    const input = {
      generation, requestId, problemId: defender.problemId, sfen: defender.currentSfen,
      initialSfen: defender.initialSfen, attacker: defender.attacker, targetPly: defender.targetPly,
      playedPly: defender.playedPly, maxPly: defender.remainingTargetPly, purpose: "background-defense",
      timeoutMs: interactiveDefenseBudgetMs, totalBudgetMs: interactiveDefenseBudgetMs, nodeLimit: 400_000,
      autoRetry: false, allowEngineFallback: false,
    };
    const promise = requestTsumeWithTimeout("/api/tsume/solve", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(input), signal: controller.signal,
    }, interactiveDefenseBudgetMs + 1_000).then((raw: unknown) => {
      if (controller.signal.aborted) return null;
      const result = validateTsumeSolveResponse(raw, input) as TsumeResult;
      if (result.status === "unknown" && ["timeout", "node-limit", "incomplete", "depth-limit"].includes(result.reason ?? "")) return result;
      if (result.complete !== true || !["mate", "nomate"].includes(result.status) || !result.pv[0]) return null;
      solveResultsRef.current.set(key, result);
      return result;
    }).catch(() => {
      cancel();
      return null;
    }).finally(() => { pending = false; });
    preparedDefenses.current.set(key, {promise, cancel});
  }, [activePositionMatches]);
  const updateProgress = useCallback(async (status: "correct" | "wrong", extra: Record<string, unknown> = {}, outcome: "correct" | "wrong" | "hint" | "answer" | "analysis" = status) => {
    if (!problem) return;
    practiceAttemptRef.current ??= {
      id: createRequestId(), status, outcome,
      elapsedMs: status === "correct" && typeof extra.elapsedMs === "number" ? extra.elapsedMs : undefined,
    };
    await progress({ problemId: problem.id, status, ...extra, practiceAttempt: practiceAttemptRef.current });
  }, [problem, progress]);
  const markAssistanceUsed=(kind:"hint"|"answer"|"analysis")=>{assistanceUsedRef.current=true;void updateProgress("wrong",kind==="hint"?{hintUsed:true}:{solutionUsed:true},kind).catch(()=>{});};
  const returnToMobileSetup=useCallback(()=>{
    setupTimerWasRunning.current=timerRunning;
    if(timerRunning)setElapsed(readElapsed());
    invalidateClientAnalysis();void cancelCurrent();setPendingDefense(null);setBusy(false);setTimerRunning(false);setCorrectDialogOpen(false);setSettingsOpen(true);setMobileScreen("setup");setMessage("出題条件を確認して、ランダム出題を押してください。");
    if(window.history.state?.__tsumePuzzle){const state={...window.history.state};delete state.__tsumePuzzle;window.history.replaceState(state,"");}
  },[cancelCurrent,invalidateClientAnalysis,timerRunning,readElapsed]);
  const returnFromProblem=useCallback(()=>{
    returnToMobileSetup();
    if(problemFromLibrary){
      setLibraryOpen(true);
      window.scrollTo(0, 0);
    }
  },[problemFromLibrary,returnToMobileSetup]);
  useEffect(()=>{
    const popstate=(event:PopStateEvent)=>{
      if(reviewProblem||investigationActive||event.state?.shogiInvestigationOrigin==="tsume"||!isCompactRef.current||!problemRef.current||settingsOpen)return;
      returnFromProblem();
    };
    window.addEventListener("popstate",popstate);return()=>window.removeEventListener("popstate",popstate);
  },[reviewProblem,investigationActive,settingsOpen,returnFromProblem]);
  const availableFor=useCallback((ply:number,nextStatus:TsumeProgressStatus=filterStatus,source:TsumeSourceFilter=filterSource)=>counts.availability?.[ply===13?"13+":String(ply)]?.[source]?.[nextStatus]
    ?? (source==="all"&&nextStatus==="all"&&ply!==13?(counts.byMatePly?.[String(ply)]?.available||0):0),[counts,filterStatus,filterSource]);
  const classicHasNoOnePly = countsLoaded && filterSource === "classic" && availableFor(1, "all") === 0;
  const selectedMatePlies = useMemo(
    () => classicHasNoOnePly ? preferredMatePlies.filter(ply => ply !== 1) : preferredMatePlies,
    [classicHasNoOnePly, preferredMatePlies],
  );
  const beginProblem=useCallback((opened:Problem,origin:"setup"|"puzzle"|"desktop", skipped?: Problem)=>{
      const data=tsumePracticeProblem(opened);
      createTsumeSolveSnapshot(data,data.sfen,[]);
      if (skipped) void progress({ problemId: skipped.id,
        practiceAttempt: { id: createRequestId(), status: "wrong", outcome: "skipped" },
      }).catch(() => {});
      practiceAttemptRef.current = null;
      wrongAttemptRef.current=false;assistanceUsedRef.current=false;commitPosition(data,data.sfen,[]);setHint("");setAnalysisInfo(null);setAnswerOutcome(null);setCorrectDialogOpen(false);setReviewPly(null);setPendingDefense(null);setBoardFlipped(data.attacker==="white");startClock();setElapsed(0);setTimerRunning(true);setValidated(true);setMessage("あなたの手番です。王手を続けてください。");
      if(isCompactRef.current){setMobileScreen("puzzle");if(origin==="setup"&&!window.history.state?.__tsumePuzzle)window.history.pushState({...window.history.state,__tsumePuzzle:true},"");}
      setSettingsOpen(false);setLibraryOpen(false);setMobileScreen("puzzle");
  },[commitPosition,progress,startClock]);
  const openFromLibrary=useCallback(async(id:string)=>{
    if(problemRequestRef.current)return;
    problemRequestRef.current=true;setLibraryOpening(id);setLibraryError("");
    try{
      invalidateClientAnalysis();void cancelCurrent();
      const data=await requestTsume(`/api/tsume/problems/${encodeURIComponent(id)}`,{}) as Problem;
      beginProblem(data,"setup");setProblemFromLibrary(true);window.scrollTo({top:0});
    }catch(error){setLibraryError(friendlyProblemError(error));}
    finally{problemRequestRef.current=false;setLibraryOpening(null);}
  },[beginProblem,cancelCurrent,invalidateClientAnalysis]);
  const nextProblem = useCallback(async (origin: "setup" | "puzzle" | "desktop" = "desktop") => {
    if(problemRequestRef.current)return false;
    const previous=positionStateRef.current;
    const requestedPlies=selectedMatePlies.filter((ply)=>availableFor(ply)>0);
    if(!requestedPlies.length){setSettingsOpen(true);return false;}
    problemRequestRef.current=true;
    if(origin==="setup")flushSync(()=>setProblemLoading(true));
    else setProblemLoading(true);
    try {
      if(origin==="setup")await new Promise<void>((resolve)=>{
        const fallback=window.setTimeout(resolve,100);
        window.requestAnimationFrame(()=>window.setTimeout(()=>{window.clearTimeout(fallback);resolve();},0));
      });
      const transitionEpoch=invalidateClientAnalysis();setBusy(true);setMessage("問題を選んでいます…");
      if(isCompactRef.current){setMobileLoadingOrigin(origin==="puzzle"?"puzzle":"setup");setMobileScreen("loading");}
      const requestedPly=requestedPlies[Math.floor(Math.random()*requestedPlies.length)];
      const data = await random(filterSource,requestedPly,filterStatus);
      if(clientEpochRef.current!==transitionEpoch)return false;
      // APIで受け取った問題単位の値を先に検証する。解析用スナップショットは
      // state反映後のeffectで確定し、この非同期処理中のstateからは作らない。
      beginProblem(data,origin,origin !== "setup" && !practiceAttemptRef.current ? previous?.problem : undefined);
      return true;
    } catch (error) {
      const text=friendlyProblemError(error);setMessage(text);
      if(previous){commitPosition(previous.problem,previous.sfen,previous.moves);setMobileScreen("puzzle");}
      else{setTimerRunning(false);setMobileScreen("error");}
      return false;
    } finally {problemRequestRef.current=false;setBusy(false);setProblemLoading(false);setMobileLoadingOrigin(null);}
  }, [selectedMatePlies, filterStatus, filterSource, random, availableFor,beginProblem,commitPosition,invalidateClientAnalysis]);
  const markWrong = async (text: string) => { wrongAttemptRef.current=true; setAnswerOutcome("wrong"); setTimerRunning(false); setMessage(text); await updateProgress("wrong", { attempt: true, elapsedMs: readElapsed() }).catch(()=>{}); };
  const markSolved=async()=>{const active=positionStateRef.current;if(!active)return;const result=tsumeCompletion(assistanceUsedRef.current,wrongAttemptRef.current,active.moves.length,active.problem.matePly);setAnswerOutcome(result.correct?"correct":"wrong");setCorrectDialogOpen(true);setTimerRunning(false);setMessage(result.message);await updateProgress(result.correct?"correct":"wrong",{attempt:!wrongAttemptRef.current,elapsedMs:readElapsed()}).catch(()=>{});};
  const resolveDefense = async (positionSfen:string, nextMoves:string[], force=false, requestId=createRequestId(), recovered=false, retriedAbort=false, training=false):Promise<void> => {
    const active=positionStateRef.current;
    if(!active)return;
    const retryAfterRebuild=async()=>{
      const current=positionStateRef.current;
      if(!current||current.problem.id!==active.problem.id)return false;
      try{
        const rebuiltSfen=rebuildTsumeSfen(current.problem,current.moves);
        commitPosition(current.problem,rebuiltSfen,current.moves);
        await resolveDefense(rebuiltSfen,[...current.moves],force,createRequestId(),true,retriedAbort,training);
        return true;
      }catch{return false;}
    };
    let snapshot:TsumeSolveSnapshot;
    try{snapshot=createTsumeSolveSnapshot(active.problem,positionSfen,nextMoves);}catch{
      if(!recovered&&await retryAfterRebuild())return;
      setMessage(syncFailureMessage);return;
    }
    const branch = practiceBranch.current;
    training = training || snapshot.playedPly >= snapshot.targetPly
      || (branch.length > 0 && branch.every((move, index) => snapshot.moves[index] === move));
    const missedTarget = snapshot.playedPly === snapshot.targetPly;
    const missedTargetMessage = missedTarget ? `${snapshot.targetPly}手で詰みませんでした。` : "";
    const epoch=invalidateClientAnalysis();
    const forcedResponse=forcedTsumeResponse(active.problem,snapshot.currentSfen,snapshot.moves)
      ||composedMainLineResponse(active.problem,snapshot.currentSfen,snapshot.moves);
    if(forcedResponse){
      void cancelCurrent();
      const position=Position.newBySFEN(forcedResponse.sfen)!;
      const canContinue=listLegalMoves(position,true).length>0;
      if(training)wrongAttemptRef.current=true;
      setBusy(false);setPendingDefense(null);setAnalysisInfo(null);setAnswerOutcome(canContinue?null:"wrong");
      if(!canContinue)setTimerRunning(false);
      commitPosition(active.problem,forcedResponse.sfen,forcedResponse.moves);
      const responseLabel=displayPv(snapshot.currentSfen,[forcedResponse.move])[0]||forcedResponse.move;
      setMessage(`${missedTargetMessage}玉方が${responseLabel}と応じました。${canContinue?"あなたの手番です。":"王手が続かなくなりました。一手戻して別の手順を試せます。"}`);
      return;
    }
    activeDefenseRequestRef.current={snapshot,requestId,epoch};
    const isCurrent=()=>activeDefenseRequestRef.current?.requestId===requestId&&activeDefenseRequestRef.current.epoch===epoch
      &&clientEpochRef.current===epoch&&activePositionMatches(snapshot);
    const retryUnexpectedAbort=async()=>{
      if(retriedAbort||!isCurrent())return false;
      await resolveDefense(snapshot.currentSfen,[...snapshot.moves],force,createRequestId(),recovered,true,training);
      return true;
    };
    setBusy(true);setPendingDefense({snapshot,requestId});setAnalysisInfo(null);setMessage(training ? `${missedTargetMessage}AIが応手を考えています…` : "合駒も含め、玉方の最長の応手を確認しています…");
    try {
      const key = tsumeAnalysisKey(snapshot, `defense:false:${snapshot.remainingTargetPly}`);
      let result = !force && !training ? solveResultsRef.current.get(key) : undefined;
      const preparation = !force && !training ? preparedDefenses.current.get(key) : undefined;
      if (!result && preparation) result = (await preparation.promise) ?? undefined;
      if (!isCurrent()) return;
      if (!result) {
        void cancelCurrent();
        const retryTimeoutMs=Math.min(60_000,Math.max(interactiveDefenseBudgetMs,timeoutSec*1_000));
        const timeoutMs=training ? defenseSeconds*1000 : force ? retryTimeoutMs : interactiveDefenseBudgetMs;
        result = (await requestSolve(snapshot, snapshot.remainingTargetPly, false, force, timeoutMs, force?2_000_000:400000, false, false, {
          purpose:"defense", requestId, training, autoRetry:false, allowEngineFallback:training,
          confirmAttack:false,
          totalBudgetMs:training?timeoutMs+10_000:timeoutMs,
          fallbackReserveMs:defenseFallbackReserveMs,
        })) ?? undefined;
      }
      if (!result||!isCurrent()||!resultMatchesTsumeSolveSnapshot(result,snapshot)) return;
      if((result.failure?.code==="ABORTED"||result.reason==="cancelled")&&await retryUnexpectedAbort())return;
      if (result.status === "practice" && training) {
        const defense=result.pv[0], position=Position.newBySFEN(snapshot.currentSfen), move=position?.createMoveByUSI(defense);
        if (!position || !move || !position.isValidMove(move) || !position.doMove(move)) throw new Error("AI応手を局面に適用できませんでした。");
        wrongAttemptRef.current=true;
        const canContinue=listLegalMoves(position,true).length>0;
        setPendingDefense(null); setAnswerOutcome(canContinue?null:"wrong"); if(!canContinue)setTimerRunning(false);
        commitPosition(active.problem,position.sfen,[...snapshot.moves,defense]);
        setMessage(`${missedTargetMessage}玉方が${displayPv(snapshot.currentSfen,[defense])[0]||defense}と応じました。${canContinue?"練習を続けてください。":"王手が続かなくなりました。一手戻して別の手順を試せます。"}`);
        return;
      }
      if (!training && !force && (result.status === "unknown" || result.complete === false)) {
        await resolveDefense(snapshot.currentSfen,[...snapshot.moves],true,createRequestId(),recovered,retriedAbort); return;
      }
      if(result.status==="unknown"||result.complete===false)setAnalysisInfo({title:"AI応手",status:"unknown",line:[],nodes:result.nodes,depth:result.depth,reason:result.reason,failure:result.failure,diagnostics:result.diagnostics,engineName:result.engineName,requestId:result.requestId||requestId,problemId:snapshot.problemId,currentSfen:snapshot.currentSfen,playedPly:snapshot.playedPly});
      if (result.status === "unknown" || result.complete === false) {
        const provisional=result.provisionalMove?`暫定候補は${displayPv(snapshot.currentSfen,[result.provisionalMove])[0]||result.provisionalMove}です。確定していないため盤面には反映しません。`:"";
        const failureMessage=result.failure?.userMessage || (result.reason==="timeout"?"応手の解析が時間内に終わりませんでした。":result.reason==="node-limit"?"探索量の上限に達しました。":"玉方の応手を取得できませんでした。");
        setMessage(`${failureMessage} ${provisional}${failureMessage.includes("再解析")?"":"現在の局面から再解析できます。"}`);
        return;
      }
      if (result.status === "nomate") {
        const escape = result.pv[0], escaped = escape ? Position.newBySFEN(snapshot.currentSfen) : null, escapeMove = escaped?.createMoveByUSI(escape || "");
        const escapeLabel = escape ? displayPv(snapshot.currentSfen, [escape])[0] || escape : "応手";
        setPendingDefense(null);
        if (!escaped || !escapeMove || !listLegalMoves(escaped).some((move)=>move.usi===escape) || !escaped.doMove(escapeMove)) {setMessage("判定結果の応手を現在局面へ適用できませんでした。局面を保持したまま再解析できます。");return;}
        const escapedMoves=[...snapshot.moves,escape];
        const escapedSnapshot=createTsumeSolveSnapshot(active.problem,escaped.sfen,escapedMoves);
        if(result.complete===true)solveResultsRef.current.set(tsumeAnalysisKey(escapedSnapshot,`hint:false:${escapedSnapshot.remainingTargetPly}`),{
          ...result,pv:[],currentSfen:escaped.sfen,playedPly:escapedMoves.length,
        });
        practiceBranch.current = escapedMoves;
        commitPosition(active.problem,escaped.sfen,escapedMoves);
        wrongAttemptRef.current=true;
          const canContinue= listLegalMoves(escaped,true).length>0;
        if(!canContinue){setAnswerOutcome("wrong");setTimerRunning(false);}
        setMessage(canContinue?`玉方が${escapeLabel}と応じました。あなたの手番です。王手を続けてください。`:`玉方が${escapeLabel}と応じました。王手が続かなくなりました。「一手戻す」または「最初から」で再挑戦できます。`);
        void updateProgress("wrong",{attempt:true,elapsedMs:readElapsed()}).catch(()=>{});
        return;
      }
      const defense = result.pv[0], defended = defense ? Position.newBySFEN(snapshot.currentSfen) : null, defenseMove = defended?.createMoveByUSI(defense || "");
      if (!defended || !defenseMove || !defended.isValidMove(defenseMove) || !defended.doMove(defenseMove)) {
        const terminal=Position.newBySFEN(snapshot.currentSfen);
        if(result.status==="mate"&&!defense&&terminal&&isTsumeMate(terminal)){
          setPendingDefense(null);setReviewPly(snapshot.playedPly);await markSolved();
        }else setMessage("判定結果の応手を現在局面へ適用できませんでした。局面を保持したまま再解析できます。");
        return;
      }
      const defenseLabel = displayPv(snapshot.currentSfen, [defense])[0] || defense;
      const defendedMoves = [...snapshot.moves, defense];
      const nextSnapshot = createTsumeSolveSnapshot(active.problem, defended.sfen, defendedMoves);
      const nextHint = tsumeHintFromLine(snapshot, result, nextSnapshot);
      const hintKey = tsumeAnalysisKey(nextSnapshot, `hint:false:${nextSnapshot.remainingTargetPly}`);
      if (nextHint && !solveResultsRef.current.has(hintKey)) solveResultsRef.current.set(hintKey, nextHint);
      setPendingDefense(null);setAnswerOutcome(null);commitPosition(active.problem,defended.sfen,defendedMoves);
      setMessage(`玉方が${defenseLabel}と応じました。あなたの手番です。`);
    } catch (error) {
      if(!isCurrent())return;
      if((error as {code?:unknown})?.code==="TURN_MISMATCH"){
        if(!recovered&&await retryAfterRebuild())return;
        setMessage(syncFailureMessage);return;
      }
      const detail=error as Partial<TsumeFailure>;
      const failure:TsumeFailure=typeof detail?.code==="string"
        ? {...detail,code:String(detail.code),userMessage:typeof detail.userMessage==="string"&&detail.userMessage?detail.userMessage:error instanceof Error?error.message:"解析サーバーとの通信に失敗しました。",retryable:detail.retryable!==false,problemId:detail.problemId||snapshot.problemId,requestId:detail.requestId||requestId}
        : {code:"NETWORK_ERROR",userMessage:error instanceof Error?error.message:"解析サーバーとの通信に失敗しました。",retryable:true,problemId:snapshot.problemId,requestId};
      if(failure.code==="ABORTED"&&await retryUnexpectedAbort())return;
      if(!training && !force && ["TIMEOUT","INVALID_RESPONSE","NODE_LIMIT"].includes(failure.code)) { await resolveDefense(snapshot.currentSfen,[...snapshot.moves],true,createRequestId(),recovered,retriedAbort); return; }
      setAnalysisInfo({title:"AI応手",status:"unknown",line:[],reason:"response-error",failure,requestId,problemId:snapshot.problemId,currentSfen:snapshot.currentSfen,playedPly:snapshot.playedPly});
      setMessage(`${failure.userMessage}${failure.userMessage.includes("再解析")?"":" 局面を保持したまま再解析できます。"}`);
    }
    finally {if(activeDefenseRequestRef.current?.requestId===requestId){activeDefenseRequestRef.current=null;setBusy(false);}}
  };
  const onMove = async (move: Move) => {
    const active=positionStateRef.current;
    if(!active||busy)return;
    // The board callback may run before React has committed the preceding state.
    // Recreate the move on the synchronously committed position snapshot instead
    // of combining a fresh SFEN with a stale `moves` closure.
    const position=Position.newBySFEN(active.sfen),authoritativeMove=position?.createMoveByUSI(move.usi);
    if(!position||!authoritativeMove||!position.isValidMove(authoritativeMove)||!position.doMove(authoritativeMove)){
      setMessage("INVALID_SFEN：表示局面を確定できませんでした。最初から読み直してください。");
      return;
    }
    if(answerOutcome){
      setMessage(answerOutcome==="wrong"
        ? "この手順は終了しています。「一手戻す」または「最初から」で再挑戦できます。"
        : "詰みました。",
      );
      return;
    }
    invalidateClientAnalysis();setPendingDefense(null);setHint("");
    const nextMoves=[...active.moves,authoritativeMove.usi];
    commitPosition(active.problem,position.sfen,nextMoves);
    if (!position.checked) {
      await markWrong("王手になる手を指してください。「一手戻す」または「最初から」で再挑戦できます。");
      return;
    }
    // 無駄合しか応手がない局面も詰み（玉方は無駄合をしない）
    if (isTsumeMate(position)) { setReviewPly(nextMoves.length);await markSolved();return; }
    await resolveDefense(position.sfen,nextMoves);
  };
  const retryDefense=()=>{
    if(busy)return;
    const pending=pendingDefense,active=positionStateRef.current;
    if(!pending||!active)return;
    if(pending.snapshot.problemId!==active.problem.id||!activePositionMatches(pending.snapshot)){
      setPendingDefense(null);setMessage("再解析対象の局面が変わりました。「一手戻す」または「最初から」で再挑戦してください。");
      return;
    }
    void resolveDefense(pending.snapshot.currentSfen,[...pending.snapshot.moves],true,createRequestId());
  };
  const restart = () => {
    const active=positionStateRef.current;if(!active)return;
    invalidateClientAnalysis();void cancelCurrent();setBusy(false);setPendingDefense(null);setAnswerOutcome(null);setCorrectDialogOpen(false);commitPosition(active.problem,active.problem.sfen,[]);setReviewPly(null);setHint("");setAnalysisInfo(null);
    setMessage(assistanceUsedRef.current?"最初からやり直しました。ヒントまたはAI解析を使ったため、この問題は正解として記録されません。":"最初からやり直しました。あなたの手番です。");
    if (practiceAttemptRef.current && !assistanceUsedRef.current && !wrongAttemptRef.current) {
      practiceAttemptRef.current = null;
      startClock();
      setElapsed(0);
    } else if (!timerRunning) {
      startClock(elapsed);
    }
    setTimerRunning(true);
  };
  const undo = () => {
    const active=positionStateRef.current;if(!active)return;
    const played=reviewPly===null?active.moves:active.moves.slice(0,reviewPly);if(!played.length)return;
    invalidateClientAnalysis();void cancelCurrent();setBusy(false);setPendingDefense(null);
    const attackerTurn=(reviewPly===null?active.sfen:sfen).split(/\s+/)[1]===(active.problem.attacker==="white"?"w":"b");
    const keep=played.slice(0,Math.max(0,played.length-(attackerTurn?2:1)));
    const position=Position.newBySFEN(active.problem.sfen);if(!position)return;
    for(const usi of keep){const replayMove=position.createMoveByUSI(usi);if(!replayMove||!position.isValidMove(replayMove)||!position.doMove(replayMove))return;}
    commitPosition(active.problem,position.sfen,keep);setReviewPly(null);setHint("");setAnalysisInfo(null);setAnswerOutcome(null);setCorrectDialogOpen(false);setMessage("直前に指す前の局面に戻しました。あなたの手番です。");setTimerRunning(true);startClock(timerRunning ? readElapsed() : elapsed);
  };
  const isCurrentSolveSnapshot=useCallback((snapshot:TsumeSolveSnapshot)=>sameTsumeSolveSnapshot(readySolveSnapshotRef.current,snapshot)&&activePositionMatches(snapshot),[activePositionMatches]);
  const executeHint = async (snapshot:TsumeSolveSnapshot) => {
    if(activeAssistRequestRef.current||!isCurrentSolveSnapshot(snapshot))return;
    const requestId=createRequestId();activeAssistRequestRef.current=requestId;markAssistanceUsed("hint");setBusy(true);setAssistBusy("hint");setHint("");setMessage("現在の局面のヒントを確認しています…");
    try {
      let result=knownHint(snapshot);
      if(!result){
        await cancelCurrent();
        result=await requestSolve(snapshot,snapshot.remainingTargetPly,false,false,interactiveInternalTimeoutMs,400_000,true,false,{
          purpose:"hint",requestId,autoRetry:true,allowEngineFallback:true,stopAtFirstMate:false,totalBudgetMs:interactiveTotalBudgetMs,fallbackReserveMs:interactiveFallbackReserveMs,
        });
      }
      if(!isCurrentSolveSnapshot(snapshot)||activeAssistRequestRef.current!==requestId||result&&!resultMatchesTsumeSolveSnapshot(result,snapshot))return;
      if(result?.status==="mate"&&result.pv[0]){
        solveResultsRef.current.set(tsumeAnalysisKey(snapshot, `hint:false:${snapshot.remainingTargetPly}`), result);
        const active = positionStateRef.current;
        if (active) prepareDefense(active.problem, snapshot, result.pv[0]);
        setHint(displayPv(snapshot.currentSfen,result.pv.slice(0,1))[0]||result.pv[0]);
        setMessage(tsumeHintNotice(snapshot,result));
      } else if(result?.status==="nomate"&&result.complete===true){setHint("");setMessage(tsumeHintNotice(snapshot,result));}
      else {setHint("");setMessage(analysisFailureMessage(result?.failure,result?.reason));}
    } catch (error) {
      if(activeAssistRequestRef.current!==requestId||!isCurrentSolveSnapshot(snapshot))return;
      const failure={code:typeof (error as {code?:unknown})?.code==="string"?String((error as {code:string}).code):"INVALID_RESPONSE",userMessage:error instanceof Error?error.message:"解析サーバーから正しい応答を受信できませんでした。",retryable:true};
      setMessage(analysisFailureMessage(failure));
    } finally {if(activeAssistRequestRef.current===requestId){activeAssistRequestRef.current=null;setAssistBusy(null);setBusy(false);}}
  };
  const showHint = () => {
    if(!problem||activeAssistRequestRef.current||reviewPly!==null||answerOutcome!==null||!attackerTurn)return;
    const active=positionStateRef.current;
    const snapshot=readySolveSnapshotRef.current;
    const next = active ? savedAttack(savedAnswer, active.moves) : undefined;
    if (active && next) {
      if (snapshot) prepareDefense(active.problem, snapshot, next);
      markAssistanceUsed("hint");setHint(displayPv(active.sfen,[next])[0]||next);setMessage("");return;
    }
    if(!snapshot||(!solveReady&&!knownHint(snapshot))){queuedAssistRef.current="hint";setBusy(true);setAssistBusy("hint");setMessage(engineWaiting?"解析エンジンの準備を待っています。準備ができたら、ヒントの解析を自動で始めます…":"局面を準備しています。完了後にヒント解析を自動で開始します…");return;}
    void executeHint(snapshot);
  };
  const executeAnalysis = async (snapshot:TsumeSolveSnapshot,reviewFromInitial=false,background?:BackgroundAnswer) => {
    if(activeAssistRequestRef.current||(reviewFromInitial?problemRef.current?.id!==snapshot.problemId:!isCurrentSolveSnapshot(snapshot)))return;
    const requestId=createRequestId();
    const epoch=clientEpochRef.current,isCurrent=()=>activeAssistRequestRef.current===requestId&&clientEpochRef.current===epoch&&(reviewFromInitial?problemRef.current?.id===snapshot.problemId:isCurrentSolveSnapshot(snapshot));
    const reviewLine=(pv:string[])=>{if(!reviewFromInitial||!problem||!pv.length)return;positionStateRef.current={problem,sfen:rebuildTsumeSfen(problem,pv),moves:[...pv]};setSfen(snapshot.initialSfen);setMoves([...pv]);setReviewPly(0);};
    activeAssistRequestRef.current=requestId;analysisStartedAt.current=Date.now();setAnalysisElapsed(0);if(!reviewFromInitial)markAssistanceUsed("answer");setBusy(true);setAssistBusy("answer");setAnalysisInfo(null);setMessage(reviewFromInitial?"初期局面から詰み手順を解析しています…":"現在の局面を解析しています…");
    try {
      const publish=(update:TsumeResult)=>{
        if(!isCurrent()||!resultMatchesTsumeSolveSnapshot(update,snapshot))return;
        if(reviewFromInitial&&update.pv.length){
          const retained=backgroundSolveRef.current;
          if(retained&&sameTsumeSolveSnapshot(retained.snapshot,snapshot))retained.latest=update;
          else backgroundSolveRef.current={snapshot,latest:update,promise:Promise.resolve(update),settled:true};
        }
        const line=displayPv(snapshot.currentSfen,update.pv);
        setAnalysisInfo({status:update.status==="mate"?"mate":line.length?"practice":"unknown",line,distance:update.distance,
          reason:update.reason,requestId,problemId:snapshot.problemId,currentSfen:snapshot.currentSfen,playedPly:snapshot.playedPly});
        if(line.length)setMessage("読み筋を表示しています。解析結果に応じて更新します。");
      };
      if(background){backgroundSolveRef.current=background;background.onUpdate=publish;if(background.latest)publish(background.latest);}
      let result = background ? hasReusableTsumeAnswer(background.latest) ? background.latest : await background.promise : null;
      if (!result || result.failure?.code === "ABORTED" || result.reason === "cancelled") {
        if (!isCurrent()) return;
        await cancelCurrent();
        if (!isCurrent()) return;
        result = await solve({sfen:snapshot.currentSfen,initialSfen:snapshot.initialSfen,attacker:snapshot.attacker,
          maxPly:snapshot.targetPly,targetPly:snapshot.targetPly,playedPly:snapshot.playedPly,problemId:snapshot.problemId,
          purpose:"answer",requestId,stream:true,timeoutMs:Math.min(60_000,Math.max(3_000,timeoutSec*1000))},publish);
      }
      if(!result||!isCurrent()||!resultMatchesTsumeSolveSnapshot(result,snapshot))return;
      if(result.failure?.code==="ABORTED"||result.reason==="cancelled"){setAnalysisInfo(null);setMessage("解析を中断しました。もう一度「解答」を押すと再開できます。");return;}
      if(result.status==="forced")throw new Error("解答解析に玉方の強制応手が返されました。");
      if(reviewFromInitial&&result.pv.length)publish(result);
      const line=result.pv?.length?displayPv(snapshot.currentSfen,result.pv):[];
      const exact=isCompleteTsumeResult(result)&&result.status==="mate";
      const confirmed=exact;
      const nodes=[result.nodes,...(result.attempts||[]).map((attempt)=>attempt.nodes)].filter((value):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>0);
      const depths=[result.depth,...(result.attempts||[]).map((attempt)=>attempt.depth)].filter((value):value is number=>typeof value==="number"&&Number.isFinite(value)&&value>0);
      setAnalysisInfo({status:result.status==="unknown"&&line.length?"practice":result.status,verified:isCompleteTsumeResult(result),line,distance:result.distance,nodes:nodes.length?Math.max(...nodes):undefined,depth:depths.length?Math.max(...depths):undefined,reason:result.reason,failure:result.failure,diagnostics:result.diagnostics,engineName:result.engineName,
        requestId:result.requestId||requestId,problemId:snapshot.problemId,currentSfen:snapshot.currentSfen,playedPly:snapshot.playedPly});
      if(confirmed){reviewLine(result.pv);setProblem((current)=>{if(current?.id!==snapshot.problemId)return current;const updated={...current,matePly:result.distance||current.matePly,solution:[...result.pv],verifiedStatus:exact?"verified" as const:current.verifiedStatus,engineName:result.engineName||current.engineName,engineVersion:result.engineVersion||current.engineVersion};if(positionStateRef.current?.problem.id===updated.id)positionStateRef.current={...positionStateRef.current,problem:updated};return updated;});setMessage("候補手と読み筋を表示しました。");}
      else if(result.status==="unknown"){if(line.length)reviewLine(result.pv);setMessage(line.length?"読み筋を表示しました。":analysisFailureMessage(result.failure,result.reason));}
      else if(result.status==="mate"){reviewLine(result.pv);setMessage("候補手と読み筋を表示しました。");}
      else setMessage(`現在の局面では${snapshot.remainingTargetPly}手以内の強制詰みを確認できませんでした。`);
    } catch (error) {
      if(!isCurrent())return;
      const failure={code:typeof (error as {code?:unknown})?.code==="string"?String((error as {code:string}).code):"INVALID_RESPONSE",userMessage:error instanceof Error?error.message:"解析サーバーから正しい応答を受信できませんでした。",retryable:true,requestId,problemId:snapshot.problemId};
      if(failure.code==="ABORTED"){setAnalysisInfo(null);setMessage("解析を中断しました。もう一度「解答」を押すと再開できます。");return;}
      setAnalysisInfo({status:"unknown",line:[],reason:"analysis-error",failure,requestId,problemId:snapshot.problemId,currentSfen:snapshot.currentSfen,playedPly:snapshot.playedPly});setMessage(analysisFailureMessage(failure));
    } finally {if(activeAssistRequestRef.current===requestId){activeAssistRequestRef.current=null;setAssistBusy(null);setBusy(false);}}
  };
  const showAnalysis = () => {
    if(pendingDefense){retryDefense();return;}
    if(!problem||activeAssistRequestRef.current)return;
    if(reviewPly===null)markAssistanceUsed("answer");
    invalidateClientAnalysis();const snapshot=createTsumeSolveSnapshot(problem,problem.sfen,[]);commitPosition(problem,problem.sfen,[]);setPendingDefense(null);setReviewPly(0);setHint("");setAnalysisInfo(null);
    const solution=savedAnswer;
    if(solution){
      positionStateRef.current={problem,sfen:rebuildTsumeSfen(problem,solution),moves:solution};
      setMoves(solution);setTimerRunning(false);
      setAnalysisInfo({title:"掲載手順・保存済み手順（再生用）",status:"mate",line:displayPv(problem.sfen,solution),distance:solution.length,
        reason:"stored-solution",problemId:problem.id,currentSfen:problem.sfen,playedPly:0});
      setMessage("");return;
    }
    const background=backgroundSolveRef.current;
    void executeAnalysis(snapshot,true,background&&sameTsumeSolveSnapshot(background.snapshot,snapshot)&&(hasReusableTsumeAnswer(background.latest)||!background.settled)?background:undefined);
  };
  const investigate = async () => {
    const active=positionStateRef.current;
    if (!active || !onInvestigate || busy) return;
    const {problem:activeProblem,sfen:activeSfen,moves:activeMoves}=active;
    invalidateClientAnalysis();
    const replay=Position.newBySFEN(activeProblem.sfen);
    if(!replay){setMessage("この詰将棋の局面を検討画面へ引き継げませんでした。");return;}
    try {
      const positions:TsumeAnalysisSnapshot["positions"]=[{sfen:replay.sfen,moveDisplay:`詰将棋 #${activeProblem.id.slice(-6)} 開始局面`}];
      let previousMove:Move|undefined;
      for(const usi of activeMoves){
        const move=replay.createMoveByUSI(usi);
        if(!move||!replay.isValidMove(move))throw new Error("invalid move history");
        const moveDisplay=displayMove(replay,move,previousMove);
        if(!replay.doMove(move))throw new Error("failed to replay move");
        positions.push({sfen:replay.sfen,moveUsi:usi,moveDisplay,last:`${move.to.file}${move.to.rank}`});
        previousMove=move;
      }
      const positionKey=(value:string)=>value.trim().split(/\s+/).slice(0,3).join(" ");
      if(positionKey(replay.sfen)!==positionKey(activeSfen))throw new Error("position mismatch");
      const pausedElapsed=timerRunning?readElapsed():elapsed;
      const timerWasRunning=timerRunning;
      investigationReturnRef.current={elapsedMs:pausedElapsed,timerWasRunning};
      setElapsed(pausedElapsed);setTimerRunning(false);
      markAssistanceUsed("analysis");
      await cancelCurrent();
      onInvestigate({problemId:activeProblem.id,sourceName:activeProblem.sourceName,sourceType:activeProblem.sourceType,sourcePly:activeProblem.sourcePly,blackName:activeProblem.blackName,whiteName:activeProblem.whiteName,matePly:activeProblem.matePly,attacker:activeProblem.attacker,initialSfen:activeProblem.sfen,currentSfen:activeSfen,moves:[...activeMoves],positions,currentIndex:positions.length-1,sideToMove:activeSfen.split(/\s+/)[1]==="w"?"white":"black",boardFlipped,returnState:{elapsedMs:pausedElapsed,timerWasRunning,validated,reviewPly,assistanceUsed:true}});
    } catch {
      const saved=investigationReturnRef.current;investigationReturnRef.current=null;
      if(saved){setElapsed(saved.elapsedMs);startClock(saved.elapsedMs);if(saved.timerWasRunning)setTimerRunning(true);}
      setMessage("現在までの手順を確認できなかったため、検討画面を開けませんでした。");
    }
  };
  useEffect(()=>{
    readySolveSnapshotRef.current=null;setAnalysisReady(false);
    if(investigationActive||!problem||!validated||!sfen||reviewPly!==null)return;
    try{
      const snapshot=createTsumeSolveSnapshot(problem,sfen,moves);
      positionStateRef.current={problem,sfen:snapshot.currentSfen,moves:[...snapshot.moves]};
      readySolveSnapshotRef.current=snapshot;setAnalysisReady(true);
    }catch(error){
      const code=typeof (error as {code?:unknown})?.code==="string"?String((error as {code:string}).code):"INVALID_SFEN";
      setValidated(false);setBusy(false);setAssistBusy(null);queuedAssistRef.current=null;
      setMessage(`${code}：局面の読み込みが完了しませんでした。問題を最初から読み直してください。`);
    }
  },[investigationActive,problem?.id,problem?.sfen,problem?.attacker,problem?.matePly,sfen,moves,validated,reviewPly]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    const queued=queuedAssistRef.current,snapshot=readySolveSnapshotRef.current;
    if(!queued||!solveReady||!snapshot)return;
    // Dispatch only after the selected position is committed.
    const timer=window.setTimeout(()=>{
      if(queuedAssistRef.current!==queued||!solveReady||!isCurrentSolveSnapshot(snapshot))return;
      queuedAssistRef.current=null;activeAssistRequestRef.current=null;
      if(queued==="answer")void executeAnalysis(snapshot);else void executeHint(snapshot);
    },0);
    return()=>window.clearTimeout(timer);
  },[solveReady]); // eslint-disable-line react-hooks/exhaustive-deps
  // 応手の取得に失敗・中断しても局面は変わらない。そのとき解析の準備完了が戻らないと、
  // ヒントや解答が「準備待ち」のまま止まるため、何も実行中でなければ現在の局面で準備を戻す。
  useEffect(()=>{
    if(analysisReady||busy||investigationActive||!problem||!validated||!sfen||reviewPly!==null)return;
    if(activeDefenseRequestRef.current||activeAssistRequestRef.current)return;
    const active=positionStateRef.current;if(!active)return;
    try{readySolveSnapshotRef.current=createTsumeSolveSnapshot(active.problem,active.sfen,active.moves);setAnalysisReady(true);}catch{/* 局面が不正なときは上の準備処理が案内する */}
  },[analysisReady,busy,investigationActive,problem,validated,sfen,reviewPly]);
  useEffect(() => {
    const preparations = preparedDefenses.current;
    return () => {
      for (const preparation of preparations.values()) preparation.cancel();
      preparations.clear();
    };
  }, [problem?.id, problem?.sfen, problem?.matePly, investigationActive]);

  useEffect(() => {
    const active = positionStateRef.current;
    const snapshot = readySolveSnapshotRef.current;
    if (investigationActive || !active || !snapshot || reviewPly !== null || answerOutcome !== null || snapshot.sideToMove !== snapshot.attacker) return;
    const candidate = knownHint(snapshot);
    const attack = savedAttack(savedAnswer, snapshot.moves) ?? (candidate?.status === "mate" ? candidate.pv[0] : undefined);
    if (attack) prepareDefense(active.problem, snapshot, attack);
  }, [sfen, moves, problem, investigationActive, reviewPly, answerOutcome, savedAnswer, knownHint, prepareDefense]);

  // Verify candidate replies separately from the streamed answer.
  useEffect(()=>{
    if(investigationActive||!problem||!validated||engineWaiting||problem.sourceType==="classic"||savedAnswer)return;
    const snapshot=createTsumeSolveSnapshot(problem,problem.sfen,[]);
    if(sameTsumeSolveSnapshot(backgroundSolveRef.current?.snapshot,snapshot)&&hasReusableTsumeAnswer(backgroundSolveRef.current?.latest))return;
    const requestId=createRequestId();
    const background:BackgroundAnswer={snapshot,latest:null,promise:Promise.resolve(null)};
    backgroundSolveRef.current=background;
    const controller=new AbortController(), generation=`tsume-background-answer-${createRequestId()}`;
    const prepareFromAnswer = () => {
      const active = positionStateRef.current;
      const current = readySolveSnapshotRef.current;
      if (!active || !current || current.sideToMove !== current.attacker) return;
      const candidate = knownHint(current);
      if (candidate?.status === "mate" && candidate.pv[0]) prepareDefense(active.problem, current, candidate.pv[0]);
    };
    const input={generation, sfen:snapshot.initialSfen,initialSfen:snapshot.initialSfen,attacker:snapshot.attacker,
      maxPly:snapshot.targetPly,targetPly:snapshot.targetPly,playedPly:0,problemId:snapshot.problemId,
      purpose:"background-answer",requestId,stream:true,timeoutMs:Math.min(60_000,Math.max(3_000,timeoutSec*1000))};
    const expected={generation,requestId,problemId:snapshot.problemId,sfen:snapshot.initialSfen,playedPly:0};
    background.promise=requestTsumeStream("/api/tsume/solve",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input),signal:controller.signal},expected,(result:TsumeResult)=>{
        if(backgroundSolveRef.current!==background||!resultMatchesTsumeSolveSnapshot(result,snapshot))return;
        background.latest=result; background.onUpdate?.(result);prepareFromAnswer();
      }).then((raw:unknown)=>{
      const result=validateTsumeSolveResponse(raw,expected) as TsumeResult;
      if(backgroundSolveRef.current===background){background.latest=result;prepareFromAnswer();}
      return result;
    }).catch(()=>background.latest).finally(()=>{background.settled=true;});
    return()=>{controller.abort();void accountFetch("/api/tsume/cancel",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({generation,reason:"position-change"})}).catch(()=>{});};
  },[investigationActive,problem?.id,problem?.sfen,problem?.attacker,problem?.matePly,validated,engineWaiting,timeoutSec,savedAnswer,knownHint,prepareDefense]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!problem || !validated || !timerRunning) return;
    const syncClock = () => {
      const timestamp = Date.now();
      if (document.hidden) clockPausedAt.current ??= timestamp;
      else if (clockPausedAt.current !== null) {
        startedAt.current += timestamp - clockPausedAt.current;
        clockPausedAt.current = null;
      }
      setElapsed(readElapsed());
    };
    syncClock();
    const timer = window.setInterval(syncClock, 1000);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, [problem, validated, timerRunning, readElapsed]);
  useEffect(()=>{if(assistBusy!=="answer")return;const tick=()=>setAnalysisElapsed(Date.now()-analysisStartedAt.current);tick();const timer=window.setInterval(tick,1000);return()=>window.clearInterval(timer);},[assistBusy]);

  useEffect(()=>{
    if(!correctDialogOpen)return;
    const previousFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const scrollY=window.scrollY,root=document.documentElement,body=document.body,previousRootOverflow=root.style.overflow,previousBodyOverflow=body.style.overflow;
    root.style.overflow="hidden";body.style.overflow="hidden";
    const focusDialog=()=>correctDialogRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({preventScroll:true});
    const focusTimer=window.setTimeout(focusDialog,0);
    const keydown=(event:KeyboardEvent)=>{
      if(event.key==="Escape"){event.preventDefault();if(answerOutcome==="correct")reviewSolvedProcedure();else setCorrectDialogOpen(false);return;}
      if(event.key!=="Tab")return;
      const buttons=Array.from(correctDialogRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")||[]);
      if(!buttons.length)return;
      const index=buttons.indexOf(document.activeElement as HTMLButtonElement);
      event.preventDefault();buttons[(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();
    };
    document.addEventListener("keydown",keydown);
    return()=>{window.clearTimeout(focusTimer);document.removeEventListener("keydown",keydown);root.style.overflow=previousRootOverflow;body.style.overflow=previousBodyOverflow;window.scrollTo(0,scrollY);previousFocus?.focus({preventScroll:true});};
  },[correctDialogOpen,isCompact,answerOutcome]);
  const reviewSolvedProcedure=()=>{
    setCorrectDialogOpen(false);
    const active=positionStateRef.current;
    if(!active)return;
    setReviewPly(active.moves.length);setSfen(active.sfen);setMessage("正解です。");
  };
  const moveReviewPosition=useCallback((delta:number)=>{
    if(!problem||reviewPly===null||!moves.length)return;
    const next=Math.max(0,Math.min(moves.length,reviewPly+delta));
    if(next===reviewPly)return;
    setSfen(rebuildTsumeSfen(problem,moves.slice(0,next)));
    setReviewPly(next);
  },[problem,moves,reviewPly]);
  useEffect(()=>{
    if(reviewPly===null||!moves.length||settingsOpen||investigationActive||correctDialogOpen||busy)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
      const target=event.target instanceof HTMLElement?event.target:null;
      if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||target?.isContentEditable||target?.closest("input,textarea,select,[role=dialog]"))return;
      event.preventDefault();
      moveReviewPosition(event.key==="ArrowLeft"?-1:1);
    };
    window.addEventListener("keydown",keydown);
    return()=>window.removeEventListener("keydown",keydown);
  },[reviewPly,moves.length,settingsOpen,investigationActive,correctDialogOpen,busy,moveReviewPosition]);
  const selectedAvailable=selectedMatePlies.reduce((total,ply)=>total+availableFor(ply),0);
  const availablePlies=matePlyOptions.filter((ply)=>availableFor(ply)>0);
  const allAvailableSelected=availablePlies.length>0&&availablePlies.every((ply)=>selectedMatePlies.includes(ply));
  const mobilePuzzleVisible=Boolean(problem)&&(mobileScreen==="puzzle"||(mobileScreen==="loading"&&mobileLoadingOrigin==="puzzle"));
  useEffect(()=>{
    onSetupNavigationChange?.(problem && !settingsOpen && (!isCompact || mobilePuzzleVisible) ? returnFromProblem : null, problemFromLibrary);
    return ()=>onSetupNavigationChange?.(null);
  },[problem,settingsOpen,isCompact,mobilePuzzleVisible,returnFromProblem,problemFromLibrary,onSetupNavigationChange]);
  const chooseMobilePly=(ply:number)=>{if(busy)return;setPreferredMatePlies(selectedMatePlies.includes(ply)?selectedMatePlies.filter((item)=>item!==ply):[...selectedMatePlies,ply].sort((a,b)=>a-b));if(mobileScreen==="error"){setMobileScreen("setup");setMessage("出題条件を確認して、ランダム出題を押してください。");}};
  const selectAllMobilePlies=()=>setPreferredMatePlies(availablePlies);
  const clearMobilePlies=()=>setPreferredMatePlies([]);
  const chooseSource=(source:TsumeSourceFilter)=>{
    if(busy)return;
    setFilterSource(source);
    if(mobileScreen==="error"){setMobileScreen("setup");setMessage("出題条件を確認して、ランダム出題を押してください。");}
  };
  const chooseMobileStatus=(status:TsumeProgressStatus)=>{flushSync(()=>setFilterStatus(status));if(mobileScreen==="error")setMobileScreen("setup");};

  const attackerTurn=Boolean(problem)&&sfen.split(/\s+/)[1]===(problem!.attacker==="white"?"w":"b");
  const syncFailed=message===syncFailureMessage;
  const correctMessage=answerOutcome==="correct"||/正解です/.test(message);
  const messageTone=correctMessage?"correct":/不正解|詰みではありません/.test(message)?"wrong":/判定でき|解析不能|確定でき|読み込めません|失敗|上限|TIMEOUT|NODE_LIMIT|ENGINE_|INVALID_|TURN_|ABORTED/.test(message)?"unknown":"";
  // 結果の表示は、次の一手（棋譜からの問題・好手問題・必死問題）と同じカード（next-result-card）にそろえる（2026-11-28）
  const correctDesktopNotice=answerOutcome==="correct"&&<section role="status" aria-live="polite" aria-atomic="true" className="next-result-card correct"><strong>正解</strong></section>;
  const correctNotice=correctDesktopNotice;
  const advanceFromPuzzle = onReturnToReport ?? (() => void nextProblem(isCompact ? "puzzle" : "desktop"));
  const advanceLabel = onReturnToReport ? "レポートへ戻る" : "次の問題";
  // 結果のダイアログは、スマホだけでなく広い画面でも出す（2026-11-28、次の一手とそろえる）
  const correctMobileDialog=correctDialogOpen&&answerOutcome!==null&&<div className="tsume-correct-dialog-backdrop"><div ref={correctDialogRef} className={`tsume-correct-dialog ${answerOutcome==="wrong"?"tsume-incorrect-dialog":""}`} role="dialog" aria-modal="true" aria-labelledby="tsume-correct-title" aria-describedby={answerOutcome==="wrong"?"tsume-correct-description":undefined}>
    <div className="tsume-correct-dialog-heading"><span aria-hidden="true">{answerOutcome==="correct"?"✓":"×"}</span><h2 id="tsume-correct-title">{answerOutcome==="correct"?"正解":"不正解"}</h2></div>
    {answerOutcome==="wrong"&&<p id="tsume-correct-description">{message}</p>}
    <div className="tsume-correct-dialog-actions"><button type="button" className="primary" onClick={()=>{setCorrectDialogOpen(false);if(onReturnToReport)onReturnToReport();else void nextProblem("puzzle");}}>{advanceLabel}</button><button type="button" onClick={answerOutcome==="correct"?reviewSolvedProcedure:()=>{wrongAttemptRef.current=false;restart();}}>{answerOutcome==="correct"?"手順を見直す":"最初から解く"}</button></div>
  </div></div>;
  const progressNotice=!syncFailed&&!correctMessage&&(message||busy)&&<p key={message} role="status" aria-live="polite" aria-atomic="true" className={`tsume-message tsume-progress-message ${analysisInfo || hint ? "tsume-assist-notice" : ""} ${messageTone}`}>{problemLoading?"次の問題を読み込み中です。 ":busy?(queuedAssistRef.current?"準備完了を待っています。 ":assistBusy==="answer"?`解析中（${formatElapsed(analysisElapsed)}経過）です。 `:"解析中です。盤面には触れずお待ちください。 "):""}{message}</p>;
  const syncErrorCard=syncFailed&&<aside className="tsume-assist tsume-sync-error" role="alert"><p className="tsume-message unknown">{message}</p><div><button type="button" onClick={retryDefense} disabled={busy}>応手を再解析</button><button type="button" onClick={restart}>最初から読み直す</button></div></aside>;
  const hintNotice=hint&&<p role="status" className="tsume-hint">ヒント：{hint}</p>;
  const visibleAnalysisInfo=analysisInfo;
  const reviewControls=reviewPly!==null&&moves.length>0&&<nav className="tsume-review-controls" aria-label="手順の確認">
    <button type="button" onClick={()=>moveReviewPosition(-1)} disabled={busy||reviewPly===0} aria-keyshortcuts="ArrowLeft">前の局面</button>
    <span role="status">手順 {reviewPly}/{moves.length}</span>
    <button type="button" onClick={()=>moveReviewPosition(1)} disabled={busy||reviewPly===moves.length} aria-keyshortcuts="ArrowRight">次の局面</button>
  </nav>;
  if(libraryOpen&&(!problem || settingsOpen || (isCompact && !mobilePuzzleVisible)))return <div className="tsume-mobile-stage tsume-library-stage" data-mobile-screen="library"><TsumeLibrary initialFilters={{status:filterStatus,source:filterSource,plies:selectedMatePlies}} restoreFilters={problemFromLibrary} onClose={()=>{setProblemFromLibrary(false);setLibraryOpen(false);}} onOpen={(id)=>void openFromLibrary(id)} opening={libraryOpening}/>{libraryError&&<p className="tsume-library-error tsume-library-toast" role="alert">{libraryError}</p>}</div>;
  if(!problem || settingsOpen || (isCompact && !mobilePuzzleVisible))return <div className="tsume-mobile-stage tsume-mobile-setup ui-page" data-mobile-screen={mobileScreen} aria-busy={busy}>
      <header className="tsume-mobile-setup-header ui-page-heading">
        <h1>{filterSource==="practical"?"実戦詰将棋":filterSource==="classic"?"古典詰将棋":"詰将棋"}</h1>
        {problem && !isCompact && <button type="button" onClick={()=>{if(setupTimerWasRunning.current&&answerOutcome===null){startClock(elapsed);setTimerRunning(true);}setupTimerWasRunning.current=false;setSettingsOpen(false);setMobileScreen("puzzle");}} aria-label="問題に戻る">← 問題に戻る</button>}
        <button type="button" className="tsume-library-link" onClick={()=>{setProblemFromLibrary(false);setLibraryOpen(true);}}>詰将棋一覧</button>
      </header>
      <div className="tsume-mobile-setup-main problem-wizard-surface ui-surface">
        <ProblemSetupStep step={1} title="出題元" headingId="mobile-source-heading">
          <div className="tsume-mobile-source-options" role="radiogroup" aria-labelledby="mobile-source-heading">
            {sourceOptions.map((item)=><MobileChoiceCard key={item.value} selected={filterSource===item.value} disabled={busy} radio label={`出題元：${item.label}（${item.note}）`} onClick={()=>chooseSource(item.value)} className="tsume-source-choice"><span>{item.label}</span><small>{item.note}</small></MobileChoiceCard>)}
          </div>
        </ProblemSetupStep>
        <ProblemSetupStep step={2} title="詰み手数" hint="複数選択可" headingId="mobile-mate-heading" tools={<><button type="button" onClick={selectAllMobilePlies} aria-pressed={allAvailableSelected} disabled={busy||!countsLoaded||!availablePlies.length}>すべて選択</button><button type="button" onClick={clearMobilePlies} disabled={busy||!selectedMatePlies.length}>選択解除</button></>}>
          <div className="tsume-mobile-mate-options" role="group" aria-label="詰み手数を複数選択">
            {matePlyOptions.map((ply)=>{const available=availableFor(ply),selected=selectedMatePlies.includes(ply),unavailable=countsLoaded&&available<1;return <MobileChoiceCard key={ply} selected={selected} disabled={!countsLoaded||(!selected&&unavailable)||busy} label={`${ply}手詰${ply===13?"以上":""}、${available>0?`${available.toLocaleString()}問`:countsLoaded?"出題なし":"未取得"}`} onClick={()=>chooseMobilePly(ply)} className="tsume-mate-choice"><span className="mate-value">{ply}</span><span className="mate-unit">手詰{ply===13?"以上":""}</span><small>{available>0?`${available.toLocaleString()}問`:countsLoaded?"出題なし":"未取得"}</small></MobileChoiceCard>;})}
          </div>
        </ProblemSetupStep>
        <ProblemSetupStep step={3} title="挑戦状況" headingId="mobile-status-heading">
          <div className="tsume-mobile-status-options" role="radiogroup" aria-labelledby="mobile-status-heading">
            {progressOptions.map((item)=><MobileChoiceCard key={item.value} selected={filterStatus===item.value} disabled={busy} radio label={`挑戦状況：${item.label}`} onClick={()=>chooseMobileStatus(item.value)} className="tsume-status-choice"><span>{item.label}</span></MobileChoiceCard>)}
          </div>
        </ProblemSetupStep>
        <ProblemSetupStart
          step={4}
          title="出題する"
          headingId="mobile-start-heading"
          count={countsLoaded&&selectedAvailable>0?<p className="problem-wizard-count tsume-available-count" role="status">出題対象 <strong>{selectedAvailable.toLocaleString()}問</strong></p>:null}
          status={<div className={`tsume-mobile-load-status ${problemLoading?"loading":mobileScreen}`} role={setupLoadError&&!problemLoading?"alert":"status"} aria-live="polite" aria-atomic="true">{problemLoading?"問題を読み込んでいます…":setupLoadError?setupLoadError:mobileScreen==="error"?message:!countsLoaded?"問題数を読み込んでいます…":classicHasNoOnePly&&!selectedMatePlies.length?"古典詰将棋に1手詰はありません。出題する手数を選んでください。":engineWaiting?"エンジン準備中です。出題条件は先に選べます。":!selectedMatePlies.length?"出題する手数を1つ以上選んでください。":selectedAvailable<1?"この条件に合う問題はありません。詰み手数・挑戦状況を変更してください。":""}</div>}
          actions={setupLoadError?<button type="button" onClick={()=>void retrySetupLoad()} disabled={setupRetrying}>{setupRetrying?"再接続中…":"再試行"}</button>:null}
          button={<button type="button" className={`primary ${problemLoading?"loading":""}`} aria-busy={problemLoading} disabled={!countsLoaded||!selectedMatePlies.length||selectedAvailable<1||busy||problemLoading||mobileScreen==="loading"} onClick={()=>void nextProblem("setup")}>{problemLoading?"出題中…":"この条件でランダム出題"}</button>}
        />
      </div>
    </div>;
  if(isCompact){
    const classicSource=problem?.sourceType==="classic"
      ? `${problem.sourceName}${problem.sourceNumber?` 第${problem.sourceNumber}番`:""}`
      : "";
    return <div className={`tsume-mobile-stage tsume-mobile-puzzle ${syncFailed?"sync-failed":""}`} data-mobile-screen={mobileScreen} aria-busy={busy}>
      <section className="tsume-problem" data-current-sfen={sfen} data-move-count={moves.length}>
        <header className="tsume-mobile-puzzle-bar"><button type="button" className="back" onClick={onReturnToReport ?? returnFromProblem}>{onReturnToReport ? "← 練習レポート" : problemFromLibrary ? "← 一覧に戻る" : "← 出題設定に戻る"}</button><strong>{selectedMatePlies.length>1?"ミックス":`${problem!.matePly}手詰`}</strong><span className={classicSource?"tsume-classic-source":undefined} title={classicSource||undefined}>{classicSource||`#${problem!.id.slice(-6)}`}</span><time dateTime={`PT${Math.floor(elapsed/1000)}S`}>{formatElapsed(elapsed)}</time><button type="button" className="flip" aria-label="盤面を反転" onClick={()=>setBoardFlipped((value)=>!value)}>↻<span aria-hidden="true">反転</span></button></header>
        {correctMobileDialog}<TsumeBoard key={problem!.id} sfen={sfen} flipped={boardFlipped} attacker={problem!.attacker} disabled={busy||!validated||answerOutcome!==null||(answerOutcome===null&&(!attackerTurn||reviewPly!==null))} checkingOnly={validated&&answerOutcome===null&&attackerTurn&&reviewPly===null} onMove={onMove} onFlippedChange={setBoardFlipped} onRejectNonCheckingMove={()=>setMessage("王手になる手を指してください。")} renderBoard={renderBoard}/>
        <nav className="tsume-actions" aria-label="問題操作"><button type="button" onClick={restart}>最初から</button><button type="button" onClick={undo} disabled={!moves.length || reviewPly === 0}>一手戻す</button><button type="button" onClick={showHint} disabled={busy||!validated||reviewPly!==null||answerOutcome!==null||!attackerTurn}>ヒント</button><button type="button" data-analysis-ready={answerReady} onClick={showAnalysis} disabled={busy}>{assistBusy==="answer"?"解析中…":analysisInfo?.status==="unknown"?"再解析":"解答"}</button><button type="button" onClick={investigate} disabled={busy||!onInvestigate}>自由検討</button><button type="button" className="primary" onClick={advanceFromPuzzle} disabled={busy}>{problemLoading?"次の問題を読み込み中…":advanceLabel}</button></nav>
        {progressNotice}
        {pendingDefense&&!busy&&!syncFailed&&<button type="button" className="tsume-retry-analysis" onClick={retryDefense}>応手を再解析</button>}
        {syncErrorCard||(reviewControls||hint||visibleAnalysisInfo)&&<aside className="tsume-assist">{reviewControls}{hintNotice}{visibleAnalysisInfo&&<TsumeAnalysisCard info={visibleAnalysisInfo} analysisRef={analysisRef}/>}</aside>}

      </section>
    </div>;
  }
  const retryButton=pendingDefense&&!busy&&!syncFailed&&<button type="button" className="tsume-retry-analysis" onClick={retryDefense}>応手を再解析</button>;
  return <div className={`tsume-workspace ${selectedMatePlies.length>1?"tsume-mixed":""}`}>
    {correctMobileDialog}
    <section className="panel tsume-problem" data-current-sfen={sfen} data-current-problem-id={problem?.id||""} data-analysis-ready={answerReady} data-engine-ready={engineStatus.ready} data-move-count={moves.length}><header className="tsume-problem-info"><strong>{problem ? selectedMatePlies.length>1 ? "ミックス問題" : `${problem.matePly}手詰` : "問題未選択"}</strong>{problem?<><span>問題 #{problem.id.slice(-6)}</span><span className="tsume-source">出典：{problem.sourceName}{Number.isInteger(problem.sourcePly)&&Number(problem.sourcePly)>=0?`・${problem.sourcePly}手目`:""}{problem.sourceNumber?`・第${problem.sourceNumber}問`:""}</span><time dateTime={`PT${Math.floor(elapsed/1000)}S`}>{formatElapsed(elapsed)}</time></>:<span>出題条件を選んで開始してください</span>}<i className={busy?"busy":"ready"}>{busy?(problemLoading?"問題選択中":queuedAssistRef.current?"準備待ち":"解析中"):answerOutcome==="wrong"?"判定終了":solveReady?"あなたの手番":engineWaiting?"エンジン準備中":""}</i></header>{problem && <TsumeBoard key={problem.id} sfen={sfen} flipped={boardFlipped} attacker={problem.attacker} disabled={busy || !validated || answerOutcome!==null || (answerOutcome===null && (!attackerTurn || reviewPly!==null))} checkingOnly={validated&&answerOutcome===null&&attackerTurn&&reviewPly===null} onMove={onMove} onFlippedChange={setBoardFlipped} onRejectNonCheckingMove={()=>setMessage("王手になる手を指してください。")} renderBoard={renderBoard} />}<div className="tsume-actions" aria-label="問題操作"><button onClick={restart} disabled={!problem}>最初から</button><button onClick={undo} disabled={!problem || !moves.length || reviewPly === 0}>一手戻す</button><button onClick={showHint} disabled={!problem || !validated || busy || reviewPly!==null || answerOutcome!==null || !attackerTurn}>ヒント</button><button data-analysis-ready={answerReady} onClick={showAnalysis} disabled={!problem||busy}>{assistBusy==="answer"?"解析中…":analysisInfo?.status==="unknown"?"再解析":"解答"}</button><button onClick={investigate} disabled={!problem || busy || !onInvestigate}>自由検討</button><button className="primary" onClick={advanceFromPuzzle} disabled={busy}>{advanceLabel}</button></div>{/* the correct notice sits in the side column with the other messages: it never adds a row to the grid, so the board and its buttons do not move */}{syncErrorCard||(correctNotice || retryButton || progressNotice || reviewControls || hint || visibleAnalysisInfo) && <aside className="tsume-assist">{correctNotice}{retryButton}{progressNotice}{reviewControls}{hintNotice}{visibleAnalysisInfo && <TsumeAnalysisCard info={visibleAnalysisInfo} analysisRef={analysisRef}/>}</aside>}</section>
  </div>;
}
