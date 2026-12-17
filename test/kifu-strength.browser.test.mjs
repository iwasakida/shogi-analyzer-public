import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { Position } from "tsshogi";
import { KifuStrengthStore } from "../lib/kifu-strength.mjs";
import { startBrowser, until } from "./helpers/browser.mjs";
import { startServer } from "./helpers/server.mjs";

test("マイページのタブを切り替え、先後の棋譜を持ち時間別に集計する", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 60_000,
}, async t => {
  const board = new Position();
  const start = board.getSFEN(1);
  assert(board.doMove(board.createMoveByUSI("7g7f")));
  const afterBlack = board.getSFEN(2);
  assert(board.doMove(board.createMoveByUSI("3c3d")));
  const afterWhite = board.getSFEN(3);
  const positions = [{ sfen: start }, { sfen: afterBlack, moveUsi: "7g7f" }, { sfen: afterWhite, moveUsi: "3c3d" }];
  const games = [
    { id: "sente", text: "開始日時：2026/12/07 15:00:00\n持ち時間：3分切れ負け\n", blackName: "fixture", whiteName: "opponent", positions },
    { id: "gote", text: "開始日時：2026/12/07 14:00:00\n持ち時間：10分＋30秒\n", blackName: "opponent", whiteName: "fixture", positions },
  ];
  const { dir, origin, form, data } = await startServer(t, { prepare: async directory => {
    await writeFile(join(directory, "kifu-history-v2.json"), JSON.stringify(games));
    await writeFile(join(directory, "backup-settings.json"), JSON.stringify({ "shogi-settings": JSON.stringify({ userPreferences: { playerName: "fixture" } }) }));
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  assert.deepEqual((await data(owner, "/api/kifu-strength")).progress, { complete: 0, pending: 2, failed: 0 });
  const outsider = await form("/register", { id: "sample-strength", name: "別アカウント", password: "Owner-secret", passphrase: "fixture-invite-code" });
  assert.deepEqual((await data(outsider, "/api/kifu-strength")).progress, { complete: 0, pending: 0, failed: 0 });

  const dbFile = join(dir, "kifu-strength.sqlite");
  const db = new Database(dbFile);
  const { profile } = db.prepare("SELECT profile FROM kifu_strength_games LIMIT 1").get();
  db.close();
  const store = new KifuStrengthStore(dbFile);
  const signal = new AbortController().signal;
  try {
    for (let index = 0; index < 6; index += 1) {
      await store.step(games, profile, (sfen, sequence) => ({
        score: { type: "cp", value: [0, -600, 0][sequence.moves.length] }, pv: [sfen.endsWith(" 1") ? "2g2f" : "8c8d"],
      }), signal, async () => games);
    }
  } finally { store.close(); }

  const page = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await page.send("Network.setCookie", { name, value, url: origin });
  await page.load("Page.navigate", { url: `${origin}/?view=mypage` });
  await until(() => page.evaluate(() => Boolean(document.querySelector("#settings-tabpanel-report"))), "対戦レポートの表示");
  const tabsPosition = () => page.evaluate(() => {
    const { x, y, width, height } = document.querySelector(".mp-tabs").getBoundingClientRect();
    return { x, y, width, height };
  });
  const originalTabs = await tabsPosition();
  await page.click("あなたの棋力", "#settings-tab-strength");
  const strengthLoaded = () => page.evaluate(() => location.pathname === "/" &&
    document.querySelector("#settings-tab-strength")?.getAttribute("aria-selected") === "true" &&
    document.querySelector("#settings-tabpanel-strength")?.getAttribute("aria-labelledby") === "settings-tab-strength" &&
    document.querySelectorAll("#settings-tabpanel-strength fieldset input").length === 2);
  await until(strengthLoaded, "棋力タブの読み込み");
  assert(await page.evaluate(() => document.querySelectorAll('[data-axis]').length === 8 && !document.querySelector('#strength-axis-detail')));
  const axisValues = index => page.evaluate(index => [...document.querySelectorAll(`[data-axis="${index}"] dd`)].map(value => value.lastChild.textContent), index);
  assert.deepEqual(await axisValues(6), ["100%"]);
  assert.deepEqual(await tabsPosition(), originalTabs);
  assert(await page.evaluate(() => !document.querySelector("#settings-tabpanel-report") &&
    Boolean(document.querySelector("#settings-tab-strength svg[aria-hidden=true] path"))));
  const labels = () => page.evaluate(() => [...document.querySelectorAll("#settings-tabpanel-strength canvas[role=img]")].map(chart => chart.getAttribute("aria-label")));
  assert.deepEqual((await labels()).map(text => text.includes("解析済み2局、対象2手")), [true, true]);
  const toggle = async text => page.evaluate(text => {
    [...document.querySelectorAll("fieldset label")].find(label => label.textContent.includes(text)).click();
  }, text);
  await toggle("3分切れ負け");
  assert.deepEqual((await labels()).map(text => text.includes("解析済み1局、対象1手")), [true, true]);
  await toggle("10分＋30秒");
  assert.deepEqual((await labels()).map(text => text.includes("データなし")), [true, true]);
  await toggle("3分切れ負け");
  await toggle("10分＋30秒");
  assert.deepEqual((await labels()).map(text => text.includes("解析済み2局、対象2手")), [true, true]);

  // 各期間100局を用意し、持ち時間の絞り込みが前後両方に効くことを確かめる。
  const report = {
    samples: Array.from({ length: 200 }, (_, index) => {
      const short = index % 2 === 0;
      const bad = Number(!short) + (index < 100 ? 1 : 2);
      const time = short ? { key: "short", label: "3分切れ負け", seconds: 180 } : { key: "long", label: "10分＋30秒", seconds: 600 };
      const phases = [{ moves: 4, bad, loss: 20 * bad }, { moves: 3, bad: 0, loss: 0 }, { moves: 3, bad: 0, loss: 0 }];
      const phaseQuality = [{ points: 300, moves: 4 }, { points: 210, moves: 3 }, { points: 180, moves: 3 }];
      return { time, status: "complete", metrics: { phases, phaseQuality, punish: [1, 2], led: true, fellBehind: true, recovered: short, won: short, ended: true } };
    }),
    progress: { complete: 200, pending: 0, failed: 0 }, undated: 0, hasPlayerName: true,
  };
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
    const originalFetch = window.fetch;
    window.fetch = (input, options) => input === '/api/kifu-strength'
      ? Promise.resolve(Response.json(${JSON.stringify(report)})) : originalFetch(input, options);
  }` });
  await page.load("Page.navigate", { url: `${origin}/mypage/strength` });
  await until(strengthLoaded, "以前のURLから比較つきの棋力タブを開く");
  assert.equal(await page.evaluate(() => document.querySelector('#settings-tabpanel-strength > header p[aria-live]').offsetHeight), 0);
  assert.deepEqual(await axisValues(6), ["15%", "25%"]);
  assert.deepEqual(await axisValues(7), ["3ポイント", "5ポイント"]);
  await toggle("10分＋30秒");
  assert.deepEqual(await axisValues(6), ["10%", "20%"]);
  assert.deepEqual(await axisValues(7), ["2ポイント", "4ポイント"]);

  for (const [width, height] of [[375, 812], [434, 943], [844, 390], [1100, 768], [1200, 800], [1280, 900], [1400, 900], [1920, 1080]]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 720 });
    for (const night of [false, true]) {
      await page.evaluate(night => document.documentElement.classList.toggle("theme-night", night), night);
      assert(await page.evaluate(() => {
        const tabs = document.querySelector(".mp-tabs").getBoundingClientRect();
        const panel = document.querySelector("#settings-tabpanel-strength").getBoundingClientRect();
        const axes = [...document.querySelectorAll("[data-axis]")].map(axis => axis.getBoundingClientRect());
        return document.documentElement.scrollWidth <= innerWidth + 1 &&
          (innerWidth <= 900 ? tabs.bottom <= panel.top : tabs.right <= panel.left) &&
          axes.every((axis, index) => axis.left >= panel.left && axis.right <= panel.right &&
            axes.slice(index + 1).every(other => axis.right <= other.left || other.right <= axis.left || axis.bottom <= other.top || other.bottom <= axis.top)) &&
          [...document.querySelectorAll(".mp-tabs button")].every(button =>
            button.getBoundingClientRect().height >= 44 && button.scrollWidth <= button.clientWidth + 1);
      }), `棋力タブの表示が収まる (${width}×${height}, ${night ? "夜" : "昼"})`);
      if (width === 375 || width === 1280) await page.capture(`kifu-strength-${width}-${night ? "night" : "day"}`);
    }
  }
  await page.evaluate(() => document.querySelector("#settings-tab-strength").focus());
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 });
  await until(() => page.evaluate(() => Boolean(document.querySelector("#settings-tabpanel-practice-report"))), "矢印キーで練習レポートへ切り替え");
  assert.equal(await page.evaluate(() => document.activeElement.id), "settings-tab-practice-report");
  await page.click("対戦レポート", "#settings-tab-report");
  await until(() => page.evaluate(() => Boolean(document.querySelector("#settings-tabpanel-report"))), "対戦レポートへ切り替え");
  assert(await page.evaluate(() => !document.querySelector("#settings-tabpanel-strength")));
  await page.load("Page.navigate", { url: `${origin}/mypage/strength` });
  await until(strengthLoaded, "以前の棋力ページのURLから棋力タブを開く");
});
