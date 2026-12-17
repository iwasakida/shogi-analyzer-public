"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatElapsed } from "../lib/format-elapsed";
import { requestTsumeWithTimeout } from "../lib/tsume-response-client";

const sources = [["practical", "実戦詰将棋"], ["tsume", "詰将棋"]] as const;
const matePlies = [1, 3, 5, 7, 9, 11, 13] as const;
export type PracticeReportFilters = { sources: Array<(typeof sources)[number][0]>; matePlies: Array<(typeof matePlies)[number]> };
const matePlyLabel = (ply: number) => `${ply}手詰${ply === 13 ? "以上" : ""}`;

const resultLabels = {
  correct: "自力正解", wrong: "不正解", hint: "ヒントを利用", answer: "解答を表示",
  analysis: "自由検討", skipped: "見送り", unknown: "内訳不明",
} as const;
type Outcome = keyof typeof resultLabels;
type Summary = {
  attempts: number; correct: number; timed: number; averageMs: number | null; medianMs: number | null;
  legacy: number; firstAttempts: number; firstCorrect: number; outcomes: Record<Outcome, number>;
};
type Bucket = { day: string; endDay: string; attempts: number; correct: number; medianMs: number | null; timed: number };
type Trend = { unit: "week" | "month" | "quarter" | "year"; buckets: Bucket[] };
type PeriodReport = { summary: Summary; byMatePly: (Summary & { matePly: number })[]; activeDays: number; trend: Trend };
type Review = { id: string; matePly: number; sourceName: string; outcome: Outcome };
type Report = { periods: { all: PeriodReport }; review: Review[] };

const count = (value: number) => value.toLocaleString("ja-JP");
const accuracy = (correct: number, attempts: number) => attempts ? (100 * correct / attempts).toFixed(1) + "%" : "—";
const time = (ms: number | null) => ms === null ? "—" : ms < 1000 ? "1秒未満" : formatElapsed(Math.round(ms / 1000) * 1000);
const medianTimeLabel = "解答時間の中央値";
const trendUnits = { week: "週ごと", month: "月ごと", quarter: "3か月ごと", year: "年ごと" };
const dateLabel = (day: string, unit: Trend["unit"]) => {
  const [year, month, date] = day.split("-").map(Number);
  if (unit === "year") return `${year}年`;
  if (unit === "quarter") return `${String(year).slice(-2)}/${month}`;
  if (unit === "month") return `${month}月`;
  return `${month}/${date}`;
};

function bucketDateRange({ day, endDay }: Bucket) {
  const [year, month, date] = day.split("-").map(Number);
  const [endYear, endMonth, endDate] = endDay.split("-").map(Number);
  const start = `${year}/${month}/${date}`;
  if (day === endDay) return start;
  return `${start}〜${year === endYear ? "" : `${endYear}/`}${endMonth}/${endDate}`;
}

function durationLabel(ms: number | null) {
  if (ms === null) return "—";
  if (ms < 1000) return "1秒未満";
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours ? `${hours}時間` : ""}${minutes ? `${minutes}分` : ""}${seconds % 60}秒`;
}

const metrics = [
  { key: "attempts", label: "挑戦回数", value: (bucket: Bucket) => bucket.attempts,
    format: (bucket: Bucket) => `${count(bucket.attempts)}回`, detail: () => "" },
  { key: "accuracy", label: "正解率", value: (bucket: Bucket) => bucket.attempts ? 100 * bucket.correct / bucket.attempts : null,
    format: (bucket: Bucket) => accuracy(bucket.correct, bucket.attempts),
    detail: (bucket: Bucket) => bucket.attempts ? `${count(bucket.attempts)}回中${count(bucket.correct)}回正解` : "挑戦記録なし" },
  { key: "time", label: medianTimeLabel, value: (bucket: Bucket) => bucket.medianMs,
    format: (bucket: Bucket) => durationLabel(bucket.medianMs),
    detail: (bucket: Bucket) => bucket.medianMs === null ? "解答時間の記録なし" : "" },
] as const;
type TrendMetric = (typeof metrics)[number]["key"];

function PracticeTrend({ trend, metricKey, onMetricChange }: {
  trend: Trend; metricKey: TrendMetric; onMetricChange: (metric: TrendMetric) => void;
}) {
  const [selectedDay, setSelectedDay] = useState("");
  const metric = metrics.find(item => item.key === metricKey) ?? metrics[0];
  const selected = trend.buckets.find(bucket => bucket.day === selectedDay)
    ?? trend.buckets.findLast(bucket => metric.value(bucket) !== null && bucket.attempts > 0) ?? trend.buckets.at(-1);
  const selectedDetail = selected && metric.detail(selected);
  const values = trend.buckets.map(bucket => metric.value(bucket));
  const peak = Math.max(0, ...values.map(value => value ?? 0));
  const step = metric.key === "time" ? 2000 : 2;
  const maximum = metric.key === "accuracy" ? 100 : Math.max(1, Math.ceil(peak / step)) * step;
  const ticks = [maximum, maximum / 2, 0].map(value => {
    if (metric.key === "accuracy") return `${value}%`;
    if (metric.key === "time") return formatElapsed(value);
    return `${count(value)}回`;
  });
  const positions = values.map(value => value === null ? null : 100 * (1 - value / maximum));
  const path = positions.map((position, index) => position === null ? "" :
    `${index === 0 || positions[index - 1] === null ? "M" : "L"}${index * 100 + 50},${position}`,
  ).join(" ");

  return <section className="practice-section" aria-labelledby="practice-trend-title">
    <div className="practice-section-head">
      <h4 id="practice-trend-title">練習の推移</h4>
      <span>{trendUnits[trend.unit]}</span>
    </div>
    <div className="practice-metrics" role="group" aria-label="グラフに表示する項目">
      {metrics.map(item => <button type="button" key={item.key} aria-pressed={metricKey === item.key} onClick={() => onMetricChange(item.key)}>{item.label}</button>)}
    </div>
    {selected && <dl className="practice-bucket-detail" aria-live="polite" aria-atomic="true">
      <div className="practice-bucket-period"><dt>選択中の期間</dt><dd>{bucketDateRange(selected)}</dd></div>
      <div className="practice-bucket-metric"><dt>{metric.label}</dt><dd><strong>{metric.format(selected)}</strong>
        {selectedDetail && <small>{selectedDetail}</small>}
      </dd></div>
    </dl>}
    <div className="practice-chart">
      <div className="practice-chart-axis" aria-hidden="true">{ticks.map(tick => <span key={tick}>{tick}</span>)}</div>
      <div className="practice-plot" role="group" aria-label={metric.label} data-eight-weeks={trend.buckets.length === 8 ? "" : undefined}
        style={{ "--bucket-count": trend.buckets.length } as CSSProperties}>
        <svg className="practice-line" viewBox={`0 0 ${trend.buckets.length * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
          <path className="practice-grid-lines" d={`M0,0 H${trend.buckets.length * 100} M0,50 H${trend.buckets.length * 100} M0,100 H${trend.buckets.length * 100}`} vectorEffect="non-scaling-stroke" />
          <path className="practice-data-line" d={path} vectorEffect="non-scaling-stroke" />
        </svg>
        {trend.buckets.map((bucket, index) => {
          const position = positions[index];
          const label = dateLabel(bucket.day, trend.unit);
          const showLabel = trend.buckets.length < 9 || index % 3 === 0 || index === trend.buckets.length - 1;
          return <button type="button" key={bucket.day} aria-pressed={bucket === selected}
            aria-label={`${bucketDateRange(bucket)} ${metric.label} ${metric.format(bucket)}`}
            onClick={() => setSelectedDay(bucket.day)} className="practice-plot-point">
            <span className="practice-point-track" aria-hidden="true">{position !== null && <i className="practice-line-point" style={{ top: `${position}%` }} />}</span>
            <span className="practice-point-label" aria-hidden="true">{showLabel ? label : ""}</span>
          </button>;
        })}
      </div>
    </div>
  </section>;
}

function PracticeReview({ entries, active, onReview }: { entries: Review[]; active: boolean; onReview: (id: string, signal: AbortSignal) => Promise<void> }) {
  const [showAll, setShowAll] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => activeRequest.current?.abort(), [active]);
  const open = async (id: string) => {
    if (activeRequest.current) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setFailed(false);
    setOpening(id);
    try { await onReview(id, controller.signal); }
    catch { if (!controller.signal.aborted) setFailed(true); }
    finally {
      activeRequest.current = null;
      setOpening(null);
    }
  };
  const visible = showAll ? entries : entries.slice(0, 4);

  return <section className="practice-section practice-review" aria-labelledby="practice-review-title">
    <div className="practice-section-head"><h4 id="practice-review-title">解き直したい問題</h4></div>
    {entries.length ? <>
      <ul>{visible.map(entry => <li key={entry.id}>
        <div><strong>{entry.matePly}手詰</strong>{entry.sourceName && <span>{entry.sourceName}</span>}
          <small>{entry.outcome === "unknown" ? "不正解・詳細なし" : resultLabels[entry.outcome]}</small>
        </div>
        <button type="button" className="report-list-link" disabled={opening !== null} onClick={() => void open(entry.id)}>
          {opening === entry.id ? "読み込み中" : "解き直す"}
        </button>
      </li>)}</ul>
      {entries.length > 4 && <button type="button" className="practice-review-toggle" aria-expanded={showAll} onClick={() => setShowAll(value => !value)}>
        {showAll ? "閉じる" : entries.length === 30 ? "最近の30問を表示" : "残りの" + count(entries.length - 4) + "問を表示"}
      </button>}
    </> : <p className="practice-empty">解き直しが必要な問題はありません。</p>}
    {failed && <p role="alert" className="practice-empty">問題を開けませんでした。もう一度お試しください。</p>}
  </section>;
}

function PracticeFilterGroup<Value extends string | number>({ label, options, selected, onChange }: {
  label: string; options: ReadonlyArray<readonly [Value, string]>; selected: Value[]; onChange: (values: Value[]) => void;
}) {
  return <fieldset className="practice-filter-group">
    <legend>{label}</legend>
    <div className="practice-filter-choices">
      <button type="button" aria-pressed={!selected.length} onClick={() => onChange([])}>すべて</button>
      {options.map(([value, text]) => {
        const active = selected.includes(value);
        return <button type="button" key={value} aria-pressed={active} onClick={() =>
          onChange(active ? selected.filter(item => item !== value) : [...selected, value])}>{text}</button>;
      })}
    </div>
  </fieldset>;
}

function keepReportScrollSpace(report: HTMLElement) {
  const viewport = document.scrollingElement;
  if (!viewport) return;
  const spaceBelowViewport = Math.max(0, viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);
  const minimum = viewport.scrollTop > 0 ? Math.ceil(report.getBoundingClientRect().height - spaceBelowViewport) : 0;
  report.style.minHeight = minimum > 0 ? `${minimum}px` : "";
}

export function PracticeReport({ filters, onFilterChange, onReview }: {
  filters: PracticeReportFilters; onFilterChange: (filters: PracticeReportFilters) => void;
  onReview: (id: string, signal: AbortSignal) => Promise<void>;
}) {
  const reportRef = useRef<HTMLElement>(null);
  const [loaded, setLoaded] = useState<{ query: string; report: Report } | null>(null);
  const [failedQuery, setFailedQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [metricKey, setMetricKey] = useState<TrendMetric>("attempts");
  const params = new URLSearchParams({ timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  for (const [source] of sources) if (filters.sources.includes(source)) params.append("source", source);
  for (const ply of matePlies) if (filters.matePlies.includes(ply)) params.append("matePly", String(ply));
  const query = params.toString();

  useEffect(() => {
    let previousScrollY = window.scrollY;
    const releaseSpace = () => {
      const scrollY = window.scrollY;
      const panel = reportRef.current;
      if (scrollY < previousScrollY && panel?.style.minHeight) keepReportScrollSpace(panel);
      previousScrollY = scrollY;
    };
    window.addEventListener("scroll", releaseSpace, { passive: true });
    return () => window.removeEventListener("scroll", releaseSpace);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void requestTsumeWithTimeout("/api/tsume/practice-report?" + query, { cache: "no-store", signal: controller.signal }, 8_000)
      .then((report: Report) => {
        if (controller.signal.aborted) return;
        // Keep the current viewport reachable even when the new result is shorter.
        if (reportRef.current) keepReportScrollSpace(reportRef.current);
        setLoaded({ query, report });
      })
      .catch(() => { if (!controller.signal.aborted) setFailedQuery(query); });
    return () => controller.abort();
  }, [query, retry]);

  const report = loaded?.report;
  const current = loaded?.query === query;
  const refreshing = Boolean(report) && !current;
  const failed = failedQuery === query;
  const selected = report?.periods.all;
  const summary = selected?.summary;
  const hasData = Boolean(summary && (summary.attempts || summary.outcomes.skipped));
  const outcomes = summary ? (Object.keys(resultLabels) as Outcome[]).filter(key => key !== "skipped" && summary.outcomes[key] > 0) : [];

  return <section ref={reportRef} id="settings-tabpanel-practice-report" role="tabpanel" aria-labelledby="settings-tab-practice-report" className="match-report practice-report">
    <header>
      <h3>詰将棋の練習レポート</h3>
      <span className="practice-report-period">全期間</span>
    </header>
    <aside className="practice-filters" aria-label="練習レポートの絞り込み">
      <PracticeFilterGroup label="出題元" options={sources} selected={filters.sources}
        onChange={sources => onFilterChange({ ...filters, sources })} />
      <PracticeFilterGroup label="手数" options={matePlies.map(ply => [ply, matePlyLabel(ply)] as const)} selected={filters.matePlies}
        onChange={matePlies => onFilterChange({ ...filters, matePlies })} />
    </aside>
    <div className="practice-report-body">
      <div className="practice-report-data" inert={refreshing}>
        <div className="match-report-summary">
          <article><span>挑戦回数</span><strong>{summary ? <>{count(summary.attempts)}<small>回</small></> : "—"}</strong>
            {selected && <small>練習した日 {count(selected.activeDays)}日</small>}</article>
          <article><span>正解率</span><strong>{summary ? accuracy(summary.correct, summary.attempts) : "—"}</strong>
            {summary && <small>自力で正解 {count(summary.correct)}回</small>}
            {summary?.firstAttempts ? <small>初回 {accuracy(summary.firstCorrect, summary.firstAttempts)}（{count(summary.firstAttempts)}問）</small> : null}</article>
          <article><span>{medianTimeLabel}</span><strong>{time(summary?.medianMs ?? null)}</strong></article>
        </div>

        {selected && summary && (hasData ? <>
          <PracticeTrend trend={selected.trend} metricKey={metricKey} onMetricChange={setMetricKey} />
          <section className="practice-section" aria-labelledby="practice-outcomes-title">
            <div className="practice-section-head"><h4 id="practice-outcomes-title">結果の内訳</h4></div>
            <dl className="practice-outcomes">{outcomes.map(outcome => <div key={outcome}>
              <dt>{resultLabels[outcome]}</dt><dd>{count(summary.outcomes[outcome])}回</dd>
            </div>)}</dl>
            {summary.outcomes.skipped > 0 && <p>次の問題へ進んだ回数：{count(summary.outcomes.skipped)}回（挑戦回数には含みません）</p>}
          </section>
          <div className="match-report-heading"><h4 id="practice-by-ply">手数別の成績</h4></div>
          <div className="match-report-table"><table aria-labelledby="practice-by-ply">
            <thead><tr><th scope="col">手数</th><th scope="col">挑戦回数</th><th scope="col">正解率</th><th scope="col">{medianTimeLabel}</th></tr></thead>
            <tbody>{selected.byMatePly.map(row => <tr key={row.matePly}>
              <th scope="row">{matePlyLabel(row.matePly)}</th>
              <td><span className="report-cell-label" aria-hidden="true">挑戦回数</span>{count(row.attempts)}回</td>
              <td><span className="report-cell-label" aria-hidden="true">正解率</span>{accuracy(row.correct, row.attempts)}</td>
              <td><span className="report-cell-label" aria-hidden="true">{medianTimeLabel}</span>{time(row.medianMs)}</td>
            </tr>)}</tbody>
          </table></div>
        </> : <p className="match-report-empty">この条件の挑戦記録はありません。</p>)}
        {report && <PracticeReview entries={report.review} active={current} onReview={onReview} />}
      </div>
      {!current && <p role={failed ? "alert" : "status"} className={refreshing ? "practice-report-refresh" : "match-report-empty"}>
        {failed ? <>練習レポートを読み込めませんでした。 <button type="button" onClick={() => { setFailedQuery(""); setRetry(value => value + 1); }}>再読み込み</button></>
          : "練習レポートを読み込んでいます。"}
      </p>}
    </div>
  </section>;
}
