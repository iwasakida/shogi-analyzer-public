"use client";
// 次の一手「好手問題」（2026-11-28）。実戦の局面から、駒を取らない・王手でない見えにくい好手を探す。
// 判定は作成時に保存した評価だけで行い、出題中はエンジンを動かさない（docs/specs/next-move-koushu.md）。
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Position, type Move } from "tsshogi";
import { koushuCatalog, type KoushuProblem as Problem } from "../lib/next-problem-catalog";
import { NextProblemSetup } from "./NextProblemSetup";
import { PositionPreview } from "./PositionPreview";
import { useNextStatusFilter } from "../hooks/use-next-status-filter";
import { TsumeBoard, type TsumeBoardRendererProps } from "./tsume/TsumePractice";
import { snapshotFromSFEN, type AnalyzedPosition } from "../lib/analyze-kifu";
import { displayPv, nameWithRank } from "../lib/shogi-notation";
import { accountStorage } from "../lib/browser-account.mjs";
import { syncUserRecord } from "../lib/user-records-client.mjs";
import { nextMoveVariationPositions } from "../lib/next-move-review";
import { formatElapsed } from "../lib/format-elapsed";
import { hintMovesWithAnswer } from "../lib/next-move-hint";
import { focusWithoutScroll, useArrowSteps } from "../hooks/use-arrow-steps";
import { AnswerRevealNotice, HintNote, NextQuestion, ReplayNav } from "./NextProblemParts";
import { judgeKoushuAnswer, KOUSHU_ROLE_LABELS } from "../lib/koushu.mjs";
import styles from "./KoushuPractice.module.css";

type Status = "correct" | "hinted" | "incorrect";
type Entry = { status: Status; answer: string; seconds: number; attempts: number; at: string };
type Judgement = ReturnType<typeof judgeKoushuAnswer> & { move: string };

const storageKey = "shogi-analyzer:koushu:history-v1";
const STATUS_LABELS: Record<Status, string> = { correct: "自力正解", hinted: "ヒントで正解", incorrect: "不正解" };
const signed = (value: number) => `${value >= 0 ? "+" : ""}${value}`;
const moveText = (sfen: string, usi: string) => displayPv(sfen, [usi])[0] || usi;
const lastSquare = (usi: string) => {
  const match = /([1-9])([a-i])\+?$/.exec(usi || "");
  return match ? `${match[1]}${"abcdefghi".indexOf(match[2]) + 1}` : undefined;
};
const SITUATION_TEXT = "チャンスの局面です。優勢を確保する一手を探してください。";

export function KoushuPractice({ renderBoard, selection, onSetupNavigationChange, onInvestigate, investigationActive = false, initialProblem = null, onOpenLibrary }: { renderBoard: (props: TsumeBoardRendererProps) => ReactNode; selection: ReactNode; onSetupNavigationChange: (back: (() => void) | null, fromHistory?: boolean) => void; onInvestigate?: (positions: AnalyzedPosition[], flipped: boolean) => void; investigationActive?: boolean; initialProblem?: Problem | null; onOpenLibrary: () => void }) {
  const [problems, setProblems] = useState<Problem[]>(() => koushuCatalog.cached() || []);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [history, setHistory] = useState<Record<string, Entry>>({});
  const [storageError, setStorageError] = useState("");
  const [statusFilter, setStatusFilter] = useNextStatusFilter("koushu");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [fromHistory, setFromHistory] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(initialProblem);
  const [flipped, setFlipped] = useState(initialProblem?.side === "white");
  const [choicesShown, setChoicesShown] = useState(false);
  const [judgement, setJudgement] = useState<Judgement | null>(null);
  const [resultOpen, setResultOpen] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [line, setLine] = useState<string[]>([]);
  const [ply, setPly] = useState(0);
  const [started, setStarted] = useState(() => initialProblem ? Date.now() : 0);
  const [elapsed, setElapsed] = useState(0);
  const [pausedAt, setPausedAt] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    koushuCatalog.load()
      .then((list) => { if (active) { setProblems(list); setLoadState("ready"); } })
      .catch(() => { if (active) setLoadState(koushuCatalog.cached() ? "ready" : "error"); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    try { const saved = JSON.parse(accountStorage.getItem(storageKey) || "{}"); if (saved && typeof saved === "object" && !Array.isArray(saved)) setHistory(saved); }
    catch { setStorageError("回答履歴を読み込めませんでした。"); }
    // 回答履歴はサーバーにも置き、ほかの端末の記録と合わせる（lib/user-records.mjs）
    let active = true;
    void syncUserRecord<Record<string, Entry>>("koushu-history").then(({ value }) => { if (active && value && typeof value === "object") setHistory(value); }).finally(()=>{if(active)setHistoryLoading(false);});
    return () => { active = false; };
  }, []);
  const review = revealed || Boolean(judgement);
  useEffect(() => {
    if (!problem || review || investigationActive) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [problem, review, started, investigationActive]);
  // 自由検討で開いている間は時計を止める
  useEffect(() => {
    if (investigationActive) setPausedAt(Date.now());
    else if (pausedAt !== null) { const paused = Date.now() - pausedAt; setStarted((value) => value + paused); setPausedAt(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [investigationActive]);

  const returnToSetup = useCallback(() => { setProblem(null); setFromHistory(false); }, []);
  useEffect(() => {
    onSetupNavigationChange(problem ? returnToSetup : null, fromHistory);
    return () => onSetupNavigationChange(null);
  }, [problem, fromHistory, onSetupNavigationChange, returnToSetup]);

  const available = problems.filter((item) => (statusFilter === "all" || (statusFilter === "unanswered" ? !history[item.id] : statusFilter === "correct" ? history[item.id] && history[item.id].status !== "incorrect" : history[item.id]?.status === statusFilter)));

  function open(next: Problem) {
    setProblem({ ...next }); setFlipped(next.side === "white"); setChoicesShown(false); setJudgement(null); setResultOpen(false); setRevealed(false);
    setLine([]); setPly(0); setStarted(Date.now()); setElapsed(0);
  }
  function drawNext() {
    const pool = available.filter((item) => item.id !== problem?.id);
    const choices = pool.length ? pool : available;
    if (choices.length) open(choices[Math.floor(Math.random() * choices.length)]); else returnToSetup();
  }
  function record(status: Status, answer: string) {
    if (!problem) return;
    const updated = { ...history, [problem.id]: { status, answer, seconds: Math.floor((Date.now() - started) / 1000), attempts: (history[problem.id]?.attempts || 0) + 1, at: new Date().toISOString() } };
    setHistory(updated);
    try { accountStorage.setItem(storageKey, JSON.stringify(updated)); setStorageError(""); } catch { setStorageError("回答履歴を保存できませんでした。"); }
    void syncUserRecord("koushu-history", updated);
  }
  function answer(usi: string) {
    if (!problem || review) return;
    const result = { ...judgeKoushuAnswer(problem, usi), move: usi } as Judgement;
    setJudgement(result);
    setResultOpen(true);
    const correct = result.status === "correct" || result.status === "alternative";
    record(correct ? (choicesShown ? "hinted" : "correct") : "incorrect", usi);
    const known = problem.evaluated[usi];
    setLine(correct ? problem.pv : known?.pv?.length ? known.pv : [usi]);
    setPly(1);
  }
  function reveal() {
    if (!problem || review) return;
    setRevealed(true); record("incorrect", ""); setLine(problem.pv); setPly(1);
  }
  function showLine(moves: string[]) { setLine(moves); setPly(1); }

  // 手順の再生は ← → キーでも動かせる（2026-11-28）。結果のダイアログを開いている間は動かさない
  const stepLine = useCallback((delta: -1 | 1) => setPly((value) => Math.max(0, Math.min(line.length, value + delta))), [line.length]);
  useArrowSteps(review && line.length > 0 && !resultOpen, stepLine);
  const sfen = useMemo(() => {
    if (!problem) return "";
    const position = Position.newBySFEN(problem.sfen);
    if (!position) return problem.sfen;
    for (const usi of line.slice(0, ply)) { const move = position.createMoveByUSI(usi); if (!move || !position.doMove(move)) break; }
    return position.sfen;
  }, [problem, line, ply]);
  const highlighted = ply > 0 ? lastSquare(line[ply - 1]) : lastSquare(problem?.previousMove || "");
  // ヒントは正解と、作成時に選んだ紛らわしい手2つ（choices）を盤上の矢印で示す
  const choiceOrder = useMemo(() => problem ? hintMovesWithAnswer(problem.sfen, problem.bestMove, problem.choices.slice(0, 2), problem.id) : [], [problem]);
  const hintShown = choicesShown && !review && choiceOrder.length > 0;

  if (!problem) return <section className={`koushu-practice ${styles.root}`} aria-label="次の一手・好手問題">
    <NextProblemSetup
      selection={selection}
      description="見えにくい好手を探す問題です。"
      statusHeadingId="koushu-status-heading"
      statusFilter={statusFilter}
      onStatusChange={setStatusFilter}
      availableCount={available.length}
      loading={loadState === "loading" || historyLoading}
      loadError={loadState === "error"}
      historyCount={Object.keys(history).length}
      historyOpen={historyOpen}
      historyControlsId="koushu-answer-history"
      onToggleHistory={() => setHistoryOpen((value) => !value)}
      onOpenLibrary={onOpenLibrary}
      onStart={drawNext}
      statusNotice={<>
        {loadState === "loading" && <p className="problem-wizard-notice" role="status">問題を読み込んでいます…</p>}
        {loadState === "error" && <p className="problem-wizard-notice error" role="alert">好手問題を読み込めませんでした。時間をおいて開き直してください。</p>}
        {loadState === "ready" && !problems.length && <p className="problem-wizard-notice" role="status">まだ問題がありません。管理者が作成すると出題できます。</p>}
      </>}
      historyPanel={historyOpen && <section className="practice-history-panel next-answer-history" id="koushu-answer-history" aria-label="好手問題の回答履歴">
        <h3>回答履歴</h3><p className="practice-history-note">各問題の最新の回答を表示します。</p>
        {!Object.keys(history).length && <p className="practice-history-empty">回答すると、ここに履歴が残ります。</p>}
        {Object.entries(history).sort((a, b) => b[1].at.localeCompare(a[1].at)).map(([id, entry]) => {
          const item = problems.find((row) => row.id === id);
          return <article className="next-answer-history-entry" key={id}>
            <div><strong className={entry.status !== "incorrect" ? "history-correct" : ""}>{STATUS_LABELS[entry.status] || "記録あり"}</strong>
              <time dateTime={entry.at}>{new Date(entry.at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</time>
              <p>{item ? `${nameWithRank(item.source.blackName, item.source.blackRank)} 対 ${nameWithRank(item.source.whiteName, item.source.whiteRank)}・${item.ply}手目` : "今は出題していない問題"} · 回答 {item && entry.answer ? moveText(item.sfen, entry.answer) : entry.answer || "解答を表示"}</p>
              <small>挑戦 {entry.attempts}回 · {entry.seconds}秒</small>{item && <button type="button" onClick={() => { setFromHistory(true); open(item); }}>もう一度解く</button>}
            </div>
            {item && <div className="next-answer-history-preview"><PositionPreview position={snapshotFromSFEN(item.sfen)} flipped={item.side === "white"} label="回答した問題の局面" /></div>}
          </article>;
        })}
      </section>}
      footerError={storageError ? <p role="alert">{storageError}</p> : null}
    />
  </section>;

  const correctText = moveText(problem.sfen, problem.bestMove);
  const resultText = !judgement ? "" : judgement.status === "incorrect"
    ? `あなたの手は${moveText(problem.sfen, judgement.move)}です。正解は${correctText}（評価値 ${signed(problem.bestScore)}）です。`
    : `最善手は${correctText}です（評価値 ${signed(problem.bestScore)}）。${choicesShown ? "ヒントを使いました。" : ""}`;
  const resultLabel = judgement?.status === "incorrect" ? "不正解" : judgement?.status === "alternative" ? "別解で正解" : "正解";
  const ranked = Object.entries(problem.evaluated).sort((a, b) => b[1].score - a[1].score);
  const second = ranked.find(([, item]) => item.role === "second")?.[0];
  const alternative = problem.explanationAlternative ?? problem.lesson?.alternative ?? ranked.find(([, item]) => item.role === "trap")?.[0];
  const others = ranked.filter(([usi]) => usi === second || usi === alternative || usi === judgement?.move);
  // 読み筋の再生は、次の一手の3つの問題形式で同じ部品（ReplayNav）を使う。スマホは盤のすぐ下、広い画面は右の説明欄（2026-11-28）
  const reviewSteps = (className: string) => review && line.length > 0 && <ReplayNav className={className} label="読み筋" index={ply} total={line.length} move={ply > 0 ? displayPv(problem.sfen, line.slice(0, ply)).at(-1) : undefined} onStep={stepLine} />;
  const players = {
    blackName: nameWithRank(problem.source.blackName, problem.source.blackRank),
    whiteName: nameWithRank(problem.source.whiteName, problem.source.whiteRank),
  };
  return <section className={`koushu-practice ${styles.root}`} aria-label="次の一手・好手問題" data-problem-id={problem.id} data-sfen={sfen}>
    <div className="tsume-workspace"><section className="panel tsume-problem">
      <header className="tsume-problem-info"><strong>好手を探す</strong><time dateTime={`PT${elapsed}S`}>{formatElapsed(elapsed * 1000)}</time><i className="ready">{review ? "判定終了" : "あなたの手番"}</i></header>
      <TsumeBoard sfen={sfen} flipped={flipped} attacker={problem.side} disabled={review} checkingOnly={false} onMove={(move: Move) => answer(move.usi)} onFlippedChange={setFlipped}
        renderBoard={(props) => renderBoard({ ...props, position: { ...props.position, last: highlighted, ...players }, ...(hintShown ? { candidatePvs: choiceOrder.map((usi) => [usi]), unrankedCandidates: true } : {}) })} />
      {/* スマホでは手順の操作を盤のすぐ下に出す（2026-11-28 ユーザー依頼）。広い画面は右の解説の下のまま */}
      {reviewSteps("next-steps-board")}
      <div className="tsume-actions" aria-label="問題操作">
        <button type="button" onClick={() => open(problem)}>最初から</button>
        <button type="button" disabled={review || choicesShown} onClick={() => setChoicesShown(true)}>ヒント</button>
        <button type="button" disabled={review} onClick={reveal}>解答</button>
        <button type="button" disabled={!onInvestigate} onClick={() => {
          const positions = nextMoveVariationPositions(problem.sfen, line.slice(0, ply)).map(position => ({ ...position, ...players }));
          if (!review) reveal();
          onInvestigate?.(positions, flipped);
        }}>自由検討</button>
        <button type="button" className="primary" onClick={drawNext}>次の問題</button>
      </div>
      <aside className="tsume-assist">
        <NextQuestion source={<>{problem.source.event || "プロ棋士の対局"}<br />☗{players.blackName} 対 ☖{players.whiteName}</>} sfen={problem.sfen} side={problem.side} previousMove={problem.previousMove} situation={review ? undefined : SITUATION_TEXT} />
        {hintShown && <HintNote sfen={problem.sfen} moves={choiceOrder} />}
        {/* 結果の表示は、棋譜からの問題・必死問題・詰将棋と同じカード（next-result-card）にそろえる（2026-11-28） */}
        {judgement && <section role="status" className={`next-result-card ${judgement.status === "incorrect" ? "wrong" : "correct"}`}>
          <strong>{resultLabel}</strong>
          {choicesShown && <p className="next-hint-used">ヒントを使って回答しました。</p>}
        </section>}
        {revealed && !judgement && <AnswerRevealNotice />}
        {/* 広い画面の読み筋の再生は、結果のすぐ下（棋譜からの問題・必死問題と同じ場所） */}
        {reviewSteps("next-steps-side")}
        {review && <div className={styles.explanation}>
          <section>
            {/* 正解の後の説明は短くする（2026-11-28 ユーザー依頼）。読み筋・第一感・実戦の手・評価値の注記・手筋のタグは出さない。正解の手を押すと読み筋を盤で再生する */}
            <h3>正解 <button type="button" className={styles.lineLink} onClick={() => showLine(problem.pv)}>{correctText}</button><span className={styles.bestScore}>評価値 {signed(problem.bestScore)}</span></h3>
            {problem.explanation?.length ? <div role="group" aria-label="好手の解説">
              {problem.explanation.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
            </div> : null}
          </section>
          {judgement?.status === "incorrect" && !problem.evaluated[judgement.move] && <section>
            <h3>あなたの手 {moveText(problem.sfen, judgement.move)}</h3>
            <p>解析した上位3手に入らない手で、正解より少なくとも{problem.gap}点低くなります。</p>
          </section>}
          <section>
            <h3>ほかの手</h3>
            <ul className={styles.others}>
              {others.map(([usi, item]) => <li key={usi} className={judgement?.move === usi ? styles.answered : undefined}>
                <p className={styles.otherHead}><strong>{moveText(problem.sfen, usi)}</strong><small>{KOUSHU_ROLE_LABELS[item.role as keyof typeof KOUSHU_ROLE_LABELS] || ""}{judgement?.move === usi ? "・あなたの手" : ""}</small></p>
                <span>評価値 {signed(item.score)}（正解より{problem.bestScore - item.score}点低い）</span>
                {item.pv.length > 1 && <button type="button" className={styles.lineLink} onClick={() => showLine(item.pv)}>{displayPv(problem.sfen, item.pv.slice(0, 4)).join(" ")}</button>}
              </li>)}
            </ul>
          </section>
        </div>}
      </aside>
    </section></div>
    {/* 盤で答えたら結果を小さな画面でも分かるように出す（2026-11-28）。詰将棋・必死問題と同じ見た目 */}
    {judgement && resultOpen && <div className="tsume-correct-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setResultOpen(false); }}>
      <div className={`tsume-correct-dialog ${judgement.status === "incorrect" ? "tsume-incorrect-dialog" : ""}`} role="dialog" aria-modal="true" aria-labelledby="koushu-result-title" aria-describedby="koushu-result-description" onKeyDown={(event) => { if (event.key === "Escape") setResultOpen(false); }}>
        <div className="tsume-correct-dialog-heading"><span aria-hidden="true">{judgement.status === "incorrect" ? "✗" : "✓"}</span><h2 id="koushu-result-title">{resultLabel}</h2></div>
        <p id="koushu-result-description">{resultText}</p>
        <div className="tsume-correct-dialog-actions"><button type="button" ref={focusWithoutScroll} className="primary" onClick={drawNext}>次の問題</button><button type="button" onClick={() => setResultOpen(false)}>解説を見る</button></div>
      </div>
    </div>}
    {storageError && <p role="alert">{storageError}</p>}
  </section>;
}
