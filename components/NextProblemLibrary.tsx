"use client";

import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { accountStorage } from "../lib/browser-account.mjs";
import { hisshiCatalog, koushuCatalog, type HisshiProblem, type KoushuProblem } from "../lib/next-problem-catalog";
import { syncUserRecord } from "../lib/user-records-client.mjs";
import type { NextProblemKindValue } from "./NextProblemKind";
import { snapshotFromSFEN } from "../lib/analyze-kifu";
import { nameWithRank } from "../lib/shogi-notation";
import { PositionPreview } from "./PositionPreview";

const STATUS_LABELS = {
  all: "すべて",
  unanswered: "未挑戦",
  incorrect: "不正解",
  correct: "正解済み",
  pending: "判定保留",
} as const;

type Filter = keyof typeof STATUS_LABELS;
type ItemStatus = Exclude<Filter, "all">;
type KindFilter = "all" | NextProblemKindValue;
const KINDS = { all: "すべて", normal: "悪手反省", koushu: "好手問題", hisshi: "必死問題" } as const;
type History = Record<string, { status: string }>;
type LoadState = "loading" | "ready" | "error";

export type NextLibraryEntry = {
  id: string;
  sfen: string;
  open: () => void;
  title: string;
  source?: string;
  status: ItemStatus;
  explained?: boolean;
};

const PAGE_SIZE = 40;
const FILTER_KEY = "shogi-analyzer:next:library-filter-v1";
type LibraryFilters = { status: Filter; kind: KindFilter; onlyExplained: boolean };
const defaultFilters: LibraryFilters = { status: "all", kind: "all", onlyExplained: false };

function readLibraryFilters(): LibraryFilters {
  try {
    const saved = JSON.parse(accountStorage.getItem(FILTER_KEY) || "null");
    const status = typeof saved?.status === "string" && Object.hasOwn(STATUS_LABELS, saved.status) ? saved.status as Filter : "all";
    const kind = typeof saved?.kind === "string" && Object.hasOwn(KINDS, saved.kind) ? saved.kind as KindFilter : "all";
    return { status, kind, onlyExplained: saved?.onlyExplained === true };
  } catch {
    return defaultFilters;
  }
}

function Preview({ sfen }: { sfen: string }) {
  const position = useMemo(() => {
    try { return snapshotFromSFEN(sfen); }
    catch { return null; }
  }, [sfen]);
  if (!position) return <p className="tsume-library-preview-empty">盤面を表示できません。</p>;
  return <PositionPreview position={position} flipped={sfen.trim().split(/\s+/)[1] === "w"} />;
}

export function NextProblemLibrary({
  kifu, kifuLoading, kifuError, onClose, onOpenKoushu, onOpenHisshi, visible,
}: {
  kifu: NextLibraryEntry[];
  kifuLoading: boolean;
  kifuError: boolean;
  visible: boolean;
  onClose: () => void;
  onOpenKoushu: (problem: KoushuProblem) => void;
  onOpenHisshi: (problem: HisshiProblem) => void;
}) {
  const [filters, setFilters] = useState(readLibraryFilters);
  const { status, kind, onlyExplained } = filters;
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [koushu, setKoushu] = useState(() => koushuCatalog.cached() || []);
  const [hisshi, setHisshi] = useState(() => hisshiCatalog.cached() || []);
  const [koushuHistory, setKoushuHistory] = useState<History>({});
  const [hisshiHistory, setHisshiHistory] = useState<History>({});
  const [koushuState, setKoushuState] = useState<LoadState>("loading");
  const [hisshiState, setHisshiState] = useState<LoadState>("loading");
  const [koushuHistoryState, setKoushuHistoryState] = useState<LoadState>("loading");
  const [hisshiHistoryState, setHisshiHistoryState] = useState<LoadState>("loading");

  useLayoutEffect(() => {
    if (!visible) return;
    setKoushuState("loading"); setHisshiState("loading");
    setKoushuHistoryState("loading"); setHisshiHistoryState("loading");
  }, [visible]);

  useEffect(() => {
    try { accountStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch {}
  }, [filters]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    koushuCatalog.load().then(items => {
      if (active) { setKoushu(items); setKoushuState("ready"); }
    }).catch(() => { if (active) setKoushuState("error"); });
    hisshiCatalog.load().then(items => {
      if (active) { setHisshi(items); setHisshiState("ready"); }
    }).catch(() => { if (active) setHisshiState("error"); });
    void syncUserRecord<History>("koushu-history").then(({ value, synced }) => {
      if (active) { setKoushuHistory(value); setKoushuHistoryState(synced ? "ready" : "error"); }
    }).catch(() => { if (active) setKoushuHistoryState("error"); });
    void syncUserRecord<History>("hisshi-history").then(({ value, synced }) => {
      if (active) { setHisshiHistory(value); setHisshiHistoryState(synced ? "ready" : "error"); }
    }).catch(() => { if (active) setHisshiHistoryState("error"); });
    return () => { active = false; };
  }, [visible]);

  const practiceStatus = (entry?: { status: string }): ItemStatus =>
    !entry ? "unanswered" : ["correct", "hinted"].includes(entry.status) ? "correct" : "incorrect";
  const groups: Record<NextProblemKindValue, NextLibraryEntry[]> = {
    normal: kifu,
    koushu: koushu.map(item => {
      const { blackName, whiteName, blackRank, whiteRank, event } = item.source;
      return {
        id: item.id, sfen: item.sfen, open: () => onOpenKoushu(item),
        title: `${item.ply}手目`,
        source: [blackName && whiteName ? `${nameWithRank(blackName, blackRank)} 対 ${nameWithRank(whiteName, whiteRank)}` : "", event].filter(Boolean).join("・"),
        status: practiceStatus(koushuHistory[item.id]),
        explained: Boolean(item.explanation?.length),
      };
    }),
    hisshi: hisshi.map(item => ({
      id: item.id, sfen: item.sfen, open: () => onOpenHisshi(item),
      title: item.kind === "hisshi-introduction" ? "王手から必死" : "1手必死",
      status: practiceStatus(hisshiHistory[item.id]),
    })),
  };
  const kinds: NextProblemKindValue[] = kind === "all" ? ["normal", "koushu", "hisshi"] : [kind];
  const entries = kinds.flatMap(format => groups[format].map(entry => ({ ...entry, format })));
  const states = (format: NextProblemKindValue): LoadState[] => format === "normal" ? [kifuLoading ? "loading" : kifuError ? "error" : "ready"] : format === "koushu" ? [koushuState,koushuHistoryState] : [hisshiState,hisshiHistoryState];
  const loading = kinds.some(format => states(format).includes("loading"));
  const failed = kinds.filter(format => states(format).includes("error"));
  const relevant = onlyExplained ? entries.filter(entry => entry.explained) : entries;
  const counts: Record<Filter, number> = {
    all: relevant.length,
    unanswered: 0,
    incorrect: 0,
    correct: 0,
    pending: 0,
  };
  for (const entry of relevant) counts[entry.status] += 1;
  const shown = status === "all" ? relevant : relevant.filter(entry => entry.status === status);

  return <div className="tsume-library next-problem-library ui-page">
    <header className="ui-page-heading tsume-library-header">
      <button type="button" onClick={onClose}>← 出題設定に戻る</button>
      <h1>次の一手一覧</h1>
      <strong aria-live="polite">{loading || failed.length ? "" : `${shown.length.toLocaleString()}問`}</strong>
    </header>
    <div className="tsume-library-main ui-surface">
      <nav className="tsume-library-status" aria-label="挑戦状況">
        {(Object.keys(STATUS_LABELS) as Filter[]).map(value => (
          <button key={value} type="button" className={status === value ? "selected" : ""} aria-pressed={status === value}
            onClick={() => { setFilters(current => ({ ...current, status: value })); setLimit(PAGE_SIZE); }}>
            <span>{STATUS_LABELS[value]}</span><small>{loading || failed.length ? "" : counts[value].toLocaleString()}</small>
          </button>
        ))}
      </nav>
      <section className="tsume-library-filters" aria-label="絞り込み">
        <div className="tsume-library-row">
          <span id="next-library-kind-label" className="tsume-library-label">問題形式</span>
          <div className="tsume-library-chips" role="group" aria-labelledby="next-library-kind-label">
            {(Object.keys(KINDS) as KindFilter[]).map(value =>
              <button key={value} type="button" className={kind === value ? "selected" : ""} aria-pressed={kind === value}
                onClick={() => {
                  setFilters(current => ({
                    ...current, kind: value,
                  }));
                  setLimit(PAGE_SIZE);
                }}>{KINDS[value]}</button>)}
          </div>
        </div>
        {<div className="tsume-library-row">
          <span className="tsume-library-label">解説</span>
          <div className="tsume-library-chips">
            <button type="button" className={onlyExplained ? "selected" : ""} aria-pressed={onlyExplained}
              onClick={() => {
                setFilters(current => ({ ...current, onlyExplained: !current.onlyExplained }));
                setLimit(PAGE_SIZE);
              }}>解説あり</button>
          </div>
        </div>}
      </section>
      {failed.length > 0 && <p className="tsume-library-error" role="alert">{failed.map(format => KINDS[format]).join("・")}を読み込めませんでした。</p>}
      {loading && <p className="tsume-library-empty" role="status">問題を読み込んでいます…</p>}
      {!loading && !failed.length && shown.length ? <ol className="tsume-library-list">
        {shown.slice(0, limit).map(({ id, sfen, open, format, title, source, status, explained }) => {
          const tone = status === "incorrect" ? "wrong" : status;
          return <li key={`${format}:${id}`} data-problem-id={id} data-problem-kind={format} className={`tsume-library-item status-${tone}`}>
            <div className="tsume-library-board">
              <Preview sfen={sfen} />
            </div>
            <div className="tsume-library-body">
              <div className="tsume-library-title">
                <strong>{title}</strong>{kind === "all" && <span>{KINDS[format]}</span>}
                <em className={`tsume-library-badge ${tone}`}>{STATUS_LABELS[status]}</em>
              </div>
              {source && <p className="tsume-library-source">{source}</p>}
              {explained && <p className="tsume-library-source">解説あり</p>}
              <button type="button" className="primary tsume-library-open" onClick={open}>この問題を解く</button>
            </div>
          </li>;
        })}
      </ol> : !loading && failed.length === 0 && <p className="tsume-library-empty">条件に合う問題はありません。</p>}
      {!loading && !failed.length && shown.length > limit && <button type="button" className="tsume-library-more"
        onClick={() => setLimit(limit + PAGE_SIZE)}>さらに表示（残り {(shown.length - limit).toLocaleString()}問）</button>}
    </div>
  </div>;
}
