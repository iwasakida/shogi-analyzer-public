"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountFetch, accountStorage } from "../../lib/browser-account.mjs";
import { snapshotFromSFEN } from "../../lib/analyze-kifu";
import { withoutTsumeAttackerKing } from "../../lib/tsume-analysis-snapshot.mjs";
import { PositionPreview } from "../PositionPreview";
import { TSUME_TAG_GROUPS, groupTsumeTags, tsumeTagGroup } from "../../lib/tsume-tag-groups.mjs";

/** 詰将棋一覧（ユーザー判断 2026-11-22）: 挑戦状況・出題元・手数・採点の加点項目のタグで絞り込み、選んだ問題をそのまま解く */
export type TsumeLibraryItem = { id: string; sfen: string; attacker: "black" | "white"; matePly: number; sourceType: string; sourceName: string; sourcePly?: number | null; sourceNumber?: number | null; status: string; attempts: number; elapsedMs: number; tags: string[]; score: number | null; hideAttackerKing: boolean; createdAt: string; progressAt: string | null };
type IndexResponse = { items: TsumeLibraryItem[]; total: number; statusCounts: Record<string, number>; tagCounts: Record<string, number> };
type Status = "all" | "unattempted" | "wrong" | "correct";
type Source = "all" | "practical" | "composed" | "classic";
type Sort = "score" | "newest" | "oldest" | "ply" | "recent";

const STATUS_OPTIONS: Array<{ value: Status; label: string }> = [
  { value: "all", label: "すべて" }, { value: "unattempted", label: "未挑戦" }, { value: "wrong", label: "不正解" }, { value: "correct", label: "正解済み" },
];
const SOURCE_OPTIONS: Array<{ value: Source; label: string }> = [
  { value: "all", label: "すべて" }, { value: "composed", label: "詰将棋" }, { value: "classic", label: "古典詰将棋" }, { value: "practical", label: "実戦詰将棋" },
];
const SORT_OPTIONS: Array<{ value: Sort; label: string }> = [
  { value: "newest", label: "新しい順" }, { value: "score", label: "採点が高い順" }, { value: "recent", label: "最近挑戦した順" }, { value: "ply", label: "手数の短い順" }, { value: "oldest", label: "古い順" },
];
const PLY_OPTIONS = [1, 3, 5, 7, 9, 11, 13];
const PAGE = 40;
const STATUS_LABEL: Record<string, string> = { unattempted: "未挑戦", wrong: "不正解", correct: "正解" };
const FILTER_KEY = "shogi-analyzer:tsume:library-filter-v1";

function Preview({ item }: { item: TsumeLibraryItem }) {
  const position = useMemo(() => { try { return snapshotFromSFEN(item.hideAttackerKing ? withoutTsumeAttackerKing(item.sfen, item.attacker) : item.sfen); } catch { return null; } }, [item.sfen, item.attacker, item.hideAttackerKing]);
  if (!position) return <div className="tsume-library-preview-empty">盤面を表示できません</div>;
  return <PositionPreview position={position} flipped={item.attacker === "white"} label={`${item.matePly}手詰の初形`} />;
}

export function TsumeLibrary({ onClose, onOpen, opening, initialFilters, restoreFilters = false }: { onClose: () => void; onOpen: (id: string) => void; opening: string | null; initialFilters: {status: Status; source: Source; plies: number[]}; restoreFilters?: boolean }) {
  const saved = useMemo(() => { try { return JSON.parse(accountStorage.getItem(FILTER_KEY) || "{}"); } catch { return {}; } }, []);
  const [status, setStatus] = useState<Status>(restoreFilters && STATUS_OPTIONS.some(o=>o.value===saved.status) ? saved.status : initialFilters.status);
  const [source, setSource] = useState<Source>(restoreFilters && SOURCE_OPTIONS.some(o=>o.value===saved.source) ? saved.source : initialFilters.source);
  const [plies, setPlies] = useState<number[]>(restoreFilters && Array.isArray(saved.plies) ? saved.plies.filter((ply:unknown)=>PLY_OPTIONS.includes(Number(ply))) : initialFilters.plies);
  const [noPlies, setNoPlies] = useState(restoreFilters ? saved.noPlies === true : initialFilters.plies.length === 0);
  const [tags, setTags] = useState<string[]>(restoreFilters && Array.isArray(saved.tags) ? saved.tags.filter((tag:unknown)=>typeof tag==='string').slice(0,10) : []);
  const [sort, setSort] = useState<Sort>(SORT_OPTIONS.some((o) => o.value === saved.sort) ? saved.sort : "newest");
  const [data, setData] = useState<IndexResponse | null>(null);
  const [items, setItems] = useState<TsumeLibraryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [tagsOpen, setTagsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const request = useRef(0);
  const tagToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => { try { accountStorage.setItem(FILTER_KEY, JSON.stringify({ status, source, plies, tags, sort, noPlies })); } catch {} }, [status, source, plies, tags, sort, noPlies]);

  const load = useCallback(async (offset: number) => {
    const id = ++request.current;
    setLoading(true); setError("");
    if (noPlies) { setData({items:[],total:0,statusCounts:{},tagCounts:{}}); setItems([]); setLoading(false); return; }
    const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset), sort, ...(status !== "all" ? { status } : {}), ...(source !== "all" ? { source } : {}),
      ...(plies.length ? { matePlies: plies.join(",") } : {}), ...(tags.length ? { tags: tags.join(",") } : {}) });
    try {
      const response = await accountFetch(`/api/tsume/problem-index?${query}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const next = await response.json() as IndexResponse;
      if (id !== request.current) return;
      setData(next); setItems((current) => offset ? [...current, ...next.items] : next.items);
    } catch (reason) {
      if (id === request.current) setError(`一覧を読み込めませんでした（${reason instanceof Error ? reason.message : "不明なエラー"}）。`);
    } finally { if (id === request.current) setLoading(false); }
  }, [status, source, plies, tags, sort, noPlies]);
  useEffect(() => { void load(0); }, [load]);

  const toggleTag = (tag: string) => setTags((current) => current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag].slice(0, 10));
  const togglePly = (ply: number) => { setNoPlies(false); setPlies((current) => current.includes(ply) ? current.filter((p) => p !== ply) : [...current, ply].sort((a, b) => a - b)); };
  const tagGroups = useMemo(() => groupTsumeTags(data?.tagCounts || {}), [data]);
  const groupLabel = (tag: string) => TSUME_TAG_GROUPS.find((group) => group.id === tsumeTagGroup(tag))?.label || "その他";
  const counts = data?.statusCounts || {};
  const allPlies = plies.length === 0 && !noPlies;

  return <div className="tsume-library ui-page">
    <header className="ui-page-heading tsume-library-header">
      <button type="button" onClick={onClose}>← 出題設定に戻る</button>
      <h1>詰将棋一覧</h1>
      <strong aria-live="polite">{data ? `${data.total.toLocaleString()}問` : ""}</strong>
    </header>
    <div className="tsume-library-main ui-surface">
      <nav className="tsume-library-status" aria-label="挑戦状況">
        {STATUS_OPTIONS.map((option) => <button key={option.value} type="button" className={status === option.value ? "selected" : ""} aria-pressed={status === option.value} onClick={() => setStatus(option.value)}>
          <span>{option.label}</span><small>{(counts[option.value] ?? 0).toLocaleString()}</small>
        </button>)}
      </nav>
      <section className="tsume-library-filters" aria-label="絞り込み" onKeyDown={event=>{
        if(event.key!=="Escape" || event.nativeEvent.isComposing || !tagsOpen)return;
        event.preventDefault();event.stopPropagation();setTagsOpen(false);tagToggle.current?.focus({preventScroll:true});
      }}>
        <div className="tsume-library-row tsume-library-source-filter"><span className="tsume-library-label">出題元</span>
          <div className="tsume-library-chips">{SOURCE_OPTIONS.map((option) => <button key={option.value} type="button" className={source === option.value ? "selected" : ""} aria-pressed={source === option.value} onClick={() => { if(option.value!==source){setSource(option.value);setTags([]);setData(null);setItems([]);setLoading(true);} }}>{option.label}</button>)}</div>
        </div>
        <button type="button" className="tsume-library-advanced-toggle" aria-expanded={advancedOpen} aria-controls="tsume-library-advanced" onClick={() => setAdvancedOpen(value => !value)}>
          手数・タグ・並び順
          {(!allPlies || tags.length > 0 || sort !== "newest") && <small>適用中</small>}
          <span aria-hidden="true">{advancedOpen ? "−" : "＋"}</span>
        </button>
        <div id="tsume-library-advanced" className={`tsume-library-advanced${advancedOpen ? " open" : ""}`}>
          <div className="tsume-library-row"><span id="tsume-library-ply-label" className="tsume-library-label">手数 <small>複数選択可</small></span>
            <div className="tsume-library-chips" role="group" aria-labelledby="tsume-library-ply-label">
              <button type="button" className={allPlies ? "selected" : ""} aria-pressed={allPlies} onClick={() => { if (!allPlies) { setPlies([]); setNoPlies(false); } }}>すべての手数</button>
              {PLY_OPTIONS.map((ply) => <button key={ply} type="button" className={plies.includes(ply) ? "selected" : ""} aria-pressed={plies.includes(ply)} onClick={() => togglePly(ply)}>{ply}手{ply === 13 ? "以上" : ""}</button>)}
            </div>
          </div>
          <div className="tsume-library-row"><span className="tsume-library-label">並び</span>
            <select value={sort} onChange={(event) => setSort(event.target.value as Sort)} aria-label="並び順">{SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
          </div>
          <div className="tsume-library-row tsume-library-tag-row"><span className="tsume-library-label">タグ</span>
            <div className="tsume-library-chips">
              {tags.map((tag) => <button key={tag} type="button" className="selected tag" onClick={() => toggleTag(tag)} aria-label={`タグ「${tag}」の絞り込みを外す`}>{tag} ×</button>)}
              <button type="button" className="clear" ref={tagToggle} aria-expanded={tagsOpen} onClick={() => setTagsOpen((open) => !open)}>{tagsOpen ? "タグを閉じる" : tags.length ? "タグを追加" : "加点項目のタグで探す"}</button>
              {tags.length > 0 && <button type="button" className="clear" onClick={() => setTags([])}>タグを外す</button>}
            </div>
          </div>
          {tagsOpen && <div className="tsume-library-tag-groups">
            {tagGroups.length ? tagGroups.map((group) => <section key={group.id}>
              <h3>{group.label}</h3>
              <div className="tsume-library-chips">{group.tags.map(({ tag, count }) => <button key={tag} type="button" className={`tag ${tags.includes(tag) ? "selected" : ""}`} aria-pressed={tags.includes(tag)} onClick={() => toggleTag(tag)}>{tag}<small>{count.toLocaleString()}</small></button>)}</div>
            </section>) : <p>この条件の問題にはタグがありません。タグは自動作成の作品を採点したときに付きます。</p>}
          </div>}
        </div>
      </section>
      {error && <p className="tsume-library-error" role="alert">{error} <button type="button" onClick={() => void load(0)}>再試行</button></p>}
      <ol className="tsume-library-list" aria-busy={loading}>
        {items.map((item) => <li key={item.id} className={`tsume-library-item status-${item.status}`}>
          <div className="tsume-library-board"><Preview item={item} /></div>
          <div className="tsume-library-body">
            <div className="tsume-library-title"><strong>{item.matePly}手詰</strong><span>#{item.id.slice(-6)}</span><em className={`tsume-library-badge ${item.status}`}>{STATUS_LABEL[item.status] || item.status}{item.attempts > 0 ? `・${item.attempts}回` : ""}</em></div>
            <p className="tsume-library-source">{item.sourceName}{item.sourceNumber ? ` 第${item.sourceNumber}番` : ""}{Number.isInteger(item.sourcePly) && Number(item.sourcePly) >= 0 ? `・${item.sourcePly}手目` : ""}{item.score !== null ? `・採点 ${item.score}` : ""}</p>
            {item.tags.length > 0 && <ul className="tsume-library-tags" aria-label="タグ">{item.tags.map((tag) => <li key={tag}><button type="button" className={tags.includes(tag) ? "selected" : ""} title={groupLabel(tag)} onClick={() => toggleTag(tag)}>{tag}</button></li>)}</ul>}
            <button type="button" className="primary tsume-library-open" disabled={Boolean(opening)} onClick={() => onOpen(item.id)}>{opening === item.id ? "読み込み中…" : "この問題を解く"}</button>
          </div>
        </li>)}
      </ol>
      {!loading && !error && items.length === 0 && <p className="tsume-library-empty">条件に合う問題はありません。</p>}
      {data && items.length < data.total && <button type="button" className="tsume-library-more" disabled={loading} onClick={() => void load(items.length)}>{loading ? "読み込み中…" : `さらに表示（残り ${(data.total - items.length).toLocaleString()}問）`}</button>}
      {loading && !items.length && <p className="tsume-library-empty" role="status">読み込み中…</p>}
    </div>
  </div>;
}
