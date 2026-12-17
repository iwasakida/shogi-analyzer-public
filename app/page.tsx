"use client";
import { BoundedNumberInput } from "../components/BoundedNumberInput";
import { PlayerNameFields } from "../components/PlayerNameFields";
import { EvaluationGraph, type GraphPoint } from "../components/EvaluationGraph";
import { PositionPreview } from "../components/PositionPreview";
import type { ManualKifuDraft } from "../lib/manual-kifu";
import { NextProblemSetup } from "../components/NextProblemSetup";
import { useNextStatusFilter } from "../hooks/use-next-status-filter";
import { HomeModeIcon } from "../components/HomeModeIcon";
import homeArtwork from "../public/home-art/story-catalog.json";
import {HomeAnimalArt} from "../components/HomeAnimalArt";
import { SettingRow, SettingSwitch, SettingsGroup, SettingsPanel, SettingsTabs, resolveSettingsTab, type SettingsTabKey } from "../components/SettingsUi";
import { HomeDesignSettings, isAvailableHomeDesign, type HomeDesign } from "../components/HomeDesignSettings";
import { formatElapsed } from "../lib/format-elapsed";
import { isNextClockRunning } from "../lib/next-clock";
import { SavedKifuDialog } from "../components/SavedKifuDialog";
import { nextMoveReviewPositions, nextMoveVariationPositions } from "../lib/next-move-review";
import { KifuTagInput } from "../components/KifuTagInput";
import { parseSavedKifuTags, validateSavedKifuTags } from "../lib/saved-kifu-tags.mjs";
import { refreshPracticeSettings } from "../lib/practice-settings-sync.mjs";
import { accountStorage, accountFetch, currentBrowserAccount } from "../lib/browser-account.mjs";

import dynamic from "next/dynamic";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Color, PieceType, Position, Square, type Move } from "tsshogi";
import { CandidateArrows } from "../components/CandidateArrows";
import { boardCandidateStyles } from "../lib/board-candidate-arrows";
import { kifuStartPosition } from "../lib/kifu-start-position";
import { DEFAULT_USER_PREFERENCES, parseUserPreferences, importedPositionIndex, importedBoardFlipped } from "../lib/user-preferences";
import { writeBrowserStorage } from "../lib/browser-storage";
import { analyzeKifu, recoverKifuPrefix, snapshotFromSFEN, type AnalyzedPosition } from "../lib/analyze-kifu";
import { useAccount, useReportAnalysisConnection } from "../components/AccountGate";
import { applyHistoryMetadata, validateHistoryMetadata, type HistoryMetadata } from "../lib/kifu-history-edit.mjs";
import { classifyOpening, OPENING_RULE_VERSION, type OpeningClassification, type OpeningStyle } from "../lib/classify-opening";
import { useResearch } from "../hooks/use-research";
import type { PublicFolder } from "../components/research/ResearchLibrary";
import { resultForPlayer } from "../lib/kifu-result";
import type { MatchReportView } from "../components/MatchReport";
import type { PracticeReportFilters } from "../components/PracticeReport";
import type { ResearchCreateInput, ResearchNode, ResearchProject, ResearchSaveState, ResearchSourcePosition } from "../lib/research-types";
import { displayMove, displayPv } from "../lib/shogi-notation";
import { listLegalMoves } from "../lib/tsume-client";
import { analysisContextMatches, currentAnalysisError, pendingAnalysisForConnection, hasAnalysisOutput, type PendingResearchAnalysis, type ResearchAnalysisContext } from "../lib/research-analysis-transport.mjs";
import { koushuCatalog, type KoushuProblem, type HisshiProblem } from "../lib/next-problem-catalog";
import { NextProblemLibrary } from "../components/NextProblemLibrary";
import { NextProblemKind, type NextProblemKindValue } from "../components/NextProblemKind";
import type { PcMatchPosition } from "../components/PcMatch";
import { PromotionChoiceDialog } from "../components/PromotionChoiceDialog";
import type { TsumeAnalysisSnapshot, TsumeProblem } from "../lib/tsume-types";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { preferMateCandidate } from "../lib/prefer-mate-candidate.mjs";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { formatEngineScore, formatMateScore, invertEngineScore } from "../lib/score-display.mjs";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { decodeKifuBytes } from "../lib/decode-kifu.mjs";
// @ts-expect-error Existing ESM helper is shared with the node tests.
import { drawNextProblem, judgeAnswer, playerSide, splitPlayerNames, hasRequiredMateProof } from "../lib/next-move.mjs";
import { nextAnswerStatus } from "../lib/next-answer-status";
import { nextMoveHintMoves } from "../lib/next-move-hint";
import { focusWithoutScroll } from "../hooks/use-arrow-steps";
import { AnswerRevealNotice, HintNote, NextQuestion, ReplayNav } from "../components/NextProblemParts";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { parseNextMoveAnalysisSettings, nextMoveAnswerTiming, NEXT_MOVE_PLAY_ANALYSIS_MS } from "../lib/next-move-analysis-settings.mjs";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { NORMAL_KIFU_STATE_KEY, parseNormalKifuState, shouldPersistNormalKifuState } from "../lib/normal-kifu-state.mjs";

// 各画面は開いたときに読み込む（初回表示のJSを小さくする）。ホーム表示後の空き時間に先読みする。
const loadTsumePractice = () => import("../components/tsume/TsumePractice");
const loadPcMatch = () => import("../components/PcMatch");
// 読み込み済みの部品は直接描く。next/dynamic は読み込み済みでも初回の描画で一瞬「読み込み中…」を挟むため（2026-11-28）
let hisshiModule: typeof import("../components/HisshiPractice") | null = null;
let koushuModule: typeof import("../components/KoushuPractice") | null = null;
const loadHisshiPractice = () => import("../components/HisshiPractice").then((m) => (hisshiModule = m));
const loadKoushuPractice = () => import("../components/KoushuPractice").then((m) => (koushuModule = m));
const loadResearchLibrary = () => import("../components/research/ResearchLibrary");
const loadResearchPanel = () => import("../components/research/ResearchPanel");
const loadResearchDialogs = () => import("../components/research/ResearchDialogs");
const loadMatchReport = () => import("../components/MatchReport");
const loadInformationHub = () => import("../components/InformationHub");
const loadKifuHistoryDialog = () => import("../components/KifuHistoryDialog");
const loadManualKifuEditor = () => import("../components/ManualKifuEditor");
const TsumePractice = dynamic(() => loadTsumePractice().then((m) => m.TsumePractice), { loading: () => <LazyLoading /> });
const PcMatch = dynamic(() => loadPcMatch().then((m) => m.PcMatch), { loading: () => <LazyLoading /> });
const HisshiPractice = dynamic(() => loadHisshiPractice().then((m) => m.HisshiPractice), { loading: () => <LazyLoading /> });
const KoushuPractice = dynamic(() => loadKoushuPractice().then((m) => m.KoushuPractice), { loading: () => <LazyLoading /> });
const ResearchLibrary = dynamic(() => loadResearchLibrary().then((m) => m.ResearchLibrary), { loading: () => <LazyLoading /> });
const ResearchPanel = dynamic(() => loadResearchPanel().then((m) => m.ResearchPanel), { loading: () => <LazyLoading /> });
const CreateResearchDialog = dynamic(() => loadResearchDialogs().then((m) => m.CreateResearchDialog));
const MatchReport = dynamic(() => loadMatchReport().then((m) => m.MatchReport), { loading: () => <LazyLoading /> });
const PracticeReport = dynamic(() => import("../components/PracticeReport").then((m) => m.PracticeReport), { loading: () => <LazyLoading /> });
const KifuStrengthReport = dynamic(() => import("../components/KifuStrengthReport").then((m) => m.KifuStrengthReport), { loading: () => <LazyLoading /> });
const InformationHub = dynamic(() => loadInformationHub().then((m) => m.InformationHub), { loading: () => <LazyLoading /> });
const KifuHistoryDialog = dynamic(() => loadKifuHistoryDialog().then((m) => m.KifuHistoryDialog));
const ManualKifuEditor = dynamic(() => loadManualKifuEditor().then((m) => m.ManualKifuEditor), { loading: () => <LazyLoading /> });
const TsumeManagement = dynamic(() => import("../components/tsume/TsumeManagement").then((m) => m.TsumeManagement), { loading: () => <LazyLoading /> });
const TsumeCompose = dynamic(() => import("../components/tsume/TsumeCompose").then((m) => m.TsumeCompose), { loading: () => <LazyLoading /> });
const EngineSelection = dynamic(() => import("../components/EngineSelection").then((m) => m.EngineSelection), { loading: () => <LazyLoading /> });
const PasswordChange = dynamic(() => import("../components/PasswordChange").then((m) => m.PasswordChange), { loading: () => <LazyLoading /> });
const AccountDelete = dynamic(() => import("../components/AccountDelete").then((m) => m.AccountDelete), { loading: () => <LazyLoading /> });
const ProKifuUpdateLog = dynamic(() => import("../components/ProKifuUpdateLog").then((m) => m.ProKifuUpdateLog), { loading: () => <LazyLoading /> });
const IdleAnalysisSettings = dynamic(() => import("../components/IdleAnalysisSettings").then((m) => m.IdleAnalysisSettings), { loading: () => <LazyLoading /> });
// ホームの背景アニメーションはcanvas描画のみなのでサーバー描画しない
const HomeOcean = dynamic(() => import("../components/HomeOcean").then((m) => m.HomeOcean), { ssr: false });
const SeaText = dynamic(() => import("../components/SeaText").then(m => m.SeaText), { ssr: false });
const HomeCardVisitor = dynamic(() => import("../components/HomeCardVisitor").then(m => m.HomeCardVisitor), { ssr: false });
const HomeCardAnimal = dynamic(() => import("../components/HomeCardAnimal").then((m) => m.HomeCardAnimal), { ssr: false });
function LazyLoading() { return <p className="lazy-loading" role="status" aria-live="polite">読み込み中…</p>; }
const prefetchFeatureChunks = async () => {
  const loaders: Array<() => Promise<unknown>> = [loadTsumePractice, loadPcMatch, loadMatchReport, loadResearchLibrary, loadResearchPanel, loadHisshiPractice, loadKoushuPractice, loadInformationHub, loadKifuHistoryDialog, loadManualKifuEditor, loadResearchDialogs];
  for (const load of loaders) await load().catch(() => undefined);
};

const sampleKifu = `先手：山田太郎
後手：将棋AI
手数----指手---------消費時間--
   1 ７六歩(77)
   2 ８四歩(83)
   3 ２六歩(27)
   4 ８五歩(84)
   5 ７七角(88)
   6 ３四歩(33)
   7 ８八銀(79)
   8 ３二金(41)
   9 ７八金(69)
  10 ７七角成(22)
  11 同　銀(88)
  12 ４二銀(31)`;

type EngineScore = { type: "cp" | "mate"; value: number; bound?: string };
type Candidate = { multipv: number; depth?: number; seldepth?: number; nodes?: number; nps?: number; score?: EngineScore; pv: string[] };
type Analysis = { terminal?: "checkmate" | "no-legal-moves"; depth?: number; seldepth?: number; nodes?: number; nps?: number; hashfull?: number; time?: number; score?: EngineScore; pv?: string[]; candidates?: Candidate[]; bestmove?: string; sfen?: string; researchId?: string; nodeId?: string; analysisSessionId?: string; requestId?: string; positionKey?: string; durationMs?: number; multiPv?: number; engineName?: string; engineAuthor?: string };
type NextResultCandidate = { rank: number; moveUsi: string; move: string; score?: EngineScore; difference?: number; pv: string[]; usiPv: string[]; isAnswer: boolean };
type NextDetails = { answer: string; best: string; score?: EngineScore; answerScore?: EngineScore; pv: string[]; answerPv?: string[]; reason?: string; candidates: NextResultCandidate[]; candidateStatus: "analyzing" | "partial" | "ready" | "unavailable"; questionSfen: string; questionRequestId: string; answerSfen: string };
type ConnectionPhase = "connecting" | "connected" | "requesting" | "analyzing" | "reconnecting" | "disconnected" | "error";
type EngineStatus = { connected: boolean; engineConnected?: boolean; analyzing: boolean; timedOut?: boolean; limitReached?: boolean; finished?: boolean; extended?: boolean; durationMs?: number; purpose?: string; phase: ConnectionPhase; message: string };
type EngineInfo = { engine?: { engineName?: string; engineAuthor?: string; executable?: string; connected?: boolean }; evaluation?: string };

type PlayerResult = "win" | "loss" | "draw" | "unknown";
type ProblemAnalysisSettings = { seconds: number; multiPv: number; durationMs: number };
type StoredPosition = { sfen: string; move: string; moveUsi?: string; last?: string; analysis?: { bestMove?: string; bestMoveUsi?: string; score?: { type: "cp" | "mate"; value: number }; bestScore?: { type: "cp" | "mate"; value: number }; alternatives?: string[]; pv?: string[]; problemAnalysis?: ProblemAnalysisSettings & { engineName?: string; engineAuthor?: string; engineTimeMs?: number } } };
type KifuHistoryItem = { id: string; text: string; savedAt: number; blackName?: string; whiteName?: string; moves: number; source?: string; fingerprint?: string; playerResult?: PlayerResult; opening?: OpeningClassification; metadataOverride?: HistoryMetadata; blackStrategy?: OpeningStyle; whiteStrategy?: OpeningStyle; positions?: StoredPosition[] };
type SavedKifuItem = { metadataOverride?: HistoryMetadata; id: string; title: string; tags: string[]; savedAt: number; blackName?: string; whiteName?: string; positions: StoredPosition[] };
type ResearchProblemKind = "procedure" | "branch-response" | "branch-choice" | "important";
type NextProblem = { id: string; sourceType: "kifu" | "research"; sourceId: string; sfen: string; afterSfen?: string; previousMove?: string; side: "black" | "white"; ply: number; playedMove?: string; expectedMove?: string; bestMove: string; alternatives: string[]; bestScore?: number; playedScore?: number; loss?: number; extractionCondition?: "advantage-lost" | "balanced-to-losing" | "swing" | "mate-missed" | "mated"; extractionReasons?: Array<"advantage-lost" | "balanced-to-losing" | "swing" | "mate-missed" | "mated">; extractionVersion?: number; immediateMateVerified?: boolean; analysisStatus?: string; sourceName?: string; pv?: string[]; playedPv?: string[]; analysisSettings?: ProblemAnalysisSettings & { engineName?: string; engineAuthor?: string; engineTimeMs?: number }; researchKind?: ResearchProblemKind; researchNodeId?: string; researchAnalysis?: ProblemAnalysisSettings & { verified?: boolean; engineName?: string; engineAuthor?: string } };
type AnalysisContext = ResearchAnalysisContext & { purpose?: string; problemId?: string; temporaryResearch?: boolean };
type PendingAnalysisRequest = PendingResearchAnalysis & { context: AnalysisContext };
type NormalAnalysisBackup = {
  mainline: AnalyzedPosition[];
  positions: AnalyzedPosition[];
  index: number;
  isVariation: boolean;
  selected: string | null;
  flipped: boolean;
  analysis: Analysis;
  analysisEnabled: boolean;
  analysisSfen: string;
  analysisContext: AnalysisContext;
  graphPoints: GraphPoint[];
  notice: string;
  error: string;
};
type NormalKifuPosition = Pick<AnalyzedPosition, "sfen" | "move" | "moveUsi" | "last">;

type NormalMoveListProps = { positions: AnalyzedPosition[]; index: number; onSelect: (index: number) => void; className?: string };

function NormalMoveList({ positions, index, onSelect, className = "" }: NormalMoveListProps) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroll = list.current;
    const row = scroll?.querySelector("[aria-current=step]");
    if (!scroll || !row || !scroll.clientHeight) return;
    const bounds = scroll.getBoundingClientRect();
    const active = row.getBoundingClientRect();
    if (active.top < bounds.top) scroll.scrollTop += active.top - bounds.top;
    else if (active.bottom > bounds.bottom) scroll.scrollTop += active.bottom - bounds.bottom;
  }, [index, positions]);
  return <div ref={list} className={`kifu-move-list ${className}`} role="list" aria-label="棋譜の指し手一覧">
    {positions.map((position, ply) => (
      <button key={`${ply}-${position.sfen}`} type="button" className={index === ply ? "active" : ""} aria-current={index === ply ? "step" : undefined} onClick={() => onSelect(ply)} role="listitem">
        <span>{ply === 0 ? "—" : ply}</span><strong>{position.move}</strong>
      </button>
    ))}
  </div>;
}

const NORMAL_COMPACT_QUERY = "(max-width:720px), (orientation:landscape) and (max-height:500px) and (pointer:coarse)";
type MobileView = "home" | "normal-select" | "normal-board" | "feature";
type HomeResume = { title: string; detail: string; onClick: () => void };
type LastPlace = { mode: "normal" | "research" | "tsume" | "next" | "pc" | "dojo" | "information"; at: number };
const LAST_PLACE_KEY = "shogi-last-place";
const LAST_PLACE_TITLES: Record<LastPlace["mode"], string> = { normal: "自由検討", research: "研究モード", tsume: "詰将棋", next: "次の一手", pc: "PCと対戦", dojo: "終盤道場", information: "盤外散歩" };

function MobileHome({
  onNormal,
  onTsume,
  onResearch,
  onNext,
  onPc,
  onDojo,
  onSettings,
  onInformation,
  needsPlayerName,
  homeDesign,
  showArtwork,
  resume,
}: {
  onNormal: () => void;
  onTsume: () => void;
  onResearch: () => void;
  onNext: () => void;
  onPc: () => void;
  onDojo: () => void;
  onSettings: () => void;
  onInformation: () => void;
  needsPlayerName: boolean;
  homeDesign: HomeDesign;
  showArtwork: boolean;
  resume: HomeResume | null;
}) {
  const hoverAnimal = homeDesign === "jellyfish-ascii"
    ? <HomeCardVisitor kind="jelly"/>
    : homeDesign !== "classic" ? <HomeCardAnimal theme={homeDesign}/> : null;
  const [artwork] = useState(() => homeArtwork[Math.floor(Math.random() * homeArtwork.length)]);
  return <section className="mobile-home-screen" aria-labelledby="mobile-home-title">
    <header className="mobile-home-heading">
      <div><p>将棋解析</p><h1 id="mobile-home-title" tabIndex={-1}>メニュー</h1></div>
      {showArtwork ? <HomeAnimalArt artwork={artwork}/> : <div className="home-animal-art" aria-hidden="true"/>}
    </header>
    {resume && <div className="home-resume-bar" role="region" aria-label="続きから">
      <button type="button" aria-label={`続きから。${resume.title}。${resume.detail}`} className="home-resume-button" onClick={resume.onClick}>
        <HomeModeIcon name="play" />
        <span className="home-resume-text"><strong>続きから<em>{resume.title}</em></strong><small>{resume.detail}</small></span>
        <span className="home-resume-arrow" aria-hidden="true">→</span>
      </button>
    </div>}
    <nav className="mobile-home-menu" aria-label="モード選択">
      {/* 分類ごとに並べる（2026-11-27 ユーザー依頼）: 検討・問題・対局・その他 */}
      <div className="home-menu-group" role="group" aria-labelledby="home-menu-analysis"><h2 className="home-menu-group-title" id="home-menu-analysis"><span className="home-menu-group-word">検討</span></h2>
        <button type="button" aria-label="自由検討。棋譜を開き、気になる手を調べる" className="mobile-home-card" onClick={onNormal}>
          <strong><HomeModeIcon name="open-book" />自由検討</strong><span>棋譜を開いて検討</span>
        {hoverAnimal}</button>
        <button type="button" aria-label="研究モード。指し手の変化を記録・整理" className="mobile-home-card" onClick={onResearch}><strong><HomeModeIcon name="network-right" />研究モード</strong><span>指し手の変化を記録</span>{hoverAnimal}</button>
      </div>
      <div className="home-menu-group" role="group" aria-labelledby="home-menu-practice"><h2 className="home-menu-group-title" id="home-menu-practice"><span className="home-menu-group-word">問題</span></h2>
        <button type="button" aria-label="詰将棋。出題元と詰みの手数を選んで解く" className="mobile-home-card" onClick={onTsume}>
          <strong><HomeModeIcon name="puzzle" />詰将棋</strong><span>実戦・作品から挑戦</span>
        {hoverAnimal}</button>
        <button type="button" aria-label="次の一手。自分の対局・プロの好手・必死の問題を解く" className="mobile-home-card" onClick={onNext}><strong><HomeModeIcon name="brain-electricity" />次の一手</strong><span>実戦・好手・必死から出題</span>{hoverAnimal}</button>
      </div>
      <div className="home-menu-group" role="group" aria-labelledby="home-menu-match"><h2 className="home-menu-group-title" id="home-menu-match"><span className="home-menu-group-word">対局</span></h2>
        <button type="button" aria-label="PCと対戦。駒落ち・思考時間を選択" className="mobile-home-card" onClick={onPc}><strong><HomeModeIcon name="cpu" />PCと対戦</strong><span>駒落ち・思考時間を選択</span>{hoverAnimal}</button>
        <button type="button" aria-label="終盤道場。有利な終盤からPCと対局" className="mobile-home-card" onClick={onDojo}><strong><HomeModeIcon name="trophy" />終盤道場</strong><span>有利な終盤を勝ち切る</span>{hoverAnimal}</button>
      </div>
      <div className="home-menu-group" role="group" aria-labelledby="home-menu-other"><h2 className="home-menu-group-title" id="home-menu-other"><span className="home-menu-group-word">その他</span></h2>
        <button type="button" aria-label="盤外散歩。将棋サイトとプロ棋譜を見る" className="mobile-home-card" onClick={onInformation}><strong><HomeModeIcon name="compass" />盤外散歩</strong><span>将棋サイト・プロ棋譜</span>{hoverAnimal}</button>
        <button type="button" aria-label="マイページ。対戦レポート・設定" aria-describedby={needsPlayerName?"player-name-prompt":undefined} className={`mobile-home-card ${needsPlayerName?"home-profile-card":""}`} onClick={onSettings}><strong><HomeModeIcon name="user-circle" />マイページ</strong>{needsPlayerName?<span id="player-name-prompt" className="home-profile-prompt" role="status">本人の対局名を登録</span>:<span>対戦レポート・設定</span>}{hoverAnimal}</button>
      </div>
    </nav>
  </section>;
}

function ClipboardFallbackDialog({ open, text, error, onChange, onClose, onLoad }: { open: boolean; text: string; error: string; onChange: (value: string) => void; onClose: () => void; onLoad: () => void }) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (open) inputRef.current?.focus({ preventScroll: true });
  }, [open]);
  if (!open) return null;
  return <div className="clipboard-fallback-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="clipboard-fallback" role="dialog" aria-modal="true" aria-labelledby="clipboard-kifu-title" onKeyDown={(event) => { if (event.key === "Escape" && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); onClose(); } }}>
    <label id="clipboard-kifu-title" htmlFor="clipboard-kifu">棋譜を貼り付け</label>
    <p>KIF・KI2棋譜を貼り付けてください。</p>
    <textarea ref={inputRef} id="clipboard-kifu" value={text} onChange={(event) => onChange(event.target.value)} placeholder="ここに棋譜を貼り付けてください" aria-describedby={error ? "clipboard-kifu-error" : undefined} aria-invalid={Boolean(error)} />
    {error && <p id="clipboard-kifu-error" className="clipboard-kifu-error" role="alert">{error}</p>}
    <div><button type="button" onClick={onClose}>閉じる</button><button type="button" className="primary" onClick={onLoad}>棋譜を読み込む</button></div>
  </div></div>;
}

function ResearchCommandTitle({ name, saveState, onRename }: { name: string; saveState: ResearchSaveState; onRename?: (name: string) => void }) {
  const [editing,setEditing]=useState(false),[draft,setDraft]=useState(name);
  const cancelRef=useRef(false);
  useEffect(()=>{if(!editing)setDraft(name);},[name,editing]);
  const finish=()=>{
    if(cancelRef.current){cancelRef.current=false;setDraft(name);setEditing(false);return;}
    const next=draft.trim();if(next&&next!==name)onRename?.(next);else setDraft(name);setEditing(false);
  };
  return <div className="research-command-title">
    {editing?<div className="research-title-editor"><input value={draft} onChange={(event)=>setDraft(event.target.value)} onBlur={finish} onKeyDown={(event)=>{if(event.key==="Enter")event.currentTarget.blur();if(event.key==="Escape"){cancelRef.current=true;event.currentTarget.blur();}}} onFocus={(event)=>event.currentTarget.select()} aria-label="研究名" autoFocus /></div>:<button className="research-title-trigger" onClick={()=>{if(onRename){setDraft(name);setEditing(true);}}} aria-label={`${name}の研究名を編集`}><strong>{name}</strong></button>}
    <span className={saveState}>{saveState === "saving" ? "保存中…" : saveState === "error" ? "保存失敗" : saveState === "temporary" ? "一時検討" : "保存済み"}</span>
  </div>;
}

const KIFU_HISTORY_KEY = "shogi-kifu-history-v2";
const KIFU_HISTORY_PENDING_KEY = "shogi-kifu-history-pending-v2";
const KIFU_HISTORY_API = "/api/kifu-history-v2";
const HISTORY_OFFLINE_NOTICE = "通信できないため、端末に保存した履歴を表示しています。通信が戻ると同期します。";
const SAVED_KIFU_API = "/api/saved-kifu";
const positionKeyOf = (sfen: string) => sfen.trim().split(/\s+/).slice(0, 3).join(" ");
const containsReplacement = (value: unknown) => typeof value === "string" ? value.includes("\uFFFD") : JSON.stringify(value || "").includes("\uFFFD");
const NEXT_MOVE_ANALYSIS_SECONDS = [1, 2, 3, 5, 10, 20, 30];
const NEXT_MOVE_ANALYSIS_CANDIDATES = [1, 2, 3, 5];
const DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS = { seconds: 3, multiPv: 1 };



function scoreText(score?: EngineScore) {
  return formatEngineScore(score);
}

function japanesePV(sfen: string, usiMoves: string[] = []): string[] {
  return displayPv(sfen, usiMoves);
}

function answererScore(score: EngineScore | undefined, sfen: string): EngineScore | undefined {
  if (!score) return undefined;
  const answererIsWhite = sfen.trim().split(/\s+/)[1] === "w";
  return answererIsWhite ? invertEngineScore(score) : score;
}

function nextScoreText(score?: EngineScore): string {
  if (!score) return "取得できませんでした";
  if (score.type === "mate") return score.value >= 0 ? `${score.value}手で詰み` : `${Math.abs(score.value)}手で詰まされる`;
  return `${score.value >= 0 ? "+" : ""}${score.value}${score.bound === "lowerbound" ? "以上" : score.bound === "upperbound" ? "以下" : ""}`;
}

function nextCandidates(sfen: string, analysis: Analysis | null, answer: string): NextResultCandidate[] {
  const candidates = (analysis?.candidates || []).slice().sort((a, b) => a.multipv - b.multipv).slice(0, 5);
  const best = answererScore(candidates[0]?.score, sfen);
  return candidates.filter((candidate) => candidate.pv[0]).map((candidate) => {
    const moveUsi = candidate.pv[0];
    const score = answererScore(candidate.score, sfen);
    return { rank: candidate.multipv, moveUsi, move: japanesePV(sfen, [moveUsi])[0] || "取得できませんでした", score, difference: score && best ? (best.type === "cp" && score.type === "cp" ? Math.max(0, best.value - score.value) : undefined) : undefined, pv: japanesePV(sfen, candidate.pv.slice(0, 8)), usiPv: candidate.pv.slice(0, 8), isAnswer: moveUsi === answer };
  });
}

function nextCandidateStatus(sfen: string, candidates: NextResultCandidate[], complete: boolean): NextDetails["candidateStatus"] {
  if (!complete) return "analyzing";
  if (!candidates.length) return "unavailable";
  try {
    const position = Position.newBySFEN(sfen);
    if (!position) return candidates.length >= 3 ? "ready" : "partial";
    const expected = Math.min(3, listLegalMoves(position).length);
    return candidates.length >= expected ? "ready" : "partial";
  } catch {
    return candidates.length >= 3 ? "ready" : "partial";
  }
}

function NextAnswerDetailsView({ details, judging, comparison, playedMove, replayLine, onReplay, onRetryCandidates }: { details: NextDetails; judging: boolean; comparison: boolean; playedMove?: string; replayLine: "answer" | "best"; onReplay: (line: "answer" | "best") => void; onRetryCandidates?: () => void }) {
  const answerMove = japanesePV(details.questionSfen, [details.answer])[0] || "取得できませんでした";
  const bestMove = details.best ? japanesePV(details.questionSfen, [details.best])[0] || "取得できませんでした" : judging ? "解析中…" : "取得できませんでした";
  if (comparison) {
    const bestCandidate = details.candidates.find(candidate => candidate.moveUsi === details.best);
    return <section className="next-answer-details next-comparison-details">
      {playedMove && <div className="next-answer-summary next-original-move"><p><span>実戦で指した手</span><strong>{japanesePV(details.questionSfen, [playedMove])[0] || playedMove}</strong></p></div>}
      {details.answer && <section className={`next-comparison-move ${replayLine === "answer" ? "selected" : ""}`} role="button" tabIndex={0} aria-pressed={replayLine === "answer"} onClick={() => onReplay("answer")} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();onReplay("answer");}}}><header><h3>あなたの手</h3><strong>{answerMove}</strong><span>評価値: {nextScoreText(details.answerScore)}</span></header><p className="next-comparison-pv">{details.pv.length ? [answerMove, ...details.pv].join(" ") : "読み筋を取得できませんでした。"}</p></section>}
      <section className={`next-comparison-move best ${replayLine === "best" ? "selected" : ""}`} role="button" tabIndex={0} aria-pressed={replayLine === "best"} onClick={() => onReplay("best")} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();onReplay("best");}}}><header><h3>最善手</h3><strong>{bestMove}</strong><span>評価値: {nextScoreText(bestCandidate?.score || details.score)}</span></header><p className="next-comparison-pv">{bestCandidate?.pv.length ? bestCandidate.pv.join(" ") : "読み筋を取得できませんでした。"}</p></section>
    </section>;
  }
  return <section className="next-answer-details">
    {playedMove && <div className="next-answer-summary next-original-move"><p><span>実戦で指した手</span><strong>{japanesePV(details.questionSfen, [playedMove])[0] || playedMove}</strong></p></div>}
    <div className="next-answer-summary"><p><span>あなたの手</span><strong>{answerMove}</strong><em>評価値: {!details.answerScore && judging ? "解析中…" : nextScoreText(details.answerScore)}</em></p><p><span>AIの最善手</span><strong>{bestMove}</strong><em>評価値: {!details.score && judging ? "解析中…" : nextScoreText(details.score)}</em></p></div>
    {judging && !details.answerScore && <p className="next-candidates-status">{details.candidateStatus === "analyzing" ? "候補手の解析後に、あなたの手を評価します。" : "あなたの手を解析しています。"}</p>}
    <section className="next-candidates"><div className="next-candidates-heading"><h3>AIの候補手</h3><span>＋はあなたが有利、−はあなたが不利</span></div>{details.candidateStatus === "analyzing" && <p className="next-candidates-status">候補手を解析中</p>}{details.candidateStatus === "partial" && <><p className="next-candidates-status">候補手を一部取得しました（不足分は取得できませんでした）</p>{onRetryCandidates && <button type="button" className="next-retry-candidates" onClick={onRetryCandidates}>候補手を再取得</button>}</>}{details.candidateStatus === "unavailable" && <><p className="next-candidates-status">候補手を取得できませんでした</p>{onRetryCandidates && <button type="button" className="next-retry-candidates" onClick={onRetryCandidates}>候補手を再取得</button>}</>}<div className="candidate-list">{details.candidates.map((candidate) => <article key={`${candidate.rank}-${candidate.moveUsi}`} className={`candidate-row ${candidate.rank === 1 ? "best" : ""}`}>
      <span className="candidate-rank">{candidate.rank}</span>
      <strong className="candidate-score">{nextScoreText(candidate.score)}</strong>
      <div className="candidate-pv"><p>{candidate.pv.length ? candidate.pv.map((move,index) => <span className="next-pv-move" key={index}>{move}{index < candidate.pv.length - 1 ? " " : ""}</span>) : candidate.move}</p><small className="candidate-note">{candidate.isAnswer && <em>あなたの手</em>}最善手との差: {candidate.difference === undefined ? "—" : candidate.difference}</small></div>
    </article>)}</div></section>
    {details.pv.length > 0 && <p>回答後の読み筋: {details.pv.join(" ")}</p>}
  </section>;
}

function MobileAnalysisCandidates({ candidates, analyzing, failure, terminalMessage = "", error }: { candidates: { multipv: number; score?: EngineScore; japanese: string[] }[]; analyzing: boolean; failure: string; terminalMessage?: string; error: string }) {
  return <section className="mobile-analysis-candidates" aria-labelledby="mobile-analysis-title">
    <div className="mobile-analysis-heading"><h2 id="mobile-analysis-title">候補手・読み筋</h2><span>{failure?"解析失敗":analyzing?candidates.length?"暫定・更新中":"解析中":candidates.length?"解析停止":"評価値は先手基準"}</span></div>
    {candidates.length ? <div className="mobile-analysis-list">{candidates.map((candidate) => {
      const reading = candidate.japanese.slice(1, 9);
      return <article className={`mobile-analysis-card ${candidate.multipv === 1 ? "best" : ""}`} key={candidate.multipv}>
        <div className="mobile-analysis-card-heading"><span>{candidate.multipv === 1 ? "最善手" : `第${candidate.multipv}候補`}</span><strong>{scoreText(candidate.score)}</strong></div>
        <p className="mobile-analysis-line"><strong>{candidate.japanese[0] || "候補手を取得できません"}</strong>{reading.map((move, index) => <Fragment key={index}>{" "}<span>{move}</span></Fragment>)}{candidate.japanese.length > 9 ? " …" : ""}</p>
      </article>;
    })}</div> : <p className="mobile-analysis-empty" role="status">{terminalMessage || failure || (analyzing ? "解析中です。候補手を受信しています…" : "解析結果はありません。検討開始から解析できます。")}</p>}
    {error && <p className="mobile-screen-error" role="alert">{error}</p>}
  </section>;
}

const isGraphMate = (score: EngineScore) => score.type === "mate" || Math.abs(score.value) >= 30_000;

function graphScore(score: EngineScore): number { return score.value; }

function graphEvaluation(score: EngineScore) {
  if (isGraphMate(score)) return score.type === "mate" ? formatMateScore(score.value) : formatEngineScore(score);
  return `${score.value > 0 ? "+" : ""}${score.value}`;
}

function boardPieceLabel(label: string) {
  const pieceGlyphs: Record<string, string> = {
    成香: "杏",
    成桂: "圭",
    成銀: "全",
    成角: "馬",
    成飛: "龍",
    竜: "龍",
  };
  return pieceGlyphs[label] || label;
}


function ShogiBoard({ showLastMove = true, toolbarActions, bestMove, candidatePvs, unrankedCandidates = false, showCandidateLegend = false, position, selected, legalSquares, flipped, attacker, onSquare, onHand, onDragSource, onDropPiece, onFlip, showFlip = true, helpText, interactionDisabled = false }: { showLastMove?: boolean; toolbarActions?: ReactNode; bestMove?: string; candidatePvs?: string[][]; unrankedCandidates?: boolean; showCandidateLegend?: boolean; position: AnalyzedPosition; selected: string | null; legalSquares: Set<string>; flipped: boolean; attacker?: "black" | "white"; onSquare: (key: string) => void; onHand: (type: PieceType) => void; onDragSource: (source: string) => void; onDropPiece: (source: string, destination: string) => void; onFlip?: () => void; showFlip?: boolean; helpText?: string; interactionDisabled?: boolean }) {
  const [focusedCandidate, setFocusedCandidate] = useState<number | null>(null);
  const candidateMoves = (candidatePvs?.length ? candidatePvs : bestMove ? [[bestMove]] : []).slice(0, 3).map(pv => pv[0]);
  const activeCandidate = showCandidateLegend ? focusedCandidate : null;
  const [canDrag, setCanDrag] = useState(false);
  const boardRef = useRef<HTMLDivElement>(null);
  const [dropOrigins, setDropOrigins] = useState<(number[] | null)[]>([]);
  const dropMovesKey = (unrankedCandidates ? candidateMoves : [bestMove]).join("|");
  useLayoutEffect(() => {
    const board = boardRef.current;
    const grid = board?.querySelector<HTMLElement>(".board-grid");
    if (!board || !grid) { setDropOrigins([]); return; }
    const color = position.sfen.split(" ")[1] === "w" ? Color.WHITE : Color.BLACK;
    const hands = dropMovesKey.split("|").map(move => {
      const match = move.match(/^([PLNSGBR])\*/);
      if (!match) return null;
      const type = ({ P: PieceType.PAWN, L: PieceType.LANCE, N: PieceType.KNIGHT, S: PieceType.SILVER, G: PieceType.GOLD, B: PieceType.BISHOP, R: PieceType.ROOK } as Record<string, PieceType>)[match[1]];
      return board.querySelector<HTMLElement>(`[data-drop-piece="${color}:${type}"] .hand-piece-shape`);
    });
    const update = () => {
      const g = grid.getBoundingClientRect();
      const origins = hands.map(hand => {
        if (!hand || !grid.clientWidth || !grid.clientHeight) return null;
        const h = hand.getBoundingClientRect();
        return [(h.left + h.width / 2 - g.left - grid.clientLeft) / grid.clientWidth * 90,
          (h.top + h.height / 2 - g.top - grid.clientTop) / grid.clientHeight * 90];
      });
      setDropOrigins(old => old.length === origins.length && old.every((point, i) => point?.[0] === origins[i]?.[0] && point?.[1] === origins[i]?.[1]) ? old : origins);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(board); observer.observe(grid);
    hands.forEach(hand => { if (hand) observer.observe(hand); });
    return () => observer.disconnect();
  }, [dropMovesKey, flipped, position.sfen]);
  const touchStart = useRef<{ id: number; key: string; x: number; y: number } | null>(null);
  const handledTouch = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(pointer: fine)");
    const update = () => setCanDrag(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const touchDown = (event: React.PointerEvent<HTMLButtonElement>, key: string) => {
    if (event.pointerType === "touch" && event.isPrimary) {
      touchStart.current = { id: event.pointerId, key, x: event.clientX, y: event.clientY };
      event.currentTarget.setPointerCapture(event.pointerId);
    }
  };
  const touchUp = (event: React.PointerEvent<HTMLButtonElement>, key: string, activate: () => void) => {
    const start = touchStart.current;
    touchStart.current = null;
    if (interactionDisabled || event.pointerType !== "touch" || !start || start.id !== event.pointerId || start.key !== key
      || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 20) return;
    handledTouch.current = { key, at: Date.now() };
    activate();
  };
  const click = (key: string, activate: () => void) => {
    if (handledTouch.current?.key === key && Date.now() - handledTouch.current.at < 700) {
      handledTouch.current = null;
      return;
    }
    activate();
  };
  const files = flipped ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
  const ranks = flipped ? [9, 8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const topHand = flipped
    ? { mark: "☗", label: "先手", name: position.blackName, pieces: position.blackHandPieces, color: Color.BLACK }
    : { mark: "☖", label: "後手", name: position.whiteName, pieces: position.whiteHandPieces, color: Color.WHITE };
  const bottomHand = flipped
    ? { mark: "☖", label: "後手", name: position.whiteName, pieces: position.whiteHandPieces, color: Color.WHITE }
    : { mark: "☗", label: "先手", name: position.blackName, pieces: position.blackHandPieces, color: Color.BLACK };
  const turn = position.sfen.split(" ")[1] === "w" ? Color.WHITE : Color.BLACK;
  const attackerColor = attacker === "white" ? Color.WHITE : Color.BLACK;
  const handRole = (color: Color) => color === attackerColor ? "攻め方" : "玉方";
  const renderHand = (hand: typeof topHand) => <div className="hand-pieces">
    {hand.pieces.length ? hand.pieces.map((piece) => <button key={piece.type} data-drop-piece={`${hand.color}:${piece.type}`} className={hand.color === turn && selected === `hand:${piece.type}` ? "selected" : ""} onPointerDown={(event) => touchDown(event, `hand:${piece.type}`)} onPointerUp={(event) => touchUp(event, `hand:${piece.type}`, () => onHand(piece.type))} onPointerCancel={() => { touchStart.current = null; }} onClick={() => click(`hand:${piece.type}`, () => onHand(piece.type))} disabled={interactionDisabled || hand.color !== turn} draggable={canDrag && !interactionDisabled && hand.color === turn} onDragStart={(event) => { const source = `hand:${piece.type}`; onDragSource(source); event.dataTransfer.setData("text/plain", source); event.dataTransfer.effectAllowed = "move"; }} aria-label={`${hand.label}の持ち駒 ${piece.label}${piece.count}枚`}>
      <span className="hand-piece-shape">{piece.label}</span><strong>{piece.count}</strong>
    </button>) : <span className="no-hand">なし</span>}
  </div>;
  return (
    <div ref={boardRef} className={`board-wrap ${flipped ? "flipped" : ""} ${attacker ? "tsume-attacker-board" : ""}`} aria-label="将棋盤">
      <div className="board-toolbar">
        <div><span className={`turn-badge ${turn === Color.BLACK ? "black" : "white"}`}>{turn === Color.BLACK ? "☗ 先手番" : "☖ 後手番"}</span><small>{flipped ? "後手視点" : "先手視点"}</small>{position.moveUsi && <small className="board-last-move" aria-live="polite">直前: {position.move.replace(/（編集）$/, "")}{position.move.endsWith("（編集）") && <span className="board-edited-label">（編集）</span>}</small>}</div>
        <div className="board-toolbar-actions">{toolbarActions}{showFlip && <button onClick={onFlip} aria-label="盤面を反転">↻ 盤面反転</button>}</div>
      </div>
      <div className={`hand hand-top ${attacker ? topHand.color === attackerColor ? "attacker-hand" : "defender-hand" : ""}`}><div className="hand-owner" aria-label={`${topHand.mark} ${topHand.label}${attacker ? ` ${handRole(topHand.color)}` : ""}${topHand.name ? `・${topHand.name}` : ""}`}><span>{topHand.mark} {topHand.label}{attacker && <small> {handRole(topHand.color)}</small>}</span>{topHand.name && <strong title={topHand.name}>{topHand.name}</strong>}</div>{renderHand(topHand)}</div>
      {showCandidateLegend ? <div className="board-candidate-legend" aria-label="候補手の表示切り替え">
        <button type="button" aria-pressed={activeCandidate === null} onClick={() => setFocusedCandidate(null)}>すべて</button>
        {boardCandidateStyles.map(({label,color}, i) => <button type="button" key={label} disabled={!candidateMoves[i]} aria-pressed={activeCandidate === i} style={{color}} onClick={() => setFocusedCandidate(activeCandidate === i ? null : i)}><span className="candidate-number" style={{background:color}}>{i + 1}</span> {label}</button>)}
      </div> : null}
      {!flipped && <div className="file-labels">{files.map((file) => <span key={file}>{"０１２３４５６７８９"[file]}</span>)}</div>}
      <div className="board-grid">
        {candidateMoves.some(Boolean) && <CandidateArrows moves={candidateMoves} flipped={flipped} dropOrigin={dropOrigins[0] || null} dropOrigins={unrankedCandidates ? dropOrigins : undefined} focused={activeCandidate} unranked={unrankedCandidates}/>}

        {Array.from({ length: 81 }, (_, i) => {
          const rank = ranks[Math.floor(i / 9)];
          const file = files[i % 9];
          const key = `${file}${rank}`;
          const piece = position.pieces[key];
          const pieceLabel = piece ? boardPieceLabel(piece.label) : "";
          const rankLabelEdge = file === 1;
          const upsideDown = flipped ? piece?.color === Color.BLACK : piece?.color === Color.WHITE;
          return (
            <button key={key} data-square={key} disabled={interactionDisabled} onPointerDown={(event) => touchDown(event, key)} onPointerUp={(event) => touchUp(event, key, () => onSquare(key))} onPointerCancel={() => { touchStart.current = null; }} onClick={() => click(key, () => onSquare(key))} onDragOver={(event) => { if (interactionDisabled) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDrop={(event) => { if (interactionDisabled) return; event.preventDefault(); const source = event.dataTransfer.getData("text/plain"); if (source) onDropPiece(source, key); }} className={`square ${showLastMove && position.last === key ? "last" : ""} ${selected === key ? "selected" : ""} ${legalSquares.has(key) ? piece ? "legal capture" : "legal" : ""}`} aria-label={`${file}${rank}${piece ? ` ${piece.label}` : ""}`}>
              {rankLabelEdge && <span className={`rank-label ${flipped ? "left" : ""}`}>{"一二三四五六七八九"[rank - 1]}</span>}
              {piece && <span draggable={canDrag && !interactionDisabled && piece.color === turn} onDragStart={(event) => { onDragSource(key); event.dataTransfer.setData("text/plain", key); event.dataTransfer.effectAllowed = "move"; }} className={`piece ${upsideDown ? "gote" : ""} ${["と", "成香", "成桂", "成銀", "馬", "龍", "竜"].includes(piece.label) ? "promoted" : ""}`}>{pieceLabel}</span>}
            </button>
          );
        })}
      </div>
      {flipped && <div className="file-labels bottom">{files.map((file) => <span key={file}>{file}</span>)}</div>}
      <div className={`hand hand-bottom ${attacker ? bottomHand.color === attackerColor ? "attacker-hand" : "defender-hand" : ""}`}><div className="hand-owner" aria-label={`${bottomHand.mark} ${bottomHand.label}${attacker ? ` ${handRole(bottomHand.color)}` : ""}${bottomHand.name ? `・${bottomHand.name}` : ""}`}><span>{bottomHand.mark} {bottomHand.label}{attacker && <small> {handRole(bottomHand.color)}</small>}</span>{bottomHand.name && <strong title={bottomHand.name}>{bottomHand.name}</strong>}</div>{renderHand(bottomHand)}</div>
      {helpText && <p className="board-help">{helpText}</p>}
    </div>
  );
}

export default function Home() {
  const account = useAccount();
  const reportAnalysisConnection = useReportAnalysisConnection();
  const isAdmin = account?.id === "owner" && account?.role === "admin";
  useEffect(() => {
    // ホームが表示されたあと、空き時間に各画面のコードを先読みして初回遷移を速くする
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const cancel = (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (idle && cancel) { const handle = idle(() => void prefetchFeatureChunks(), { timeout: 4000 }); return () => cancel(handle); }
    const timer = window.setTimeout(() => void prefetchFeatureChunks(), 1500);
    return () => window.clearTimeout(timer);
  }, []);
  const accountDefaults = DEFAULT_USER_PREFERENCES;
  const [initialDesign] = useState<HomeDesign | null>(() => {
    const design = typeof document === "undefined" ? undefined : document.documentElement.dataset.homeDesign;
    return isAvailableHomeDesign(design) ? design : null;
  });
  const [homeDesign,setHomeDesign]=useState<HomeDesign>(initialDesign ?? "classic");
  const [informationPage,setInformationPage]=useState<"sites"|"pro">("sites");
  const [proQuery,setProQuery]=useState("");
  const [proPage,setProPage]=useState(0);
  const [homeDesignLoaded,setHomeDesignLoaded]=useState(initialDesign !== null);
  const designRevision = useRef(0);
  function applyHomeDesign(design: HomeDesign) {
    designRevision.current += 1;
    setHomeDesign(design);
    setHomeDesignLoaded(true);
  }
  // 夜の水槽と金魚 turns every screen black (app/night-theme.css); remembered on this device for the first paint
  useLayoutEffect(()=>{
    if(!homeDesignLoaded)return;
    const night=["goldfish-ascii","whale-ascii","turtle-ascii","manta-ascii","jellyfish-ascii"].includes(homeDesign);
    const root = document.documentElement;
    root.dataset.homeDesign = homeDesign;
    root.classList.toggle("theme-night", night);
    // 廃止されたテーマのクッキーが残っていれば消す
    try { document.cookie = `shogi_ui=; Max-Age=0; Path=/; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`; } catch {}
    try{localStorage.setItem(`shogi-theme:${account?.id??""}`,night?"night":"day");}catch{}
  },[homeDesign,homeDesignLoaded,account?.id]);
  useEffect(()=>{
    let active=true;
    const load = async () => {
      const revision = ++designRevision.current;
      try {
        const response = await accountFetch("/api/home-design", { cache: "no-store" });
        if (!response.ok) return;
        const { design } = await response.json();
        if (!active || revision !== designRevision.current) return;
        if (isAvailableHomeDesign(design)) {
          setHomeDesign(design);
          setHomeDesignLoaded(true);
        }
      } catch {}
    };
    if (!initialDesign) load();
    window.addEventListener('focus',load);
    return()=>{active=false;window.removeEventListener('focus',load);};
  },[initialDesign]);

  const [initial] = useState(() => analyzeKifu(sampleKifu));
  const [mainline, setMainline] = useState(initial);
  const [positions, setPositions] = useState(initial);
  const [index, setIndex] = useState(initial.length - 1);
  const [selected, setSelected] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [userPreferences, setUserPreferences] = useState(accountDefaults);
  const [boardOrientationLoaded, setBoardOrientationLoaded] = useState(false);
  const [startupMode, setStartupMode] = useState<"last" | "normal" | "research" | "tsume">("last");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [autoAnalysis, setAutoAnalysis] = useState(true);
  const [showLastMove, setShowLastMove] = useState(true);
  const [showCoordinates, setShowCoordinates] = useState(true);
  const [analysisPreset, setAnalysisPreset] = useState("60");
  const [multiPv, setMultiPv] = useState("3");
  const [researchSeconds, setResearchSeconds] = useState(60), [researchMultiPv, setResearchMultiPv] = useState(3), [researchPvLength, setResearchPvLength] = useState(8), [researchBoardPercent, setResearchBoardPercent] = useState(35);
  const researchSplitRef = useRef<HTMLDivElement>(null);
  const [researchResizing, setResearchResizing] = useState(false);
  const saveResearchWidth = (value: number) => { const width = Math.max(22, Math.min(55, value)); setResearchBoardPercent(width); writeBrowserStorage("research-board-percent", String(width)); };
  useEffect(() => { const width = Number(accountStorage.getItem("research-board-percent")); if (width >= 22 && width <= 55) setResearchBoardPercent(width); }, []);

  const [nextMoveAnalysisSeconds, setNextMoveAnalysisSeconds] = useState(DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS.seconds);
  const [nextMoveAnalysisMultiPv, setNextMoveAnalysisMultiPv] = useState(DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS.multiPv);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsHydrated, setSettingsHydrated] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [engineInfo, setEngineInfo] = useState<EngineInfo | null>(null);
  const [isVariation, setIsVariation] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis>({});
  const [analysisEnabled, setAnalysisEnabled] = useState(false);
  const [graphPoints, setGraphPoints] = useState<GraphPoint[]>([]);
  const [batch, setBatch] = useState({ running: false, current: 0, total: 0 });
  const [batchSeconds, setBatchSeconds] = useState(1);
  const [analysisSfen, setAnalysisSfen] = useState(initial[initial.length - 1].sfen);
  const [status, setStatus] = useState<EngineStatus>({ connected: false, engineConnected: false, analyzing: false, phase: "connecting", message: "接続中…" });
  const [error, setError] = useState("");
  const [normalStorageWarning, setNormalStorageWarning] = useState("");
  const [notice, setNotice] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [clipboardFallback, setClipboardFallback] = useState(false);
  const [clipboardText, setClipboardText] = useState("");
  const [loadedKifuText, setLoadedKifuText] = useState(sampleKifu);
  const [historyEditingId, setHistoryEditingId] = useState<string | undefined>();
  const [kifuHistory, setKifuHistory] = useState<KifuHistoryItem[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadError, setHistoryLoadError] = useState("");
  const [manualOpen,setManualOpen] = useState(false);
  const [manualEditing,setManualEditing] = useState<{id:string;text:string}|undefined>();
  const [savedKifu, setSavedKifu] = useState<SavedKifuItem[]>([]);
  const [savedKifuOpen, setSavedKifuOpen] = useState(false);
  const savedKifuOpenerRef = useRef<HTMLElement | null>(null);
  const [savedKifuLoading, setSavedKifuLoading] = useState(false);
  const [savedKifuError, setSavedKifuError] = useState("");
  const [saveKifuTags, setSaveKifuTags] = useState<string[]>([]);
  const [saveKifuTagInput, setSaveKifuTagInput] = useState("");
  const [saveKifuTagError, setSaveKifuTagError] = useState("");
  const [saveKifuDialogOpen, setSaveKifuDialogOpen] = useState(false);
  const [savingKifu, setSavingKifu] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [mobileView, setMobileView] = useState<MobileView>("home");
  const [returningToMenu, setReturningToMenu] = useState(false);
  const [openedFrom, setOpenedFrom] = useState<"settings" | "information" | null>(null);
  const [pcInvestigationOrigin, setPcInvestigationOrigin] = useState<"pc" | "dojo" | null>(null);
  const [reportView, setReportView] = useState<MatchReportView>({period:"all",selectedGroup:null});
  const [practiceReportFilters, setPracticeReportFilters] = useState<PracticeReportFilters>({ sources: [], matePlies: [] });
  const [practiceReviewProblem, setPracticeReviewProblem] = useState<TsumeProblem | null>(null);
  const reportScrollRef = useRef({x:0,y:0});
  const restoreReportScrollRef = useRef(false);
  const [normalResumeAvailable, setNormalResumeAvailable] = useState(false);
  const [normalCompact, setNormalCompact] = useState(false);
  const [normalMobileSheet, setNormalMobileSheet] = useState<"menu" | "kifu" | null>(null);
  const normalMobileDialogRef = useRef<HTMLDialogElement>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ move: Move; promotedMove: Move; destination: string } | null>(null);
  const [backupList, setBackupList] = useState<Array<{name:string;createdAt:string;counts:Record<string,number>;sizeBytes?:number}>>([]);
  const [backupStatus, setBackupStatus] = useState<{backupDirectory:string;retention:number;intervalMs:number;lastSuccessfulAt:string|null;nextCheckAt:string|null;lastResult:{ok:boolean;skipped?:boolean;at:string;kind:string;name?:string;error:string|null}|null;automaticRunning:boolean}|null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const moveBusyRef = useRef(false);
  const [mode, setMode] = useState<"normal" | "research" | "tsume" | "settings" | "information" | "next" | "pc" | "dojo">("normal");
  const [mobileBoardExpanded,setMobileBoardExpanded]=useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabKey>("report");
  const [nextResult, setNextResult] = useState<string | null>(null);
  // ヒント（2026-11-28）：正解を含む3手を盤上の矢印で示す。使った問題は回答履歴に hintUsed を残す
  const [nextHint, setNextHint] = useState<{ problemId: string; moves: string[]; visible: boolean } | null>(null);
  const [nextHintLoading, setNextHintLoading] = useState(false);
  // 判定が出たら、好手問題・必死問題・詰将棋と同じ結果のダイアログを出す（2026-11-28）
  const [nextResultDialogOpen, setNextResultDialogOpen] = useState(false);
  // 盤面反転（null は手番側を手前）と、解答を準備しているか。好手問題・必死問題と同じ操作にする（2026-11-28）
  const [nextFlip, setNextFlip] = useState<boolean | null>(null);
  const [nextRevealLoading, setNextRevealLoading] = useState(false);
  const nextReviewReady = nextResult === "不正解" || nextResult === "正解" || nextResult === "正解・別解" || nextResult === "解答";
  const [nextReplay, setNextReplay] = useState<{line:"answer" | "best";index:number}>({line:"answer",index:1});
  const [nextDetails, setNextDetails] = useState<NextDetails | null>(null);
  const [nextProblem, setNextProblem] = useState<NextProblem | null>(null);
  const [nextQuestionReady, setNextQuestionReady] = useState(false);
  const [nextQuestionLoadError, setNextQuestionLoadError] = useState(false);
  const nextThinkingStartedAt = useRef(0);
  const nextThinkingPausedAt = useRef<number | null>(null);
  const [nextThinkingElapsed, setNextThinkingElapsed] = useState(0);
  const [nextAnswerPosition, setNextAnswerPosition] = useState<AnalyzedPosition | null>(null);
  const [storedNextProblems, setStoredNextProblems] = useState<NextProblem[]>([]);
  const [nextProblemsLoaded, setNextProblemsLoaded] = useState(false);
  const [nextProblemsError, setNextProblemsError] = useState(false);
  const nextProblemsRequest = useRef(0);
  const [nextSetup, setNextSetup] = useState(true);
  const [nextKind, setNextKind] = useState<NextProblemKindValue>("normal");
  const [nextPracticeBack, setNextPracticeBack] = useState<{ back: () => void; fromHistory: boolean; kind: typeof nextKind } | null>(null);
  const hisshiReturnToSetup = nextPracticeBack?.back;
  const [librarySelection, setLibrarySelection] = useState<
    { kind: "koushu"; problem: KoushuProblem } | { kind: "hisshi"; problem: HisshiProblem } | null
  >(null);
  const updateHisshiSetupNavigation = useCallback((back: (() => void) | null, fromHistory = false) => {
    setNextPracticeBack(back ? { back: () => { setLibrarySelection(null); back(); }, fromHistory, kind: nextKind } : null);
  }, [nextKind]);
  // 問題形式を変えたときだけ選び直す（解いている途中で部品が差し替わって状態が消えないように）
  const NextHisshi = useMemo(() => hisshiModule?.HisshiPractice ?? HisshiPractice, [nextKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const NextKoushu = useMemo(() => koushuModule?.KoushuPractice ?? KoushuPractice, [nextKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const nextThinkingActive = isNextClockRunning({active:mode === "next" && mobileView === "feature" && !nextSetup,questionReady:nextQuestionReady,hasProblem:Boolean(nextProblem),hasAnswerPosition:Boolean(nextAnswerPosition),result:nextResult});
  useEffect(() => {
    if (!nextThinkingActive) return;
    const tick = () => {
      const now = Date.now();
      if (document.hidden) {
        if (nextThinkingPausedAt.current === null) {
          nextThinkingPausedAt.current = now;
          setNextThinkingElapsed(now - nextThinkingStartedAt.current);
        }
        return;
      }
      if (nextThinkingPausedAt.current !== null) {
        nextThinkingStartedAt.current += now - nextThinkingPausedAt.current;
        nextThinkingPausedAt.current = null;
      }
      setNextThinkingElapsed(now - nextThinkingStartedAt.current);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      if (nextThinkingPausedAt.current === null) nextThinkingPausedAt.current = Date.now();
    };
  }, [nextThinkingActive]);
  const [nextStatusFilter, setNextStatusFilter] = useNextStatusFilter("normal");
  useEffect(() => {
    if (mode === "next" && mobileView === "feature") void refreshPracticeSettings().catch(() => {});
  }, [mode, mobileView]);
  const nextAnswerToken = useRef(0);
  const nextAnswerRetryRef = useRef<(() => void) | null>(null);
  const nextBackgroundAnswerRef = useRef<{questionSfen:string;answer:string;sfen:string;requestId:string;durationMs:number;deadline:number} | null>(null);
  const nextDrawStateRef = useRef<{ key: string; order: string[]; cursor: number; lastId: string }>({ key: "", order: [], cursor: 0, lastId: "" });
  const nextQuestionAnalysisRef = useRef<Analysis | null>(null);
  const nextQuestionCompleteRef = useRef(false);
  const nextQuestionRequestRef = useRef<{ requestId: string; sfen: string; deadline: number } | null>(null);
  const [nextHistory, setNextHistory] = useState<Record<string, { status: string; answer: string; answeredAt: string; attempts: number; sfen?:string; ply?:number; hintUsed?: boolean; revealed?: boolean }>>({});
  const [nextHistoryLoaded, setNextHistoryLoaded] = useState(false);
  const [nextHistoryError, setNextHistoryError] = useState(false);
  const [nextHistoryOpen, setNextHistoryOpen] = useState(false);
  const [nextLibraryOpen, setNextLibraryOpen] = useState(false);
  const [nextFromLibrary, setNextFromLibrary] = useState(false);
  const [nextFromHistory, setNextFromHistory] = useState(false);
  const openNextLibrary = () => {
    setLibrarySelection(null);
    setNextLibraryOpen(true);
  };
  const [nextInvestigation, setNextInvestigation] = useState(false);
  const [tsumeBack,setTsumeBack] = useState<{back:()=>void; fromLibrary:boolean}|null>(null);
  const [pcBack,setPcBack] = useState<{back:()=>void; fromHistory:boolean}|null>(null);
  const updatePcSetupNavigation = useCallback((back:(()=>void)|null, fromHistory = false)=>setPcBack(back ? {back, fromHistory} : null),[]);
  const updateTsumeSetupNavigation = useCallback((back:(()=>void)|null, fromLibrary = false)=>setTsumeBack(back ? {back, fromLibrary} : null),[]);
  const [tsumeInvestigation, setTsumeInvestigation] = useState<TsumeAnalysisSnapshot | null>(null);
  const [researchListOpen, setResearchListOpen] = useState(false);
  const [publicResearchReturn, setPublicResearchReturn] = useState<{ folder: PublicFolder | null } | null>(null);
  const [publicNoticeDismissed, setPublicNoticeDismissed] = useState(false);
  const [researchListFolderId, setResearchListFolderId] = useState<string | null>(null);
  const [createResearchOpen, setCreateResearchOpen] = useState(false);
  const [creatingInitialResearch, setCreatingInitialResearch] = useState(false);
  const creatingInitialResearchRef = useRef(false);
  const [createResearchFolderId, setCreateResearchFolderId] = useState<string | null>(null);
  const [researchStartDraft, setResearchStartDraft] = useState<{ sfen: string; ply: number; sourceIndex: number | null; sourcePositions: ResearchSourcePosition[] } | null>(null);
  const [researchPreview, setResearchPreview] = useState<{ positions: AnalyzedPosition[]; index: number } | null>(null);
  const research = useResearch();
  const boardFlipped = mode === "research" ? research.project?.boardFlipped ?? flipped : flipped;
  const flipBoard = () => {
    if (mode === "research" && research.project) research.patchProject({boardFlipped: !boardFlipped});
    else setFlipped(value => !value);
    updateSelected(null);
  };
  const socket = useRef<WebSocket | null>(null);
  const pendingAnalysisRequestRef = useRef<PendingAnalysisRequest | null>(null);
  const analysisStartRetries = useRef(0);
  const selectedRef = useRef<string | null>(null);
  const analysisRef = useRef<Analysis>({});
  const analysisContextRef = useRef<AnalysisContext>({});
  const autoSavedResearchAnalysisRef = useRef("");
  const analysisSfenRef = useRef(initial[initial.length - 1].sfen);
  const batchTimer = useRef<number | null>(null);
  const batchRequest = useRef<PendingAnalysisRequest | null>(null);
  const batchOnError = useRef<(() => void) | null>(null);
  const pendingGraphReview = useRef<GraphPoint | null>(null);
  const batchRun = useRef(0);
  const reconnect = useRef<number | null>(null);
  const heartbeat = useRef<number | null>(null);
  const watchdog = useRef<number | null>(null);
  const analysisStartTimer = useRef<number | null>(null);
  const heartbeatProbe = useRef<number | null>(null);
  const reconnectAttempts = useRef(0);
  const lastServerMessage = useRef(Date.now());
  const disposed = useRef(false);
  const connectRef = useRef<() => void>(() => {});
  const analysisEnabledRef = useRef(false);
  const analysisDurationRef = useRef(60_000);
  const historySyncRef = useRef<Promise<KifuHistoryItem[]> | null>(null);
  const historyFetchRef = useRef<Promise<KifuHistoryItem[]> | null>(null);
  const historyCacheRef = useRef<{etag:string;items:KifuHistoryItem[]}>({etag:"",items:[]});
  const historyRetryRef = useRef({failures:0,nextAttemptAt:0});
  const pendingHistoryRef = useRef(new Map<string, KifuHistoryItem>());
  const batchHistoryUploads = useRef(new Set<string>());
  const kifuFilesLoadingRef = useRef(false);
  const [kifuFilesLoading, setKifuFilesLoading] = useState(false);
  const analysisSessionRef = useRef<string | null>(null);
  const normalBeforeInvestigationRef = useRef<NormalAnalysisBackup | null>(null);
  const investigationExitRef = useRef<(() => void) | null>(null);
  const proKifuBoards = useRef(new Map<string, Pick<NormalAnalysisBackup, "mainline" | "positions" | "index" | "isVariation" | "flipped"> & { text: string }>());
  const proKifuPopRef = useRef<(id?: string) => boolean>(() => false);
  const normalRestoreLoadedRef = useRef(false);
  const normalStateTouchedRef = useRef(false);
  const normalSnapshotRef = useRef<string | null>(null);
  const mobileViewRef = useRef<MobileView>("home");
  const [normalRestoreLoaded, setNormalRestoreLoaded] = useState(false);
  const normalCurrentPosition = positions[index];
  const mobileNavigate = (view: MobileView, nextMode?: typeof mode, investigationOrigin?: "next" | "tsume" | "pc" | "dojo", proKifuId?: string) => {
    const targetMode = nextMode || mode;
    if (mobileViewRef.current === view && typeof window !== "undefined" && window.history.state?.shogiAppView === view && window.history.state?.shogiAppMode === targetMode) {
      if (proKifuId) window.history.replaceState({...window.history.state,shogiProKifu:proKifuId},"",window.location.href);
      return;
    }
    if (nextMode) setMode(nextMode);
    setMobileView(view);
    mobileViewRef.current = view;
    if (typeof window === "undefined") return;
    window.history.pushState({ ...(window.history.state || {}), shogiAppView: view, shogiAppMode: targetMode, shogiInvestigationOrigin: investigationOrigin, shogiProKifu: proKifuId, shogiSettingsTab: targetMode === "settings" ? settingsTab : undefined }, "", window.location.href);
  };
  const selectSettingsTab = (tab: SettingsTabKey) => {
    setSettingsTab(tab);
    const state = window.history.state;
    if (state?.shogiAppView === "feature" && state.shogiAppMode === "settings") {
      window.history.replaceState({ ...state, shogiSettingsTab: tab }, "", window.location.href);
    }
  };
  const updateNextMoveAnalysisSettings = (seconds: number, multiPv: number) => {
    if (!NEXT_MOVE_ANALYSIS_SECONDS.includes(seconds) || !NEXT_MOVE_ANALYSIS_CANDIDATES.includes(multiPv)) return;
    setNextMoveAnalysisSeconds(seconds); setNextMoveAnalysisMultiPv(multiPv);
    try {
      const saved = JSON.parse(accountStorage.getItem("shogi-settings") || "{}");
      setSettingsSaved(writeBrowserStorage("shogi-settings", JSON.stringify({ ...saved, nextMoveAnalysis: { seconds, multiPv } })));
    } catch {}
  };
  const researchPosition = useMemo(() => {
    if (!research.selectedNode) return null;
    try {
      const snapshot = snapshotFromSFEN(research.selectedNode.sfen, research.selectedNode.moveDisplay || "研究開始局面", research.project?.sourceInfo || {});
      const last = research.selectedNode.moveUsi?.match(/([1-9][a-i])\+?$/)?.[1];
      if (last) snapshot.last = `${last[0]}${last.charCodeAt(1) - 96}`;
      return snapshot;
    } catch { return null; }
  }, [research.selectedNode, research.project?.sourceInfo]);
  const researchDraftPosition = useMemo(() => {
    if (!researchStartDraft) return null;
    try { return snapshotFromSFEN(researchStartDraft.sfen, "研究開始局面（編集中）", research.project?.sourceInfo || {}); }
    catch { return null; }
  }, [researchStartDraft, research.project?.sourceInfo]);
  const emptyResearchPosition = useMemo(() => snapshotFromSFEN(new Position().sfen, "開始局面", {blackName:"先手",whiteName:"後手"}), []);
  const nextProblemPosition = useMemo(() => {
    if (!nextProblem) return null;
    try { return snapshotFromSFEN(nextProblem.sfen, `${nextProblem.ply}手目（次の一手）`); } catch { return null; }
  }, [nextProblem]);
  const nextProblemFlipped = useMemo(() => nextProblem?.sfen.trim().split(/\s+/)[1] === "w", [nextProblem]);
  const nextReplayPositions = useMemo(() => {
    if (!nextReviewReady || !nextDetails) return [];
    const moves = nextReplay.line === "answer" && nextDetails.answer ? [nextDetails.answer, ...(nextDetails.answerPv || [])] : nextDetails.candidates.find(candidate => candidate.moveUsi === nextDetails.best)?.usiPv || [nextDetails.best];
    return nextMoveVariationPositions(nextDetails.questionSfen, moves);
  }, [nextDetails, nextReviewReady, nextReplay.line]);
  const nextReplayIndex = Math.min(nextReplay.index, Math.max(0, nextReplayPositions.length - 1));
  const stepNextReplay = (delta:number) => setNextReplay(old=>({...old,index:Math.max(0,Math.min(nextReplayPositions.length-1,old.index+delta))}));
  const currentPosition = mode === "next" ? nextReplayPositions[nextReplayIndex] || nextAnswerPosition || nextProblemPosition || normalCurrentPosition : mode === "research" ? !research.project ? emptyResearchPosition : researchDraftPosition || (researchPreview ? researchPreview.positions[researchPreview.index] : null) || researchPosition || emptyResearchPosition : normalCurrentPosition;
  const compactNormalPositions = (items: AnalyzedPosition[]): NormalKifuPosition[] => items.map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last }));
  const restoreNormalPositions = (items: NormalKifuPosition[], blackName?: string, whiteName?: string) => items.map((item) => {
    const snapshot = snapshotFromSFEN(item.sfen, item.move, { blackName, whiteName });
    snapshot.moveUsi = item.moveUsi; snapshot.last = item.last;
    return snapshot;
  });
  const markNormalStateTouched = () => { if (!normalRestoreLoadedRef.current) normalStateTouchedRef.current = true; };
  const updateSelected = (value: string | null) => {
    selectedRef.current = value;
    setSelected(value);
  };
  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);
  useEffect(() => {
    const media = window.matchMedia(NORMAL_COMPACT_QUERY);
    const update = () => {
      setNormalCompact(media.matches);
      if (!media.matches) setNormalMobileSheet(null);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const normalCompactBoard = normalCompact && mode === "normal" && mobileView === "normal-board";
  const normalMobileDialogOpen = normalCompactBoard && normalMobileSheet !== null;
  useLayoutEffect(() => {
    const dialog = normalMobileDialogRef.current;
    if (!normalMobileDialogOpen || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [normalMobileDialogOpen]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const validViews: MobileView[] = ["home", "normal-select", "normal-board", "feature"];
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const isReload = navigation?.type === "reload";
    const state = { ...(window.history.state || {}) };
    const restoreOnReload = !state.shogiInvestigationOrigin && (
      (state.shogiAppMode === "normal" && state.shogiAppView === "normal-board") ||
      (state.shogiAppMode === "settings" && state.shogiAppView === "feature")
    );
    if (isReload) {
      delete state.__tsumePuzzle;
      delete state.shogiInvestigationOrigin;
    }
    const initialView = isReload && !restoreOnReload ? undefined : (state.shogiAppView || state.shogiMobileView) as MobileView | undefined;
    const search = new URLSearchParams(window.location.search);
    const openMyPage = search.get("view") === "mypage";
    const view = openMyPage ? "feature" : initialView && validViews.includes(initialView) ? initialView : "home";
    const initialMode = isReload && !restoreOnReload ? undefined : state.shogiAppMode || state.shogiMobileMode;
    const validModes = ["normal", "research", "tsume", "settings", "information", "next", "pc", "dojo"];
    const restoredMode = openMyPage ? "settings" : validModes.includes(initialMode) ? initialMode : "normal";
    const restoredTab = resolveSettingsTab(openMyPage && search.get("tab") === "strength" ? "strength" : state.shogiSettingsTab, isAdmin);
    mobileViewRef.current = view;
    setMobileView(view);
    setMode(restoredMode);
    if (view === "feature" && restoredMode === "settings") setSettingsTab(restoredTab);
    const restoredState = { ...state, shogiAppView: view, shogiAppMode: restoredMode, shogiSettingsTab: restoredMode === "settings" ? restoredTab : undefined };
    if (openMyPage && (state.shogiAppView !== "feature" || state.shogiAppMode !== "settings")) {
      window.history.replaceState({ ...state, shogiAppView: "home", shogiAppMode: "normal" }, "", "/");
      window.history.pushState(restoredState, "", "/");
    } else {
      window.history.replaceState(restoredState, "", openMyPage ? "/" : window.location.href);
    }
    const onPopState = (event: PopStateEvent) => {
      const next = (event.state?.shogiAppView || event.state?.shogiMobileView) as MobileView | undefined;
      let nextMode = (event.state?.shogiAppMode || event.state?.shogiMobileMode) as typeof mode | undefined;
      // TsumePractice also owns a small history entry for puzzle -> setup.
      // That entry intentionally has no app-level view, so do not turn an
      // internal transition into a navigation to the home screen.
      let view = next && ["home", "normal-select", "normal-board", "feature"].includes(next) ? next : mobileViewRef.current;
      const origin = event.state?.shogiInvestigationOrigin;
      investigationExitRef.current?.();
      const proKifuId = view === "normal-board" && typeof event.state?.shogiProKifu === "string" ? event.state.shogiProKifu : undefined;
      if (!proKifuPopRef.current(proKifuId) && proKifuId) {
        view = "feature";
        nextMode = "information";
        window.history.replaceState({ ...event.state, shogiAppView: view, shogiAppMode: nextMode, shogiProKifu: undefined }, "", window.location.href);
      }
      if (view === "normal-board" && ["next", "tsume", "pc", "dojo"].includes(origin)) {
        // 終了済みの検討にブラウザーの進む操作で戻った場合は、引き継ぎ元を開く。
        view = "feature";
        nextMode = origin;
        window.history.replaceState({ ...event.state, shogiAppView: view, shogiAppMode: nextMode, shogiInvestigationOrigin: undefined }, "", window.location.href);
      }
      mobileViewRef.current = view;
      setMobileView(view);
      if (nextMode && validModes.includes(nextMode)) setMode(nextMode);
      if (view === "feature" && nextMode === "settings") setSettingsTab(resolveSettingsTab(event.state?.shogiSettingsTab, isAdmin));
      if (view === "normal-board" && !proKifuId) setOpenedFrom(previous => previous === "information" ? null : previous);
      setNormalMobileSheet(null);
      if (view === "home") setOpenedFrom(null);
      if (view === "home" || nextMode === "settings") setPracticeReviewProblem(null);

    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isAdmin]);
  const closeResearch = research.close;
  useEffect(() => {
    if (research.saveState === "temporary" && (mode !== "research" || mobileView === "home")) {
      closeResearch();
      setResearchStartDraft(null);
      setResearchPreview(null);
      setPublicResearchReturn(null);
    }
  }, [mode, mobileView, research.saveState, closeResearch]);
  useEffect(() => { const saved = accountStorage.getItem("shogi-board-orientation"); if (saved) setFlipped(saved === "white"); setBoardOrientationLoaded(true); }, []);
  useEffect(() => { if (boardOrientationLoaded) writeBrowserStorage("shogi-board-orientation", flipped ? "white" : "black"); }, [boardOrientationLoaded, flipped]);
  const restoreNormalKifu = (raw: string | null) => {
    try {
      const saved = parseNormalKifuState(raw);
      if (saved) {
        const mainline = restoreNormalPositions(saved.mainline, saved.blackName, saved.whiteName);
        const positions = restoreNormalPositions(saved.positions, saved.blackName, saved.whiteName);
        setMainline(mainline); setPositions(positions); setIndex(saved.index); setIsVariation(saved.isVariation); setLoadedKifuText(saved.text);
        analysisEnabledRef.current = false; analysisContextRef.current = {}; analysisRef.current = {};
        analysisSfenRef.current = positions[saved.index].sfen; setAnalysisSfen(positions[saved.index].sfen);
        setAnalysisEnabled(false); setAnalysis({}); setGraphPoints([]); setBatch({ running: false, current: 0, total: 0 });
        normalSnapshotRef.current = raw;
        setNormalResumeAvailable(true);
        return true;
      }
    } catch {}
    return false;
  };
  useEffect(() => {
    if (!normalStateTouchedRef.current) restoreNormalKifu(accountStorage.getItem(NORMAL_KIFU_STATE_KEY));
    normalRestoreLoadedRef.current = true; setNormalRestoreLoaded(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!normalResumeAvailable || !shouldPersistNormalKifuState({ restored: normalRestoreLoaded, mode, investigation: Boolean(tsumeInvestigation || nextInvestigation) })) return;
    try {
      const first = mainline[0] || positions[0];
      const raw = JSON.stringify({ version: 1, text: loadedKifuText, mainline: compactNormalPositions(mainline), positions: compactNormalPositions(positions), index, isVariation, blackName: first?.blackName, whiteName: first?.whiteName });
      if (raw === normalSnapshotRef.current) return;
      const saved = writeBrowserStorage(NORMAL_KIFU_STATE_KEY, raw);
      if (saved) normalSnapshotRef.current = raw;
      setNormalStorageWarning(saved ? "" : "端末に現在の局面を保存できません。検討は続けられますが、再読み込みすると今回の変更は復元できません。必要な棋譜は「お気に入りに追加」で保存してください。");
    } catch {}
  // compactNormalPositions is a pure serializer defined in this component.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [normalRestoreLoaded, normalResumeAvailable, mode, tsumeInvestigation, nextInvestigation, loadedKifuText, mainline, positions, index, isVariation]);
  useEffect(() => {
    if (mobileView !== "home" && (mode !== "normal" || mobileView !== "normal-select")) return;
    const restore = () => {
      const raw = accountStorage.getItem(NORMAL_KIFU_STATE_KEY);
      if (raw !== normalSnapshotRef.current) restoreNormalKifu(raw);
    };
    window.addEventListener("practice-settings-restored", restore);
    void refreshPracticeSettings().catch(()=>{});
    return () => window.removeEventListener("practice-settings-restored", restore);
  // In-progress board edits are restored only after returning to the menu.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, mobileView]);
  useEffect(() => { const saved = accountStorage.getItem("shogi-settings"); try { const value = saved ? JSON.parse(saved) : {}; const names = accountStorage.getItem("shogi-player-names-v1"); setUserPreferences(parseUserPreferences({...value.userPreferences, ...(names !== null ? {playerName:names} : {})})); if (["last","normal","research","tsume"].includes(value.startupMode)) setStartupMode(value.startupMode); setSoundEnabled(value.soundEnabled === true); setAutoAnalysis(value.autoAnalysis !== false); setShowLastMove(value.showLastMove !== false); setShowCoordinates(value.showCoordinates !== false); if (value.analysisPreset) setAnalysisPreset(value.analysisPreset); if (value.multiPv) setMultiPv(value.multiPv); if ([3,10,30,60,120].includes(value.researchSeconds)) setResearchSeconds(value.researchSeconds); if ([1,3,5,10].includes(value.researchMultiPv)) setResearchMultiPv(value.researchMultiPv); if ([4,8,12,16].includes(value.researchPvLength)) setResearchPvLength(value.researchPvLength); const nextSettings=parseNextMoveAnalysisSettings(value.nextMoveAnalysis); if(nextSettings){setNextMoveAnalysisSeconds(nextSettings.seconds);setNextMoveAnalysisMultiPv(nextSettings.multiPv);} } catch {} finally { setSettingsLoaded(true); } }, [accountDefaults.playerName]);
  useEffect(() => { const restore = () => { const names = accountStorage.getItem("shogi-player-names-v1"); if (names !== null) setUserPreferences(previous => ({...previous, playerName:names})); }; window.addEventListener("practice-settings-restored", restore); return () => window.removeEventListener("practice-settings-restored", restore); }, []);
  useEffect(() => { if (settingsLoaded) setSettingsHydrated(true); }, [settingsLoaded]);
  const normalAutoFlipped = importedBoardFlipped(mainline[0], userPreferences, flipped);
  useEffect(() => {
    if (mode === "normal" && openedFrom !== "information" && settingsHydrated && normalRestoreLoaded && boardOrientationLoaded && !tsumeInvestigation && !nextInvestigation && !pcInvestigationOrigin)
      setFlipped(normalAutoFlipped);
  }, [mode, openedFrom, settingsHydrated, normalRestoreLoaded, boardOrientationLoaded, tsumeInvestigation, nextInvestigation, pcInvestigationOrigin, normalAutoFlipped]);
  useEffect(() => { if(!settingsHydrated)return; const saved = writeBrowserStorage("shogi-settings", JSON.stringify({ userPreferences, startupMode, soundEnabled, autoAnalysis, showLastMove, showCoordinates, analysisPreset, multiPv, researchSeconds, researchMultiPv, researchPvLength, nextMoveAnalysis:{seconds:nextMoveAnalysisSeconds,multiPv:nextMoveAnalysisMultiPv} })); setSettingsSaved(saved); const timer=window.setTimeout(()=>setSettingsSaved(false),900); return ()=>window.clearTimeout(timer); }, [settingsHydrated, userPreferences, startupMode, soundEnabled, autoAnalysis, showLastMove, showCoordinates, analysisPreset, multiPv, researchSeconds, researchMultiPv, researchPvLength, nextMoveAnalysisSeconds, nextMoveAnalysisMultiPv]);
  useEffect(() => { try { const saved = accountStorage.getItem("shogi-next-move-history"); if (saved) setNextHistory(JSON.parse(saved)); } catch {} }, []);
  useEffect(() => { writeBrowserStorage("shogi-next-move-history", JSON.stringify(nextHistory)); }, [nextHistory]);
  useEffect(() => { void accountFetch("/api/next-move-answers", { cache: "no-store" }).then((r) => {if(!r.ok)throw new Error();return r.json();}).then((rows) => { if(!Array.isArray(rows))throw new Error();setNextHistory(Object.fromEntries(rows.map((row) => [row.id, row]))); }).catch(() => setNextHistoryError(true)).finally(()=>setNextHistoryLoaded(true)); }, []);
  useEffect(() => {
    if (mode !== "next" || mobileView !== "feature" || nextKind !== "normal") return;
    const refresh = () => { const generation=++nextProblemsRequest.current;setNextProblemsLoaded(false);void accountFetch("/api/next-move-problems", { cache:"no-store" }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(rows => { if (!Array.isArray(rows)) throw new Error(); if(generation===nextProblemsRequest.current){setStoredNextProblems(rows); setNextProblemsError(false);} }).catch(() => {if(generation===nextProblemsRequest.current)setNextProblemsError(true);}).finally(() => {if(generation===nextProblemsRequest.current)setNextProblemsLoaded(true);}); };
    refresh(); window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [mode, mobileView, nextSetup, nextKind]);
  const playableNextProblems = useMemo<NextProblem[]>(() => {
    const result: NextProblem[] = storedNextProblems.filter((problem) => problem.sourceType === "kifu" && hasRequiredMateProof(problem) && ["advantage-lost", "balanced-to-losing", "swing", "mate-missed", "mated"].includes(problem.extractionCondition || ""));
    return result.filter((problem, index, all) => all.findIndex((other) => other.id === problem.id || other.sfen.trim().replace(/\s+/g, " ") === problem.sfen.trim().replace(/\s+/g, " ")) === index);
  }, [storedNextProblems]);
  const availableNextProblems = useMemo(() => playableNextProblems.filter((problem) => nextStatusFilter === "all" || nextAnswerStatus(nextHistory[problem.id]?.status) === nextStatusFilter),
  [playableNextProblems, nextStatusFilter, nextHistory]);
  const configuredAnalysisDurationMs = () => {
    if (mode === "research") return researchSeconds * 1000;
    const seconds = Number(analysisPreset);
    return [30, 60, 120].includes(seconds) ? seconds * 1_000 : 60_000;
  };
  const refreshEngineInfo = async () => { try { const response = await accountFetch("/api/engine-info", { cache: "no-store" }); if (!response.ok) throw new Error(); setEngineInfo(await response.json()); } catch { setEngineInfo(null); } };
  useEffect(() => { if (mode === "settings") void refreshEngineInfo(); }, [mode]);
  // 棋譜履歴はサーバーに本体があり、ここに含めると毎回1MB超を送ってしまうため除く
  const backupSettings = useCallback(() => Object.fromEntries(accountStorage.keys().filter((key) => (key.startsWith("shogi-") || key.startsWith("research:")) && key !== KIFU_HISTORY_KEY && !/token|secret|password|credential|api.?key|auth/i.test(key)).map((key) => [key, accountStorage.getItem(key)])), []);
  useEffect(() => {
    if (!settingsHydrated) return;
    const timer = window.setTimeout(() => {
      void accountFetch("/api/backups/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(backupSettings()) }).catch(() => undefined);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [settingsHydrated, backupSettings, userPreferences, flipped, startupMode, soundEnabled, autoAnalysis, showLastMove, showCoordinates, analysisPreset, multiPv, nextMoveAnalysisSeconds, nextMoveAnalysisMultiPv, normalRestoreLoaded, loadedKifuText, mainline, positions, index, isVariation, nextHistory, research.project?.id, research.selectedNode?.id]);
  const loadBackups = async () => {
    const statusRequest = accountFetch("/api/backups/status", { cache: "no-store" }).then(async (response) => { if (response.ok) setBackupStatus(await response.json()); }).catch(() => undefined);
    const listResponse = await accountFetch("/api/backups", { cache: "no-store" });
    if (!listResponse.ok) throw new Error("バックアップ一覧を取得できませんでした。");
    setBackupList(await listResponse.json());
    await statusRequest;
  };
  const createBackup = async () => { setBackupBusy(true); try { const response = await accountFetch("/api/backups", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ settings:backupSettings() }) }); if (!response.ok) throw new Error((await response.json()).error || "バックアップを作成できませんでした。"); const result=await response.json(); await loadBackups(); const file=await accountFetch(`/api/backups/${encodeURIComponent(result.name)}`); if (!file.ok) throw new Error("バックアップは作成されましたが、ダウンロードできませんでした。"); const blob=await file.blob(); const link=document.createElement("a"); link.href=URL.createObjectURL(blob); link.download=result.name; link.click(); URL.revokeObjectURL(link.href); setNotice(`バックアップを作成しました: ${result.name}`); } catch (cause) { setError(cause instanceof Error ? cause.message : "バックアップを作成できませんでした。"); } finally { setBackupBusy(false); } };
  const restoreBackup = async (file: File) => { setBackupBusy(true); try { const data=JSON.parse(await file.text()); const expected=window.prompt(`復元対象: ${data.createdAt || "不明"}\n件数: ${JSON.stringify(data.counts || {})}\n復元する場合は「復元」と入力してください。`); if(expected!=="復元") return; const response=await accountFetch("/api/backups", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ action:"restore", data, name:file.name, settings:backupSettings() }) }); if (!response.ok) throw new Error((await response.json()).error || "復元できませんでした。"); const result=await response.json(); for(const [key,value] of Object.entries(result.settings || {})){if(typeof value==="string")accountStorage.setItem(key,value);} await fetchKifuHistory(); await fetchSavedKifu(); await research.refresh(); updateSelected(null); setAnalysis({}); setNotice("復元しました。最新データを再取得しました。"); } catch (cause) { setError(cause instanceof Error ? cause.message : "復元できませんでした。"); } finally { setBackupBusy(false); } };
  const cancelBatch = useCallback(() => {
    batchRun.current += 1;
    if (batchTimer.current) clearTimeout(batchTimer.current);
    batchTimer.current = null;
    batchRequest.current = null;
    batchOnError.current = null;
    pendingGraphReview.current = null;
    if (pendingAnalysisRequestRef.current?.context?.purpose === "kifu-graph") pendingAnalysisRequestRef.current = null;
    setBatch((old) => ({ ...old, running: false }));
  }, []);

  const cacheKifuHistory = (items: KifuHistoryItem[]) => {
    // Server-backed history can be replayed from text; do not duplicate every position locally.
    writeBrowserStorage(KIFU_HISTORY_KEY, JSON.stringify(items.map((item) => ({ ...item, positions: undefined }))));
  };

  const fetchKifuHistory = async (): Promise<KifuHistoryItem[]> => {
    if (historyFetchRef.current) return historyFetchRef.current;
    const pending = (async () => {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 8_000);
      try {
        // no-cache: 再読み込み時もブラウザが保存済みの履歴をETagで再検証し、変化がなければ再ダウンロードしない
        const response = await accountFetch(KIFU_HISTORY_API, {cache:"no-cache",signal:controller.signal,
          headers:historyCacheRef.current.etag ? {"If-None-Match":historyCacheRef.current.etag} : {}});
        if (response.status === 304) {
          setError(old => old === HISTORY_OFFLINE_NOTICE ? "" : old);
          return historyCacheRef.current.items;
        }
        if (!response.ok) throw new Error("履歴を取得できませんでした。");
        const saved = await response.json();
        if (!Array.isArray(saved)) throw new Error("履歴データの形式が不正です。");
        setError(old => old === HISTORY_OFFLINE_NOTICE ? "" : old);
        historyCacheRef.current = {etag:response.headers.get("etag") || "",items:saved};
        const unsent = readPendingHistory();
        setKifuHistory([...unsent,...saved.filter(item=>!unsent.some(pending=>pending.id===item.id || pending.fingerprint && pending.fingerprint===item.fingerprint))]);
        cacheKifuHistory(saved);
        return saved as KifuHistoryItem[];
      } finally { window.clearTimeout(timeout); }
    })();
    historyFetchRef.current = pending;
    try { return await pending; } finally { historyFetchRef.current = null; }
  };

  const uploadHistoryItem = async (item: KifuHistoryItem) => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await accountFetch(KIFU_HISTORY_API, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Prefer": "return=minimal" },
        body: JSON.stringify(item),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => null);
        throw new Error(detail?.error || `履歴の保存に失敗しました。（HTTP ${response.status}）`);
      }
      const saved = await response.json();
      if (Array.isArray(saved)) {
        setKifuHistory(saved);
        cacheKifuHistory(saved);
      } else if (saved?.saved !== true) throw new Error("履歴の保存完了を確認できませんでした。");
      return saved;
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const editHistoryMetadata = async (id: string, metadata: HistoryMetadata) => {
    const response = await accountFetch(KIFU_HISTORY_API, {method:"PATCH", headers:{"Content-Type":"application/json"}, body:JSON.stringify({id,...metadata})});
    const saved = await response.json();
    if (!response.ok) throw new Error(saved.error || "変更を保存できませんでした。");
    if (!Array.isArray(saved)) throw new Error("保存完了を確認できませんでした。");
    historyCacheRef.current = {etag:"",items:saved};
    setKifuHistory(saved);
    cacheKifuHistory(saved);
  };

  const deleteHistoryItem = async (id: string) => {
    const response = await accountFetch(KIFU_HISTORY_API, {method:"DELETE", headers:{"Content-Type":"application/json"}, body:JSON.stringify({id})});
    const saved = await response.json();
    if (!response.ok || !Array.isArray(saved)) throw new Error(saved.error || "削除できませんでした。");
    removePendingHistory(id);
    historyCacheRef.current = {etag:"",items:saved};
    setKifuHistory(saved);
    cacheKifuHistory(saved);
  };

  const readLocalHistory = (key: string) => {
    try {
      const saved = JSON.parse(accountStorage.getItem(key) || "[]");
      return Array.isArray(saved) ? saved as KifuHistoryItem[] : [];
    } catch {
      return [];
    }
  };

  const readPendingHistory = () => Array.from(new Map([
    ...readLocalHistory(KIFU_HISTORY_PENDING_KEY).map((item) => [item.id, item] as const),
    ...Array.from(pendingHistoryRef.current.entries()),
  ]).values());
  const removePendingHistory = (id: string) => {
    pendingHistoryRef.current.delete(id);
    const remaining = readPendingHistory().filter((item) => item.id !== id);
    if (remaining.length) writeBrowserStorage(KIFU_HISTORY_PENDING_KEY, JSON.stringify(remaining));
    else try { accountStorage.removeItem(KIFU_HISTORY_PENDING_KEY); } catch {}
  };

  const deferHistoryRetry = () => {
    const failures = historyRetryRef.current.failures + 1;
    historyRetryRef.current = {failures,nextAttemptAt:Date.now()+Math.min(60_000,3_000*2**Math.min(failures-1,5))};
  };

  const synchronizeKifuHistory = async (): Promise<KifuHistoryItem[]> => {
    if (historySyncRef.current) return historySyncRef.current;
    const sync = (async () => {
      const localItems = readLocalHistory(KIFU_HISTORY_KEY);
      const pendingItems = readPendingHistory();
      const serverItems = await fetchKifuHistory();
      const serverIds = new Set(serverItems.map((item) => item.id));
      const pendingIds = new Set(pendingItems.map((item) => item.id));
      const combined = [...pendingItems, ...serverItems, ...localItems].sort((a, b) => Number(containsReplacement(a.text)) - Number(containsReplacement(b.text))).filter((item, index, items) =>
        items.findIndex((candidate) => candidate.id === item.id) === index
      );
      for (const item of [...combined].reverse()) {
        if (batchHistoryUploads.current.has(item.id)) continue;
        let enriched = item;
        if (containsReplacement(item.text)) continue;
        const needsRepair = !item.fingerprint || !item.playerResult || !item.blackStrategy || !item.whiteStrategy || !item.positions?.length || containsReplacement(item.blackName) || containsReplacement(item.whiteName) || containsReplacement(item.blackStrategy) || containsReplacement(item.whiteStrategy) || containsReplacement(item.positions);
        if (item.opening?.version !== OPENING_RULE_VERSION || needsRepair) {
          try {
            const parsed = analyzeKifu(item.text);
            const opening = classifyOpening(parsed);
            const oldAnalysis = new Map((item.positions || []).map((position) => [position.sfen, position.analysis]));
            enriched = needsRepair ? {
              ...item,
              fingerprint: `${parsed[0]?.blackName || ""}|${parsed[0]?.whiteName || ""}|${parsed.length - 1}|${parsed.at(-1)?.sfen || ""}`,
              playerResult: resultForPlayer(item.text, parsed[0]?.blackName, parsed[0]?.whiteName, userPreferences.playerName, parsed),
              blackName: parsed[0]?.blackName,
              whiteName: parsed[0]?.whiteName,
              moves: Math.max(0, parsed.length - 1),
              opening,
        blackStrategy: opening.black,
              whiteStrategy: opening.white,
              positions: parsed.map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last, analysis: oldAnalysis.get(sfen) })),
            } : { ...item, opening, blackStrategy: opening.black, whiteStrategy: opening.white };
          } catch { /* 壊れた旧履歴はサーバー側の文字列比較に任せる */ }
        }
        enriched = applyHistoryMetadata(enriched, item.metadataOverride);
        // サーバーにある履歴を定期的に再POSTすると、別端末の更新と競合する。
        // 同期対象は保留中・サーバー未登録・補完内容が変わった項目だけにする。
        const shouldUpload = pendingIds.has(item.id) || !serverIds.has(item.id) || JSON.stringify(enriched) !== JSON.stringify(item);
        if (!shouldUpload) continue;
        await uploadHistoryItem(enriched);
        removePendingHistory(item.id);
        if (pendingIds.has(item.id)) setError("");
      }
      return fetchKifuHistory();
    })();
    historySyncRef.current = sync;
    try {
      const result = await sync;
      historyRetryRef.current = {failures:0,nextAttemptAt:0};
      return result;
    } catch (cause) {
      deferHistoryRetry();
      throw cause;
    } finally {
      historySyncRef.current = null;
    }
  };

  // Save retries are independent of the history dialog; notifications update other devices immediately.
  useEffect(() => {
    const synchronize = () => { if (navigator.onLine) void synchronizeKifuHistory().catch(() => {}); };
    const pending = readPendingHistory();
    setKifuHistory([...pending,...readLocalHistory(KIFU_HISTORY_KEY).filter(item=>!pending.some(unsent=>unsent.id===item.id))]);
    const refresh = () => { if (document.visibilityState === "visible" && navigator.onLine) void fetchKifuHistory().then(() => {
      historyRetryRef.current = {failures:0,nextAttemptAt:0};
    }).catch(deferHistoryRetry); };
    const resume = () => { if (document.visibilityState === "visible") synchronize(); };
    synchronize();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible" || !navigator.onLine || Date.now() < historyRetryRef.current.nextAttemptAt) return;
      if (readPendingHistory().length) synchronize();
      else if (historyOpen) refresh();
    }, 3_000);
    window.addEventListener("kifu-history-updated", refresh);
    window.addEventListener("online", synchronize);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("kifu-history-updated", refresh);
      window.removeEventListener("online", synchronize);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [historyOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const watchAnalysisStart = (request: PendingAnalysisRequest) => {
    if (analysisStartTimer.current) window.clearTimeout(analysisStartTimer.current);
    if (request.context?.purpose === "kifu-graph") return;
    analysisStartTimer.current = window.setTimeout(() => {
      if (!analysisEnabledRef.current || analysisContextRef.current.requestId !== request.context?.requestId) return;
      if (analysisStartRetries.current++ >= 2) {
        const message = "読み筋を取得できませんでした。検討を始め直してください。";
        pendingAnalysisRequestRef.current = null;
        analysisEnabledRef.current = false;
        setAnalysisEnabled(false);
        setConnectionError("");
        setError(message);
        setStatus(old => ({...old,analyzing:false,phase:"error",message}));
        if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({type:"stop"}));
        return;
      }
      setConnectionError("読み筋を確認できないため、同じ局面の解析へ自動で再接続しています。");
      socket.current?.close(4000, "analysis start timeout");
    }, 8000);
  };
  const connect = useCallback(() => {
    if (disposed.current || socket.current?.readyState === WebSocket.OPEN || socket.current?.readyState === WebSocket.CONNECTING) return;
    if (!navigator.onLine) {
      setStatus({ connected: false, engineConnected: false, analyzing: false, phase: "disconnected", message: "ネットワーク切断" });
      setConnectionError("インターネット接続がありません。回線が復帰すると自動で再接続します。");
      return;
    }
    let sessionId = analysisSessionRef.current;
    if (!sessionId) {
      // Reconnects reuse this page's session. Other tabs must not resume/stop it.
      sessionId ||= typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      analysisSessionRef.current = sessionId;
    }
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${location.host}/ws?userId=${encodeURIComponent(currentBrowserAccount() || "")}&sessionId=${encodeURIComponent(sessionId)}`);
    socket.current = ws;
    const connectingTimeout = window.setTimeout(() => {
      if (socket.current === ws && ws.readyState === WebSocket.CONNECTING) ws.close();
    }, 15_000);
    setStatus((old) => ({ ...old, connected: false, analyzing: false, phase: reconnectAttempts.current ? "reconnecting" : "connecting", message: reconnectAttempts.current ? "再接続中…" : "接続中…" }));
    ws.onopen = () => {
      window.clearTimeout(connectingTimeout);
      if (disposed.current || socket.current !== ws) return;
      reconnectAttempts.current = 0;
      lastServerMessage.current = Date.now();
      heartbeatProbe.current = null;
      setConnectionError("");
      setStatus((old) => ({ ...old, connected: true, phase: "connected", message: "接続済み" }));
      void synchronizeKifuHistory().catch(() => {});
      const pendingAnalysis = pendingAnalysisForConnection(pendingAnalysisRequestRef.current, analysisContextRef.current, analysisSfenRef.current, analysisEnabledRef.current);
      if (pendingAnalysis) {
        watchAnalysisStart(pendingAnalysis);
        ws.send(JSON.stringify(pendingAnalysis));
      } else {
        pendingAnalysisRequestRef.current = null;
        ws.send(JSON.stringify({ type: "resume", sessionId, sfen: analysisSfenRef.current, analyzing: analysisEnabledRef.current, context: analysisContextRef.current }));
      }
      if (heartbeat.current) clearInterval(heartbeat.current);
      if (watchdog.current) clearInterval(watchdog.current);
      heartbeat.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ping", timestamp: Date.now() }));
      }, 10_000);
      watchdog.current = window.setInterval(() => {
        if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        if (document.visibilityState !== "visible") { heartbeatProbe.current = null; return; }
        if (Date.now() - lastServerMessage.current <= 35_000) return;
        // Safari may suspend timers. Confirm with a fresh ping after returning.
        if (heartbeatProbe.current === null) {
          heartbeatProbe.current = Date.now();
          ws.send(JSON.stringify({ type: "ping", timestamp: Date.now() }));
        } else if (Date.now() - heartbeatProbe.current > 10_000) {
          setConnectionError("サーバーから応答がありません。再接続しています。");
          ws.close(4000, "heartbeat timeout");
        }
      }, 5_000);
    };
    ws.onmessage = ({ data }) => {
      if (disposed.current || socket.current !== ws) return;
      lastServerMessage.current = Date.now();
      heartbeatProbe.current = null;
      try {
        const message = JSON.parse(data);
        if (message.type === "kifu-history-updated") {
          window.dispatchEvent(new Event("kifu-history-updated"));
          return;
        }
        const contextMatches = analysisContextMatches(message, analysisContextRef.current);
        const hasCurrentOutput = contextMatches && (!message.sfen || message.sfen === analysisSfenRef.current) && ["analysis","bestmove"].includes(message.type) && hasAnalysisOutput(message);
        const searchFinished = contextMatches && message.type === "status" && (message.timedOut || message.limitReached || message.finished);
        const timedSearchStarted = contextMatches && message.type === "status" && message.analyzing && analysisContextRef.current.purpose && analysisContextRef.current.purpose !== "normal";
        if (hasCurrentOutput || timedSearchStarted || searchFinished || (message.type === "error" && currentAnalysisError(message, analysisContextRef.current))) {
          if (analysisStartTimer.current) window.clearTimeout(analysisStartTimer.current);
          analysisStartTimer.current = null;
          pendingAnalysisRequestRef.current = null;
          if (hasCurrentOutput) analysisStartRetries.current = 0;
        }
        if (message.type === "status" && currentAnalysisError(message, analysisContextRef.current)) {
          const timedOut = Boolean(message.timedOut);
          const limitReached = Boolean(message.limitReached);
          const finished = Boolean(message.finished);
          if (!contextMatches && pendingAnalysisRequestRef.current) {
            setStatus((old) => ({ ...old, connected: true, engineConnected: message.engineConnected ?? message.connected }));
            return;
          }
          setStatus((old) => ({ ...old, connected: true, engineConnected: message.engineConnected ?? message.connected, analyzing: Boolean(message.analyzing), timedOut: message.timedOut === undefined ? old.timedOut : timedOut, limitReached: message.limitReached === undefined ? old.limitReached : limitReached, finished: message.finished === undefined ? old.finished : finished, extended: message.extended === undefined ? old.extended : Boolean(message.extended), durationMs: Number(message.durationMs) || old.durationMs, purpose: message.purpose || old.purpose, phase: message.phase || (message.analyzing ? "analyzing" : "connected"), message: message.message }));
          if (searchFinished) {
            analysisEnabledRef.current = false;
            setAnalysisEnabled(false);
          }
          if (message.phase !== "error") setConnectionError("");
        }
        if (message.type === "analysis" && contextMatches && (!message.sfen || message.sfen === analysisSfenRef.current)) {
          const next = preferMateCandidate(analysisSfenRef.current, { ...analysisRef.current, ...message });
          analysisRef.current = next;
          if (analysisContextRef.current.purpose === "next-move-question") {
            nextQuestionAnalysisRef.current = next;
            setNextDetails((old) => {
              if (!old || old.questionRequestId !== message.requestId || old.questionSfen !== message.sfen) return old;
              const candidates = nextCandidates(old.questionSfen, next, old.answer);
              return { ...old, best: candidates[0]?.moveUsi || old.best, candidates, score: answererScore(next.candidates?.find((candidate: Candidate) => candidate.multipv === 1)?.score, old.questionSfen) || old.score, answerScore: candidates.find((candidate) => candidate.isAnswer)?.score || old.answerScore, candidateStatus: nextCandidateStatus(old.questionSfen, candidates, false) };
            });
          }
          if (!batchTimer.current) setAnalysis(next);
        }
        if (message.type === "bestmove" && !batchTimer.current && contextMatches && (!message.sfen || message.sfen === analysisSfenRef.current)) {
          analysisRef.current = { ...analysisRef.current, ...message, bestmove: message.bestmove };
          if (String(analysisContextRef.current.purpose || "").startsWith("next-move-")) {
            analysisEnabledRef.current = false;
            setAnalysisEnabled(false);
          }
          if (analysisContextRef.current.purpose === "next-move-question") {
            nextQuestionAnalysisRef.current = analysisRef.current;
            nextQuestionCompleteRef.current = true;
            setNextDetails((old) => {
              if (!old || old.questionRequestId !== message.requestId || old.questionSfen !== message.sfen) return old;
              const candidates = nextCandidates(old.questionSfen, analysisRef.current, old.answer);
              return { ...old, best: candidates[0]?.moveUsi || old.best, candidates, score: answererScore(analysisRef.current.candidates?.find((candidate: Candidate) => candidate.multipv === 1)?.score, old.questionSfen) || old.score, answerScore: candidates.find((candidate) => candidate.isAnswer)?.score || old.answerScore, candidateStatus: nextCandidateStatus(old.questionSfen, candidates, true) };
            });
          }
          setAnalysis((old) => preferMateCandidate(analysisSfenRef.current, { ...old, ...message, bestmove: message.bestmove }));
        }
        if (message.type === "error") {
          if (!currentAnalysisError(message, analysisContextRef.current)) return;
          if (batchTimer.current && analysisContextRef.current.purpose === "kifu-graph") {
            batchOnError.current?.();
            return;
          }
          cancelBatch();
          pendingAnalysisRequestRef.current = null;
          analysisEnabledRef.current = false;
          setAnalysisEnabled(false);
          setStatus((old) => ({ ...old, analyzing: false, phase: "error", message: "エラー" }));
          setConnectionError(message.message || "解析中にエラーが発生しました。");
        }
      } catch {
        setConnectionError("サーバーから不正な応答を受信しました。再試行してください。");
      }
    };
    ws.onerror = () => {
      if (!disposed.current && socket.current === ws) setConnectionError("サーバーとの通信に失敗しました。再接続します。");
    };
    ws.onclose = (event) => {
      window.clearTimeout(connectingTimeout);
      if (socket.current !== ws) return;
      if (heartbeat.current) clearInterval(heartbeat.current);
      if (watchdog.current) clearInterval(watchdog.current);
      if (analysisStartTimer.current) window.clearTimeout(analysisStartTimer.current);
      heartbeat.current = null;
      watchdog.current = null;
      heartbeatProbe.current = null;
      socket.current = null;
      if (disposed.current) return;
      if (batchTimer.current && batchRequest.current) pendingAnalysisRequestRef.current = batchRequest.current;
      else cancelBatch();
      reconnectAttempts.current += 1;
      const engineChanged = event?.code === 1012;
      const delay = engineChanged ? 0 : Math.min(15_000, 1_000 * 2 ** Math.min(reconnectAttempts.current - 1, 4));
      setStatus({ connected: false, engineConnected: false, analyzing: false, phase: "reconnecting", message: `再接続中… (${Math.round(delay / 1000)}秒後)` });
      if (!engineChanged) setConnectionError(old => old || "サーバーとの接続が切れました。解析状態を保持したまま自動再接続します。");
      if (reconnect.current) clearTimeout(reconnect.current);
      reconnect.current = window.setTimeout(() => connectRef.current(), delay);
    };
  }, [cancelBatch]); // eslint-disable-line react-hooks/exhaustive-deps
  connectRef.current = connect;

  useEffect(() => {
    disposed.current = false;
    const reconnectNow = () => {
      if (reconnect.current) clearTimeout(reconnect.current);
      reconnect.current = null;
      if (socket.current?.readyState !== WebSocket.OPEN) connectRef.current();
      else if (document.visibilityState === "visible") socket.current.send(JSON.stringify({ type: "resume", sfen: analysisSfenRef.current, analyzing: analysisEnabledRef.current, context: analysisContextRef.current }));
    };
    const onVisibility = () => { if (document.visibilityState === "visible") reconnectNow(); };
    window.addEventListener("online", reconnectNow);
    document.addEventListener("visibilitychange", onVisibility);
    connect();
    return () => {
      disposed.current = true;
      window.removeEventListener("online", reconnectNow);
      document.removeEventListener("visibilitychange", onVisibility);
      if (reconnect.current) clearTimeout(reconnect.current);
      if (heartbeat.current) clearInterval(heartbeat.current);
      if (watchdog.current) clearInterval(watchdog.current);
      if (batchTimer.current) clearTimeout(batchTimer.current);
      if (analysisStartTimer.current) window.clearTimeout(analysisStartTimer.current);
      socket.current?.close();
    };
  }, [connect]);

  const send = (message: object) => {
    if (socket.current?.readyState !== WebSocket.OPEN) {
      setConnectionError("サーバーに接続していません。接続後に解析を自動再開します。");
      connectRef.current();
      return false;
    }
    try {
      socket.current.send(JSON.stringify(message));
      return true;
    } catch {
      socket.current.close();
      setConnectionError("サーバーとの接続が切れました。再接続しています。");
      return false;
    }
  };
  const requestAnalysis = (sfen: string, targetNode?: ResearchNode, targetResearchId?: string, preserve = false, minimumDepth?: number, durationMs?: number, options?: { purpose?: string; multiPv?: number; problemId?: string }) => {
    const node = targetNode || (options?.purpose !== "normal" && mode === "research" && research.selectedNode?.sfen === sfen ? research.selectedNode : undefined);
    const researchId = targetResearchId || research.project?.id;
    const requestDurationMs = durationMs ?? (analysisEnabledRef.current ? analysisDurationRef.current : configuredAnalysisDurationMs());
    const requestId = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
    const purpose = options?.purpose || (mode === "research" && node && researchId ? "research" : undefined);
    const requestContext:AnalysisContext = {
      analysisSessionId: requestId,
      requestId,
      positionKey: positionKeyOf(sfen),
      ...(purpose ? { purpose } : {}),
      ...(mode === "research" && research.saveState === "temporary" ? { temporaryResearch: true } : {}),
      ...(options?.problemId ? { problemId: options.problemId } : {}),
      ...(node&&researchId?{researchId,nodeId:node.id}:{}),
    };
    analysisContextRef.current = requestContext;
    analysisStartRetries.current = 0;
    analysisSfenRef.current = sfen;
    if (!preserve) {
      analysisRef.current = {};
      setAnalysis({});
    }
    setAnalysisSfen(sfen);
    const requestedMultiPv = options?.multiPv ?? (mode === "research" ? researchMultiPv : Number.isInteger(Number(multiPv)) ? Number(multiPv) : undefined);
    const request: PendingAnalysisRequest = { type: "analyze", sfen, context: requestContext, minimumDepth, durationMs: requestDurationMs, multiPv: requestedMultiPv };
    if (purpose === "kifu-graph") batchRequest.current = request;
    pendingAnalysisRequestRef.current = request;
    const connected = socket.current?.readyState === WebSocket.OPEN;
    setStatus(old => ({...old,analyzing:false,phase:connected ? "requesting" : "reconnecting",message:connected ? "解析の開始を依頼しています…" : "接続待ちです。接続後に解析を開始します。"}));
    if (connected) watchAnalysisStart(request);
    send(request);
    return requestContext;
  };
  const startAnalysisAt = (sfen: string, purpose?: string) => {
    cancelBatch();
    analysisDurationRef.current = configuredAnalysisDurationMs();
    analysisEnabledRef.current = true;
    setAnalysisEnabled(true);
    setStatus((old) => ({ ...old, analyzing: true, timedOut: false, limitReached: false, finished: false, extended: false, durationMs: analysisDurationRef.current, purpose: mode === "research" ? "research" : old.purpose, phase: "analyzing", message: "解析中" }));
    setAnalysis({});
    setError("");
    setConnectionError("");
    requestAnalysis(sfen, undefined, undefined, false, undefined, analysisDurationRef.current, purpose ? { purpose } : undefined);
  };
  const startNextProblemAnalysis = (sfen: string, problemId = nextProblem?.id) => {
    cancelBatch();
    send({ type: "stop" });
    nextQuestionAnalysisRef.current = null;
    nextQuestionCompleteRef.current = false;
    analysisDurationRef.current = NEXT_MOVE_PLAY_ANALYSIS_MS;
    // 思考時間終了とbestmove受信は同時ではないため、通信・停止処理の猶予も確保する。
    const deadline = nextMoveAnswerTiming(analysisDurationRef.current).deadline;
    analysisEnabledRef.current = true;
    setAnalysisEnabled(true);
    setStatus((old) => ({ ...old, analyzing: true, timedOut: false, limitReached: false, finished: false, extended: false, durationMs: analysisDurationRef.current, phase: "analyzing", message: "候補手を解析中" }));
    setAnalysis({});
    setError("");
    setConnectionError("");
    const request = requestAnalysis(sfen, undefined, undefined, false, undefined, analysisDurationRef.current, { purpose: "next-move-question", multiPv: 5, problemId });
    nextQuestionRequestRef.current = request?.requestId ? { requestId: request.requestId, sfen, deadline } : null;
    setNextDetails((old) => old ? { ...old, candidates: [], candidateStatus: "analyzing", questionRequestId: request?.requestId || "" } : old);
    if (!request) {
      analysisEnabledRef.current = false;
      setAnalysisEnabled(false);
    }
  };
  const openNextProblem = (problem: NextProblem) => {
    setNextHistoryOpen(false);
    let loaded = false;
    try { loaded = Boolean(snapshotFromSFEN(problem.sfen, `${problem.ply}手目（次の一手）`)); } catch {}
    nextThinkingStartedAt.current = Date.now();
    nextThinkingPausedAt.current = null;
    setNextThinkingElapsed(0);
    setNextProblem({ ...problem });
    setNextQuestionReady(loaded);
    setNextQuestionLoadError(!loaded);
    setNextAnswerPosition(null);
    setNextResult(null);
    setNextDetails(null);
    setNextHint(null);
    setNextHintLoading(false);
    setNextResultDialogOpen(false);
    setNextFlip(null);
    setNextRevealLoading(false);
    setNextReplay({line:"answer",index:1});
    setNextSetup(false);
    updateSelected(null);
    startNextProblemAnalysis(problem.sfen, problem.id);
    const token = ++nextAnswerToken.current;
    nextBackgroundAnswerRef.current = null;
    const preparePlayedMove = () => {
      if (nextAnswerToken.current !== token || mobileViewRef.current !== "feature" || window.history.state?.shogiAppMode !== "next") return;
      const questionRequest = nextQuestionRequestRef.current;
      if (questionRequest?.sfen !== problem.sfen) return;
      if (!nextQuestionCompleteRef.current) {
        if (Date.now() < questionRequest.deadline) window.setTimeout(preparePlayedMove, 200);
        return;
      }
      const answer = problem.playedMove;
      if (!answer || nextQuestionAnalysisRef.current?.candidates?.some(candidate=>candidate.pv[0]===answer && candidate.score && !candidate.score.bound)) return;
      const position = Position.newBySFEN(problem.sfen);
      const move = position?.createMoveByUSI(answer);
      if (!position || !move || !position.isValidMove(move)) return;
      position.doMove(move);
      const sfen = position.getSFEN(Number(problem.sfen.split(" ")[3] || 1)+1);
      const timing = nextMoveAnswerTiming(NEXT_MOVE_PLAY_ANALYSIS_MS);
      analysisEnabledRef.current = true;setAnalysisEnabled(true);
      const request = requestAnalysis(sfen, undefined, undefined, false, undefined, timing.durationMs, {purpose:"next-move-answer",multiPv:1,problemId:problem.id});
      nextBackgroundAnswerRef.current = {questionSfen:problem.sfen,answer,sfen,requestId:request.requestId,...timing};
    };
    window.setTimeout(preparePlayedMove, 200);
  };
  // 出題時の解析（候補5手）が終わるのを待ってから、最善手・実戦の手・最善手より悪い候補手でヒントを作る
  const showNextHint = () => {
    const problem = nextProblem;
    if (!problem || nextResult || nextHintLoading) return;
    if (nextHint?.problemId === problem.id) return;
    const token = nextAnswerToken.current;
    setNextHintLoading(true);
    const build = () => {
      if (nextAnswerToken.current !== token) return;
      const request = nextQuestionRequestRef.current;
      if (!nextQuestionCompleteRef.current && request?.sfen === problem.sfen && Date.now() < request.deadline) { window.setTimeout(build, 200); return; }
      const candidates = [...(nextQuestionAnalysisRef.current?.candidates || [])].sort((a, b) => a.multipv - b.multipv).map((candidate) => ({ move: candidate.pv[0] || "", score: candidate.score && Number.isFinite(candidate.score.value) ? candidate.score : undefined })).filter((candidate) => candidate.move);
      const moves = nextMoveHintMoves({ sfen: problem.sfen, candidates, bestMove: problem.bestMove, playedMove: problem.sourceType === "kifu" ? problem.playedMove : undefined, seed: problem.id });
      setNextHintLoading(false);
      if (moves.length) setNextHint({ problemId: problem.id, moves, visible: true });
      else setError("ヒントを作れませんでした。もう一度お試しください。");
    };
    build();
  };
  const nextHintMoves = nextHint?.visible && !nextResult && nextHint.problemId === nextProblem?.id ? nextHint.moves : [];
  // 解答（2026-11-28）：好手問題・必死問題と同じく、答える前に最善手を見られる。解答を見た問題は不正解として記録する
  const recordNextGiveUp = (problem: NextProblem) => {
    const record = { id: problem.id, problemId: problem.id, sourceType: problem.sourceType, sfen: problem.sfen, ply: problem.ply, status: "不正解", answer: "", answeredAt: new Date().toISOString(), attempts: (nextHistory[problem.id]?.attempts || 0) + 1, revealed: true, ...(nextHint?.problemId === problem.id ? { hintUsed: true } : {}) };
    setNextHistory((old) => ({ ...old, [problem.id]: record }));
    void accountFetch("/api/next-move-answers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record) }).catch(() => {});
  };
  // immediate のときは出題時の解析を待たずに、その時点の結果で解答を出す（自由検討を開くとき）
  const revealNextAnswer = (immediate = false) => {
    const problem = nextProblem;
    if (!problem || nextResult || (nextRevealLoading && !immediate)) return;
    const token = nextAnswerToken.current;
    setNextRevealLoading(true);
    const build = () => {
      if (nextAnswerToken.current !== token) return;
      const request = nextQuestionRequestRef.current;
      if (!immediate && !nextQuestionCompleteRef.current && request?.sfen === problem.sfen && Date.now() < request.deadline) { window.setTimeout(build, 200); return; }
      const analysis = nextQuestionAnalysisRef.current;
      const candidates = nextCandidates(problem.sfen, analysis, "");
      const best = candidates[0]?.moveUsi || problem.bestMove;
      setNextRevealLoading(false);
      setNextDetails({ answer: "", best, score: answererScore(analysis?.candidates?.find((candidate: Candidate) => candidate.multipv === 1)?.score, problem.sfen) || (typeof problem.bestScore === "number" ? { type: "cp" as const, value: problem.bestScore } : undefined), pv: [], candidates, candidateStatus: nextCandidateStatus(problem.sfen, candidates, true), questionSfen: problem.sfen, questionRequestId: "", answerSfen: "" });
      setNextResult("解答"); setNextReplay({ line: "best", index: 1 }); updateSelected(null);
      setNextThinkingElapsed(Date.now() - nextThinkingStartedAt.current);
      recordNextGiveUp(problem);
    };
    build();
  };
  // 自由検討：答える前に開いたときは解答を見たものとして記録し、出題局面から検討する（好手問題・必死問題と同じ）
  const investigateNext = () => {
    if (!nextProblem || nextResult === "判定中") return;
    if (nextResult) { openNextInvestigation(); return; }
    revealNextAnswer(true);
    openNextInvestigation(nextMoveVariationPositions(nextProblem.sfen, []));
  };
  const goToNextProblem = () => { setNextResultDialogOpen(false); nextAnswerToken.current += 1; nextQuestionAnalysisRef.current = null; nextQuestionCompleteRef.current = false; nextQuestionRequestRef.current = null; analysisRef.current = {}; analysisEnabledRef.current = false; setAnalysis({}); chooseNextProblem(); };
  const returnToNextSetup = () => { setNextLibraryOpen(false); setLibrarySelection(null); nextAnswerToken.current += 1; nextQuestionAnalysisRef.current = null; nextQuestionCompleteRef.current = false; nextQuestionRequestRef.current = null; analysisEnabledRef.current = false; setAnalysisEnabled(false); setNextQuestionReady(false); setNextQuestionLoadError(false); setAnalysis({}); send({ type: "stop" }); setNextAnswerPosition(null); setNextSetup(true); setNextProblem(null); setNextResult(null); setNextDetails(null); updateSelected(null); };
  const chooseNextProblem = () => {
    const draw = drawNextProblem(availableNextProblems, nextDrawStateRef.current);
    nextDrawStateRef.current = draw.state;
    if (draw.problem) openNextProblem(draw.problem);
  };
  const start = () => startAnalysisAt(currentPosition.sfen);
  const continueAnalysis = () => {
    const node = research.selectedNode?.sfen === currentPosition.sfen ? research.selectedNode : undefined;
    const completedDepth = analysis.candidates?.find((candidate) => candidate.multipv === 1)?.depth ?? analysis.depth;
    analysisEnabledRef.current = true;
    setAnalysisEnabled(true);
    setStatus((old) => ({ ...old, analyzing: true, timedOut: false, limitReached: false, finished: false, extended: false, durationMs: analysisDurationRef.current, phase: "analyzing", message: "追加解析中…" }));
    setError("");
    setConnectionError("");
    analysisDurationRef.current = Math.min(600_000, analysisDurationRef.current + 60_000);
    requestAnalysis(currentPosition.sfen, node, research.project?.id, true, completedDepth, analysisDurationRef.current);
  };
  const continueResearchAnalysis = () => {
    if (analysisEnabledRef.current || mode !== "research" || !research.project || !research.selectedNode) return;
    analysisEnabledRef.current = true;
    setAnalysisEnabled(true);
    setStatus((old) => ({ ...old, analyzing: true, timedOut: false, limitReached: false, finished: false, extended: true, durationMs: userPreferences.researchExtendedMinutes * 60_000, purpose: "research-extended", phase: "analyzing", message: `追加解析中（最大${userPreferences.researchExtendedMinutes}分）` }));
    setError("");
    setConnectionError("");
    // Keep the last useful PV visible. USI starts a new go at this position;
    // the engine hash is reused, but this is not a guaranteed depth continuation.
    const completedDepth = analysisSfenRef.current === research.selectedNode.sfen
      ? analysis.candidates?.find((candidate) => candidate.multipv === 1)?.depth ?? analysis.depth
      : undefined;
    requestAnalysis(research.selectedNode.sfen, research.selectedNode, research.project.id, true, completedDepth, userPreferences.researchExtendedMinutes * 60_000, { purpose: "research-extended" });
  };
  const stop = () => {
    if (analysisStartTimer.current) window.clearTimeout(analysisStartTimer.current);
    const shouldSendStop = analysisEnabledRef.current || Boolean(pendingAnalysisRequestRef.current) || status.analyzing;
    pendingAnalysisRequestRef.current = null;
    analysisEnabledRef.current = false;
    setAnalysisEnabled(false);
    if (shouldSendStop) send({ type: "stop" });
  };
  const analyzeChangedPosition = (sfen: string, node?: ResearchNode) => {
    if (researchStartDraft) { analysisSfenRef.current = sfen; return; }
    if (analysisSfenRef.current === sfen && (!node || (analysisContextRef.current.nodeId === node.id && analysisContextRef.current.researchId === research.project?.id))) return;
    if (analysisEnabledRef.current && autoAnalysis) requestAnalysis(sfen, node, undefined, false, undefined, analysisDurationRef.current);
    else if ((mode === "normal" || status.limitReached || status.timedOut || status.finished) && autoAnalysis) startAnalysisAt(sfen);
    else {
      if (analysisEnabledRef.current) stop();
      pendingAnalysisRequestRef.current = null;
      analysisContextRef.current = {};
      analysisSfenRef.current = sfen;
      setAnalysisSfen(sfen);
      analysisRef.current = {};
      setAnalysis({});
    }
  };
  const researchAnalysisEnded = Boolean(status.limitReached || status.finished);
  const researchAnalysisActionLabel = analysisEnabled ? "■ 検討停止" : researchAnalysisEnded ? "＋ 追加解析" : "▶ AI検討";
  const researchAnalysisAction = () => analysisEnabled ? stop() : researchAnalysisEnded ? continueResearchAnalysis() : start();
  const researchAnalysisState = analysisEnabled
    ? status.extended ? `追加解析中／最大${Math.round((status.durationMs || userPreferences.researchExtendedMinutes * 60_000)/60_000)}分` : `${status.phase === "analyzing" ? "解析中" : "準備中"}／上限${Math.round((status.durationMs || analysisDurationRef.current) / 1000)}秒`
    : researchAnalysisEnded ? `${status.extended ? "追加終了" : "解析終了"}／最大${userPreferences.researchExtendedMinutes}分`
      : status.phase === "error" ? "解析エラー" : "";
  const restoreNormalBeforeInvestigation = () => {
    const previous = normalBeforeInvestigationRef.current;
    if (!previous) return null;
    setMainline(previous.mainline);
    setPositions(previous.positions);
    setIndex(previous.index);
    setIsVariation(previous.isVariation);
    updateSelected(previous.selected);
    setFlipped(previous.flipped);
    setAnalysis(previous.analysis);
    analysisRef.current = previous.analysis;
    setAnalysisSfen(previous.analysisSfen);
    analysisSfenRef.current = previous.analysisSfen;
    analysisContextRef.current = previous.analysisContext;
    setGraphPoints(previous.graphPoints);
    setNotice(previous.notice);
    setError(previous.error);
    normalBeforeInvestigationRef.current = null;
    return previous;
  };
  const closeTsumeInvestigation = (nextMode: "normal" | "research" | "tsume") => {
    stop();
    const previous=restoreNormalBeforeInvestigation();
    setTsumeInvestigation(null);
    if(nextMode === "tsume") mobileNavigate("feature", "tsume");
    else setMode(nextMode);
    setPendingPromotion(null);
    if(nextMode==="normal"&&previous?.analysisEnabled){
      startAnalysisAt(previous.analysisSfen);
      setNotice(previous.notice);
    }
  };
  const openTsumeInvestigation = (snapshot:TsumeAnalysisSnapshot) => {
    try {
      const sourceInfo={blackName:snapshot.blackName,whiteName:snapshot.whiteName};
      const history=snapshot.positions.map((item)=>{
        const position=snapshotFromSFEN(item.sfen,item.moveDisplay,sourceInfo);
        position.moveUsi=item.moveUsi;position.last=item.last;
        return position;
      });
      if(!history.length||positionKeyOf(history.at(-1)!.sfen)!==positionKeyOf(snapshot.currentSfen))throw new Error("invalid tsume snapshot");
      normalBeforeInvestigationRef.current = {mainline,positions,index,isVariation,selected,flipped,analysis:analysisRef.current,analysisEnabled:analysisEnabledRef.current,analysisSfen:analysisSfenRef.current,analysisContext:{...analysisContextRef.current},graphPoints,notice,error};
      setMainline(history);
      setPositions(history);
      setIndex(Math.max(0,Math.min(history.length-1,snapshot.currentIndex)));
      setIsVariation(false);
      updateSelected(null);
      setPendingPromotion(null);
      setError("");
      setGraphPoints([]);
      setFlipped(snapshot.boardFlipped);
      setNotice(`詰将棋 #${snapshot.problemId.slice(-6)} の${snapshot.currentIndex}手目を検討中です。`);
      setTsumeInvestigation(snapshot);
      mobileNavigate("normal-board", "normal", "tsume");
      startAnalysisAt(snapshot.currentSfen, "normal");
    } catch {
      setError("詰将棋の局面を検討画面で開けませんでした。");
    }
  };
  const openNextInvestigation = (historyOverride?:AnalyzedPosition[], boardFlippedOverride=nextFlip ?? nextProblemFlipped) => {
    if (!historyOverride && (!nextDetails || !nextResult || nextResult === "判定中")) return;
    try {
      const history = historyOverride ?? (nextReplayPositions.length
        ? nextReplayPositions
        : nextDetails?.answer
          ? nextMoveReviewPositions(nextDetails.questionSfen, nextDetails.answer, nextDetails.answerSfen)
          : nextMoveVariationPositions(nextDetails!.questionSfen, []));
      if(!history.length)throw new Error("検討する局面がありません。");
      const targetIndex = !historyOverride && nextReplayPositions.length ? nextReplayIndex : history.length - 1;
      normalBeforeInvestigationRef.current = {mainline,positions,index,isVariation,selected,flipped,analysis:analysisRef.current,analysisEnabled:analysisEnabledRef.current,analysisSfen:analysisSfenRef.current,analysisContext:{...analysisContextRef.current},graphPoints,notice,error};
      nextAnswerToken.current += 1;
      if(!historyOverride)setNextDetails((old) => old ? { ...old, candidateStatus: nextCandidateStatus(old.questionSfen, old.candidates, true) } : old);
      setFlipped(boardFlippedOverride);
      setMainline(history); setPositions(history); setIndex(targetIndex); setIsVariation(false);
      updateSelected(null); setPendingPromotion(null); setGraphPoints([]); setNotice(""); setError("");
      setNextInvestigation(true);
      mobileNavigate("normal-board", "normal", "next");
      startAnalysisAt(history[targetIndex].sfen, "normal");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "自由検討を開けませんでした。"); }
  };
  const returnToNextProblem = () => {
    stop();
    restoreNormalBeforeInvestigation();
    setNextInvestigation(false);
    setStatus((old) => ({ ...old, analyzing: false, finished: true, phase: "connected", message: "解析終了" }));
    setPendingPromotion(null);
    mobileNavigate("feature", "next");
  };
  const openPcMatchInvestigation = (history: PcMatchPosition[], selectedIndex: number, player: Color, boardFlipped: boolean) => {
    try {
      markNormalStateTouched();
      const sourceInfo = { blackName: player === Color.BLACK ? "あなた" : "PC", whiteName: player === Color.WHITE ? "あなた" : "PC" };
      const imported = history.map((item) => {
        const position = snapshotFromSFEN(item.sfen, item.move, sourceInfo);
        position.moveUsi = item.moveUsi;
        position.last = item.last;
        return position;
      });
      if (!imported.length || selectedIndex < 0 || selectedIndex >= imported.length) throw new Error("invalid PC match history");
      if (mode !== "pc" && mode !== "dojo") return;
      setPcInvestigationOrigin(mode);
      setTsumeInvestigation(null);
      setMainline(imported); setPositions(imported); setIndex(selectedIndex); setIsVariation(false);
      updateSelected(null); setPendingPromotion(null); setGraphPoints([]); setBatch({ running: false, current: 0, total: 0 });
      setLoadedKifuText(""); setNormalResumeAvailable(true); setFlipped(boardFlipped);
      setError(""); setNotice("対局の棋譜を開きました。");
      mobileNavigate("normal-board", "normal", mode);
      startAnalysisAt(imported[selectedIndex].sfen, "normal");
    } catch {
      setError("PC対戦の棋譜を検討画面で開けませんでした。");
    }
  };
  useLayoutEffect(() => {
    investigationExitRef.current = tsumeInvestigation || nextInvestigation || pcInvestigationOrigin ? () => {
      stop();
      restoreNormalBeforeInvestigation();
      setTsumeInvestigation(null);
      setNextInvestigation(false);
      setPcInvestigationOrigin(null);
      setPendingPromotion(null);
      moveBusyRef.current = false;
    } : null;
  });
  useEffect(() => {
    const node=research.selectedNode;
    if(mode!=="research"||!node||analysisContextRef.current.nodeId===node.id)return;
    setResearchPreview(null);updateSelected(null);analysisRef.current={};setAnalysis({});analysisContextRef.current={};
    analyzeChangedPosition(node.sfen, node);
  // Node changes normally update the analysis context in chooseResearchNode. This also covers server-driven selection changes after deletion.
  },[mode,research.selectedNode?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const retryConnection = () => {
    if (analysisStartTimer.current) clearTimeout(analysisStartTimer.current);
    analysisStartTimer.current = null;
    if (mode === "research" && research.selectedNode && !researchStartDraft) {
      startAnalysisAt(research.selectedNode.sfen);
      return;
    }
    if (mode === "normal" && status.phase === "error") {
      startAnalysisAt(analysisSfenRef.current);
      return;
    }
    setConnectionError("");
    reconnectAttempts.current = 0;
    if (reconnect.current) clearTimeout(reconnect.current);
    reconnect.current = null;
    if (socket.current) { const old = socket.current; socket.current = null; old.close(); }
    window.setTimeout(() => connectRef.current(), 0);
  };
  const retryConnectionRef = useRef(retryConnection);
  retryConnectionRef.current = retryConnection;
  useEffect(() => {
    reportAnalysisConnection(connectionError, () => retryConnectionRef.current());
    return () => reportAnalysisConnection("", () => {});
  }, [connectionError, reportAnalysisConnection]);

  const makeKifuHistoryItem = (text: string, result: AnalyzedPosition[], source?: string, manualId?: string): KifuHistoryItem => {
    const normalized = text.replace(/\r\n?/g, "\n").trim();
    const opening = classifyOpening(result);
    const fingerprint = `${manualId ? `${manualId}|` : ""}${result[0]?.blackName || ""}|${result[0]?.whiteName || ""}|${result.length - 1}|${result.at(-1)?.sfen || ""}`;
    return {
        id: manualId || `game:${fingerprint}`,
        text: normalized,
        savedAt: Date.now(),
        blackName: result[0]?.blackName,
        whiteName: result[0]?.whiteName,
        moves: Math.max(0, result.length - 1),
        source,
        fingerprint,
        playerResult: resultForPlayer(normalized, result[0]?.blackName, result[0]?.whiteName, userPreferences.playerName, result),
        opening,
        blackStrategy: opening.black,
        whiteStrategy: opening.white,
        positions: result.map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last })),
    };
  };

  const queueKifuHistory = (items: KifuHistoryItem[]) => {
    for (const item of items) pendingHistoryRef.current.set(item.id, item);
    const pendingSaved = writeBrowserStorage(KIFU_HISTORY_PENDING_KEY, JSON.stringify(readPendingHistory()));
    const ids = new Set(items.map(item => item.id));
    const texts = new Set(items.map(item => item.text));
    const fingerprints = new Set(items.map(item => item.fingerprint));
    setKifuHistory(old => [...items, ...old.filter(item => !ids.has(item.id) && !texts.has(item.text) && !fingerprints.has(item.fingerprint))]);
    return pendingSaved;
  };

  const saveKifuHistory = async (text: string, result: AnalyzedPosition[], source?: string, manualId?: string) => {
    const item = makeKifuHistoryItem(text, result, source, manualId);
    const pendingSaved = queueKifuHistory([item]);
    try {
      await uploadHistoryItem(item);
      removePendingHistory(item.id);
      setError("");
      return true;
    } catch (cause) {
      const detail = cause instanceof Error && cause.name !== "AbortError" ? ` ${cause.message}` : "";
      setError(pendingSaved
        ? `棋譜は読み込めました。履歴は未送信ですが、通信が戻ると自動で再送します。${detail}`
        : `棋譜は読み込めましたが、履歴は未送信です。画面を開いたままにしてください。自動で再送します。${detail}`);
      return false;
    }
  };

  const openHistory = async () => {
    setHistoryLoading(true);
    setHistoryLoadError("");
    setHistoryOpen(true);
    try {
      await synchronizeKifuHistory();
    } catch {
      setHistoryLoadError(HISTORY_OFFLINE_NOTICE);
    } finally { setHistoryLoading(false); }
  };

  const fetchSavedKifu = async () => {
    const response = await accountFetch(SAVED_KIFU_API, { cache: "no-store" });
    if (!response.ok) throw new Error("保存棋譜を取得できませんでした。");
    const saved = await response.json();
    if (!Array.isArray(saved)) throw new Error("保存棋譜の形式が不正です。");
    setSavedKifu(saved);
    return saved as SavedKifuItem[];
  };

  const openSavedKifu = async (opener?: HTMLElement | null) => {
    if (opener) savedKifuOpenerRef.current = opener;
    setSavedKifuLoading(true);
    setSavedKifuError("");
    setSavedKifuOpen(true);
    setNotice("");
    try {
      await fetchSavedKifu();
    } catch (cause) {
      setSavedKifuError(cause instanceof Error ? cause.message : "保存棋譜を取得できませんでした。");
    } finally { setSavedKifuLoading(false); }
  };

  const closeSavedKifu = () => {
    setSavedKifuOpen(false);
    const opener = savedKifuOpenerRef.current;
    savedKifuOpenerRef.current = null;
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  };

  const openSaveKifuDialog = () => {
    let tags: string[] = [];
    try {
      const opening = classifyOpening(positions);
      const side = playerSide(positions[0], userPreferences.playerName);
      tags = side ? opening.sides[side === "black" ? "white" : "black"].tags : Array.from(new Set([...opening.sides.black.tags, ...opening.sides.white.tags]));
      if (tags.length > 1) tags = tags.filter(tag => tag !== "不明");
    } catch { /* 編集された局面は手動でタグを設定します。 */ }
    setSaveKifuTags(tags);
    setSaveKifuTagInput("");
    setSaveKifuTagError("");
    setSaveKifuDialogOpen(true);
  };

  const saveCurrentKifu = async () => {
    if (savingKifu) return;
    let tags: string[];
    try { tags = validateSavedKifuTags(Array.from(new Set([...saveKifuTags, ...parseSavedKifuTags(saveKifuTagInput)]))); }
    catch (cause) { setSaveKifuTagError(cause instanceof Error ? cause.message : "タグを確認してください。"); return; }
    setSavingKifu(true);
    setError("");
    setNotice("");
    const blackName = positions[0]?.blackName;
    const whiteName = positions[0]?.whiteName;
    const savedAt = Date.now();
    const item: SavedKifuItem = {
      id: typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `saved:${savedAt}:${Math.random().toString(36).slice(2)}`,
      title: `${blackName || "先手"} 対 ${whiteName || "後手"}`,
      tags,
      savedAt,
      blackName,
      whiteName,
      positions: positions.map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last })),
    };
    try {
      const response = await accountFetch(SAVED_KIFU_API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(item),
      });
      if (!response.ok) throw new Error("検討棋譜をお気に入りに追加できませんでした。");
      const saved = await response.json();
      if (!Array.isArray(saved) || !saved.some((entry: SavedKifuItem) => entry.id === item.id && JSON.stringify(entry.tags) === JSON.stringify(tags))) {
        throw new Error("棋譜情報を保存できませんでした。もう一度保存してください。");
      }
      setSavedKifu(saved);
      setNotice(`${positions.length - 1}手の検討棋譜をお気に入りに追加しました。`);
      setSaveKifuDialogOpen(false);
    } catch (cause) {
      setSaveKifuTagError(cause instanceof Error ? cause.message : "検討棋譜をお気に入りに追加できませんでした。");
    } finally {
      setSavingKifu(false);
    }
  };

  const orientImportedKifu = (position: Pick<AnalyzedPosition, "blackName" | "whiteName">) => {
    setFlipped(current => importedBoardFlipped(position, userPreferences, current));
  };
  const loadSavedKifu = (item: SavedKifuItem) => {
    stop();
    try {
      markNormalStateTouched();
      const restored = item.positions.map((position) => {
        const snapshot = snapshotFromSFEN(position.sfen, position.move, {
          blackName: item.blackName,
          whiteName: item.whiteName,
        });
        snapshot.last = position.last;
        snapshot.moveUsi = position.moveUsi;
        return snapshot;
      });
      if (!restored.length) throw new Error("保存棋譜に局面がありません。");
      orientImportedKifu(restored[0]);
      setMainline(restored);
      setPositions(restored);
      setIndex(importedPositionIndex(restored.length, userPreferences.importPosition, kifuStartPosition(restored)));
      setIsVariation(false);
      setGraphPoints([]);
      setBatch({ running: false, current: 0, total: 0 });
      setAnalysis({});
      updateSelected(null);
      setSavedKifuOpen(false);
      setError("");
      setNotice("保存した検討棋譜を読み込みました。");
      setLoadedKifuText("");
      setNormalResumeAvailable(true);
      if (mobileViewRef.current !== "normal-select" && isMobile) mobileNavigate("normal-board", "normal");
      if (mobileViewRef.current !== "normal-select") startAnalysisAt(restored[importedPositionIndex(restored.length, userPreferences.importPosition, kifuStartPosition(restored))].sfen);
    } catch {
      setError("保存した検討棋譜を読み込めませんでした。");
    }
  };

  const updateSavedKifuMetadata = async (item: SavedKifuItem, metadata: HistoryMetadata) => {
    metadata = validateHistoryMetadata(metadata);
    const tags = metadata[playerSide(metadata, userPreferences.playerName) === "black" ? "whiteTags" : "blackTags"];
    const updated = { ...item, ...applyHistoryMetadata(item, metadata), title: `${metadata.blackName} 対 ${metadata.whiteName}`, tags };
    const response = await accountFetch(SAVED_KIFU_API, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updated),
    });
    if (!response.ok) throw new Error("棋譜情報を変更できませんでした。");
    const saved = await response.json();
    if (!Array.isArray(saved) || !saved.some((entry: SavedKifuItem) => entry.id === item.id && JSON.stringify(entry.metadataOverride) === JSON.stringify(metadata))) {
      throw new Error("棋譜情報を保存できませんでした。もう一度保存してください。");
    }
    setSavedKifu(saved);
    setNotice("棋譜情報を変更しました。");
  };

  const deleteSavedKifu = async (item: SavedKifuItem, confirmed = false) => {
    if (!confirmed && !window.confirm(`「${item.title}」を削除しますか？`)) return;
    setError("");
    setNotice("");
    const response = await accountFetch(`${SAVED_KIFU_API}?id=${encodeURIComponent(item.id)}`, { method: "DELETE" });
    if (!response.ok) throw new Error("保存棋譜を削除できませんでした。");
    const saved = await response.json();
    if (!Array.isArray(saved) || saved.some((entry: SavedKifuItem) => entry.id === item.id)) {
      throw new Error("保存棋譜を削除できませんでした。");
    }
    setSavedKifu(saved);
    setNotice("保存棋譜を削除しました。");
  };

  const applyKifu = (text: string, invalidMessage?: string, options: { save?: boolean; source?: string; pro?: boolean; parsed?: AnalyzedPosition[] } = {}) => {
    try {
      stop();
      markNormalStateTouched();
      if (text.includes("\uFFFD")) throw new Error("置換文字を含む棋譜は保存できません。元の棋譜をUTF-8またはCP932で再読込してください。");
      const result = options.parsed ?? analyzeKifu(text);
      const middleIndex = options.pro ? 0 : importedPositionIndex(result.length, userPreferences.importPosition, kifuStartPosition(result));
      if (options.pro) setFlipped(false); else orientImportedKifu(result[0]);
      setMainline(result); setPositions(result); setIndex(middleIndex); updateSelected(null); setIsVariation(false); setAnalysis({}); setError("");
      setGraphPoints([]);
      setBatch({ running: false, current: 0, total: 0 });
      setLoadedKifuText(text);
      setNormalResumeAvailable(true);

      if (mobileViewRef.current !== "normal-select" && isMobile) mobileNavigate("normal-board", "normal");
      const save = options.save === false ? Promise.resolve(true) : saveKifuHistory(text, result, options.source);
      if (mobileViewRef.current !== "normal-select") startAnalysisAt(result[middleIndex].sfen);
      void save.catch(() => {
        setError("棋譜は読み込めましたが、履歴を保存できませんでした。「棋譜履歴」から再試行してください。");
      });
      return true;
    } catch (cause) {
      setError(invalidMessage || (cause instanceof Error ? cause.message : "棋譜の読込に失敗しました。"));
      return false;
    }
  };

  const openHistoryItem = (item: KifuHistoryItem, previewIndex?: number) => {
    stop();
    try {
      markNormalStateTouched();
      let result: AnalyzedPosition[];
      let recovered = false;
      if (item.positions?.length) {
        result = item.positions.map((position) => {
          const snapshot = snapshotFromSFEN(position.sfen, position.move, {
            blackName: item.blackName,
            whiteName: item.whiteName,
          });
          snapshot.last = position.last;
          snapshot.moveUsi = position.moveUsi;
          return snapshot;
        });
      } else {
        try {
          result = analyzeKifu(item.text);
        } catch {
          result = recoverKifuPrefix(item.text);
          recovered = true;
        }
      }
      if (!result.length) throw new Error("局面がありません。");
      result = result.map(position => ({...position, blackName:item.blackName, whiteName:item.whiteName}));
      const targetIndex = previewIndex === undefined ? importedPositionIndex(result.length, userPreferences.importPosition, kifuStartPosition(result)) : Math.max(0, Math.min(result.length - 1, previewIndex));
      orientImportedKifu(result[0]);
      setMainline(result);
      setPositions(result);
      setIndex(targetIndex);
      setIsVariation(false);
      setGraphPoints([]);
      setBatch({ running: false, current: 0, total: 0 });
      setAnalysis({});
      updateSelected(null);
      setHistoryOpen(false);
      setError("");
      setNotice(recovered
        ? `文字化けした指し手があるため、${result.length - 1}手目まで復旧して読み込みました。`
        : "履歴の棋譜を読み込みました。");
      setLoadedKifuText(item.text);
      setNormalResumeAvailable(true);
      const fromMyPage = mode === "settings" && previewIndex !== undefined;
      if (fromMyPage) reportScrollRef.current = {x:window.scrollX,y:window.scrollY};
      setOpenedFrom(fromMyPage ? "settings" : null);
      if ((mobileViewRef.current !== "normal-select" && isMobile) || previewIndex !== undefined) mobileNavigate("normal-board", "normal");
      if (mobileViewRef.current !== "normal-select") startAnalysisAt(result[targetIndex].sfen);
    } catch (cause) {
      setHistoryOpen(false);
      setError(cause instanceof Error ? `この履歴を読み込めませんでした: ${cause.message}` : "この履歴を読み込めませんでした。");
    }
  };

  const clipboardOpenerRef = useRef<HTMLButtonElement | null>(null);
  const loadClipboard = (event: React.MouseEvent<HTMLButtonElement>) => {
    clipboardOpenerRef.current = event.currentTarget;
    setClipboardText("");
    setError("");
    setClipboardFallback(true);
  };

  const loadClipboardFallback = () => {
    if (!clipboardText.trim()) {
      setError("貼り付け欄が空です。棋譜を入力してください。");
      return;
    }
    if (applyKifu(clipboardText, "貼り付けた内容は棋譜の形式が違います。KIFまたはKI2形式を確認してください。", { source: "貼り付け" })) {
      setClipboardFallback(false);
      setClipboardText("");
    }
  };

  const closeClipboardFallback = () => {
    setClipboardFallback(false);
    setClipboardText("");
    setError("");
    const opener = clipboardOpenerRef.current;
    requestAnimationFrame(() => { if (opener?.isConnected) opener.focus({ preventScroll: true }); });
  };

  const loadKifuFiles = async (files: File[]) => {
    if (!files.length || kifuFilesLoadingRef.current) return;
    kifuFilesLoadingRef.current = true;
    setKifuFilesLoading(true);
    setError("");
    setNotice("");
    try {
      if (files.length === 1) {
        const [file] = files;
        const { text } = decodeKifuBytes(new Uint8Array(await file.arrayBuffer()));
        if (mobileViewRef.current === "normal-select") applyKifu(text, undefined, { source: file.name });
        return;
      }

      const items = new Map<string, KifuHistoryItem>();
      const unreadable: string[] = [];
      let preview: { text: string; parsed: AnalyzedPosition[] } | undefined;
      for (const file of files) {
        try {
          const { text } = decodeKifuBytes(new Uint8Array(await file.arrayBuffer()));
          if (containsReplacement(text)) throw new Error("棋譜に文字化けがあります。");
          const parsed = analyzeKifu(text);
          const item = makeKifuHistoryItem(text, parsed, file.name);
          if (!items.has(item.id)) items.set(item.id, item);
          preview ??= { text, parsed };
        } catch {
          unreadable.push(file.name);
        }
      }
      const failedFiles = unreadable.length ? `読み込めなかったファイル：${unreadable.slice(0, 3).join("、")}${unreadable.length > 3 ? ` ほか${unreadable.length - 3}件` : ""}` : "";
      if (!preview) { setError(failedFiles); return; }
      if (mobileViewRef.current === "normal-select") applyKifu(preview.text, undefined, { save: false, parsed: preview.parsed });

      const entries = [...items.values()];
      for (const item of entries) batchHistoryUploads.current.add(item.id);
      const summary = `${entries.length}局の棋譜を読み込みました。`;
      const pendingSaved = queueKifuHistory(entries);
      setNotice([summary, failedFiles].filter(Boolean).join(" "));
      let saved = 0;
      try {
        // 先に全件を履歴に載せ、サーバーへは既存の保存処理で順に送る。
        for (const item of [...entries].reverse()) {
          try {
            await uploadHistoryItem(item);
            removePendingHistory(item.id);
            saved += 1;
          } catch (cause) {
            if (!navigator.onLine || cause instanceof TypeError || (cause instanceof Error && cause.name === "AbortError")) break;
          }
        }
      } finally {
        for (const item of entries) batchHistoryUploads.current.delete(item.id);
      }
      if (saved < entries.length) {
        deferHistoryRetry();
        const pending = `履歴の未送信は${entries.length - saved}局です。通信が戻ると自動で再送します。`;
        setNotice([summary, failedFiles, pending, pendingSaved ? "" : "送信が終わるまで画面を開いたままにしてください。"].filter(Boolean).join(" "));
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "棋譜ファイルを読み込めませんでした。");
    } finally {
      kifuFilesLoadingRef.current = false;
      setKifuFilesLoading(false);
    }
  };

  const stopBatch = () => {
    cancelBatch();
    analysisContextRef.current = {};
    analysisRef.current = {};
    setAnalysis({});
    send({ type: "stop" });
  };

  const startKifuAnalysis = () => {
    if (!mainline.length || batch.running) return;
    if (!status.connected || status.engineConnected === false) { setError("棋譜解析には接続済みの将棋エンジンが必要です。エンジン設定を確認して再接続してください。"); return; }
    const resume = batch.total === mainline.length && batch.current > 0 && batch.current < mainline.length && graphPoints.every((point) => mainline[point.ply]?.sfen === point.sfen && point.ply < batch.current);
    const firstIndex = resume ? batch.current : 0;
    analysisEnabledRef.current = false; setAnalysisEnabled(false); send({ type: "stop" }); if (!resume) setGraphPoints([]); analysisRef.current = {}; setAnalysis({}); setError("");
    pendingGraphReview.current = null;
    const runId = ++batchRun.current;
    setBatch({ running: true, current: firstIndex, total: mainline.length });
    const results: GraphPoint[] = resume ? [...graphPoints] : [];
    const finishPosition = (positionIndex: number, point?: GraphPoint) => {
      if (batchRun.current !== runId) return;
      batchOnError.current = null;
      if (point) results.push(point);
      setGraphPoints([...results]);
      setBatch({ running: positionIndex + 1 < mainline.length, current: positionIndex + 1, total: mainline.length });
      if (positionIndex + 1 < mainline.length) batchTimer.current = window.setTimeout(() => analyzePosition(positionIndex + 1), 250);
      else {
        batchTimer.current = null; batchRequest.current = null; analysisContextRef.current = {}; analysisRef.current = {};
        setStatus((old) => ({ ...old, analyzing: false, phase: old.connected ? "connected" : old.phase, message: old.connected ? "接続済み" : old.message }));
        const review = pendingGraphReview.current;
        pendingGraphReview.current = null;
        if (review) {
          analysisDurationRef.current = configuredAnalysisDurationMs();
          analysisEnabledRef.current = true; setAnalysisEnabled(true);
          requestAnalysis(review.sfen, undefined, undefined, false, undefined, analysisDurationRef.current);
        }
      }
    };
    const analyzePosition = (positionIndex: number, attempt = 0) => {
      if (batchRun.current !== runId) return;
      const target = mainline[positionIndex];
      const position = Position.newBySFEN(target.sfen);
      if (position && position.checked && listLegalMoves(position).length === 0) {
        const blackMated = position.color === Color.BLACK;
        finishPosition(positionIndex, { ply: positionIndex, score: blackMated ? -30_000 : 30_000, evaluation: blackMated ? "先手詰み" : "後手詰み", mate: true, label: target.move, sfen: target.sfen });
        return;
      }
      analysisRef.current = {};
      const request = requestAnalysis(target.sfen, undefined, undefined, true, undefined, batchSeconds * 1_000, { purpose: "kifu-graph", multiPv: 1 });
      let settled = false;
      const retryOrAdvance = () => {
        if (settled || batchRun.current !== runId || analysisContextRef.current.requestId !== request.requestId) return;
        settled = true;
        if (batchTimer.current) clearTimeout(batchTimer.current);
        send({ type: "stop" });
        if (attempt === 0) {
          setConnectionError("この局面の解析を再試行しています。");
          batchTimer.current = window.setTimeout(() => analyzePosition(positionIndex, 1), 250);
        } else {
          setConnectionError("評価値を取得できない局面を飛ばして、棋譜解析を続けています。");
          finishPosition(positionIndex);
        }
      };
      batchOnError.current = retryOrAdvance;
      let requestedAt = Date.now();
      const collect = () => {
        if (settled || batchRun.current !== runId) return;
        if (socket.current?.readyState !== WebSocket.OPEN) {
          requestedAt = Date.now();
          batchTimer.current = window.setTimeout(collect, 200);
          return;
        }
        const score = analysisRef.current.requestId === request.requestId && analysisSfenRef.current === target.sfen ? analysisRef.current.score : undefined;
        if (!score && Date.now() - requestedAt < batchSeconds * 1_000 + 5_000) {
          batchTimer.current = window.setTimeout(collect, 200);
          return;
        }
        if (!score) {
          retryOrAdvance();
          return;
        }
        settled = true;
        send({ type: "stop" });
        finishPosition(positionIndex, { ply: positionIndex, score: graphScore(score), evaluation: graphEvaluation(score), mate: isGraphMate(score), label: target.move, sfen: target.sfen });
      };
      batchTimer.current = window.setTimeout(collect, batchSeconds * 1_000);
    };
    analyzePosition(firstIndex);
  };

  const selectGraphPoint = (point: GraphPoint) => {
    if (isVariation && !window.confirm("この局面へ移ると変化手順が消えます。移りますか？")) return;
    markNormalStateTouched();
    const nextIndex = Math.min(point.ply, mainline.length - 1);
    setPositions(mainline); setIndex(nextIndex); updateSelected(null); setIsVariation(false); setAnalysis({});
    if (batch.running) { pendingGraphReview.current = point; return; }
    analysisRef.current = {};
    analysisDurationRef.current = configuredAnalysisDurationMs();
    analysisEnabledRef.current = true; setAnalysisEnabled(true);
    requestAnalysis(point.sfen, undefined, undefined, false, undefined, analysisDurationRef.current);
  };

  const go = (next: number) => {
    markNormalStateTouched();
    const safe = Math.max(0, Math.min(positions.length - 1, next));
    setIndex(safe); updateSelected(null);
    analyzeChangedPosition(positions[safe].sfen);
  };

  const goMainline = (next: number) => {
    markNormalStateTouched();
    const safe = Math.max(0, Math.min(mainline.length - 1, next));
    setPositions(mainline); setIndex(safe); updateSelected(null); setIsVariation(false); setError("");
    analyzeChangedPosition(mainline[safe].sfen);
  };

  const returnToMainline = () => {
    let nextIndex = 0;
    while (nextIndex < Math.min(index, mainline.length - 1) && positions[nextIndex + 1]?.sfen === mainline[nextIndex + 1].sfen) nextIndex += 1;
    goMainline(nextIndex);
  };

  const commitMove = (move: Move, destination: string) => {
    const position = Position.newBySFEN(currentPosition.sfen);
    const moveDisplay = position ? displayMove(position, move) : move.usi;
    if (!position || !position.doMove(move)) {
      setError("局面を更新できませんでした。もう一度駒を選んでください。");
      updateSelected(null);
      moveBusyRef.current = false;
      return;
    }
    if (mode === "research" && researchStartDraft) {
      const ply = researchStartDraft.ply + 1;
      const sfen = position.getSFEN(ply + 1);
      const sourcePositions = [...researchStartDraft.sourcePositions.slice(0, (researchStartDraft.sourceIndex ?? researchStartDraft.sourcePositions.length - 1) + 1), { sfen, move: moveDisplay, moveUsi: move.usi, last: destination }];
      setResearchStartDraft({ sfen, ply, sourceIndex: sourcePositions.length - 1, sourcePositions });
      analysisSfenRef.current = sfen; updateSelected(null); setAnalysis({}); analysisRef.current = {}; setError("");
      moveBusyRef.current = false;
      return;
    }
    if (mode === "research" && researchPreview) {
      const currentPly = Math.max(0, Number(currentPosition.sfen.split(" ")[3] || 1) - 1);
      const sfen = position.getSFEN(currentPly + 2);
      const next = snapshotFromSFEN(sfen, `${currentPly + 1}手目（読み筋プレビュー）`, research.project?.sourceInfo || {});
      next.moveUsi = move.usi;
      next.last = destination;
      const previewPositions = [...researchPreview.positions.slice(0, researchPreview.index + 1), next];
      setResearchPreview({ positions: previewPositions, index: previewPositions.length - 1 });
      updateSelected(null); setAnalysis({}); analysisRef.current = {}; setError("");
      analyzeChangedPosition(sfen);
      moveBusyRef.current = false;
      return;
    }
    if (mode === "research" && research.project && research.selectedNode) {
      const ply = research.selectedNode.ply + 1;
      const sfen = position.getSFEN(ply + 1);
      updateSelected(null); setAnalysis({}); setError("");
      void research.addNode({ parentId: research.selectedNode.id, moveUsi: move.usi, moveDisplay, sfen, ply, turn: sfen.split(" ")[1] === "w" ? "white" : "black" }).then((node) => {
        if (node) analyzeChangedPosition(node.sfen, node);
      }).finally(() => { moveBusyRef.current = false; });
      return;
    }
    if (mode === "next") {
      if (!nextProblem) { moveBusyRef.current = false; setError("出題できる問題がありません。研究を解析してからお試しください。"); return; }
      const token = ++nextAnswerToken.current;
      const questionSfen = currentPosition.sfen;
      const questionAnalysis = nextQuestionAnalysisRef.current || (analysisContextRef.current.purpose === "next-move-question" ? analysisRef.current : null);
      const resultCandidates = nextCandidates(questionSfen, questionAnalysis, move.usi);
      let questionRequest = nextQuestionRequestRef.current?.sfen === questionSfen ? nextQuestionRequestRef.current : null;
      const candidateStatus = nextCandidateStatus(questionSfen, resultCandidates, nextQuestionCompleteRef.current);
      let currentBest = questionAnalysis?.bestmove || questionAnalysis?.candidates?.find((candidate) => candidate.multipv === 1)?.pv?.[0] || "";
      let questionBase = questionAnalysis?.score;
      const answerSfen = position.getSFEN(Number(currentPosition.sfen.split(" ")[3] || 1) + 1);
      const initialResult = "判定中";
      const bestCandidateScore = answererScore(questionAnalysis?.candidates?.find((candidate) => candidate.multipv === 1)?.score, questionSfen);
      const answerCandidateScore = resultCandidates.find((candidate) => candidate.isAnswer)?.score;
      const fallbackQuestionScore = answererScore(questionAnalysis?.score, questionSfen) || (typeof nextProblem.bestScore === "number" ? { type: "cp" as const, value: nextProblem.bestScore } : undefined);
      const displayBest = currentBest;
      const answeredPosition = snapshotFromSFEN(answerSfen, moveDisplay, { blackName: currentPosition.blackName, whiteName: currentPosition.whiteName });
      answeredPosition.moveUsi = move.usi;
      answeredPosition.last = destination;
      setNextThinkingElapsed(Date.now() - nextThinkingStartedAt.current);
      setNextAnswerPosition(answeredPosition);
      setNextResult(initialResult); setNextDetails({ answer: move.usi, best: displayBest, score: bestCandidateScore || fallbackQuestionScore, answerScore: answerCandidateScore, pv: [], candidates: resultCandidates, candidateStatus, questionSfen, questionRequestId: questionRequest?.requestId || "", answerSfen });
      const answerRecord = { id: nextProblem.id, problemId: nextProblem.id, sourceType: nextProblem.sourceType, sfen: nextProblem.sfen, ply: nextProblem.ply, status: initialResult, answer: move.usi, answeredAt: new Date().toISOString(), attempts: (nextHistory[nextProblem.id]?.attempts || 0) + 1, ...(nextHint?.problemId === nextProblem.id ? { hintUsed: true } : {}) };
      setNextHistory((old) => ({ ...old, [nextProblem.id]: answerRecord })); void accountFetch("/api/next-move-answers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(answerRecord) }).catch(() => {});
      const finishAnswer = (answerScore?: EngineScore, pv: string[] = [], answerPv: string[] = []) => {
        const judgement = judgeAnswer({ answer: move.usi, bestMove: currentBest, bestScore: questionBase, answerScore, side: nextProblem.side });
        if (judgement.status === "pending" && answerScore?.bound && answerAnalysisAttempts < 2) {
          setNextDetails((old) => old ? { ...old, answerScore: answererScore(answerScore, questionSfen), reason: "評価値の幅を絞るため、追加で解析しています。" } : old);
          requestAnswerAnalysis();
          return;
        }
        const finalResult = judgement.status === "correct" ? "正解" : judgement.status === "alternative" ? "正解・別解" : judgement.status === "incorrect" ? "不正解" : "判定保留";
        setNextDetails((old) => old ? { ...old, best: currentBest, answerScore: answererScore(answerScore, questionSfen), pv, answerPv, reason: judgement.reason || "解析結果が不足しているため、判定を保留しました。" } : old);
        setNextResult(finalResult);
        if (finalResult !== "判定保留") setNextResultDialogOpen(true);
        const finalRecord = { ...answerRecord, status: finalResult, answerScore, loss: judgement.loss };
        setNextHistory((old) => ({ ...old, [nextProblem.id]: finalRecord }));
        void accountFetch("/api/next-move-answers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(finalRecord) }).catch(() => {});
      };
      let answerAnalysisAttempts = 0;
      const requestAnswerAnalysis = () => {
        if (answerAnalysisAttempts >= 2 || nextAnswerToken.current !== token) return;
        answerAnalysisAttempts += 1;
        setNextDetails((old) => old ? { ...old, candidateStatus: nextCandidateStatus(questionSfen, old.candidates, true) } : old);
        const background = nextBackgroundAnswerRef.current;
        const reusable = answerAnalysisAttempts === 1 && background?.questionSfen === questionSfen && background.answer === move.usi && background.sfen === answerSfen && analysisContextRef.current.requestId === background.requestId;
        const timing = reusable ? background : nextMoveAnswerTiming(NEXT_MOVE_PLAY_ANALYSIS_MS * answerAnalysisAttempts);
        const request = reusable ? background : requestAnalysis(answerSfen, undefined, undefined, false, undefined, timing.durationMs, { purpose: "next-move-answer", multiPv: answerAnalysisAttempts === 1 ? 1 : 3, problemId: nextProblem.id });
        nextBackgroundAnswerRef.current = null;
        if (!request) { finishAnswer(); return; }
        const collect = () => {
          if (nextAnswerToken.current !== token) return;
          const result = analysisRef.current;
          if (result.requestId !== request.requestId || !result.bestmove || !result.score || !Number.isFinite(result.score.value)) {
            if (Date.now() < timing.deadline) window.setTimeout(collect, 200);
            else finishAnswer();
            return;
          }
          finishAnswer(result.score, japanesePV(answerSfen, result.pv?.slice(0, 8) || []), result.pv?.slice(0, 8) || []);
        };
        collect();
      };
      let questionStarted = Date.now();
      const collectQuestion = () => {
        if (nextAnswerToken.current !== token) return;
        const request = nextQuestionRequestRef.current;
        const question = request?.sfen === questionSfen ? nextQuestionAnalysisRef.current : null;
        const candidates = question ? nextCandidates(questionSfen, question, move.usi) : [];
        if (question?.score && Number.isFinite(question.score.value)) questionBase = question.score;
        currentBest = question?.bestmove || candidates[0]?.moveUsi || currentBest;
        if (request?.sfen === questionSfen && request.requestId === (questionRequest?.requestId || "")) {
          setNextDetails((old) => old ? { ...old, best: currentBest, candidates, score: answererScore(questionBase, questionSfen), answerScore: candidates.find((candidate) => candidate.isAnswer)?.score || old.answerScore, candidateStatus: nextCandidateStatus(questionSfen, candidates, nextQuestionCompleteRef.current) } : old);
        }
        if (nextQuestionCompleteRef.current) {
          const candidate = question?.candidates?.find((candidate) => candidate.pv?.[0] === move.usi);
          if (candidate?.score && !candidate.score.bound) {
            if (nextBackgroundAnswerRef.current) { stop(); nextBackgroundAnswerRef.current = null; }
            finishAnswer(candidate.score, japanesePV(answerSfen, candidate.pv.slice(1, 9)), candidate.pv.slice(1, 9));
          } else requestAnswerAnalysis();
          return;
        }
        const questionDeadline = questionRequest?.deadline || questionStarted;
        if (Date.now() < questionDeadline) window.setTimeout(collectQuestion, 200);
        else {
          questionBase = undefined;
          requestAnswerAnalysis();
        }
      };
      nextAnswerRetryRef.current = () => {
        if (nextAnswerToken.current !== token) return;
        answerAnalysisAttempts = 0;
        setNextResult("判定中");
        setNextDetails((old) => old ? { ...old, answerScore: undefined, reason: undefined } : old);
        if (!questionBase || questionBase.bound) {
          startNextProblemAnalysis(questionSfen, nextProblem.id);
          questionRequest = nextQuestionRequestRef.current;
          questionStarted = Date.now();
          window.setTimeout(collectQuestion, 200);
        } else requestAnswerAnalysis();
      };
      collectQuestion();
      updateSelected(null); setError(""); moveBusyRef.current = false;
      return;
    }
    markNormalStateTouched();
    const nextSfen = position.getSFEN(Number(currentPosition.sfen.split(" ")[3] || 1) + 1);
    const following = positions[index + 1];
    if (following && (following.moveUsi === move.usi || positionKeyOf(following.sfen) === positionKeyOf(nextSfen))) {
      go(index + 1);
      setError("");
      moveBusyRef.current = false;
      return;
    }
    const next = snapshotFromSFEN(nextSfen, moveDisplay, {
      blackName: currentPosition.blackName,
      whiteName: currentPosition.whiteName,
    });
    next.moveUsi = move.usi;
    next.last = destination;
    const updated = [...positions.slice(0, index + 1), next];
    setPositions(updated); setIndex(updated.length - 1); updateSelected(null); setIsVariation(true); setAnalysis({}); setError("");
    analyzeChangedPosition(next.sfen);
    moveBusyRef.current = false;
  };

  const movePiece = (key: string, sourceOverride?: string) => {
    if (moveBusyRef.current) return;
    if (mode === "next" && (nextResult || !nextQuestionReady)) { updateSelected(null); return; }
    const turn = currentPosition.sfen.split(" ")[1] === "w" ? Color.WHITE : Color.BLACK;
    const targetPiece = currentPosition.pieces[key];
    const activeSelection = sourceOverride || selectedRef.current;
    if (!activeSelection) {
      if (targetPiece?.color === turn) {
        updateSelected(key);
        setError("");
      } else if (targetPiece) {
        setError("現在の手番ではない駒です。");
      }
      return;
    }
    if (activeSelection === key) { updateSelected(null); return; }
    const p = Position.newBySFEN(currentPosition.sfen);
    const to = new Square(Number(key[0]), Number(key[1]));
    const dropping = activeSelection.startsWith("hand:");
    const from = dropping ? activeSelection.slice(5) as PieceType : new Square(Number(activeSelection[0]), Number(activeSelection[1]));
    const move = p?.createMove(from, to);
    const validWithoutPromotion = Boolean(p && move && p.isValidMove(move));
    const promotedMove = !dropping && move ? move.withPromote() : null;
    const validWithPromotion = Boolean(p && promotedMove && p.isValidMove(promotedMove));
    if (!p || !move || (!validWithoutPromotion && !validWithPromotion)) {
      if (targetPiece?.color === turn) {
        updateSelected(key);
        setError("");
      }
      return;
    }
    moveBusyRef.current = true;
    if (validWithPromotion && !validWithoutPromotion && promotedMove) {
      commitMove(promotedMove, key);
      return;
    } else if (validWithPromotion && promotedMove) {
      setPendingPromotion({ move, promotedMove, destination: key });
      return;
    }
    commitMove(move, key);
  };

  const selectHandPiece = (type: PieceType) => {
    if (moveBusyRef.current) return;
    if (mode === "next" && (nextResult || !nextQuestionReady)) { updateSelected(null); return; }
    const key = `hand:${type}`;
    updateSelected(selectedRef.current === key ? null : key);
    setError("");
  };

  const legalSquares = new Set<string>();
  if (selected) {
    const position = Position.newBySFEN(currentPosition.sfen);
    if (position) {
      const dropping = selected.startsWith("hand:"), from = dropping ? selected.slice(5) : selected;
      listLegalMoves(position).filter((move) => dropping ? typeof move.from === "string" && move.from === from : typeof move.from !== "string" && `${move.from.file}${move.from.rank}` === from).forEach((move) => legalSquares.add(`${move.to.file}${move.to.rank}`));
    }
  }

  const sourceName = `${normalCurrentPosition.blackName || "先手"} 対 ${normalCurrentPosition.whiteName || "後手"}`;
  const sourceKifu = positions.slice(0, index + 1).map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last }));
  const currentResearchInput: ResearchCreateInput = {
    name: "新しい研究", boardFlipped, startSfen: normalCurrentPosition.sfen, startPly: Math.max(0, Number(normalCurrentPosition.sfen.split(" ")[3] || 1) - 1),
    sourceName, sourceKifu, sourceInfo: { blackName: normalCurrentPosition.blackName, whiteName: normalCurrentPosition.whiteName, originalText: loadedKifuText },
  };
  const createInitialResearch = async () => {
    if (creatingInitialResearchRef.current) return;
    creatingInitialResearchRef.current = true; setCreatingInitialResearch(true); research.setError("");
    try {
      const created = await research.create({name:"新しい研究",boardFlipped,startSfen:emptyResearchPosition.sfen,startPly:0,sourceName:"平手初期局面",sourceInfo:{blackName:"先手",whiteName:"後手"},sourceKifu:[{sfen:emptyResearchPosition.sfen,move:"開始局面"}]});
      if (!created) return;
      setMode("research"); setResearchListOpen(false); setResearchStartDraft(null); setResearchPreview(null); updateSelected(null);
      if (analysisEnabled) requestAnalysis(created.startSfen,created.nodes[created.rootNodeId],created.id);
    } finally { creatingInitialResearchRef.current = false; setCreatingInitialResearch(false); }
  };
  const parseResearchKifuText = (text: string, sourceName = "貼り付け棋譜"): ResearchCreateInput => {
    if (text.includes("\uFFFD")) throw new Error("置換文字を含む棋譜は保存できません。元の棋譜をUTF-8またはCP932で再読込してください。");
    const parsed = analyzeKifu(text), first = parsed[0];
    return {
      name: sourceName.replace(/\.(kif|ki2|txt)$/i, "") || "読み込んだ研究", boardFlipped,
      startSfen: first.sfen, startPly: Math.max(0, Number(first.sfen.split(" ")[3] || 1) - 1), sourceName,
      sourceKifu: parsed.map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last })),
      sourceInfo: { blackName: first.blackName, whiteName: first.whiteName, originalText: text },
      initialLine: parsed.slice(1).map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last })),
    };
  };
  const createResearchFromKifuText = async (text: string, sourceName = "貼り付け棋譜") => {
    try {
      const input = parseResearchKifuText(text, sourceName), created = await research.create(input);
      if (created) { setMode("research"); setError(""); setNotice(`${Math.max(0, (input.sourceKifu?.length || 1) - 1)}手の棋譜を研究として読み込みました。`); }
    } catch (cause) { setError(cause instanceof Error ? `棋譜を研究へ読み込めませんでした: ${cause.message}` : "棋譜を研究へ読み込めませんでした。"); }
  };
  const loadResearchFile = (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { try { void createResearchFromKifuText(decodeKifuBytes(new Uint8Array(reader.result as ArrayBuffer)).text, file.name); } catch (cause) { setError(cause instanceof Error ? cause.message : "棋譜の文字コードを判定できません。"); } };
    reader.onerror = () => setError("棋譜ファイルを読み込めませんでした。別のファイルを選択してください。");
    reader.readAsArrayBuffer(file);
  };
  const pasteResearchKifu = async () => {
    try { const text = await navigator.clipboard.readText(); if (!text.trim()) throw new Error("クリップボードが空です。"); await createResearchFromKifuText(text); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "クリップボードを読み取れませんでした。"); }
  };
  const chooseResearchNode = (nodeId: string) => {
    const node = research.project?.nodes[nodeId]; if (!node) return;
    setResearchStartDraft(null); setResearchPreview(null);
    research.select(nodeId); updateSelected(null);
    analyzeChangedPosition(node.sfen, node);
  };
  const deleteResearchSubtree = async (nodeId = research.selectedNode?.id, expectedProjectId = research.project?.id) => {
    const project=research.project,node=nodeId?project?.nodes[nodeId]:null;
    if(!project||project.id!==expectedProjectId||!node?.parentId)return false;
    const parent = project.nodes[node.parentId];
    const requestId = analysisContextRef.current.requestId;
    const deleted = await research.deleteNode(node.id,true);
    if (deleted && parent && analysisEnabledRef.current && analysisContextRef.current.requestId === requestId) {
      requestAnalysis(parent.sfen, parent, project.id);
    }
    return deleted;
  };
  const beginResearchStartEdit = () => {
    if (!research.project) return;
    if (analysisEnabledRef.current) stop();
    analysisContextRef.current = {}; analysisRef.current = {}; setAnalysis({});
    setStatus((old) => ({ ...old, analyzing: false, timedOut: false }));
    let source = research.project.sourceKifu;
    // 旧保存処理で元棋譜が現在局面1件へ縮んだ研究は、保存済みの原文から復元する。
    if (research.project.sourceInfo.originalText) {
      try {
        const recovered = analyzeKifu(research.project.sourceInfo.originalText).map(({ sfen, move, moveUsi, last }) => ({ sfen, move, moveUsi, last }));
        if (recovered.length > 1) {
          const startKey = positionKeyOf(research.project.startSfen);
          const exact = recovered.findIndex((position) => positionKeyOf(position.sfen) === startKey);
          // 元棋譜にない編集後の局面まで、保存済みの手順を置き換えない。
          if (exact >= 0 && recovered.length > source.length) {
            source = recovered.map((position, itemIndex) => itemIndex === exact ? { ...position, sfen: research.project!.startSfen } : position);
          }
        }
      } catch { /* 元棋譜を解析できない場合は保存済み局面をそのまま使う */ }
    }
    let sourceIndex = source.findIndex((position) => position.sfen === research.project!.startSfen || positionKeyOf(position.sfen) === positionKeyOf(research.project!.startSfen));
    if (sourceIndex < 0 && source.length) sourceIndex = source.reduce((best, item, itemIndex) => {
      const itemPly = Math.max(0, Number(item.sfen.split(" ")[3] || 1) - 1);
      const bestPly = Math.max(0, Number(source[best].sfen.split(" ")[3] || 1) - 1);
      return Math.abs(itemPly - research.project!.startPly) < Math.abs(bestPly - research.project!.startPly) ? itemIndex : best;
    }, 0);
    const sourcePositions = sourceIndex >= 0 ? source : [{ sfen: research.project.startSfen, move: "現在の開始局面" }];
    const initialSourceIndex = sourceIndex >= 0 ? sourceIndex : 0;
    const initialSource = sourcePositions[initialSourceIndex];
    setResearchStartDraft({ sfen: initialSource.sfen, ply: research.project.startPly, sourceIndex: initialSourceIndex, sourcePositions });
    analysisSfenRef.current = initialSource.sfen; updateSelected(null); setAnalysis({}); analysisRef.current = {};
  };
  const sourceDraftIndex = researchStartDraft?.sourceIndex ?? -1;
  const stepResearchStart = (delta: number) => {
    if (!research.project || !researchStartDraft || !researchStartDraft.sourcePositions.length) return;
    const source = researchStartDraft.sourcePositions;
    if (researchStartDraft.sourceIndex === null) return;
    const nextIndex = Math.max(0, Math.min(source.length - 1, researchStartDraft.sourceIndex + delta));
    if (nextIndex === researchStartDraft.sourceIndex) return;
    const next = source[nextIndex];
    const ply = Math.max(0, Number(next.sfen.split(" ")[3] || 1) - 1);
    setResearchStartDraft({ ...researchStartDraft, sfen: next.sfen, ply, sourceIndex: nextIndex }); analysisSfenRef.current = next.sfen; updateSelected(null); setAnalysis({}); analysisRef.current = {};
  };
  const saveResearchStart = async () => {
    if (!research.project || !researchStartDraft) return;
    const branchCount = Object.keys(research.project.nodes).length - 1;
    const memoCount = Object.values(research.project.nodes).filter((node) => node.comment.trim() || node.isImportant || (node.title && node.title !== "開始局面")).length;
    if (branchCount > 0 && !window.confirm(`開始局面を変更すると、現在の${branchCount}局面の変化手順と、その局面に保存されたメモ・解析記録${memoCount ? `（メモ等${memoCount}件）` : ""}を削除します。元に戻せません。変更しますか？`)) return;
    const next = await research.resetStart(researchStartDraft.sfen, researchStartDraft.ply, researchStartDraft.sourcePositions.slice(0, (researchStartDraft.sourceIndex ?? -1) + 1));
    if (next) { setResearchStartDraft(null); updateSelected(null); setAnalysis({}); analysisRef.current = {}; analysisContextRef.current = {}; analysisSfenRef.current = next.startSfen; }
  };
  const cancelResearchStartEdit = () => {
    const sfen = research.selectedNode?.sfen || research.project?.startSfen;
    setResearchStartDraft(null); updateSelected(null); setAnalysis({}); analysisRef.current = {};
    if (sfen) { analysisSfenRef.current = sfen; analysisContextRef.current = {}; }
  };
  const saveResearchAnalysis = () => {
    if (!research.selectedNode || !analysis.score) return;
    if (analysis.positionKey !== research.selectedNode.positionKey || analysis.nodeId !== research.selectedNode.id) { research.setError("局面を移動したため、古い解析結果は保存しませんでした。"); return; }
    const savedAt = new Date().toISOString();
    const historyItem = {
      id: analysis.analysisSessionId || savedAt, analysisSessionId: analysis.analysisSessionId || "", positionKey: research.selectedNode.positionKey,
      engineId: "usi-local", engineName: "ローカルUSIエンジン", engineVersion: "", analyzedAt: savedAt,
      limitType: "time" as const, limitValue: analysis.durationMs || configuredAnalysisDurationMs(), threads: null, hash: null, multiPV: analysis.candidates?.length || 1,
      depth: analysis.depth ?? null, selDepth: analysis.seldepth ?? null, nodes: analysis.nodes ?? null, nps: analysis.nps ?? null,
      hashfull: analysis.hashfull ?? null, elapsedMs: analysis.time ?? null, scoreType: analysis.score.type, score: analysis.score.value,
      mate: analysis.score.type === "mate" ? analysis.score.value : null, bound: analysis.score.bound || null, pv: analysis.pv || analysis.candidates?.[0]?.pv || [],
      candidates: (analysis.candidates || []).map((candidate) => ({ rank: candidate.multipv, moveUsi: candidate.pv[0] || "", scoreType: candidate.score?.type || null, score: candidate.score?.value ?? null, depth: candidate.depth ?? null, selDepth: candidate.seldepth ?? null, nodes: candidate.nodes ?? null, nps: candidate.nps ?? null, pv: candidate.pv })),
    };
    void research.patchNode(research.selectedNode.id, { analysis: {
      ...research.selectedNode.analysis,
      evaluationCp: analysis.score.type === "cp" ? analysis.score.value : null,
      evaluationMate: analysis.score.type === "mate" ? analysis.score.value : null,
      bestMoveUsi: analysis.bestmove || analysis.pv?.[0] || null,
      candidates: (analysis.candidates || []).map((candidate) => ({ moveUsi: candidate.pv[0] || "", scoreCp: candidate.score?.type === "cp" ? candidate.score.value : null, scoreMate: candidate.score?.type === "mate" ? candidate.score.value : null })).filter((candidate) => candidate.moveUsi),
      principalVariation: analysis.pv || analysis.candidates?.[0]?.pv || [], savedAt,
      history: [...research.selectedNode.analysis.history, historyItem].slice(-30),
    } });
  };
  useEffect(() => {
    if (mode !== "research" || !(status.limitReached || status.finished) || !analysis.score) return;
    const requestId = analysis.analysisSessionId;
    const node = research.selectedNode;
    if (!requestId || requestId !== analysisContextRef.current.analysisSessionId || !node || analysis.nodeId !== node.id || analysis.positionKey !== node.positionKey || autoSavedResearchAnalysisRef.current === requestId) return;
    autoSavedResearchAnalysisRef.current = requestId;
    saveResearchAnalysis();
    // saveResearchAnalysis closes over this render's selected node and final snapshot;
    // the request-id guard makes rerenders/save-state updates idempotent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, status.limitReached, status.finished, analysis, research.selectedNode?.id]);

  const addResearchPv = async (pv: string[], entireLine: boolean) => {
    if (!research.selectedNode || !research.project || !pv.length) return;
    const position = Position.newBySFEN(research.selectedNode.sfen);
    if (!position) { research.setError("現在局面を読み込めないため候補手を追加できません。"); return; }
    const moves: { moveUsi: string; moveDisplay: string; sfen: string; ply: number; turn: "black" | "white" }[] = [];
    let lastMove: Move | undefined;
    for (const usi of (entireLine ? pv.slice(0, researchPvLength) : pv.slice(0, 1))) {
      const move = position.createMoveByUSI(usi);
      if (!move || !position.doMove(move)) { research.setError(`読み筋の「${usi}」はこの局面では指せないため、追加を中止しました。`); break; }
      const ply = research.selectedNode.ply + moves.length + 1;
      const sfen = position.getSFEN(ply + 1);
      moves.push({ moveUsi: usi, moveDisplay: displayMove(Position.newBySFEN(moves.length ? moves.at(-1)!.sfen : research.selectedNode.sfen)!, move, lastMove), sfen, ply, turn: sfen.split(" ")[1] === "w" ? "white" : "black" });
      lastMove = move;
    }
    if (moves.length) {
      setResearchPreview(null);
      const node = await research.addLine(research.selectedNode.id, moves);
      if (node) analyzeChangedPosition(node.sfen, node);
    }
  };
  const previewResearchPv = (pv: string[]) => {
    if (!research.selectedNode || !pv.length) return;
    const position = Position.newBySFEN(research.selectedNode.sfen);
    if (!position) return;
    let last = "", ply = research.selectedNode.ply;
    const positions = [snapshotFromSFEN(research.selectedNode.sfen, `${ply}手目（元の研究局面）`, research.project?.sourceInfo || {})];
    for (const usi of pv.slice(0, researchPvLength)) {
      const move = position.createMoveByUSI(usi);
      if (!move || !position.doMove(move)) break;
      ply += 1;
      last = usi.match(/([1-9][a-i])\+?$/)?.[1] || last;
      const snapshot = snapshotFromSFEN(position.getSFEN(ply + 1), `読み筋の${ply}手目（プレビュー）`, research.project?.sourceInfo || {});
      if (last) snapshot.last = `${last[0]}${last.charCodeAt(1) - 96}`;
      positions.push(snapshot);
    }
    const previewIndex = positions.length - 1;
    updateSelected(null); setResearchPreview({ positions, index: previewIndex });
    analyzeChangedPosition(positions[previewIndex].sfen);
  };
  const stepResearchPreview = (delta: number) => {
    if (!researchPreview) return;
    const nextIndex = Math.max(0, Math.min(researchPreview.positions.length - 1, researchPreview.index + delta));
    if (nextIndex === researchPreview.index) return;
    setResearchPreview({ ...researchPreview, index: nextIndex });
    updateSelected(null);
    analyzeChangedPosition(researchPreview.positions[nextIndex].sfen);
  };
  const clearResearchPreview = () => {
    const node = research.selectedNode;
    setResearchPreview(null); updateSelected(null);
    if (node) analyzeChangedPosition(node.sfen, node);
  };

  const researchPath = useMemo(() => {
    if (!research.project || !research.selectedNode) return [];
    const path: ResearchNode[] = []; let node: ResearchNode | undefined = research.selectedNode;
    while (node) { path.unshift(node); node = node.parentId ? research.project.nodes[node.parentId] : undefined; }
    return path;
  }, [research.project, research.selectedNode]);
  const researchForward = research.selectedNode?.mainChildId ? research.project?.nodes[research.selectedNode.mainChildId] : null;
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { moveBusyRef.current = false; updateSelected(null); setPendingPromotion(null); return; }
      const target = event.target as HTMLElement | null;
      if (mobileViewRef.current === "normal-select" || mobileViewRef.current === "home") return;
      if (mode === "next" && nextReviewReady && nextDetails?.answer && ["ArrowUp","ArrowDown"].includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !target?.isContentEditable && !target?.closest("input,textarea,select,[role=dialog]")) {
        event.preventDefault();const line = event.key === "ArrowUp" ? "answer" : "best";setNextReplay(old => old.line === line ? old : {line,index:1});return;
      }
      if (mode === "next" && nextReviewReady && ["ArrowLeft","ArrowRight"].includes(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !target?.isContentEditable && !target?.closest("input,textarea,select,[role=dialog]")) {
        event.preventDefault();stepNextReplay(event.key === "ArrowLeft" ? -1 : 1);return;
      }
      if ((mode !== "normal" && mode !== "research" && mode !== "next") || target?.isContentEditable || target?.closest("input,textarea,select,button,summary")) return;
      if (mode !== "next" && event.key.toLowerCase() === "f") { event.preventDefault(); flipBoard(); return; }
      if (event.key === " ") { event.preventDefault(); if (analysisEnabledRef.current) stop(); else start(); return; }
      if (mode === "normal" && event.key === "ArrowLeft") {
        if (index > 0) { event.preventDefault(); go(index - 1); }
        return;
      }
      if (mode === "normal" && event.key === "ArrowRight") {
        if (index < positions.length - 1) { event.preventDefault(); go(index + 1); }
        return;
      }
      if (mode !== "research" || !research.project || !research.selectedNode) return;
      if (researchPreview && event.key === "ArrowLeft") { event.preventDefault(); setResearchPreview((old) => old ? { ...old, index: Math.max(0, old.index - 1) } : old); return; }
      if (researchPreview && event.key === "ArrowRight") { event.preventDefault(); setResearchPreview((old) => old ? { ...old, index: Math.min(old.positions.length - 1, old.index + 1) } : old); return; }
      if (event.key === "Home") { event.preventDefault(); chooseResearchNode(research.project.rootNodeId); }
      if (event.key === "End") { event.preventDefault(); let node = research.selectedNode; while (node.mainChildId && research.project.nodes[node.mainChildId]) node = research.project.nodes[node.mainChildId]; chooseResearchNode(node.id); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); if (analysis.score) saveResearchAnalysis(); }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  });
  useEffect(() => {
    const clearOutside = (event: PointerEvent) => {
      if (selectedRef.current && !(event.target as Element | null)?.closest(".board-wrap")) updateSelected(null);
    };
    document.addEventListener("pointerdown", clearOutside);
    return () => document.removeEventListener("pointerdown", clearOutside);
  });

  const displayedScore = analysis.score;
  const terminalMessage = analysis.terminal === "checkmate" ? "この局面は詰みです。候補手はありません。" : analysis.terminal === "no-legal-moves" ? "この局面には合法手がありません。" : "";
  const evaluationText = analysis.terminal === "checkmate" ? `${currentPosition.sfen.split(" ")[1] === "b" ? "先手" : "後手"}詰み` : analysis.terminal ? "合法手なし" : scoreText(displayedScore);
  const latestCandidateDepth = analysis.candidates?.find((candidate) => candidate.multipv === 1)?.depth;
  const japaneseCandidates = (analysis.candidates?.length
    ? analysis.candidates
    : analysis.pv?.length ? [{ multipv: 1, depth: analysis.depth, score: analysis.score, pv: analysis.pv }] : []
  ).filter((candidate) => latestCandidateDepth === undefined || candidate.depth === latestCandidateDepth).sort((a, b) => a.multipv - b.multipv).map((candidate) => ({ ...candidate, japanese: japanesePV(analysisSfen, candidate.pv) }));
  const mobileAnalysisMatchesPosition = analysisSfen === currentPosition.sfen && (!analysis.sfen || analysis.sfen === currentPosition.sfen);
  const mobileCandidates = mobileAnalysisMatchesPosition ? japaneseCandidates.slice(0, Number(multiPv) || 3) : [];
  const bestMoveJapanese = (analysis.terminal ? "合法手なし" : "") || japanesePV(analysisSfen, analysis.bestmove ? [analysis.bestmove] : analysis.pv?.slice(0, 1) || [])[0];
  const showCandidates = !batch.running && (mode !== "normal" || batch.total === 0 || analysisEnabled || Boolean(analysis.score) || Boolean(analysis.terminal));
  const batchComplete = batch.total === mainline.length && batch.total > 0 && batch.current >= batch.total;
  const batchMissing = Math.max(0, batch.current - graphPoints.length);
  const activeGraphPoint = !isVariation ? graphPoints.find((point)=>point.ply===index) : undefined;
  const graphUnavailable = !mainline.length
    ? "棋譜をまだ読み込んでいません。「棋譜を貼り付け」かKIFファイルから読み込んでください。"
    : !status.connected
      ? "解析サーバーへ接続していません。再接続後に棋譜解析を開始してください。"
      : status.engineConnected === false
      ? "将棋エンジンが未接続です。エンジン設定を確認して再接続してください。"
      : "";

  const openNormalBoard = () => {
    orientImportedKifu(mainline[0]);
    mobileNavigate("normal-board", "normal");
    startAnalysisAt(positions[index].sfen, "normal");
  };
  const enterNormal = () => { stop(); setOpenedFrom(null); setManualOpen(false); mobileNavigate("normal-select", "normal"); };
  const openManualKifu = (item?: {id:string;text:string}) => {
    stop();setManualEditing(item);setManualOpen(true);mobileNavigate("normal-select","normal");setHistoryOpen(false);
  };
  const saveManualKifu = async (draft:ManualKifuDraft,text:string) => {
    const result=analyzeKifu(text);
    if(!await saveKifuHistory(text,result,"対面・手入力",draft.id))return false;
    applyKifu(text,undefined,{save:false});setNotice("棋譜履歴に保存しました。「検討を開始」から開けます。");return true;
  };
  const enterTsume = () => { setPracticeReviewProblem(null); stop(); mobileNavigate("feature", "tsume"); };
  const openPracticeReview = async (id: string, signal: AbortSignal) => {
    const response = await accountFetch(`/api/tsume/problems/${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
    if (!response.ok) throw new Error();
    const problem: TsumeProblem = await response.json();
    signal.throwIfAborted();
    if (!problem.id || !["verified", "provider-trusted"].includes(problem.verifiedStatus)) throw new Error();
    stop();
    setPracticeReviewProblem(problem);
    mobileNavigate("feature", "tsume");
  };
  const returnToPracticeReport = () => {
    setPracticeReviewProblem(null);
    mobileNavigate("feature", "settings");
    selectSettingsTab("practice-report");
  };
  const openPublicResearch = (project: ResearchProject, folder: PublicFolder | null) => {
    stop();
    setResearchStartDraft(null);
    setResearchPreview(null);
    updateSelected(null);
    setAnalysis({});
    analysisRef.current = {};
    analysisContextRef.current = {};
    setPublicNoticeDismissed(false);
    setPublicResearchReturn({ folder });
    research.openPublic(project);
    setResearchListOpen(false);
  };
  const openResearchList = () => {
    if (research.saveState === "temporary") {
      stop();
      setResearchStartDraft(null);
      setResearchPreview(null);
      research.close();
    }
    setResearchListOpen(true);
  };
  const enterResearch = () => {
    if (research.saveState === "temporary") research.close();
    setPublicResearchReturn(null);
    stop(); mobileNavigate("feature", "research");
    void research.refresh(); setResearchListOpen(true);
  };
  const enterNext = () => {
    setNextProblemsLoaded(false);
    setNextLibraryOpen(false);
    setNextFromLibrary(false);
    setNextFromHistory(false);
    setLibrarySelection(null);
    stop();
    if (!koushuCatalog.cached()) void koushuCatalog.load().catch(() => {});
    mobileNavigate("feature", "next");
  };
  const enterPc = () => { stop(); mobileNavigate("feature", "pc"); };
  const enterDojo = () => { stop(); mobileNavigate("feature", "dojo"); };
  const enterSettings = () => { stop(); void fetchKifuHistory(); mobileNavigate("feature", "settings"); };
  const returnToMenu = () => {
    if (returningToMenu) return;
    setReturningToMenu(true);
    if (research.saveState === "temporary") research.close();
    setPublicResearchReturn(null);
    if (nextInvestigation) { restoreNormalBeforeInvestigation(); setNextInvestigation(false); }
    stop(); setOpenedFrom(null); setPcInvestigationOrigin(null); setNormalMobileSheet(null);
    window.setTimeout(() => { mobileNavigate("home"); setReturningToMenu(false); }, 140);
  };
  const returnToLibrary = () => {
    restoreReportScrollRef.current = true;
    if (openedFrom === "information") stopProKifuAnalysis();
    else stop();
    mobileNavigate("feature", openedFrom || "settings");
  };
  const stopProKifuAnalysis = () => {
    if (batch.running) stopBatch();
    else stop();
    analysisContextRef.current = {};
    setStatus(old => ({ ...old, analyzing: false, ...(old.connected ? { phase: "connected", message: "接続済み" } : {}) }));
  };
  const restoreProKifu = (id: string) => {
    const saved = proKifuBoards.current.get(id);
    if (!saved) return false;
    setMainline(saved.mainline);
    setPositions(saved.positions);
    setIndex(saved.index);
    setIsVariation(saved.isVariation);
    setFlipped(saved.flipped);
    setLoadedKifuText(saved.text);
    updateSelected(null);
    setPendingPromotion(null);
    analysisSfenRef.current = saved.positions[saved.index].sfen;
    setAnalysisSfen(analysisSfenRef.current);
    analysisRef.current = {};
    setAnalysis({});
    setGraphPoints([]);
    setBatch({ running: false, current: 0, total: 0 });
    setNotice("");
    setError("");
    setOpenedFrom("information");
    return true;
  };
  const openProKifu = (text: string, id: string) => {
    if (!restoreProKifu(id) && !applyKifu(text, undefined, { save: false, pro: true })) return;
    reportScrollRef.current = { x: window.scrollX, y: window.scrollY };
    setOpenedFrom("information");
    mobileNavigate("normal-board", "normal", undefined, id);
  };
  useLayoutEffect(() => {
    const onProBoard = mode === "normal" && mobileView === "normal-board" && openedFrom === "information";
    const id = window.history.state?.shogiProKifu;
    if (onProBoard && typeof id === "string") {
      proKifuBoards.current.set(id, { mainline, positions, index, isVariation, flipped, text: loadedKifuText });
    }
    proKifuPopRef.current = nextId => {
      if (onProBoard || nextId) stopProKifuAnalysis();
      return nextId ? restoreProKifu(nextId) : false;
    };
  });
  // 続きから: 最後に開いたモードを覚える。マイページと、詰将棋・次の一手からの一時的な自由検討は数えない
  const [lastPlace, setLastPlace] = useState<LastPlace | null>(null);
  const lastRecordedNextQuestion = useRef<NextProblem | typeof nextPracticeBack>(null);
  useEffect(() => {
    try { const saved = JSON.parse(accountStorage.getItem(LAST_PLACE_KEY) || "null"); if (saved && saved.mode in LAST_PLACE_TITLES && Number.isFinite(saved.at)) setLastPlace(saved); } catch {}
  }, []);
  useEffect(() => {
    if (mobileView === "home" || mode === "settings" || mode === "next" || tsumeInvestigation || nextInvestigation || openedFrom || practiceReviewProblem) return;
    const place: LastPlace = { mode, at: Date.now() };
    setLastPlace(place);
    writeBrowserStorage(LAST_PLACE_KEY, JSON.stringify(place));
  }, [mobileView, mode, tsumeInvestigation, nextInvestigation, openedFrom, practiceReviewProblem]);
  useEffect(() => {
    if (mode !== "next" || mobileView === "home" || nextInvestigation || practiceReviewProblem) return;
    const question = nextKind === "normal" ? (nextQuestionReady ? nextProblem : null) : nextPracticeBack?.kind === nextKind ? nextPracticeBack : null;
    if (!question) { lastRecordedNextQuestion.current = null; return; }
    if (lastRecordedNextQuestion.current === question) return;
    lastRecordedNextQuestion.current = question;
    const place: LastPlace = { mode: "next", at: Date.now() };
    setLastPlace(place);
    writeBrowserStorage(LAST_PLACE_KEY, JSON.stringify(place));
  }, [mode, mobileView, nextInvestigation, practiceReviewProblem, nextKind, nextProblem, nextQuestionReady, nextPracticeBack]);
  const homeResume: HomeResume | null = (() => {
    if (!lastPlace) return null;
    const when = new Date(lastPlace.at);
    const time = `${when.getMonth() + 1}月${when.getDate()}日 ${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
    if (lastPlace.mode === "normal") {
      const first = mainline[0];
      if (normalRestoreLoaded && normalResumeAvailable && first) return { title: "自由検討", detail: `${first.blackName || "先手"} 対 ${first.whiteName || "後手"} · ${index}手目から`, onClick: () => { stop(); setOpenedFrom(null); setManualOpen(false); openNormalBoard(); } };
      return { title: "自由検討", detail: `前回 ${time}`, onClick: enterNormal };
    }
    const open = { research: enterResearch, tsume: enterTsume, next: enterNext, pc: enterPc, dojo: enterDojo, information: () => { stop(); mobileNavigate("feature", "information"); } }[lastPlace.mode];
    return { title: LAST_PLACE_TITLES[lastPlace.mode], detail: `前回 ${time}`, onClick: open };
  })();
  const showLibraryReturn = mode === "normal" && !tsumeInvestigation && !nextInvestigation && openedFrom !== null;
  const modeTitle = tsumeInvestigation ? "自由検討" : mode === "normal" ? "自由検討" : mode === "research" ? "研究モード" : mode === "tsume" ? "詰将棋" : mode === "next" ? "次の一手" : mode === "pc" ? "PCと対戦" : mode === "dojo" ? "終盤道場" : mode === "information" ? "盤外散歩" : "マイページ";
  useEffect(() => {
    // Account controls are shown by this class (not only CSS :has, which WebKit can leave stale) on the home menu.
    const root = document.documentElement;
    root.classList.toggle("is-home-menu", mobileView === "home");
    return () => root.classList.remove("is-home-menu");
  }, [mobileView]);
  useEffect(() => {
    if ((mode === "settings" || mode === "information") && restoreReportScrollRef.current) {
      restoreReportScrollRef.current = false;
      const frame = requestAnimationFrame(() => {
        window.scrollTo({top:reportScrollRef.current.y,left:reportScrollRef.current.x,behavior:"instant"});
      });
      return () => cancelAnimationFrame(frame);
    }
    if (mode === "normal" && mobileView === "normal-board" && !window.matchMedia(NORMAL_COMPACT_QUERY).matches) {
      let frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          const board = document.querySelector(".normal-workspace");
          const headerHeight = document.querySelector(".app-mode-header")?.getBoundingClientRect().height || 0;
          if (board) window.scrollTo({top:Math.max(0, window.scrollY + board.getBoundingClientRect().top - headerHeight),left:0,behavior:"instant"});
        });
      });
      return () => cancelAnimationFrame(frame);
    }
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    const selector = mobileView === "home" ? "#mobile-home-title" : mobileView === "normal-select" ? "#mobile-normal-select-title" : "[data-screen-title]";
    document.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [mobileView, mode]);

  const setupNavigation = mode === "tsume" ? tsumeBack?.back
    : mode === "pc" || mode === "dojo" ? pcBack?.back
    : mode === "next" ? nextKind !== "normal" ? hisshiReturnToSetup : !nextSetup && nextProblem ? returnToNextSetup : null
    : null;
  const fromProblemLibrary = mode === "tsume" ? tsumeBack?.fromLibrary : mode === "next" && nextFromLibrary;
  const fromAnswerHistory = mode === "next" && (nextKind === "normal" ? nextFromHistory : nextPracticeBack?.fromHistory);
  const problemBack = mode === "next" && (nextFromLibrary || (nextKind === "normal" && nextFromHistory)) && setupNavigation ? () => {
    setupNavigation();
    if (nextFromLibrary) {
      setNextFromLibrary(false);
      setNextLibraryOpen(true);
    } else {
      setNextFromHistory(false);
      setNextHistoryOpen(true);
    }
    window.scrollTo(0, 0);
  } : setupNavigation;
  const problemBackLabel = fromProblemLibrary ? "← 一覧に戻る" : fromAnswerHistory ? "← 回答履歴に戻る"
    : (mode === "pc" || mode === "dojo") && pcBack?.fromHistory ? "← 対戦履歴に戻る" : "← 出題設定に戻る";

  if (mode === "research" && researchListOpen && mobileView !== "home") return <main className="mobile-app-shell research-library-screen"><ResearchLibrary listLoading={research.listLoading} listError={research.listError} onReturnToMenu={returnToMenu} initialFolderId={researchListFolderId} onFolderChange={setResearchListFolderId} publicReturn={publicResearchReturn} onOpenPublic={openPublicResearch} onCopied={research.refresh} flipped={flipped} projects={research.projects} folders={research.folders} onClose={() => setResearchListOpen(false)} onOpen={(id) => { void research.open(id).then((opened) => { if (opened) { setPublicResearchReturn(null); setMode("research"); setResearchListOpen(false); const node = opened.nodes[opened.lastSelectedNodeId || opened.rootNodeId] || opened.nodes[opened.rootNodeId]; if (analysisEnabled) requestAnalysis(node.sfen, node, opened.id); } }); }} onCreate={(folderId) => { research.setError(""); setCreateResearchFolderId(folderId); setResearchListOpen(false); setCreateResearchOpen(true); }} onUpdate={(id, patch) => research.updateProject(id, patch)} onDuplicate={(id) => { void research.duplicate(id).then((copy) => { setMode("research"); setResearchListOpen(false); const node = copy.nodes[copy.rootNodeId]; if (analysisEnabled) requestAnalysis(node.sfen, node, copy.id); }); }} onDelete={(id) => research.remove(id)} onDuplicateFolder={research.duplicateFolder} onCreateFolder={research.createFolder} onTagFolder={research.tagFolder} onRenameFolder={research.renameFolder} onMoveFolder={research.moveFolder} onDeleteFolder={research.deleteFolder} /></main>;
  if (mobileView === "home") {
    const hasOcean = homeDesign !== "classic";
    const designClass = hasOcean ? `home-screen-ocean ${homeDesign !== "ocean" ? `home-screen-${homeDesign}` : ""}` : "";
    return <main className={`mobile-app-shell home-screen ${designClass}`}>
      {homeDesign === "jellyfish-ascii" ? <SeaText scene="jelly"/> : hasOcean && <HomeOcean variant={homeDesign}/>}
      <MobileHome showArtwork={homeDesignLoaded && homeDesign === "classic"} homeDesign={homeDesign} resume={homeResume} onNormal={enterNormal} onTsume={enterTsume} onResearch={enterResearch} onNext={enterNext} onPc={enterPc} onDojo={enterDojo} onInformation={()=>{stop();mobileNavigate("feature","information");}} needsPlayerName={settingsHydrated&&!splitPlayerNames(userPreferences.playerName).length} onSettings={()=>{enterSettings();if(!splitPlayerNames(userPreferences.playerName).length)selectSettingsTab("common");}}/>
    </main>;
  }
  if (mobileView === "normal-select") {
    const previewIndex=Math.min(Math.max(0,index),positions.length-1);
    const previewFlipped=importedBoardFlipped(mainline[0],userPreferences,flipped);
    const previewLabel=previewIndex?`${previewIndex}手目の局面`:"開始局面";
    return <main className="mobile-app-shell mobile-normal-select-screen">
    <header className="mobile-screen-header"><button type="button" onClick={()=>{if(manualOpen)setManualOpen(false);else returnToMenu();}}>{manualOpen?"← 自由検討メニューに戻る":"← メニューへ戻る"}</button><strong>自由検討</strong></header>
    {manualOpen ? <ManualKifuEditor playerName={userPreferences.playerName} initial={manualEditing} onSave={saveManualKifu} onClose={()=>setManualOpen(false)} renderBoard={props=><ShogiBoard {...props} onDragSource={source=>source.startsWith("hand:")?props.onHand(source.slice(5) as PieceType):props.onSquare(source)} onDropPiece={(_source,destination)=>props.onSquare(destination)} helpText="手番の駒を選び、移動先を押して入力します"/>}/> : <section className="normal-review-menu ui-page" aria-labelledby="normal-review-title">
      <header className="ui-page-heading"><h1 id="normal-review-title">自由検討</h1></header>
      <div className="normal-review-card ui-surface">
        <div className="normal-review-methods">
          <button type="button" onClick={loadClipboard}><span>01</span><strong>棋譜を貼り付け</strong><small>コピーしたテキストから</small></button>
          <label><span>02</span><strong>棋譜ファイルを開く</strong><small>KIF・KI2・CSA・JKF（複数選択可）</small><input type="file" aria-label="棋譜ファイルを開く" multiple disabled={kifuFilesLoading} accept=".kif,.kifu,.ki2,.ki2u,.csa,.jkf,.json,.txt,text/plain,application/json" onChange={event=>{const files=Array.from(event.currentTarget.files ?? []);event.currentTarget.value="";void loadKifuFiles(files);}}/></label>
          <button type="button" onClick={()=>openManualKifu()}><span>03</span><strong>棋譜を入力</strong><small>対面対局の手順を再現</small></button>
          <button type="button" onClick={()=>void openHistory()}><span>04</span><strong>棋譜履歴</strong><small>これまでの棋譜から選ぶ</small></button>
          <button type="button" onClick={event=>void openSavedKifu(event.currentTarget)}><span>05</span><strong>お気に入りの棋譜</strong><small>保存したお気に入りから</small></button>
        </div>
        {normalResumeAvailable && mainline[0] ? <div className="normal-review-selected"><div><small>選択中の棋譜</small><h2 className="review-player-names"><span>先手：{mainline[0].blackName||"先手"}</span><span>後手：{mainline[0].whiteName||"後手"}</span></h2><p>{mainline.length-1}手{loadedKifuText.match(/^開始日時[：:]([^\r\n]+)/m)?.[1] ? ` · ${loadedKifuText.match(/^開始日時[：:]([^\r\n]+)/m)![1]}`:""}</p><span>前回の検討局面を含めて保持しています。</span></div><div className="normal-review-preview" data-preview-ply={previewIndex}><p className="normal-review-preview-caption">{previewLabel}</p><div className="position-thumbnail"><PositionPreview position={positions[previewIndex]} flipped={previewFlipped} label={previewLabel}/></div></div></div> : <p className="normal-review-empty">入力方法を選ぶか、棋譜履歴から選んでください。</p>}
        {(error||normalStorageWarning||notice||kifuFilesLoading)&&<p className="normal-review-message" role={error||normalStorageWarning?"alert":"status"}>{error||normalStorageWarning||notice||"棋譜ファイルを読み込み中…"}</p>}
        <button className="normal-review-start" disabled={!normalRestoreLoaded||!normalResumeAvailable} onClick={openNormalBoard}>検討を開始</button>
      </div>
    </section>}
    {historyOpen && <KifuHistoryDialog loading={historyLoading} loadError={historyLoadError} onEditMoves={id=>{const item=kifuHistory.find(item=>item.id===id);if(item)openManualKifu({id:item.id,text:item.text});}} playerName={userPreferences.playerName} importOrientation={userPreferences.importOrientation} importPosition={userPreferences.importPosition} flipped={flipped} initialEditId={historyEditingId} onDelete={deleteHistoryItem} items={kifuHistory.map(item => ({...item, playerResult:resultForPlayer(item.text,item.blackName,item.whiteName,userPreferences.playerName,item.positions), tags: item.metadataOverride?.[playerSide(item,userPreferences.playerName) === "black" ? "whiteTags" : "blackTags"] ?? ((playerSide(item,userPreferences.playerName) === "black" ? item.whiteStrategy : item.blackStrategy) || "不明").split("・")}))} onClose={() => {setHistoryOpen(false);setHistoryEditingId(undefined);}} onOpen={id => {const item=kifuHistory.find(game=>game.id===id);if(item)openHistoryItem(item);}} onSave={editHistoryMetadata} />}
    {savedKifuOpen && <SavedKifuDialog playerName={userPreferences.playerName} items={savedKifu} loading={savedKifuLoading} loadError={savedKifuError} onRetry={()=>void openSavedKifu()} onClose={closeSavedKifu} onOpen={loadSavedKifu} onSave={updateSavedKifuMetadata} onDelete={deleteSavedKifu} />}
    <ClipboardFallbackDialog open={clipboardFallback} text={clipboardText} error={error} onChange={value=>{setClipboardText(value);setError("");}} onClose={closeClipboardFallback} onLoad={loadClipboardFallback} />
  </main>;
  }

  const importedInvestigation = Boolean(tsumeInvestigation || nextInvestigation || pcInvestigationOrigin || showLibraryReturn);
  const mainlineReturnLabel = importedInvestigation ? "元の手順に戻る" : "本譜に戻る";
  const returningFromPracticeReview = mode === "tsume" && Boolean(practiceReviewProblem);
  return (
    <main>
      <header className="topbar desktop-topbar app-mode-header">
        {returningFromPracticeReview ? <button type="button" className="app-menu-button" onClick={returnToPracticeReport}>← 練習レポートへ戻る</button> : <button type="button" className={`app-menu-button ${returningToMenu ? "leaving" : ""}`} onClick={tsumeInvestigation ? () => closeTsumeInvestigation("tsume") : pcInvestigationOrigin && mode === "normal" ? () => { stop(); mobileNavigate("feature",pcInvestigationOrigin); setPcInvestigationOrigin(null); } : problemBack ? problemBack : nextInvestigation ? returnToNextProblem : showLibraryReturn ? returnToLibrary : mode === "normal" ? ()=>{stop();mobileNavigate("normal-select","normal");} : mode === "research" && research.project ? openResearchList : returnToMenu}>{tsumeInvestigation ? "← 詰将棋へ戻る" : pcInvestigationOrigin && mode === "normal" ? pcInvestigationOrigin === "dojo" ? "← 終盤道場へ戻る" : "← PC対戦へ戻る" : problemBack ? problemBackLabel : nextInvestigation ? "← 次の一手へ戻る" : showLibraryReturn ? openedFrom === "information" ? "← 盤外散歩へ戻る" : "← マイページへ戻る" : mode === "normal" ? "← 自由検討メニューに戻る" : mode === "research" && research.project ? research.saveState === "temporary" ? "← 公開一覧へ戻る" : "← 棋譜一覧に戻る" : "← メニューへ戻る"}</button>}
        <strong className="app-mode-title" data-screen-title tabIndex={-1}>{nextInvestigation ? "自由検討 · 次の一手" : mode === "normal" && mobileView === "normal-board" && !tsumeInvestigation ? `${modeTitle} · ${sourceName}` : modeTitle}</strong>
        <div className="app-header-actions">
          <div className={`connection ${status.phase}`}><i />{status.message}</div>
          {normalCompactBoard && <button type="button" className="app-more-button" aria-haspopup="dialog" onClick={() => setNormalMobileSheet("menu")}>その他</button>}
        </div>
      </header>

      {(mode === "tsume" || tsumeInvestigation) && <div className="tsume-practice-host" hidden={mode !== "tsume"}><TsumePractice reviewProblem={practiceReviewProblem} onReturnToReport={practiceReviewProblem ? returnToPracticeReport : undefined} onSetupNavigationChange={updateTsumeSetupNavigation} onInvestigate={openTsumeInvestigation} investigationActive={Boolean(tsumeInvestigation)} renderBoard={(props) => <ShogiBoard {...props} showLastMove={showLastMove} />} /></div>}
      {(mode === "pc" || mode === "dojo" || pcInvestigationOrigin) && <div hidden={mode !== "pc" && mode !== "dojo"}><PcMatch key={pcInvestigationOrigin || mode} onSetupNavigationChange={updatePcSetupNavigation} dojo={(pcInvestigationOrigin || mode) === "dojo"} onInvestigate={openPcMatchInvestigation} renderBoard={(props) => <ShogiBoard {...props} showLastMove={showLastMove} />} /></div>}
      {mode === "normal" && !normalRestoreLoaded && <section className="kifu-panel panel normal-restore-loading" role="status"><p>棋譜を復元中…</p></section>}
      {(mode === "information" || openedFrom === "information") && <InformationHub hidden={mode !== "information"} page={informationPage} setPage={setInformationPage} query={proQuery} setQuery={setProQuery} proPage={proPage} setProPage={setProPage} onOpenKifu={openProKifu}/>}
      {mode === "settings" && <section className="settings-panel panel ui-page mp-page">
        <header className="ui-page-heading mp-heading"><h1>マイページ</h1>{account?.name&&<span className="mp-account"><span>ログイン中</span><strong>{account.name}</strong></span>}</header>
        <div className="mp-layout">
        <SettingsTabs value={settingsTab} onChange={selectSettingsTab} showAdmin={Boolean(isAdmin)}/>
        <div className="mp-content">
        {settingsTab === "report" && <MatchReport view={reportView} onViewChange={setReportView} onEditGame={id => {setHistoryEditingId(id);setHistoryOpen(true);}} onOpenGame={(id, previewIndex) => { const game = kifuHistory.find(item => item.id === id); if (game) openHistoryItem(game, previewIndex); }} playerName={userPreferences.playerName} games={kifuHistory.map(game => { const side = playerSide(game, userPreferences.playerName); return { id:game.id, text:game.text, positions:game.positions, blackName:game.blackName, whiteName:game.whiteName, side, result:resultForPlayer(game.text, game.blackName, game.whiteName, userPreferences.playerName, game.positions) || "unknown", tags:game.opening?.sides[side === "black" ? "white" : "black"].tags || ((side === "black" ? game.whiteStrategy : game.blackStrategy) || "不明").split("・"), strategy:game.opening?.sides[side === "black" ? "white" : "black"].base || (side === "black" ? game.whiteStrategy : game.blackStrategy) || "不明", savedAt:game.savedAt }; })} />}
        {settingsTab === "practice-report" && <PracticeReport filters={practiceReportFilters} onFilterChange={setPracticeReportFilters} onReview={openPracticeReview} />}
        {settingsTab === "strength" && <KifuStrengthReport />}
        {settingsTab === "common" && <SettingsPanel id="common" label="共通設定">
          <SettingsGroup title="プロフィール">
          <SettingRow layout="stack" className="player-names-setting" title="本人の対局名" help="棋譜で使う対局名を100文字以内で入力してください。盤面の自動反転・勝敗集計・次の一手に使います。" helpId="player-names-help"><PlayerNameFields value={userPreferences.playerName} onChange={names=>{
            writeBrowserStorage("shogi-player-names-v1",names);
            setUserPreferences(previous=>({...previous,playerName:names}));
          }}/></SettingRow>
          </SettingsGroup>
          <HomeDesignSettings value={homeDesign} onChange={applyHomeDesign} onPreview={()=>mobileNavigate("home")}/>
          <SettingsGroup title="使い方">
          <SettingRow title="使い方ガイド" help="画面の見方と、設定できる項目の一覧です。"><a className="mp-button" href="/guide">開く</a></SettingRow>
          </SettingsGroup>
          <SettingsGroup title="起動・操作">
          <SettingRow title="起動時に開く画面" help="次回起動時に表示するモード"><select value={startupMode} onChange={(event) => setStartupMode(event.target.value as typeof startupMode)}><option value="last">前回</option><option value="normal">自由検討</option><option value="research">研究モード</option><option value="tsume">実戦詰将棋</option></select></SettingRow>
          <SettingSwitch title="操作音" help="着手時などの効果音"><input type="checkbox" checked={soundEnabled} onChange={(event) => setSoundEnabled(event.target.checked)} /></SettingSwitch>
          </SettingsGroup>
          <SettingsGroup title="棋譜・盤面">
          <SettingRow title="棋譜読込時の盤面の向き" help="棋譜を開くときに適用。「本人を手前」で本人が見つからない場合は先手を手前にします。"><select aria-label="棋譜読込時の盤面の向き" value={userPreferences.importOrientation} onChange={event => setUserPreferences({...userPreferences, importOrientation:event.target.value as typeof userPreferences.importOrientation})}><option value="player">本人を手前にする</option><option value="keep">現在の向きを維持</option><option value="black">先手を手前にする</option><option value="white">後手を手前にする</option></select></SettingRow>
          <SettingRow title="棋譜読込後の局面" help="自動：序盤の駒の交換を避け、駒取りが続く直前の局面を開きます。目印がない場合は、全体の約4割の手数の局面を開きます。"><select aria-label="棋譜読込後の局面" value={userPreferences.importPosition} onChange={event => setUserPreferences({...userPreferences, importPosition:event.target.value as typeof userPreferences.importPosition})}><option value="source">中盤の入り口（自動）</option><option value="start">開始局面</option><option value="middle">中間局面</option><option value="last">最終局面</option></select></SettingRow>
          <SettingSwitch title="最善手の矢印" help="自由検討・研究のAI検討中に表示"><input aria-label="最善手の矢印" type="checkbox" checked={userPreferences.showBestMove} onChange={event => setUserPreferences({...userPreferences, showBestMove:event.target.checked})} /></SettingSwitch>
          <SettingRow title="盤面の向き" help="選んだ側の駒を手前に表示"><select value={flipped ? "white" : "black"} onChange={(event) => setFlipped(event.target.value === "white")}><option value="black">先手を下に表示 ▲</option><option value="white">後手を下に表示 △</option></select></SettingRow>
          <SettingSwitch title="最後に動かした駒のマスを強調" help="直前の着手先を赤く表示"><input type="checkbox" checked={showLastMove} onChange={(event) => setShowLastMove(event.target.checked)} /></SettingSwitch>
          <SettingSwitch title="筋・段番号" help="盤面の座標を表示"><input type="checkbox" checked={showCoordinates} onChange={(event) => setShowCoordinates(event.target.checked)} /></SettingSwitch>
          </SettingsGroup>
          <SettingsGroup title="アカウント">
            {account && account.name !== account.username && <SettingRow title="表示名"><span className="mp-value">{account.name}</span></SettingRow>}
            <SettingRow title="ユーザー名" help="ログインに使っている名前です。"><span className="mp-value">{account?.username || "—"}</span></SettingRow>
          <PasswordChange username={account?.username || ""}/>
          {account && !isAdmin && <AccountDelete username={account.username || ""}/>}
          </SettingsGroup>
        </SettingsPanel>}
        {settingsTab === "normal" && <SettingsPanel id="normal" label="自由検討">
          <SettingsGroup title="解析の既定値">
          <SettingRow title="既定の解析時間" help="自由検討で1局面を解析する時間"><select value={analysisPreset} onChange={(event) => setAnalysisPreset(event.target.value)}><option value="30">30秒</option><option value="60">60秒</option><option value="120">120秒</option></select></SettingRow>
          <SettingRow title="候補手数 MultiPV" help="自由検討で表示する候補手の数"><select value={multiPv} onChange={(event) => setMultiPv(event.target.value)}>{[1,2,3,4,5].map((value) => <option key={value}>{value}</option>)}</select></SettingRow>
          <SettingSwitch title="局面変更時の自動解析" help="着手・棋譜移動時に解析"><input type="checkbox" checked={autoAnalysis} onChange={(event) => setAutoAnalysis(event.target.checked)} /></SettingSwitch>
          </SettingsGroup>
        </SettingsPanel>}
        {settingsTab === "research" && <SettingsPanel id="research" label="研究">
          <SettingsGroup title="解析の設定">
          <SettingRow title="解析時間" help="研究で1局面を解析する時間"><select aria-label="研究の解析時間" value={researchSeconds} onChange={event => setResearchSeconds(Number(event.target.value))}>{[3,10,30,60,120].map(value => <option key={value} value={value}>{value}秒</option>)}</select></SettingRow>
          <SettingRow title="候補手数 MultiPV"><select aria-label="研究の候補手数" value={researchMultiPv} onChange={event => setResearchMultiPv(Number(event.target.value))}>{[1,3,5,10].map(value => <option key={value}>{value}</option>)}</select></SettingRow>
          <SettingRow title="読み筋・追加する手数"><select aria-label="研究の読み筋手数" value={researchPvLength} onChange={event => setResearchPvLength(Number(event.target.value))}>{[4,8,12,16].map(value => <option key={value}>{value}</option>)}</select></SettingRow>
          <SettingRow title="追加解析の時間" help="同じ局面の探索情報を再利用して追加解析する時間"><select aria-label="研究の追加解析時間" value={userPreferences.researchExtendedMinutes} onChange={event => setUserPreferences({...userPreferences, researchExtendedMinutes:Number(event.target.value)})}>{[1,2,3,5,10].map(value => <option key={value} value={value}>{value}分</option>)}</select></SettingRow>
          </SettingsGroup>
          <SettingsGroup title="画面の表示">
          <SettingRow title="盤面の幅比率" help="パソコンで、盤面と変化マップの幅の比を調整します。スマホには適用しません。"><BoundedNumberInput label="研究の盤面幅比率" min={22} max={55} value={Math.round(researchBoardPercent)} onCommit={saveResearchWidth} /></SettingRow>
          </SettingsGroup>
        </SettingsPanel>}
        {isAdmin && settingsTab === "tsume" && <SettingsPanel id="tsume" label="詰将棋">
          <SettingsGroup title="出題">
            <SettingRow title="詰将棋の出題設定" help="出題元・手数・挑戦状況を選択"><button type="button" className="mp-button" onClick={() => setMode("tsume")}>開く</button></SettingRow>
          </SettingsGroup>
          <TsumeManagement/>
        </SettingsPanel>}
        {isAdmin && settingsTab === "admin" && <SettingsPanel id="admin" label="管理者設定" description="解析エンジン・データ管理・問題の自動作成の設定です。管理者にだけ表示されます。">
          <SettingsGroup title="詰将棋の自動作成">
          <TsumeCompose/>
          </SettingsGroup>
          <SettingsGroup title="解析エンジン">
          <EngineSelection onChanged={()=>void refreshEngineInfo()}/>
          <SettingRow title="エンジン状態" help="解析に利用する接続状態"><span>{status.message}</span></SettingRow>
          <SettingRow title="接続確認" help="エンジンへ再接続します"><button type="button" onClick={() => { stop(); connectRef.current(); }}>再接続</button></SettingRow>
          {engineInfo && <details className="engine-info-card"><summary>解析ソフト情報</summary><span>ソフト名: {engineInfo.engine?.engineName || "取得できません"}</span><span>作者: {engineInfo.engine?.engineAuthor || "取得できません"}</span><span>実行ファイル: {engineInfo.engine?.executable || "取得できません"}</span><span>評価関数: {engineInfo.evaluation || "取得できません"}</span><span>状態: {engineInfo.engine?.connected ? "使用中" : "接続失敗"}</span><button type="button" onClick={() => void refreshEngineInfo()}>情報を更新</button></details>}
          </SettingsGroup>
          <SettingsGroup title="データ管理">
          <details className="backup-controls" onToggle={(event) => { if ((event.currentTarget as HTMLDetailsElement).open) void loadBackups().catch((cause) => setError(cause instanceof Error ? cause.message : "バックアップ状態を取得できませんでした。")); }}><summary>バックアップを管理</summary><div><button type="button" onClick={() => void createBackup()} disabled={backupBusy}>今すぐバックアップ</button><label>ファイルから復元<input type="file" accept="application/json,.json" disabled={backupBusy} onChange={(event) => { const file=event.target.files?.[0]; event.target.value=""; if(file) void restoreBackup(file); }} /></label></div>
            {backupStatus && <p>自動: サーバー稼働中に24時間ごとに変更を確認（最新{backupStatus.retention}世代）。保存先: <code>{backupStatus.backupDirectory}</code><br />最終成功: {backupStatus.lastSuccessfulAt ? new Date(backupStatus.lastSuccessfulAt).toLocaleString("ja-JP") : "まだありません"}<br />次回確認: {backupStatus.nextCheckAt ? new Date(backupStatus.nextCheckAt).toLocaleString("ja-JP") : backupStatus.automaticRunning ? "確認中" : "サーバー起動待ち"}<br />最新結果: {backupStatus.lastResult ? backupStatus.lastResult.ok ? `${backupStatus.lastResult.skipped ? "変更なし（作成せず）" : `${backupStatus.lastResult.kind}成功`} ${new Date(backupStatus.lastResult.at).toLocaleString("ja-JP")}` : `失敗 ${new Date(backupStatus.lastResult.at).toLocaleString("ja-JP")}: ${backupStatus.lastResult.error || "原因不明"}` : "まだありません"}</p>}
            {backupList.length>0&&<ul>{backupList.map((item)=><li key={item.name}><a href={`/api/backups/${encodeURIComponent(item.name)}`} download>{new Date(item.createdAt).toLocaleString("ja-JP")}</a><small>{item.name.includes("-auto") ? "自動" : "手動"}・履歴{item.counts.history || 0}件・{item.sizeBytes ? `${(item.sizeBytes/1048576).toFixed(1)}MB` : ""}</small></li>)}</ul>}
          </details>
          <SettingRow title="初期設定に戻す" help="本人の対局名を含む、このページの各設定を初期値に戻します。"><button type="button" className="mp-button danger" onClick={() => { writeBrowserStorage("shogi-player-names-v1",""); setUserPreferences(accountDefaults); setStartupMode("last"); setSoundEnabled(false); setFlipped(false); setShowLastMove(true); setShowCoordinates(true); setAnalysisPreset("60"); setMultiPv("3"); setResearchSeconds(60); setResearchMultiPv(3); setResearchPvLength(8); saveResearchWidth(35); setAutoAnalysis(true); setNextMoveAnalysisSeconds(DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS.seconds); setNextMoveAnalysisMultiPv(DEFAULT_NEXT_MOVE_ANALYSIS_SETTINGS.multiPv); }}>初期設定に戻す</button></SettingRow>
          <ProKifuUpdateLog />
          </SettingsGroup>
          <SettingsGroup title="バックグラウンドでの問題作成" description="Macを使っていない間に、過去の棋譜から問題を自動で作ります。">
          <IdleAnalysisSettings />
          <p className="settings-note">次の一手：本人の保存済み棋譜・手番から作成します。</p>
          <SettingRow title="1局面あたりの解析時間" help="候補を探す一次解析の時間"><select aria-label="次の一手 1局面あたりの解析時間" value={nextMoveAnalysisSeconds} onChange={(event) => updateNextMoveAnalysisSettings(Number(event.target.value), nextMoveAnalysisMultiPv)}>{NEXT_MOVE_ANALYSIS_SECONDS.map((seconds: number) => <option key={seconds} value={seconds}>{seconds}秒</option>)}</select></SettingRow>
          <SettingRow title="候補手数" help="一次解析で取得する候補手の数"><select aria-label="次の一手 候補手数" value={nextMoveAnalysisMultiPv} onChange={(event) => updateNextMoveAnalysisSettings(nextMoveAnalysisSeconds, Number(event.target.value))}>{NEXT_MOVE_ANALYSIS_CANDIDATES.map((count: number) => <option key={count} value={count}>{count}手</option>)}</select></SettingRow>
          <SettingRow title="候補の再解析時間（固定）" help="最善手と実戦の手を同じ時間・候補1手で再確認"><span>{Math.max(15, nextMoveAnalysisSeconds)}秒／局面</span></SettingRow>
          <p className="settings-note">再解析は「一次解析の時間」と「15秒」の長い方を使います。</p>
          </SettingsGroup>
          <SettingsGroup title="問題の抽出条件（固定）" description="「次の一手」の問題にする局面の基準です。ここでは変更できません。">
          <p className="settings-note">評価値は本人視点。＋は有利、−は不利です。</p>
          <SettingRow title="優勢を失う" help="最善手が＋800以上 → 実戦の手が＋200以下、低下幅600以上"/>
          <SettingRow title="互角から大きく不利になる" help="最善手が−200〜＋200 → 実戦の手が−800以下、低下幅600以上"/>
          <SettingRow title="明確な形勢逆転" help="最善手が＋200以上 → 実戦の手が−200以下、低下幅500以上"/>
          <SettingRow title="詰み逃し" help="最善手から連続王手で即詰みになる局面。必至・王手以外を挟む勝ち筋は除外します。"/>
          <SettingRow title="互角以上から被詰みになる" help="最善手で−200以上の局面から、実戦の手で連続王手の即詰みになった局面です。最善手でも−200未満か詰まされる局面と、延命だけの局面は除きます。"/>
          <p className="settings-note">一次・再解析の両方で条件を確認。最善手の着手・合法手1手・評価不明・重複の局面は除外します。</p>
          </SettingsGroup>
          <p className="settings-save-state" role="status">{settingsSaved ? "保存しました" : "保存済み・次回の問題作成から適用"}</p>
        </SettingsPanel>}
        </div>
        </div>
      </section>}
      {(mode === "next" || nextInvestigation) && <section style={mode!=="next"?{display:"none"}:undefined} className={`next-move-panel panel ${nextKind !== "normal" ? hisshiReturnToSetup ? "next-answer-screen hisshi-answer-screen" : "next-setup-screen ui-page" : nextSetup ? "next-setup-screen ui-page" : "next-answer-screen"}`}>

        {(nextLibraryOpen || nextFromLibrary) && <div hidden={!nextLibraryOpen}><NextProblemLibrary
          visible={nextLibraryOpen}
          kifuLoading={!nextProblemsLoaded || !nextHistoryLoaded}
          kifuError={nextProblemsError || nextHistoryError}
          onClose={() => setNextLibraryOpen(false)}
          onOpenKoushu={(problem) => {
            setNextFromLibrary(true);
            setLibrarySelection({ kind: "koushu", problem });
            setNextKind("koushu");
            setNextLibraryOpen(false);
          }}
          onOpenHisshi={(problem) => {
            setNextFromLibrary(true);
            setLibrarySelection({ kind: "hisshi", problem });
            setNextKind("hisshi");
            setNextLibraryOpen(false);
          }}
          kifu={playableNextProblems.map((item) => {
            const status = nextHistory[item.id]?.status;
            return {
              id: item.id, sfen: item.sfen,
              open: () => { setNextFromLibrary(true); setNextKind("normal"); setNextLibraryOpen(false); openNextProblem(item); },
              title: `${item.ply}手目`,
              source: item.sourceName,
              status: nextAnswerStatus(status),
            };
          })} /></div>}
        {nextLibraryOpen ? null : nextKind === "hisshi" ? <NextHisshi
            onOpenLibrary={openNextLibrary}
            initialProblem={librarySelection?.kind === "hisshi" ? librarySelection.problem : null}
            onInvestigate={openNextInvestigation}
            investigationActive={nextInvestigation}
            onSetupNavigationChange={updateHisshiSetupNavigation}
            selection={<NextProblemKind value={nextKind} onChange={(value) => { if(value === "normal") setNextProblemsLoaded(false); setNextKind(value); returnToNextSetup(); }} />}
            renderBoard={(props) => <ShogiBoard {...props} helpText="王手をかけずに必死を作ってください" />}
          /> : nextKind === "koushu" ? <NextKoushu
            onOpenLibrary={openNextLibrary}
            initialProblem={librarySelection?.kind === "koushu" ? librarySelection.problem : null}
            onInvestigate={openNextInvestigation}
            investigationActive={nextInvestigation}
            onSetupNavigationChange={updateHisshiSetupNavigation}
            selection={<NextProblemKind value={nextKind} onChange={(value) => { if(value === "normal") setNextProblemsLoaded(false); setNextKind(value); returnToNextSetup(); }} />}
            renderBoard={(props) => <ShogiBoard {...props} attacker={undefined} helpText="駒を取らず、王手でもない好手を探してください" />}
          /> : nextSetup ? <NextProblemSetup
          selection={<NextProblemKind value={nextKind} onChange={value=>{setNextKind(value);returnToNextSetup();}}/>}
          description="自分の対局で悪手を指した局面を出題します。本当はどう指せばよかったかを考えて、悪手を反省しましょう。"
          statusHeadingId="next-status-heading"
          statusFilter={nextStatusFilter}
          showPending
          onStatusChange={setNextStatusFilter}
          availableCount={availableNextProblems.length}
          loading={!nextProblemsLoaded || !nextHistoryLoaded}
          loadError={nextProblemsError || nextHistoryError}
          historyCount={Object.keys(nextHistory).length}
          historyOpen={nextHistoryOpen}
          historyControlsId="next-answer-history"
          onToggleHistory={()=>setNextHistoryOpen(open=>!open)}
          onOpenLibrary={openNextLibrary}
          onStart={chooseNextProblem}
          statusNotice={nextProblemsError || nextHistoryError ? <div className="next-empty-state"><p>問題を読み込めませんでした。</p></div> : nextProblemsLoaded && nextHistoryLoaded && availableNextProblems.length === 0 ? <div className="next-empty-state">
            <p>条件に合う問題がありません。</p>
            <span>共通設定で本人の対局名を登録し、自由検討で過去棋譜を取り込んでください。</span>
            <span>自動解析で条件に合う局面が見つかると、問題が追加されます。</span>
            {nextStatusFilter !== "all" && <span>挑戦状況を「すべて」にすると見つかる場合があります。</span>}
            {isAdmin && <button type="button" onClick={() => { enterSettings(); selectSettingsTab("admin"); }}>管理者設定</button>}
          </div> : null}
          historyPanel={nextHistoryOpen && <section className="practice-history-panel next-answer-history" id="next-answer-history" aria-label="次の一手の回答履歴">
            <h3>回答履歴</h3><p className="practice-history-note">各問題の最新の回答を表示します。</p>
            {!Object.keys(nextHistory).length && <p className="practice-history-empty">回答すると、ここに履歴が残ります。</p>}
            {Object.entries(nextHistory).sort((a,b)=>b[1].answeredAt.localeCompare(a[1].answeredAt)).map(([id,record])=>{
              const problem=storedNextProblems.find(item=>item.id===id),sfen=record.sfen||problem?.sfen;
              let preview:AnalyzedPosition|null=null;
              try { if(sfen)preview=snapshotFromSFEN(sfen); } catch {}
              const answer=sfen?displayPv(sfen,[record.answer]).join(" "):record.answer;
              return <article className="next-answer-history-entry" key={id}>
                <div><strong className={record.status.startsWith("正解")?"history-correct":""}>{record.status}{record.revealed?"（解答を表示）":record.hintUsed?"（ヒントあり）":""}</strong><time dateTime={record.answeredAt}>{new Date(record.answeredAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})}</time><p>{record.ply??problem?.ply??"—"}手目 · 回答 {answer||"不明"}</p><small>挑戦 {record.attempts}回</small>{problem&&<button type="button" onClick={()=>{setNextFromHistory(true);openNextProblem(problem);}}>もう一度解く</button>}</div>
                {preview&&<div className="next-answer-history-preview"><PositionPreview position={preview} flipped={sfen?.split(/\s+/)[1]==="w"} label="回答した問題の局面"/></div>}
              </article>;
            })}
          </section>}
        /> : !nextProblem ? <p>問題を準備できませんでした。設定に戻ってください。</p> : <>
          {/* 棋譜からの問題も、好手問題・必死問題と同じ画面の作りにする（2026-11-28 ユーザー依頼「平仄を合わせてください」）。
              見出し（題・時計・手番）、盤、盤の下の操作ボタン、右の問題文・ヒント・結果・解説。部品は components/NextProblemParts.tsx */}
          <div className="kifu-practice" aria-label="次の一手・棋譜からの問題" data-problem-id={nextProblem.id}>
          <div className="tsume-workspace"><section className="panel tsume-problem">
            <header className="tsume-problem-info"><strong>悪手を反省する</strong><time aria-label="思考時間" dateTime={`PT${Math.floor(nextThinkingElapsed / 1000)}S`}>{formatElapsed(nextThinkingElapsed)}</time><i className="ready">{nextResult === "判定中" ? "解析中" : nextResult ? "判定終了" : nextQuestionReady ? "あなたの手番" : "準備中"}</i></header>
            <ShogiBoard showLastMove={showLastMove} candidatePvs={nextHintMoves.map(usi => [usi])} unrankedCandidates position={currentPosition} selected={selected} legalSquares={legalSquares} flipped={nextFlip ?? nextProblemFlipped} onFlip={() => setNextFlip(!(nextFlip ?? nextProblemFlipped))} helpText="駒を選び、移動先を押して回答してください" onSquare={movePiece} onHand={selectHandPiece} onDragSource={(source) => { if (!nextResult && nextQuestionReady) updateSelected(source); }} onDropPiece={(source,destination)=>movePiece(destination,source)} />
            {nextReviewReady && nextReplayPositions.length > 0 && <ReplayNav className="next-steps-board" label={nextReplay.line === "answer" && nextDetails?.answer ? "あなたの手" : "最善手"} index={nextReplayIndex} total={nextReplayPositions.length - 1} move={currentPosition.move} onStep={stepNextReplay} />}
            <div className="tsume-actions" aria-label="問題操作">
              <button type="button" onClick={() => openNextProblem(nextProblem)}>最初から</button>
              <button type="button" onClick={showNextHint} disabled={Boolean(nextResult) || !nextQuestionReady || nextHintLoading || nextHint?.problemId === nextProblem.id} aria-busy={nextHintLoading}>{nextHintLoading ? "ヒント…" : "ヒント"}</button>
              <button type="button" onClick={() => revealNextAnswer()} disabled={Boolean(nextResult) || !nextQuestionReady || nextRevealLoading} aria-busy={nextRevealLoading}>{nextRevealLoading ? "解答…" : "解答"}</button>
              <button type="button" onClick={investigateNext} disabled={nextResult === "判定中" || (!nextResult && !nextQuestionReady)}>自由検討</button>
              <button type="button" className="primary" onClick={goToNextProblem}>次の問題</button>
            </div>
            <aside className="tsume-assist" aria-live="polite">
              <NextQuestion source={<>{nextProblem.sourceType === "research" ? `研究：${nextProblem.sourceName || nextProblem.sourceId}` : `自分の対局${nextProblem.sourceName ? `（${nextProblem.sourceName}）` : ""}`}・{nextProblem.ply}手目</>} sfen={nextProblem.sfen} side={nextProblem.side} previousMove={nextProblem.previousMove} situation={nextResult ? undefined : "形勢を損ねない一手を探してください。一手指すと、AIが判定します。"} />
              {!nextResult && !nextQuestionReady && <div className={`next-question-loading ${nextQuestionLoadError ? "error" : ""}`} role="status">{nextQuestionLoadError ? <><span>問題を準備できませんでした。</span><button type="button" onClick={() => openNextProblem(nextProblem)}>再試行</button></> : "問題を準備中…"}</div>}
              <HintNote sfen={nextProblem.sfen} moves={nextHintMoves} />
              {nextResult === "解答" ? <AnswerRevealNotice /> : nextResult && <section role="status" className={`next-result-card ${nextResult === "判定中" ? "pending" : nextResult.includes("不正解") ? "wrong" : nextResult.includes("正解") ? "correct" : "unknown"}`}>
                <strong>{nextResult === "判定中" ? "解析中…" : nextResult}</strong>
                {nextDetails?.reason && <p className="next-judgement-reason">{nextDetails.reason}</p>}
                {nextHint?.problemId === nextProblem.id && nextResult !== "判定中" && <p className="next-hint-used">ヒントを使って回答しました。</p>}
                {nextResult === "判定保留" && <button type="button" onClick={() => nextAnswerRetryRef.current?.()}>再判定</button>}
              </section>}
              {nextReviewReady && nextReplayPositions.length > 0 && <ReplayNav className="next-steps-side" label={nextReplay.line === "answer" && nextDetails?.answer ? "あなたの手" : "最善手"} index={nextReplayIndex} total={nextReplayPositions.length - 1} move={currentPosition.move} onStep={stepNextReplay} />}
              {nextDetails && nextResult && nextResult !== "判定中" && <NextAnswerDetailsView details={nextDetails} replayLine={nextReplay.line} onReplay={line=>setNextReplay({line,index:1})} comparison={nextReviewReady} playedMove={nextProblem.sourceType === "kifu" ? nextProblem.playedMove : undefined} judging={nextResult === "判定中"} onRetryCandidates={() => { if (!nextDetails) return; nextQuestionAnalysisRef.current = null; nextQuestionCompleteRef.current = false; setNextDetails((old) => old ? { ...old, candidates: [], candidateStatus: "analyzing", questionRequestId: "" } : old); startNextProblemAnalysis(nextDetails.questionSfen, nextProblem.id); }} />}
            </aside>
          </section></div>
          </div>
          {nextResultDialogOpen && nextResult && nextResult !== "判定中" && <div className="tsume-correct-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setNextResultDialogOpen(false); }}>
            <div className={`tsume-correct-dialog ${nextResult === "不正解" ? "tsume-incorrect-dialog" : ""}`} role="dialog" aria-modal="true" aria-labelledby="next-result-title" aria-describedby="next-result-description" onKeyDown={(event) => { if (event.key === "Escape") setNextResultDialogOpen(false); }}>
              <div className="tsume-correct-dialog-heading"><span aria-hidden="true">{nextResult === "不正解" ? "✗" : "✓"}</span><h2 id="next-result-title">{nextResult}</h2></div>
              <p id="next-result-description">{nextDetails?.reason}{nextHint?.problemId === nextProblem.id ? "ヒントを使って回答しました。" : ""}</p>
              <div className="tsume-correct-dialog-actions"><button type="button" ref={focusWithoutScroll} className="primary" onClick={goToNextProblem}>次の問題</button><button type="button" onClick={() => setNextResultDialogOpen(false)}>解説を見る</button></div>
            </div>
          </div>}
        </>}
      </section>}
      {(mode === "normal" || mode === "research") && (mode !== "normal" || normalRestoreLoaded) && <><div ref={researchSplitRef} style={mode === "research" ? { "--research-board-width": `${researchBoardPercent}%` } as React.CSSProperties : undefined} className={`workspace ${mobileBoardExpanded&&mode==="research"?"mobile-board-expanded":""} ${mode === "research" ? "research-workspace" : "normal-workspace"} ${mode === "research" && researchStartDraft ? "start-editing" : ""} ${researchResizing ? "research-resizing" : ""} ${normalCompactBoard ? "mobile-normal-board" : ""}`} onKeyDown={(event) => { if (event.key !== "Escape") return; const menu = (event.target as HTMLElement).closest<HTMLDetailsElement>(".research-more"); if (menu) { menu.open = false; menu.querySelector("summary")?.focus(); } }}>
        {mode === "research" && <div className="research-resize-handle" role="separator" tabIndex={0} aria-label="盤面と変化マップの幅を調整" aria-orientation="vertical" aria-valuemin={22} aria-valuemax={55} aria-valuenow={Math.round(researchBoardPercent)} onKeyDown={event => { if (["ArrowLeft","ArrowRight","Home"].includes(event.key)) { event.preventDefault(); saveResearchWidth(event.key === "Home" ? 35 : researchBoardPercent + (event.key === "ArrowRight" ? 2 : -2)); } }} onPointerDown={event => {
          if (event.button !== 0) return;
          event.preventDefault();
          window.getSelection()?.removeAllRanges();
          event.currentTarget.setPointerCapture(event.pointerId);
          setResearchResizing(true);
        }} onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const rect = researchSplitRef.current?.getBoundingClientRect();
          if (rect) setResearchBoardPercent(Math.max(22, Math.min(55, (event.clientX - rect.left) / rect.width * 100)));
        }} onPointerUp={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }} onLostPointerCapture={() => {
          setResearchResizing(false);
          saveResearchWidth(researchBoardPercent);
        }} />}
        {mode === "research" && <section className="research-commandbar" aria-label="研究操作">
          {research.publicChanged && !publicNoticeDismissed && <div className="research-temporary-notice">
            <span role="status">この棋譜への変更は一時的です。公開棋譜には保存されません。</span>
            <button type="button" aria-label="注意を閉じる" onClick={() => setPublicNoticeDismissed(true)}>×</button>
          </div>}
          <ResearchCommandTitle name={research.project?.name || "研究を選択"} saveState={research.saveState} onRename={research.project?(name)=>research.patchProject({name}):undefined}/>
          <button className="mobile-board-expand" aria-pressed={mobileBoardExpanded} onClick={()=>setMobileBoardExpanded(!mobileBoardExpanded)}>{mobileBoardExpanded?"盤面を戻す":"盤面を大きく表示"}</button><div id="research-memo-popup-host" />
          <div className="research-primary-actions">
            <button className={`research-analysis-button ${analysisEnabled ? "danger" : "primary"}`} onClick={researchAnalysisAction}><span>{researchAnalysisActionLabel}</span><small className="research-analysis-state" aria-live="polite">{researchAnalysisState}</small></button>
            <div id="research-view-actions" />
            {!research.project && <><button onClick={() => setResearchListOpen(true)}>研究一覧</button>
            <details className="research-more">
              <summary>その他</summary>
              <div className="research-more-menu">
                <label>棋譜を開く<input type="file" accept=".kif,.kifu,.ki2,.ki2u,.csa,.jkf,.json,.txt,text/plain,application/json" onChange={(event) => { loadResearchFile(event.target.files?.[0]); event.target.value = ""; }} /></label>
                <button onClick={() => void pasteResearchKifu()}>貼り付け</button>
                <div id="research-other-actions" />
              </div>
            </details></>}
          </div>
        </section>}
        {mode === "normal" && tsumeInvestigation ? <section className="kifu-panel panel tsume-investigation-panel" data-initial-sfen={tsumeInvestigation.initialSfen} data-current-sfen={currentPosition.sfen} data-current-index={index} data-move-count={positions.length-1}>
          <div className="panel-title"><div><h2>詰将棋の検討</h2></div><span>{tsumeInvestigation.matePly}手詰</span></div>
          <strong>問題 #{tsumeInvestigation.problemId.slice(-6)}・{index}手目を検討中</strong>
          <p className="tsume-investigation-source">出典：{tsumeInvestigation.sourceName}{Number.isInteger(tsumeInvestigation.sourcePly)&&Number(tsumeInvestigation.sourcePly)>=0?`・${tsumeInvestigation.sourcePly}手目`:""}</p>
          <p>一手戻して、玉方の別の応手を試せます。</p>
          <div className="tsume-investigation-actions"><button type="button" className="primary" onClick={() => closeTsumeInvestigation("tsume")}>← 詰将棋へ戻る</button><button type="button" onClick={() => goMainline(tsumeInvestigation.currentIndex)} disabled={index===tsumeInvestigation.currentIndex&&!isVariation}>引き継いだ局面</button></div>
          <div className="saved-kifu-actions"><button className="save-kifu-button" onClick={openSaveKifuDialog}>▣ お気に入りに追加</button></div>
          <NormalMoveList positions={positions} index={index} onSelect={go} className="tsume-investigation-moves" />
          <div className="move-nav"><button onClick={()=>go(0)} disabled={index===0}>|‹</button><button onClick={()=>go(index-1)} disabled={index===0}>← 前へ</button><strong>{index}<small> / {positions.length-1} 手</small></strong><button onClick={()=>go(index+1)} disabled={index===positions.length-1}>次へ →</button><button onClick={()=>go(positions.length-1)} disabled={index===positions.length-1}>›|</button></div>
          <button className={`mainline-button ${isVariation?"active":""}`} onClick={returnToMainline} disabled={!isVariation}>↩ {mainlineReturnLabel}</button>
        </section> : mode === "normal" ? <section className="kifu-panel panel">
          <div className="panel-title"><div><h2>棋譜</h2></div><span>{isVariation ? "変化手順" : "KIF / KI2"}</span></div>
          {!importedInvestigation && <button className="normal-review-menu-button" onClick={()=>{stop();mobileNavigate("normal-select","normal");}}>棋譜を選び直す</button>}
          <div className="saved-kifu-actions">
            <button className="save-kifu-button" onClick={openSaveKifuDialog}>▣ お気に入りに追加</button>
            {!importedInvestigation && <button className="saved-kifu-button" onClick={event=>void openSavedKifu(event.currentTarget)}>お気に入りした棋譜</button>}
          </div>
          <NormalMoveList positions={positions} index={index} onSelect={go} />
          <div className="move-nav">
            <button onClick={() => go(0)} disabled={index === 0}>|‹</button>
            <button onClick={() => go(index - 1)} disabled={index === 0}>← 前へ</button>
            <strong>{index}<small> / {positions.length - 1} 手</small></strong>
            <button onClick={() => go(index + 1)} disabled={index === positions.length - 1}>次へ →</button>
            <button onClick={() => go(positions.length - 1)} disabled={index === positions.length - 1}>›|</button>
          </div>
          <button className={`mainline-button ${isVariation ? "active" : ""}`} onClick={returnToMainline} disabled={!isVariation}>↩ {mainlineReturnLabel}</button>
        </section> : research.project && research.selectedNode ? <ResearchPanel key={research.project.id} pvLength={researchPvLength} project={research.project} selectedNode={research.selectedNode} saveState={research.saveState} error={research.error} analysis={analysis} analyzing={analysisEnabled} analysisFailure={!connectionError && status.phase === "error" ? status.message || "" : ""} onRetryAnalysis={retryConnection} path={researchPath} forwardNode={researchForward || null} startEditing={Boolean(researchStartDraft)} startSourcePositions={researchStartDraft?.sourcePositions || []} startSourceIndex={sourceDraftIndex} canStepStartBack={Boolean(researchStartDraft?.sourceIndex !== null && sourceDraftIndex > 0)} canStepStartForward={Boolean(researchStartDraft?.sourceIndex !== null && sourceDraftIndex >= 0 && sourceDraftIndex < (researchStartDraft?.sourcePositions.length ?? 0) - 1)} onBeginStartEdit={beginResearchStartEdit} onStepStart={stepResearchStart} onChooseStart={(sourceIndex) => stepResearchStart(sourceIndex - sourceDraftIndex)} onSaveStart={() => void saveResearchStart()} onCancelStart={cancelResearchStartEdit} onSelect={chooseResearchNode} onPatchNode={(id, patch, delayed) => void research.patchNode(id, patch, delayed)} onSetMain={(id, enabled) => void research.setMain(id, enabled)} onDeleteNode={(id, subtree) => subtree ? deleteResearchSubtree(id, research.project?.id) : research.deleteNode(id, false)} previewing={Boolean(researchPreview)} previewStep={researchPreview?.index || 0} previewLength={researchPreview?.positions.length || 0} onStepPreview={stepResearchPreview} onPreviewCandidate={previewResearchPv} onClearPreview={clearResearchPreview} onAddCandidate={(pv, line) => void addResearchPv(pv, line)} onOpenList={openResearchList} /> : <section className="research-panel panel research-empty-panel"><h2>研究モード</h2><p>研究一覧から開くか、この局面で研究を作成してください。</p><button onClick={() => setResearchListOpen(true)}>研究一覧を開く</button><button disabled={creatingInitialResearch} onClick={() => void createInitialResearch()}>{creatingInitialResearch ? "作成中…" : "この局面から作成"}</button>{(research.error || error) && <p role="alert">{research.error || error}</p>}</section>}

        <section className="board-panel">
          {mode === "normal" && tsumeInvestigation && <div className="tsume-investigation-mobile-banner"><div><strong>詰将棋 #{tsumeInvestigation.problemId.slice(-6)}</strong><span>{index}手目から自由検討中</span></div></div>}
          {mode === "normal" && !importedInvestigation && <><div className="mobile-kifu-actions" aria-label="棋譜メニュー"><button onClick={()=>{stop();mobileNavigate("normal-select","normal");}}>自由検討メニュー</button></div>
          <div className="mobile-saved-kifu-actions">
            <button onClick={openSaveKifuDialog}>▣ お気に入りに追加</button>
            <button onClick={event=>void openSavedKifu(event.currentTarget)}>お気に入りした棋譜</button>
          </div></>}
          <div className="mobile-engine-actions">
            <button className="primary" onClick={status.timedOut ? continueAnalysis : start} disabled={analysisEnabled}>{status.timedOut ? "＋ 追加解析" : "▶ 検討開始"}</button>
            <button className="stop" onClick={stop} disabled={!analysisEnabled}>■ 検討停止</button>
          </div>
          <div className="mobile-bestmove"><span>最善手</span><strong>{bestMoveJapanese || (connectionError ? "接続エラー" : analysisEnabled ? "解析中…" : "—")}</strong><i className={status.analyzing ? "live" : ""}>{status.analyzing ? "● LIVE" : status.phase === "reconnecting" ? "RETRY" : analysisEnabled ? "WAIT" : "STOP"}</i></div>
          <ClipboardFallbackDialog open={clipboardFallback} text={clipboardText} error={error} onChange={value=>{setClipboardText(value);setError("");}} onClose={closeClipboardFallback} onLoad={loadClipboardFallback} />
          <ShogiBoard showCandidateLegend={userPreferences.showBestMove && !normalCompactBoard} showLastMove={showLastMove} toolbarActions={mode === "normal" ? <button type="button" className="mobile-board-analysis-toggle" onClick={analysisEnabled ? stop : status.timedOut ? continueAnalysis : start}>{analysisEnabled ? "■ 検討停止" : "▶ 検討再開"}</button> : undefined} bestMove={userPreferences.showBestMove && analysisSfen === currentPosition.sfen && !researchStartDraft && !researchPreview ? analysis.candidates?.find(candidate => candidate.multipv === 1)?.pv[0] || analysis.pv?.[0] || analysis.bestmove : undefined} candidatePvs={userPreferences.showBestMove && analysisSfen === currentPosition.sfen && !researchStartDraft && !researchPreview ? [analysis.candidates?.find(candidate => candidate.multipv === 1)?.pv || analysis.pv || (analysis.bestmove ? [analysis.bestmove] : []), analysis.candidates?.find(candidate => candidate.multipv === 2)?.pv || [], analysis.candidates?.find(candidate => candidate.multipv === 3)?.pv || []] : undefined} position={currentPosition} selected={selected} legalSquares={legalSquares} flipped={boardFlipped} onSquare={movePiece} onHand={selectHandPiece} onDragSource={(source) => { updateSelected(source); setError(""); }} onDropPiece={(source, destination) => movePiece(destination, source)} onFlip={flipBoard} />
          {mode === "research" && research.project && research.selectedNode && <div className="research-board-controls"><button aria-label="研究開始局面へ" onClick={() => chooseResearchNode(research.project!.rootNodeId)} disabled={researchPath.length < 2}>|‹</button><button aria-label="1手戻る" onClick={() => researchPath.length > 1 && chooseResearchNode(researchPath.at(-2)!.id)} disabled={researchPath.length < 2}>←</button><strong><span>{research.selectedNode.ply}手目</span>{research.selectedNode.moveDisplay || "開始局面"}</strong><button aria-label="1手進む" onClick={() => researchForward && chooseResearchNode(researchForward.id)} disabled={!researchForward}>→</button><button onClick={flipBoard}>反転</button></div>}
          {mode === "research" && research.selectedNode && research.selectedNode.childIds.length > 1 && <div className="research-branch-chooser"><span>この局面の分岐</span>{research.selectedNode.childIds.map((id) => research.project?.nodes[id]).filter(Boolean).map((node) => <button key={node!.id} className={node!.isMainLine ? "main" : ""} onClick={() => chooseResearchNode(node!.id)}>{node!.moveDisplay}</button>)}</div>}
          {mode === "research" && research.project && research.selectedNode && !researchStartDraft && <nav className="research-mobile-bar" aria-label="研究の局面操作">
            <button type="button" aria-label="研究開始局面へ" onClick={() => chooseResearchNode(research.project!.rootNodeId)} disabled={researchPath.length < 2}>|‹</button>
            <button type="button" aria-label="1手戻る" onClick={() => researchPath.length > 1 && chooseResearchNode(researchPath.at(-2)!.id)} disabled={researchPath.length < 2}>←</button>
            <button type="button" className={`research-mobile-analysis ${analysisEnabled ? "danger" : "primary"}`} onClick={researchAnalysisAction}><span>{researchAnalysisActionLabel}</span>{researchAnalysisState && <small aria-live="polite">{researchAnalysisState}</small>}</button>
            <button type="button" aria-label="1手進む" onClick={() => researchForward && chooseResearchNode(researchForward.id)} disabled={!researchForward}>→</button>
            <details className="research-mobile-more">
              <summary aria-label="その他の操作">⋯</summary>
              <div className="research-mobile-more-menu">
                <button type="button" onClick={(event) => { flipBoard(); event.currentTarget.closest("details")?.removeAttribute("open"); }}>盤面を反転</button>
                <button type="button" onClick={(event) => { openResearchList(); event.currentTarget.closest("details")?.removeAttribute("open"); }}>研究一覧</button>
              </div>
            </details>
          </nav>}
          {mode === "normal" && <div className="mobile-board-nav">
            <button onClick={() => go(0)} disabled={index === 0} aria-label="初期局面へ">|‹</button>
            <button onClick={() => go(index - 1)} disabled={index === 0}>← 前へ</button>
            <button className={isVariation ? "mainline" : ""} onClick={returnToMainline} disabled={!isVariation}>↩ {mainlineReturnLabel}</button>
            <button onClick={() => go(index + 1)} disabled={index === positions.length - 1}>次へ →</button>
            <button onClick={() => go(positions.length - 1)} disabled={index === positions.length - 1} aria-label="最終局面へ">›|</button>
          </div>}
          <div className="mobile-eval-summary">
            <div><span>評価値</span><strong>{evaluationText}</strong></div>
            <div><span>最善手</span><strong>{bestMoveJapanese || "—"}</strong></div>
            <button type="button" onClick={analysisEnabled ? stop : status.timedOut ? continueAnalysis : start}>{analysisEnabled ? "停止" : status.timedOut ? "追加解析" : "検討開始"}</button>
          </div>
        </section>

        {normalCompactBoard && <MobileAnalysisCandidates terminalMessage={mobileAnalysisMatchesPosition ? terminalMessage : ""} candidates={mobileCandidates} analyzing={analysisEnabled && mobileAnalysisMatchesPosition} failure={mobileAnalysisMatchesPosition && !connectionError && (status.phase === "error" || status.timedOut) ? status.message : ""} error={error || normalStorageWarning} />}

        <section className="analysis-panel panel" data-analysis-sfen={analysisSfen} data-analysis-session={analysisContextRef.current.analysisSessionId||""}>
          <div className="panel-title"><div><h2>検討</h2></div><span className={status.analyzing ? "live" : ""}>{status.phase === "error" ? "解析失敗" : status.analyzing ? japaneseCandidates.length ? "● 暫定・更新中" : "● 解析中" : analysisEnabled ? "解析準備中" : japaneseCandidates.length ? "解析停止" : status.finished ? "解析終了" : "待機"}</span></div>
          <div className="engine-actions">
            <button className="primary" onClick={status.timedOut ? continueAnalysis : start} disabled={analysisEnabled}>{status.timedOut ? "＋ 追加解析" : "▶ 検討開始"}</button>
            <button className="stop" onClick={stop} disabled={!analysisEnabled}>■ 検討停止</button>
          </div>
          {notice && <div className="notice" role="status">{notice}</div>}
          {(error || normalStorageWarning) && <div className="error" role="alert">{error || normalStorageWarning}</div>}
          {research.error && <div className="error" role="alert">{research.error}</div>}

          <div className="score-card">
            <div><span>評価値</span><strong>{evaluationText}</strong><small>{analysis.terminal ? "" : displayedScore?.type === "mate" ? "詰み" : "CP"}</small></div>
          </div>

          {showCandidates && <div className="pv-section">
            <div className="subhead"><h3>候補手・読み筋</h3><span>MULTI PV</span></div>
            {japaneseCandidates.length ? <div className="candidate-list">{japaneseCandidates.map((candidate) => (
              <div className={`candidate-row ${candidate.multipv === 1 ? "best" : ""}`} key={candidate.multipv}>
                <span className="candidate-rank">{candidate.multipv}</span>
                <strong className="candidate-score">{scoreText(candidate.score)}</strong>
                <p>{candidate.japanese.slice(0, 8).join(" ")}</p>
                {mode === "research" && <div className="candidate-research-actions"><button onClick={() => void addResearchPv(candidate.pv, false)}>この手を指す</button><button onClick={() => void addResearchPv(candidate.pv, true)}>PVを追加</button></div>}
              </div>
            ))}</div> : <div className="empty">{terminalMessage || (analysisEnabled ? "新しい局面を解析中…" : "検討開始を押すと候補手と読み筋を表示します")}</div>}
          </div>}
        </section>
      </div>
      {mode === "normal" && !tsumeInvestigation && !nextInvestigation && <section className={`graph-panel ${normalCompactBoard ? "mobile-normal-graph" : ""}`}>
        <div className="graph-heading"><div><h2>評価値グラフ</h2></div><div className="graph-analysis-controls"><p>{batch.running ? "点を選んでも棋譜解析は続きます。選んだ局面の検討は完了後に始まります" : "点を選択すると、その局面へ移動して検討を開始します"}</p><div className="graph-analysis-actions"><label className="batch-time">1局面<select value={batchSeconds} onChange={(event) => setBatchSeconds(Number(event.target.value))} disabled={batch.running} aria-label="棋譜解析時間">{[1, 2, 3, 5, 10].map((seconds) => <option key={seconds} value={seconds}>{seconds}秒</option>)}</select></label><button className={batch.running ? "batch-stop" : "batch-start"} onClick={batch.running ? stopBatch : startKifuAnalysis} disabled={!batch.running && Boolean(graphUnavailable)}>{batch.running ? "停止" : batchComplete ? "再解析" : batch.current > 0 ? "棋譜解析を再開" : "棋譜解析を開始"}</button></div>{batch.total > 0 && <div className={`batch-progress ${batchComplete?"complete":""}`} role="status">{!batchComplete&&<i style={{ width: `${batch.current / batch.total * 100}%` }} />}<span>{batchComplete?(batchMissing ? `解析終了・未評価${batchMissing}局面 ` : "解析完了 "):""}{batch.current}/{batch.total}局面</span></div>}</div></div>
        {graphUnavailable && <p className="graph-unavailable" role="status">{graphUnavailable}</p>}
        {batchComplete && !graphPoints.length ? <div className="graph-empty">評価値を取得できませんでした。再解析できます。</div> : <EvaluationGraph points={graphPoints} totalPly={mainline.length - 1} activePly={isVariation ? -1 : index} onSelect={selectGraphPoint} />}
        <div className="graph-legend" aria-hidden={!graphPoints.length}><span>先手有利 ＋</span><span className="graph-current">{activeGraphPoint?`${activeGraphPoint.ply}手目 ${activeGraphPoint.label}: ${activeGraphPoint.evaluation}`:`手数：${Math.max(0,graphPoints.length-1)}`}</span><span>－ 後手有利</span></div>
      </section>}</>}
      {normalMobileDialogOpen && <dialog ref={normalMobileDialogRef}
        className={`mobile-sheet normal-mobile-sheet${normalMobileSheet === "kifu" ? " normal-kifu-sheet" : ""}`}
        role="dialog" aria-labelledby="mobile-normal-menu-title"
        onCancel={(event) => { event.preventDefault(); setNormalMobileSheet(null); }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) setNormalMobileSheet(null);
        }}>
        <div className="mobile-sheet-heading">
          <h2 id="mobile-normal-menu-title">{normalMobileSheet === "menu" ? "その他の操作" : isVariation ? "棋譜・変化手順" : "棋譜"}</h2>
          <button key={normalMobileSheet} ref={focusWithoutScroll} type="button" onClick={() => setNormalMobileSheet(null)} aria-label="閉じる">×</button>
        </div>
        {normalMobileSheet === "kifu" ?
          <NormalMoveList positions={positions} index={index} onSelect={(ply) => { setNormalMobileSheet(null); go(ply); }} /> :
          <div className="mobile-sheet-grid">
            <button type="button" onClick={() => setNormalMobileSheet("kifu")}>棋譜</button>
            <button type="button" onClick={() => { setNormalMobileSheet(null); openSaveKifuDialog(); }}>お気に入りに追加</button>
            {!importedInvestigation && <>
              <button type="button" onClick={() => { setNormalMobileSheet(null); void openHistory(); }}>別の棋譜を開く</button>
              <button type="button" onClick={() => { setNormalMobileSheet(null); void openSavedKifu(document.querySelector<HTMLElement>(".app-more-button")); }}>お気に入りした棋譜</button>
              <button type="button" onClick={() => { setNormalMobileSheet(null); stop(); mobileNavigate("normal-select","normal"); }}>棋譜を取り込む</button>
            </>}
            <button type="button" onClick={() => { setNormalMobileSheet(null); flipBoard(); }}>盤面を反転</button>
            <button type="button" onClick={() => { setNormalMobileSheet(null); go(0); }}>最初の局面</button>
            <button type="button" onClick={() => { setNormalMobileSheet(null); go(positions.length - 1); }}>最後の局面</button>
            <button type="button" disabled={!isVariation} onClick={() => { setNormalMobileSheet(null); returnToMainline(); }}>{mainlineReturnLabel}</button>
          </div>}
      </dialog>}
      {pendingPromotion && <PromotionChoiceDialog
        pieceType={pendingPromotion.move.pieceType}
        onCancel={() => { moveBusyRef.current = false; setPendingPromotion(null); }}
        onUnpromoted={() => { const choice = pendingPromotion; setPendingPromotion(null); commitMove(choice.move, choice.destination); }}
        onPromoted={() => { const choice = pendingPromotion; setPendingPromotion(null); commitMove(choice.promotedMove, choice.destination); }}
      />}
      {saveKifuDialogOpen && <div className="history-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingKifu) setSaveKifuDialogOpen(false); }}>
        <div className="save-kifu-dialog" role="dialog" aria-modal="true" aria-labelledby="save-kifu-title">
          <h2 id="save-kifu-title">お気に入りに追加</h2>
          <p>戦型タグを確認してお気に入りに追加してください。</p>
          <KifuTagInput tags={saveKifuTags} onChange={setSaveKifuTags} input={saveKifuTagInput} onInput={setSaveKifuTagInput} busy={savingKifu} onError={setSaveKifuTagError} />
          {saveKifuTagError && <p className="history-edit-error" role="alert">{saveKifuTagError}</p>}
          <div className="save-kifu-actions">
            <button onClick={() => setSaveKifuDialogOpen(false)} disabled={savingKifu}>キャンセル</button>
            <button className="confirm" onClick={() => void saveCurrentKifu()} disabled={savingKifu}>{savingKifu ? "追加中…" : "お気に入りに追加"}</button>
          </div>
        </div>
      </div>}
      {historyOpen && <KifuHistoryDialog loading={historyLoading} loadError={historyLoadError} onEditMoves={id=>{const item=kifuHistory.find(item=>item.id===id);if(item)openManualKifu({id:item.id,text:item.text});}} playerName={userPreferences.playerName} importOrientation={userPreferences.importOrientation} importPosition={userPreferences.importPosition} flipped={flipped} initialEditId={historyEditingId} onDelete={deleteHistoryItem} items={kifuHistory.map(item => ({...item, playerResult:resultForPlayer(item.text,item.blackName,item.whiteName,userPreferences.playerName,item.positions), tags: item.metadataOverride?.[playerSide(item,userPreferences.playerName) === "black" ? "whiteTags" : "blackTags"] ?? ((playerSide(item,userPreferences.playerName) === "black" ? item.whiteStrategy : item.blackStrategy) || "不明").split("・")}))} onClose={() => {setHistoryOpen(false);setHistoryEditingId(undefined);}} onOpen={id => {const item=kifuHistory.find(game=>game.id===id);if(item)openHistoryItem(item);}} onSave={editHistoryMetadata} />}
      {savedKifuOpen && <SavedKifuDialog playerName={userPreferences.playerName} items={savedKifu} loading={savedKifuLoading} loadError={savedKifuError} onRetry={()=>void openSavedKifu()} onClose={closeSavedKifu} onOpen={loadSavedKifu} onSave={updateSavedKifuMetadata} onDelete={deleteSavedKifu} />}

      {createResearchOpen && <CreateResearchDialog currentInput={{ ...currentResearchInput, folderId:createResearchFolderId }} bookCurrentSfen={mode === "research" && research.project ? currentPosition.sfen : currentResearchInput.startSfen} onParseKifu={parseResearchKifuText} createError={research.error} onClose={() => { research.setError(""); setCreateResearchOpen(false); setCreateResearchFolderId(null); }} onCreate={async (input) => { research.setError(""); const created = await research.create({...input,boardFlipped:input.boardFlipped ?? boardFlipped}); if (!created) return false; setMode("research"); setCreateResearchFolderId(null); const selected = input.initialBook ? created.nodes[created.rootNodeId] : Object.values(created.nodes).sort((a,b)=>b.ply-a.ply)[0]; if (analysisEnabled) requestAnalysis(selected.sfen, selected, created.id); return true; }} />}
    </main>
  );
}
