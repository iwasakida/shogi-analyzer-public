"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountFetch } from "../lib/browser-account.mjs";
import { compareStrengthWindow, meanStrengthLoss, strengthAxes, strengthAxisValues, strengthPercent, strengthTrend, summarizeStrength, type StrengthReport } from "../lib/kifu-strength-report";
import styles from "./KifuStrengthReport.module.css";

const number = new Intl.NumberFormat("ja-JP");
const axisValue = (value: number | null, unit: string) => value === null ? "—" : `${number.format(Math.round(value * 10) / 10)}${unit}`;
const fixedPct = (value: number | null) => value === null ? "—" : `${value.toFixed(1)}%`;
const pair = (count: number, total: number) => `${number.format(count)} / ${number.format(total)}`;

type DrawChart = (context: CanvasRenderingContext2D, width: number, height: number, colors: CSSStyleDeclaration) => void;

function ChartCanvas({ draw, label, className }: { draw: DrawChart; label?: string; className: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const redraw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const ratio = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(context, width, height, getComputedStyle(canvas));
    };
    const resize = new ResizeObserver(redraw);
    const theme = new MutationObserver(redraw);
    resize.observe(canvas);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-home-design"] });
    redraw();
    return () => { resize.disconnect(); theme.disconnect(); };
  }, [draw]);
  return <canvas ref={ref} className={className} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

function Radar({ values, previous, previousProgress }: {
  values: (number | null)[];
  previous: (number | null)[] | null;
  previousProgress: string | null;
}) {
  const draw = useCallback<DrawChart>((ctx, width, height, colors) => {
    const cx = width / 2, cy = height / 2, radius = Math.min(width * 0.245, height * 0.295);
    const grid = colors.getPropertyValue("--radar-grid").trim();
    const mint = colors.getPropertyValue("--radar-current").trim();
    const gold = colors.getPropertyValue("--radar-previous").trim();
    const point = (index: number, amount: number): [number, number] => {
      const angle = 2 * Math.PI * index / strengthAxes.length - Math.PI / 2;
      return [cx + Math.cos(angle) * radius * amount / 100, cy + Math.sin(angle) * radius * amount / 100];
    };
    function outline(series: (number | null)[]) {
      ctx.beginPath();
      let connected = false;
      for (let index = 0; index <= series.length; index += 1) {
        const amount = series[index % series.length];
        if (amount === null) { connected = false; continue; }
        if (connected) ctx.lineTo(...point(index % series.length, amount));
        else ctx.moveTo(...point(index % series.length, amount));
        connected = true;
      }
    }
    ctx.lineJoin = "round";
    ctx.lineWidth = 1;
    ctx.strokeStyle = grid;
    for (const tick of [25, 50, 75, 100]) {
      outline(values.map(() => tick));
      ctx.stroke();
    }
    values.forEach((_, index) => {
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(...point(index, 100)); ctx.stroke();
    });
    const radialValues = (series: (number | null)[]) => series.map((value, index) =>
      value === null ? null : strengthAxes[index].lowerIsBetter ? 100 - value : value);
    const currentPoints = radialValues(values);
    outline(currentPoints);
    if (currentPoints.every(value => value !== null)) {
      ctx.fillStyle = mint;
      ctx.globalAlpha = 0.22; ctx.fill(); ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = mint; ctx.lineWidth = 2.3; ctx.stroke();
    if (previous) {
      outline(radialValues(previous));
      ctx.strokeStyle = gold; ctx.lineWidth = 1.8; ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]);
    }
    currentPoints.forEach((value, index) => {
      if (value === null) return;
      ctx.fillStyle = mint;
      ctx.strokeStyle = colors.getPropertyValue("--radar-background").trim();
      ctx.beginPath(); ctx.arc(...point(index, value), 3.1, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    });
  }, [values, previous]);
  return <section className={styles.hero} aria-labelledby="strength-radar-heading">
    <h3 id="strength-radar-heading">指し手の傾向</h3>
    <div className={styles.radar} role="group" aria-label="棋力の項目">
      <ChartCanvas draw={draw} className={styles.radarCanvas} />
      {values.every(value => value === null) && <p className={styles.radarEmpty}>集計できる対局なし</p>}
      <dl className={styles.axes}>
        {strengthAxes.map(({ label, unit }, index) => <div className={styles.axis} key={label} data-axis={index}>
          <dt>{label}</dt>
          <dd><span className="visually-hidden">直近100局 </span>{axisValue(values[index], unit)}</dd>
          {previous && <dd className={styles.previousValue}><span className="visually-hidden">その前の100局 </span>{axisValue(previous[index], unit)}</dd>}
        </div>)}
      </dl>
    </div>
    <div className={styles.legend}>
      <span><i aria-hidden="true" />直近100局</span>
      {previous && <span><i className={styles.previous} aria-hidden="true" />その前の100局</span>}
      {previousProgress && <span>その前の100局は比較に必要なデータが不足（解析済み {previousProgress}局）</span>}
    </div>
    <p className={styles.radarNote}>悪手率と形勢損失は、値が小さいほど外側に表示します。</p>
  </section>;
}

type TrendPoint = { start: number; end: number; value: number | null; games: number; moves: number };

function TrendChart({ title, unit, label, summary, points, ceiling, loss = false }: {
  title: string; unit: string; label: string; summary: string; points: TrendPoint[]; ceiling: number; loss?: boolean;
}) {
  const draw = useCallback<DrawChart>((ctx, width, height, colors) => {
    const grid = colors.getPropertyValue("--strength-grid").trim();
    const ink = colors.getPropertyValue("--strength-muted").trim();
    const markColor = colors.getPropertyValue(loss ? "--strength-loss" : "--strength-current").trim();
    const paper = colors.getPropertyValue("--strength-surface").trim();
    const left = 35, right = width - 19, top = 12, bottom = height - 22;
    const end = points.at(-1)?.end || 100;
    const first = points.length > 1 ? points[0].end : 0;
    const x = (at: number) => left + (at - first) * (right - left) / Math.max(1, end - first);
    const y = (value: number) => bottom - (bottom - top) * value / ceiling;
    ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "middle";
    const ticks = ceiling === 100 && !loss ? [0, 25, 50, 75, 100] : [0, ceiling / 3, 2 * ceiling / 3, ceiling];
    for (const tick of ticks) {
      ctx.strokeStyle = grid;
      ctx.beginPath(); ctx.moveTo(left, y(tick)); ctx.lineTo(right, y(tick)); ctx.stroke();
      ctx.fillStyle = ink; ctx.textAlign = "right";
      ctx.fillText(`${Number(tick.toFixed(1))}${loss ? " pt" : "%"}`, left - 6, y(tick));
    }
    ctx.fillStyle = ink; ctx.textAlign = "center";
    for (const [index, point] of points.entries()) {
      const last = index === points.length - 1;
      const previous = points[index - 1];
      if (!last && previous && x(point.end) - x(previous.end) < 37) continue;
      if (!last && end - point.end < 10) continue;
      ctx.fillText(`${point.end}局`, x(point.end), height - 8);
    }
    ctx.strokeStyle = markColor; ctx.lineWidth = 2; ctx.lineJoin = "round";
    ctx.beginPath();
    points.forEach((point, index) => {
      if (point.value === null) return;
      if (index > 0 && points[index - 1].value !== null) ctx.lineTo(x(point.end), y(point.value));
      else ctx.moveTo(x(point.end), y(point.value));
    });
    ctx.stroke();
    points.forEach((point, index) => {
      if (point.value === null) return;
      const last = index === points.length - 1;
      ctx.fillStyle = last ? markColor : paper;
      ctx.beginPath(); ctx.arc(x(point.end), y(point.value), last ? 4 : 3, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    });
    if (points.every(point => point.value === null)) {
      ctx.fillStyle = ink; ctx.fillText("集計できる対局なし", (left + right) / 2, (top + bottom) / 2);
    }
  }, [points, ceiling, loss]);
  const alt = points.map(point => `${point.start}〜${point.end}局、${point.value === null ? "データなし" : `${point.value.toFixed(1)}${unit}、解析済み${point.games}局、対象${point.moves}手`}`).join("。 ");
  return <section className={styles.trend} aria-label={title}>
    <header><div><h4>{title}</h4><p>{label}</p></div><strong>{summary}</strong></header>
    <ChartCanvas draw={draw} label={`${title}の推移。${alt || "データなし"}`} className={styles.trendCanvas} />
  </section>;
}

export function KifuStrengthReport() {
  const [report, setReport] = useState<StrengthReport | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    let checking = false;
    const refresh = async () => {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const response = await accountFetch("/api/kifu-strength", { cache: "no-store", signal: abort.signal });
        if (!response.ok) throw new Error();
        const data: StrengthReport = await response.json();
        if (!abort.signal.aborted) { setReport(data); setError(false); }
      } catch { if (!abort.signal.aborted) setError(true); }
      finally { checking = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => { abort.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("focus", refresh); };
  }, []);

  const data = useMemo(() => {
    const games = report?.samples || [];
    const latest = games.slice(0, 100);
    const includes = (game: StrengthReport["samples"][number]) => selected === null || selected.has(game.time.key);
    const current = summarizeStrength(latest.filter(includes));
    const previous = summarizeStrength(games.slice(100, 200).filter(includes));
    const showPrevious = compareStrengthWindow(current) && compareStrengthWindow(previous);
    const timeOptions = Array.from(new Map(games.map(game => [game.time.key, game.time])).values())
      .sort((a, b) => (a.seconds ?? Infinity) - (b.seconds ?? Infinity) || a.label.localeCompare(b.label, "ja"));
    const trend = strengthTrend(latest, selected);
    const badTrend = trend.map(point => ({ start: point.start, end: point.end, games: point.completed, moves: point.all.moves, value: strengthPercent({ count: point.all.bad, total: point.all.moves }) }));
    const lossTrend = trend.map(point => ({ start: point.start, end: point.end, games: point.completed, moves: point.all.moves, value: meanStrengthLoss(point.all) }));
    return { current, previous, showPrevious, timeOptions, badTrend, lossTrend };
  }, [report, selected]);

  const { current, previous, showPrevious, timeOptions, badTrend, lossTrend } = data;
  const values = strengthAxisValues(current);
  const previousValues = showPrevious ? strengthAxisValues(previous) : null;
  const previousProgress = !showPrevious && previous.games > 0 ? pair(previous.completed, previous.games) : null;
  const status = !report ? (error ? "棋力分析を読み込めませんでした。" : "棋力分析を読み込み中…")
    : !report.hasPlayerName ? "共通設定で本人の対局名を登録すると、対局の成績を表示できます。"
    : report.samples.length === 0 ? "集計できる本人の平手棋譜がありません。" : null;
  const changeTime = (key: string, checked: boolean) => {
    const next = new Set(selected ?? timeOptions.map(time => time.key));
    if (checked) next.add(key);
    else next.delete(key);
    setSelected(timeOptions.every(time => next.has(time.key)) ? null : next);
  };

  return (
    <article id="settings-tabpanel-strength" role="tabpanel" aria-labelledby="settings-tab-strength" className={styles.content}>
      <header className={styles.header}>
        <h2>あなたの棋力</h2>
        <p aria-live="polite" hidden={!status}>{status}</p>
        {error && report && <p role="status">最新の棋力分析を読み込めませんでした。</p>}
      </header>
      {timeOptions.length > 0 && <fieldset className={styles.filters}>
        <legend>持ち時間 <small>複数選択可</small></legend>
        <div>{timeOptions.map(time => <label key={time.key}><input type="checkbox" checked={selected === null || selected.has(time.key)}
          onChange={event => changeTime(time.key, event.target.checked)} />{time.label}</label>)}</div>
      </fieldset>}
      <Radar values={values} previous={previousValues} previousProgress={previousProgress} />
      <section className={styles.trends} aria-labelledby="strength-trends-heading">
        <header><h3 id="strength-trends-heading">棋譜分析の推移</h3><p>古い順に20局で区切り、選択した対局を集計</p></header>
        <TrendChart title="全体の悪手率" unit="%" label={`悪手 ${pair(current.all.bad, current.all.moves)}手`}
          summary={fixedPct(strengthPercent({ count: current.all.bad, total: current.all.moves }))} points={badTrend}
          ceiling={Math.min(100, Math.max(15, Math.ceil(Math.max(0, ...badTrend.map(point => point.value ?? 0)) / 15) * 15))} />
        <TrendChart title="平均形勢損失" unit="ポイント" label="自分の一手あたり"
          summary={axisValue(meanStrengthLoss(current.all), "ポイント")} points={lossTrend}
          ceiling={Math.max(6, Math.ceil(Math.max(0, ...lossTrend.map(point => point.value ?? 0)) / 6) * 6)} loss />
      </section>
      {report && <footer className={styles.progress}>
        <p>保存棋譜の解析 · 解析済み {report.progress.complete}局 · 解析待ち {report.progress.pending}局{report.progress.failed > 0 ? ` · 解析できなかった棋譜 ${report.progress.failed}局` : ""}</p>
        {report.progress.pending > 0 && <p>アプリを操作していない間に、新しい棋譜から順に解析します。</p>}
        {report.undated > 0 && <p>対局日が不明な{report.undated}局はグラフの集計から除いています。</p>}
      </footer>}
    </article>
  );
}
