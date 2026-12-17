import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rebuildTsumeSfen, tsumePracticeProblem } from "../lib/tsume-analysis-snapshot.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { hiddenAttackerProblem, hiddenAttackerVariation } from "./fixtures/tsume-hidden-attacker.mjs";
import { startBrowser, until } from "./helpers/browser.mjs";
import { startServer } from "./helpers/server.mjs";

test("a concealed attacker king cannot block a move in composed practice", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 60_000,
}, async (t) => {
  let saved;
  const { dir, origin, form } = await startServer(t, { prepare(directory) {
    const store = createTsumeStore(join(directory, "tsume.sqlite"));
    saved = store.upsertProblem(hiddenAttackerProblem);
    store.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `(${() => {
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = (url, init) => {
      if (String(url) !== "/api/tsume/solve") return fetchOriginal(url, init);
      const request = JSON.parse(init.body);
      if (request.purpose !== "defense" || request.playedPly !== 1) return fetchOriginal(url, init);
      const { generation, requestId, problemId, playedPly } = request;
      return Promise.resolve(Response.json({ status: "practice", complete: false, selection: "time-budget-play", pv: ["B*5e"], nodes: 1,
        generation, requestId, problemId, currentSfen: request.sfen, playedPly }));
    };
  }})()` });

  const practice = tsumePracticeProblem(saved);
  const tap = async (square, mobile) => {
    const selector = `.tsume-problem .square[data-square="${square}"]`;
    if (!mobile) return click("", selector);
    const point = await evaluate((selector) => {
      const cell = document.querySelector(selector);
      const r = cell.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, hit: document.elementFromPoint(x, y)?.closest(".square") === cell };
    }, selector);
    assert(point.hit, `square ${square} is tappable at (${point.x}, ${point.y})`);
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const expectPly = (count) => until(() => evaluate(
    (count) => Number(document.querySelector(".tsume-problem")?.dataset.moveCount) === count, count,
  ), `ply ${count}`);
  for (const [width, height] of [[393, 675], [844, 390], [1440, 900]]) {
    const mobile = width < 901;
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
    await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    await home();
    await evaluate((user, problem) => {
      const key = `user:${user}:shogi-analyzer:tsume:session-v1`;
      if (problem) localStorage.setItem(key, JSON.stringify({ version: 1, problem }));
      else localStorage.removeItem(key);
    }, owner.id, width === 393 ? saved : null);
    await click("詰将棋", ".mobile-home-menu button");
    if (width !== 393) {
      await click("詰将棋一覧", ".tsume-library-link");
      if (await evaluate(() => document.querySelector(".tsume-library-advanced-toggle")?.getClientRects().length > 0)) await click("手数・タグ・並び順", ".tsume-library-advanced-toggle");
      await click("すべての手数", '[aria-labelledby="tsume-library-ply-label"] button');
      await click("この問題を解く", ".tsume-library-open");
    }
    await expectPly(0);
    assert(await evaluate(() => !document.querySelector('.tsume-problem [data-square="99"] .piece')));
    if (width === 844) {
      await click("", ".tsume-mobile-puzzle-bar .flip");
      await until(() => evaluate(() => Boolean(document.querySelector(".tsume-problem .board-wrap.flipped"))), "flipped board");
    }
    await tap("55", width === 393);
    await until(() => evaluate(() => Boolean(document.querySelector('.tsume-problem [data-square="63"].legal'))), `the knight can promote at ${width}px`);
    await tap("63", width === 393);
    await until(() => evaluate(() => Boolean(document.querySelector(".promotion-dialog .promote"))), `promotion choice at ${width}px`);
    await click("", ".promotion-dialog .promote");
    await expectPly(2);
    if (width === 393) {
      await click("自由検討", ".tsume-actions button");
      const current = rebuildTsumeSfen(practice, hiddenAttackerVariation.slice(0, 2));
      await until(() => evaluate((sfen) => document.querySelector(".normal-workspace .analysis-panel")?.dataset.analysisSfen === sfen, current),
        "free analysis uses the same position");
      await click("詰将棋へ戻る", ".app-menu-button");
      await expectPly(2);
    }
    await tap("63", mobile);
    assert(await evaluate(() => Boolean(document.querySelector('.tsume-problem [data-square="64"].legal'))));
    await tap("64", mobile);
    await expectPly(3);
    assert.equal(await evaluate(() => document.querySelector(".tsume-problem").dataset.currentSfen),
      rebuildTsumeSfen(practice, hiddenAttackerVariation));
    await until(() => evaluate(() => document.querySelector(".tsume-correct-dialog p")?.textContent.includes("1手で詰む")), "mate beyond the target is recorded separately");
  }
});

test("long tsume answer keeps the action bar in place and replays on the board", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 90_000,
}, async (t) => {
  const catalog = JSON.parse(readFileSync(new URL("../data/tsume-classics.json", import.meta.url), "utf8"));
  const work = catalog.find((item) => item.title === "玉久羅篇" && item.number === 7);
  assert.equal(work.solution.length, 37);
  const { dir, origin, form } = await startServer(t, { prepare: (directory) => {
    const store = createTsumeStore(join(directory, "tsume.sqlite"));
    store.upsertProblem({ sfen: work.sfen, solution: work.solution, sourceName: work.title,
      sourceType: "classic", matePly: work.solution.length, verifiedStatus: "provider-trusted" });
    store.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });
  const measure = () => evaluate(() => {
    const next = document.querySelector(".tsume-actions .primary").getBoundingClientRect();
    const board = document.querySelector(".tsume-problem .board-grid").getBoundingClientRect();
    return { board: [board.x, board.y, board.width, board.height], next: next.top, scroll: window.scrollY };
  });
  const expectPosition = (sfen) => until(() => evaluate(
    (expected) => document.querySelector(".tsume-problem")?.dataset.currentSfen === expected, sfen,
  ), "board position");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 787, deviceScaleFactor: 1, mobile: false });
  await home();
  await click("詰将棋", ".mobile-home-menu button");
  await click("詰将棋一覧", ".tsume-library-link");
  await click("古典", ".tsume-library-filters .tsume-library-row:first-child button");
  const allPlies = ".tsume-library-chips[aria-labelledby=tsume-library-ply-label] button:first-child";
  await click("すべての手数", allPlies);
  for (const width of [1440, 320]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 787, deviceScaleFactor: 1, mobile: width < 901 });
    await evaluate((dark) => document.documentElement.classList.toggle("theme-night", dark), width === 1440);
    await until(() => evaluate(() => document.querySelector(".tsume-library-title strong")?.textContent === "37手詰"), "unfiltered classic in library");
    if (width === 320) {
      assert(await evaluate(() => {
        const card = document.querySelector(".tsume-library-item").getBoundingClientRect();
        const filters = document.querySelector("#tsume-library-advanced");
        return card.bottom <= innerHeight && filters.getClientRects().length === 0;
      }), "mobile shows a problem before expanding optional filters");
      await click("手数・タグ・並び順", ".tsume-library-advanced-toggle");
    }
    const selectedColor = await evaluate((selector) => getComputedStyle(document.querySelector(selector)).backgroundColor, allPlies);
    await click("1手", "[aria-labelledby=tsume-library-ply-label] button:nth-child(2)");
    await until(() => evaluate(() => document.querySelector(".tsume-library-empty")?.textContent === "条件に合う問題はありません。"), "1-move filter excludes the classic");
    assert.equal(await evaluate((selector) => document.querySelector(selector).getAttribute("aria-pressed"), allPlies), "false");
    await click("すべての手数", allPlies);
    await until(() => evaluate(() => document.querySelector(".tsume-library-title strong")?.textContent === "37手詰"), "clearing the move filter restores the classic");
    assert(await evaluate((selector, color) => {
      const all = document.querySelector(selector);
      return all.getAttribute("aria-pressed") === "true" && getComputedStyle(all).backgroundColor === color &&
        color !== getComputedStyle(all.nextElementSibling).backgroundColor && document.documentElement.scrollWidth <= innerWidth;
    }, allPlies, selectedColor), `the all-moves filter is visibly selected at ${width}px`);
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 787, deviceScaleFactor: 1, mobile: false });
  await click("出題設定に戻る", ".tsume-library-header button");
  await click("古典詰将棋", ".tsume-source-choice");
  await click("すべて選択", ".tsume-choice-tools button");
  await until(() => evaluate(() => document.querySelector(".tsume-choice-tools button[aria-pressed=true]") &&
    document.querySelector(".tsume-available-count strong")?.textContent === "1問"), "one classic is available for random practice");
  await click("この条件でランダム出題", ".tsume-mobile-start button");
  await expectPosition(work.sfen);
  await click("出題設定に戻る", ".app-mode-header button");
  assert(await evaluate(() => {
    const heading = document.querySelector(".tsume-mobile-setup-header");
    const [back, library] = heading.querySelectorAll("button");
    return Math.abs(heading.getBoundingClientRect().right - library.getBoundingClientRect().right) < 1 &&
      library.getBoundingClientRect().left - back.getBoundingClientRect().right <= 16;
  }), "back and library buttons are grouped at the right edge");
  await click("問題に戻る", ".tsume-mobile-setup-header button");
  for (const width of [1440, 1024, 390]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 787, deviceScaleFactor: 1, mobile: width < 901 });
    await until(() => evaluate((mobile) => Boolean(document.querySelector(".tsume-mobile-puzzle")) === mobile, width < 901), "layout at new width");
    await expectPosition(work.sfen);
    await evaluate(() => document.documentElement.classList.add("theme-night"));
    const before = await measure();
    const flip = width < 901 ? ".tsume-mobile-puzzle-bar .flip" : ".tsume-problem .board-toolbar button";
    await click("", flip);
    assert.deepEqual(await measure(), before, `flipping keeps the board and controls in place at ${width}px`);
    await click("", flip);
    await click("解答", ".tsume-actions button");
    await until(() => evaluate(() => document.querySelectorAll(".tsume-ai-analysis li").length === 37), "published answer");
    assert.deepEqual(await measure(), before, `layout at ${width}px`);
    if (width >= 901) {
      assert(await evaluate(() => {
        const panel = document.querySelector(".tsume-assist");
        return getComputedStyle(panel).overflowY === "auto" && panel.scrollHeight > panel.clientHeight;
      }), "the desktop answer panel scrolls independently");
    }
    await evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })));
    await expectPosition(rebuildTsumeSfen(work, work.solution.slice(0, 1)));
    await click("次の局面", ".tsume-review-controls button");
    await expectPosition(rebuildTsumeSfen(work, work.solution.slice(0, 2)));
    assert.deepEqual(await measure(), before, `advancing the answer keeps the board and controls in place at ${width}px`);
    await click("一手戻す", ".tsume-actions button");
    await expectPosition(work.sfen);
    await click("解答", ".tsume-actions button");
    await until(() => evaluate(() => document.querySelectorAll(".tsume-ai-analysis li").length === 37), "answer after undo");
    await click("次の局面", ".tsume-review-controls button");
    await click("次の局面", ".tsume-review-controls button");
    await expectPosition(rebuildTsumeSfen(work, work.solution.slice(0, 2)));
    await evaluate(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" })));
    await expectPosition(rebuildTsumeSfen(work, work.solution.slice(0, 1)));
    await click("一手戻す", ".tsume-actions button");
    await expectPosition(work.sfen);
    await click("最初から", ".tsume-actions button");
    await until(() => evaluate(() => !document.querySelector(".tsume-review-controls")), "restart clears the replay");
  }
});

test("verified composed answer replays all 13 plies without engine analysis", {
  skip: process.env.TEST_BROWSER !== "1", timeout: 60_000,
}, async (t) => {
  const sfen = "7G1/5Sr2/6pk1/4S1s2/5R3/9/9/9/K8 b 3G2bs4n4l17p 1";
  const solution = "G*2b 3b2b 2a2b 2c2b 4b3a 2b3a 4e4b+ 3a4b R*5b 4b5b G*5c 5b4a G*4b".split(" ");
  const { dir, origin, form } = await startServer(t, { prepare(directory) {
    const store = createTsumeStore(join(directory, "tsume.sqlite"));
    store.upsertProblem({ sfen, solution, matePly: 13, sourceType: "composed", conditions: { composed: true }, verifiedStatus: "verified" });
    store.close();
  } });
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });
  await home();
  await click("詰将棋", ".mobile-home-menu button");
  await click("詰将棋一覧", ".tsume-library-link");
  if (await evaluate(() => document.querySelector(".tsume-library-advanced-toggle")?.getClientRects().length > 0)) {
    await click("手数・タグ・並び順", ".tsume-library-advanced-toggle");
  }
  await click("13手以上", '[aria-labelledby="tsume-library-ply-label"] button');
  for (const [width, height] of [[375, 812], [844, 390], [1280, 900]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await click("この問題を解く", ".tsume-library-open");
    await click("一覧に戻る", ".app-menu-button, .tsume-mobile-puzzle-bar .back");
    await until(() => evaluate(() => Boolean([...document.querySelectorAll('[aria-labelledby="tsume-library-ply-label"] button[aria-pressed="true"]')]
      .find(button => button.textContent === "13手以上"))), "一覧に戻り、選んだ手数を保持");
  }
  await click("この問題を解く", ".tsume-library-open");
  for (let attempt = 0; attempt < 2; attempt++) {
    await click("解答", ".tsume-actions button");
    await until(() => evaluate(() => document.querySelectorAll(".tsume-ai-analysis li").length === 13), "complete answer");
    await click("次の局面", ".tsume-review-controls button");
    await until(() => evaluate(expected => document.querySelector(".tsume-problem")?.dataset.currentSfen === expected,
      rebuildTsumeSfen({sfen}, solution.slice(0, 1))), "first move");
  }
  assert.equal(await evaluate(() => performance.getEntriesByType("resource").some(entry => new URL(entry.name).pathname === "/api/tsume/solve")), false);
});

test("詰将棋一覧は文字化けした旧データと通常の出典を表示できる", {skip:process.env.TEST_BROWSER!=="1",timeout:60_000}, async t => {
  const {dir,origin,form}=await startServer(t,{prepare(directory){
    const store=createTsumeStore(join(directory,"tsume.sqlite"));
    for(const [hand,sourceName] of [["R","貼り付���"],["2R","貼り付け"]]){
      store.upsertProblem({sfen:`3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b ${hand} 1`,matePly:1,sourceType:"history",sourceName,ownerId:"owner",verifiedStatus:"verified"});
    }
    store.close();
  }});
  const owner=await form("/login",{id:"owner",password:"Owner-secret"});
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split("=");await send("Network.setCookie",{name,value,url:origin});
  for(const [width,height] of [[1440,900],[375,812]]){
    await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<500});
    await home();await click("詰将棋",".mobile-home-menu button");await click("詰将棋一覧",".tsume-library-link");
    if(width<500)await click("手数・タグ・並び順",".tsume-library-advanced-toggle");
    await click("すべての手数",'[aria-labelledby="tsume-library-ply-label"] button');
    await until(()=>evaluate(()=>document.querySelectorAll(".tsume-library-source").length===2),"出典を表示");
    assert.deepEqual(new Set(await evaluate(()=>[...document.querySelectorAll(".tsume-library-source")].map(el=>el.textContent))),new Set(["実戦の局面","貼り付け"]));
  }
});
