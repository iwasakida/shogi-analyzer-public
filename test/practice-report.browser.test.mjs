import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { startBrowser, until } from "./helpers/browser.mjs";
import { startServer } from "./helpers/server.mjs";

test("詰将棋の正解とヒントの利用をマイページで振り返る", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 90_000,
}, async t => {
  let black, white;
  const { dir, origin, form, data } = await startServer(t, { prepare: directory => {
    const progressFile = join(directory, "tsume-progress.sqlite");
    const store = createTsumeStore(join(directory, "tsume.sqlite"), { progressFile });
    black = store.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1", attacker: "black", matePly: 1,
      sourceType: "classic", verifiedStatus: "provider-trusted", solution: ["R*5b"] });
    white = store.upsertProblem({ sfen: "4k4/9/9/9/9/9/4g4/3P1P3/3LKL3 w r 1", attacker: "white", matePly: 1,
      sourceType: "classic", verifiedStatus: "provider-trusted", solution: ["R*5h"] });
    store.updateProgress(black.id, { status: "correct", attempt: true, elapsedMs: 6000 });
    store.close();
    const db = new Database(progressFile);
    db.prepare("UPDATE tsume_progress SET updated_at=?").run(new Date(Date.now() - 60 * 86_400_000).toISOString());
    db.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home, capture } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });

  const viewport = (width, height) => send("Emulation.setDeviceMetricsOverride", {
    width, height, deviceScaleFactor: 1, mobile: width <= 900,
  });
  const practice = async problem => {
    await home();
    await evaluate((id, problem) => {
      const prefix = `user:${id}:shogi-analyzer:tsume:`;
      localStorage.setItem(prefix + "session-v1", JSON.stringify({ version: 1, problem }));
      localStorage.setItem(prefix + "mate-plies", "[1]");
      localStorage.setItem(prefix + "source-filter", "classic");
    }, owner.id, problem);
    await click("詰将棋", ".mobile-home-menu button");
    await until(() => evaluate(sfen => document.querySelector(".tsume-problem")?.dataset.currentSfen === sfen, problem.sfen), "practice loaded");
  };
  const mate = async square => {
    await click("", '.tsume-problem .hand-pieces button[aria-label*="持ち駒 飛"]:not(:disabled)');
    await click("", `.tsume-problem .square.legal[data-square="${square}"]`);
    await until(() => evaluate(() => Boolean(document.querySelector(".tsume-correct-dialog"))), "mate result");
  };
  const latest = async () => (await data(owner, "/api/tsume/practice-report"))[30][0];
  const details = () => data(owner, "/api/tsume/practice-report?timeZone=Asia%2FTokyo");

  await viewport(1280, 900);
  await practice(black);
  const backgroundClock = hidden => evaluate(hidden => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await backgroundClock(true);
  await new Promise(resolve => setTimeout(resolve, 1600));
  await backgroundClock(false);
  await mate("52");
  await until(async () => (await latest())?.correct === 1, "desktop solution recorded");
  assert((await latest()).totalMs < 1500, "background time does not count towards the solution");
  await click("手順を見直す", ".tsume-correct-dialog button");
  await click("最初から", ".tsume-actions button");
  await mate("52");
  await until(async () => (await latest())?.correct === 2, "a fresh retry counts separately");

  await viewport(375, 812);
  await practice(white);
  await click("次の問題", ".tsume-actions button");
  await until(async () => (await details()).periods[30].summary.outcomes.skipped === 1, "moving on records a skip");
  assert.equal((await latest()).attempts, 2);
  await practice(white);
  await click("ヒント", ".tsume-actions button");
  await until(async () => (await latest())?.attempts === 3, "mobile hint recorded");
  await mate("58");
  assert.equal((await latest()).correct, 2);
  assert.equal((await details()).periods[30].summary.outcomes.hint, 1);

  await home();
  await click("マイページ", ".mobile-home-menu button");
  await click("練習レポート", ".settings-tabs button");
  await until(() => evaluate(() => document.querySelector(".practice-report table")?.rows.length === 2), "report loaded");
  const totals = () => evaluate(() => [...document.querySelectorAll(".practice-report-data:not([inert]) .match-report-summary strong")].map(value => value.textContent));
  assert.deepEqual((await totals()).slice(0, 2), ["4回", "75.0%"]);
  assert.equal(await evaluate(()=>[...document.querySelectorAll('.practice-outcomes dd')].reduce((sum,item)=>sum+Number(item.textContent.replace(/[^0-9]/g,'')),0)),4);
  assert.match(await evaluate(()=>document.querySelector('#practice-outcomes-title').parentElement.parentElement.textContent),/次の問題へ進んだ回数：1回/);
  const filterPosition = () => evaluate(() => {
    const rect = document.querySelector(".practice-filters").getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height];
  });
  assert(await evaluate(() => document.querySelector(".practice-report-period").textContent === "全期間" && !document.querySelector(".practice-report select")));
  const before = await filterPosition();
  await click("詰将棋", ".practice-filter-group:first-child button:last-child");
  await until(async () => (await totals())[1] === "75.0%", "the selected source includes older results");
  assert.deepEqual(await filterPosition(), before);
  await click("解答時間の中央値", ".practice-metrics button");
  assert(await evaluate(() => Boolean(document.querySelector('.practice-plot[aria-label="解答時間の中央値"] .practice-plot-point[aria-pressed="true"]'))));

  for (const [width, height] of [[375, 812], [434, 943], [844, 390], [1100, 768], [1200, 800], [1280, 900], [1400, 900], [1920, 1080]]) {
    await viewport(width, height);
    for (const night of [false, true]) {
      await evaluate(night => document.documentElement.classList.toggle("theme-night", night), night);
      assert(await evaluate(() => {
        const tabs = [...document.querySelectorAll(".mp-tabs button")];
        const cards = [...document.querySelectorAll(".practice-report .match-report-summary article")];
        const report = document.querySelector(".practice-report");
        const filters = document.querySelector(".practice-filters");
        const filterRect = filters.getBoundingClientRect();
        const reportRect = document.querySelector(".practice-report-body").getBoundingClientRect();
        const positionFits = innerWidth >= 1050 ? filterRect.left >= reportRect.right : filterRect.bottom <= reportRect.top;
        return positionFits && [report, filters, ...tabs, ...cards].every(node => node.scrollWidth <= node.clientWidth + 1)
          && document.documentElement.scrollWidth <= innerWidth + 1
          && tabs.every(tab => tab.getBoundingClientRect().height >= 44);
      }), `report fits at ${width} (${night ? "night" : "day"})`);
      if (width === 375 || width === 1280) await capture(`practice-report-${width}-${night ? "night" : "day"}`);
    }
  }

  await viewport(375, 812);
  await click("解き直す", ".practice-review button");
  await until(() => evaluate(sfen => document.querySelector(".tsume-problem")?.dataset.currentSfen === sfen, white.sfen), "review opens the missed problem");
  await mate("58");
  await until(async () => (await details()).review.length === 0, "independent solution clears review");
  await click("レポートへ戻る", ".tsume-correct-dialog button");
  await until(async () => (await totals())[0] === "5回", "return to report includes all attempts");
  assert(await evaluate(() => document.querySelector(".practice-filter-group:first-child button:last-child").getAttribute("aria-pressed") === "true"));
});

test("練習の推移は各項目を折れ線で表示し、出題元と手数で絞り込める", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 60_000,
}, async t => {
  const { dir, origin, form } = await startServer(t, { prepare: directory => {
    const progressFile = join(directory, "tsume-progress.sqlite");
    const store = createTsumeStore(join(directory, "tsume.sqlite"), { progressFile });
    const data = [
      [13, "classic", "correct", 14], [17, "composed", "correct", 7], [21, "public", "correct", 7, 20000],
      [3, "history", "wrong", 28], [37, "classic", "wrong", 28], [1, "public", "correct", 7, 44000],
    ];
    for (const [index, [matePly, sourceType, status, , elapsedMs = 9000 + index * 1000]] of data.entries()) {
      const problem = store.upsertProblem({ sfen: `3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R${index ? `${index === 1 ? "" : index}P` : ""} 1`,
        attacker: "black", matePly, sourceType, verifiedStatus: "provider-trusted" });
      store.updateProgress(problem.id, { status, practiceAttempt: { id: `trial-${index}`, status, outcome: status, elapsedMs } });
    }
    store.close();
    const db = new Database(progressFile);
    const update = db.prepare("UPDATE tsume_practice_attempts SET answered_at=? WHERE id=?");
    for (const [index, [, , , days]] of data.entries()) update.run(new Date(Date.now() - days * 86_400_000).toISOString(), `trial-${index}`);
    db.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home, capture } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await home();
  await click("マイページ", ".mobile-home-menu button");
  await click("練習レポート", ".settings-tabs button");
  await click("正解率", ".practice-metrics button");
  const toggle = (label, choice) => until(() => evaluate((label, choice) => {
    const group = [...document.querySelectorAll(".practice-filter-group")].find(group => group.querySelector("legend").textContent === label);
    const button = [...group.querySelectorAll("button")].find(item => item.textContent === choice);
    if (!button) return false;
    button.click();
    return true;
  }, label, choice), `${label}: ${choice}`);
  const stats = () => evaluate(() => [...document.querySelectorAll(".practice-report-data:not([inert]) .match-report-summary strong")].map(value => value.textContent));
  const timeCard = () => evaluate(() => {
    const card = document.querySelector(".practice-report .match-report-summary article:last-child");
    return [...card.children].map(element => element.textContent);
  });
  const chart = () => evaluate(() => {
    const rect = document.querySelector(".practice-plot").getBoundingClientRect();
    return {
      path: document.querySelector(".practice-data-line")?.getAttribute("d"),
      points: document.querySelectorAll(".practice-line-point").length,
      axis: [...document.querySelectorAll(".practice-chart-axis span")].map(tick => tick.textContent),
      rows: [...document.querySelectorAll(".practice-report tbody th")].map(row => row.textContent),
      geometry: [rect.x, rect.y, rect.width, rect.height],
    };
  });
  assert.deepEqual((await chart()).rows, ["1手詰", "3手詰", "13手詰以上"]);
  assert.deepEqual(await timeCard(), ["解答時間の中央値", "00:15"]);
  assert.equal(await evaluate(() => document.querySelector(".practice-report thead th:last-child").textContent), "解答時間の中央値");
  assert.equal(await evaluate(() => document.querySelector(".practice-report tbody tr:last-child td:last-child").lastChild.textContent), "00:10");
  await toggle("出題元", "詰将棋");
  await toggle("手数", "13手詰以上");
  await until(async () => (await stats()).slice(0, 2).join(" ") === "3回 66.7%", "composed and classic results are grouped");
  assert.deepEqual(await timeCard(), ["解答時間の中央値", "00:10"]);
  const filtered = await chart();
  assert.equal(filtered.points, 3);
  assert.equal(filtered.path.match(/M/g)?.length, 2, "weeks with no attempts break the line");
  assert.equal(filtered.path.match(/L/g)?.length, 1);
  assert.deepEqual(filtered.axis, ["100%", "50%", "0%"]);
  assert.deepEqual(filtered.rows, ["13手詰以上"]);
  assert(await evaluate(() => !document.querySelector(".practice-report details")));
  const reading = () => evaluate(() => {
    const detail = document.querySelector(".practice-bucket-detail");
    return {
      period: detail.querySelector(".practice-bucket-period dd").textContent,
      label: detail.querySelector(".practice-bucket-metric dt").textContent,
      value: detail.querySelector(".practice-bucket-metric strong").textContent,
      context: detail.querySelector(".practice-bucket-metric small")?.textContent,
    };
  });
  const selectedPeriod = (await reading()).period;
  assert.match(selectedPeriod, /^\d{4}\/\d{1,2}\/\d{1,2}〜(?:\d{4}\/)?\d{1,2}\/\d{1,2}$/);
  assert.deepEqual(await reading(), { period: selectedPeriod, label: "正解率", value: "100.0%", context: "1回中1回正解" });
  const summaryHeight = await evaluate(() => document.querySelector(".practice-report .match-report-summary article").getBoundingClientRect().height);
  assert(summaryHeight < 145, `summary cards stay compact at 1280px (observed ${summaryHeight}px)`);
  await capture("practice-report-line-1280");
  await click("挑戦回数", ".practice-metrics button");
  const attempts = await chart();
  assert.equal(attempts.points, 5, "zero-attempt weeks are drawn at zero");
  assert.equal(attempts.path.match(/L/g)?.length, 4);
  assert.deepEqual(attempts.axis, ["2回", "1回", "0回"]);
  assert.deepEqual(attempts.geometry, filtered.geometry);
  assert.deepEqual(await reading(), { period: selectedPeriod, label: "挑戦回数", value: "1回" });
  await capture("practice-report-attempts-1280");
  await click("解答時間の中央値", ".practice-metrics button");
  const time = await chart();
  assert.equal(time.points, 2, "only weeks with measured solutions get a time point");
  assert.equal(time.path.match(/L/g)?.length, 1);
  assert.deepEqual(time.axis, ["00:10", "00:05", "00:00"]);
  assert.deepEqual(time.geometry, filtered.geometry);
  assert.deepEqual(await reading(), { period: selectedPeriod, label: "解答時間の中央値", value: "10秒" });
  await capture("practice-report-time-1280");
  await evaluate(() => document.querySelector(".practice-plot-point:last-child").click());
  const emptyTime = await reading();
  assert.notEqual(emptyTime.period, selectedPeriod);
  assert.equal(emptyTime.value, "—");
  assert.equal(emptyTime.context, "解答時間の記録なし");
  await click("正解率", ".practice-metrics button");
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await toggle("出題元", "実戦詰将棋");
  await until(async () => (await stats())[0] === "4回", "both source choices are included");
  await toggle("出題元", "詰将棋");
  await until(async () => (await stats())[1] === "100.0%", "practical and long-mate filters intersect");
  assert.equal((await chart()).points, 1);
  await capture("practice-report-long-mate-375");
  await toggle("手数", "3手詰");
  await until(async () => (await stats())[0] === "2回", "multiple mate lengths are included");
  assert.deepEqual((await chart()).rows, ["3手詰", "13手詰以上"]);
  await toggle("手数", "13手詰以上");
  await until(async () => (await stats())[1] === "0.0%", "3-move practical results");
  assert.deepEqual((await chart()).rows, ["3手詰"]);
  assert.deepEqual(await timeCard(), ["解答時間の中央値", "—"]);
  assert.deepEqual(await evaluate(() => [...document.querySelector(".practice-report tbody td:last-child").childNodes].map(node => node.textContent)), ["解答時間の中央値", "—"]);
  await toggle("手数", "1手詰");
  await until(async () => (await stats())[1] === "50.0%", "1 and 3 move results can be viewed together");
  assert.deepEqual((await chart()).rows, ["1手詰", "3手詰"]);
  assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".practice-filter-group:last-child button[aria-pressed=true]")].map(button => button.textContent)), ["1手詰", "3手詰"]);
  await capture("practice-report-both-lengths-375");
  await toggle("手数", "すべて");
  await until(async () => (await stats())[0] === "3回", "all mate lengths are available after reset");
  await capture("practice-report-line-375");

  await evaluate(() => {
    const fetchReport = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await fetchReport(input, init);
      if (window.deferPracticeReport && String(input).includes("/api/tsume/practice-report?")) {
        await new Promise(resolve => { window.releasePracticeReport = resolve; });
      }
      return response;
    };
  });
  const scrollPosition = () => evaluate(() => ({
    scrollY: window.scrollY,
    filterY: [...document.querySelectorAll(".practice-filter-choices button")]
      .find(button => button.textContent === "11手詰").getBoundingClientRect().top,
  }));
  for (const [width, height] of [[1280, 700], [375, 812]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width === 375 });
    await evaluate(async () => {
      window.scrollTo(0, 240);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      window.deferPracticeReport = true;
    });
    const initial = await scrollPosition();
    assert(initial.scrollY >= 100 && initial.filterY > 50 && initial.filterY < height, `scrolled with the filter visible at ${width}px: ${JSON.stringify(initial)}`);
    await toggle("手数", "11手詰");
    await until(() => evaluate(() => typeof window.releasePracticeReport === "function"), "filter response is waiting");
    assert.deepEqual(await scrollPosition(), initial, `pending filter keeps the scroll position at ${width}px`);
    assert(await evaluate(() => Boolean(document.querySelector(".practice-report-data[inert] .practice-plot"))));
    await evaluate(() => {
      window.deferPracticeReport = false;
      window.releasePracticeReport();
      delete window.releasePracticeReport;
    });
    await until(async () => (await stats())[0] === "0回", "empty filter result is shown");
    assert.deepEqual(await scrollPosition(), initial, `empty results keep the scroll position at ${width}px`);
    await toggle("手数", "すべて");
    await until(async () => (await stats())[0] === "3回", "reset restores the results");
    assert.deepEqual(await scrollPosition(), initial, `repeated filtering keeps the scroll position at ${width}px`);
    await toggle("出題元", "詰将棋");
    await until(async () => (await stats())[0] === "6回", "adding a source updates the results");
    assert.deepEqual(await scrollPosition(), initial, `changing the source keeps the scroll position at ${width}px`);
    await toggle("出題元", "詰将棋");
    await until(async () => (await stats())[0] === "3回", "removing a source restores the results");
    await evaluate(() => window.scrollTo(0, 0));
    await until(() => evaluate(() => !document.querySelector(".practice-report").style.minHeight), "extra space disappears when scrolling back up");
  }
});
