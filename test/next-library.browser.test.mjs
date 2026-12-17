import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { InitialPositionSFEN } from "tsshogi";
import { blackKingEscape, whiteKingEscape } from "./fixtures/koushu-lesson.mjs";
import { startBrowser, until } from "./helpers/browser.mjs";
import { startServer } from "./helpers/server.mjs";

const { problems: hisshi } = JSON.parse(readFileSync(new URL("../data/hisshi.json", import.meta.url), "utf8"));
const kifu = {
  id: "library-kifu", sourceType: "kifu", sourceId: "fixture",
  sfen: "lr6l/3kg4/p1nspG+Np1/2p2Bpbp/3p5/P1P3P1P/1P2P1sP1/2S1Gp3/LN1KR3L w N2Pgsp 68",
  side: "white", ply: 67, playedMove: "G*4i", extractionCondition: "swing",
};

test("判定中と判定保留も内訳に含めて絞り込み、再挑戦できる", { skip: process.env.TEST_BROWSER !== "1", timeout: 60_000 }, async t => {
  const {dir,origin,form,request}=await startServer(t);
  const owner=await form('/login',{id:'owner',password:'Owner-secret'});
  const problems=['未挑戦','不正解','正解','判定中','判定保留'].map((status,index)=>({
    ...kifu,id:`status-${index}`,sfen:kifu.sfen.replace(/ 68$/,` ${68+index}`),ply:67+index,
  }));
  assert.equal((await request(owner,'/api/next-move-problems','POST',problems)).status,201);
  for(const [index,status] of ['不正解','正解','判定中','判定保留'].entries()) {
    assert.equal((await request(owner,'/api/next-move-answers','POST',{id:problems[index+1].id,status,answeredAt:'2026-12-01T00:00:00.000Z',answer:kifu.playedMove})).status,201);
  }
  const {send,evaluate,click,home}=await startBrowser(t,{dir,origin});
  const [name,value]=owner.cookie.split('=');await send('Network.setCookie',{name,value,url:origin});
  await home();await click('次の一手','.mobile-home-menu button');
  await click('棋譜からの問題','[aria-label="次の一手の問題形式"] button');
  await until(()=>evaluate(()=>document.querySelector('.next-filters')?.textContent.includes('5')),'棋譜からの問題を読み込み');
  for(const width of [375,434,1280,1920]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});
    await click('次の一手一覧','.next-library-link');
    await click('悪手反省','[aria-labelledby="next-library-kind-label"] button');
    await click('すべて','.next-problem-library [aria-label="挑戦状況"] button');
    const counts=await until(()=>evaluate(()=>{
      const buttons=[...document.querySelectorAll('.next-problem-library [aria-label="挑戦状況"] button')];
      if(buttons.some(button=>!button.querySelector('small')?.textContent))return null;
      return Object.fromEntries(buttons.map(button=>[button.querySelector('span').textContent,Number(button.querySelector('small').textContent)]));
    }),'件数の読み込み').catch(async error=>{ error.message += `: ${await evaluate(()=>document.querySelector('.next-problem-library')?.innerText.slice(0,500))}`; throw error; });
    assert.deepEqual(counts,{'すべて':5,'未挑戦':1,'不正解':1,'正解済み':1,'判定保留':2});
    await click('判定保留','.next-problem-library [aria-label="挑戦状況"] button');
    assert.deepEqual(await evaluate(()=>[...document.querySelectorAll('.next-problem-library li[data-problem-id]')].map(row=>row.dataset.problemId)),['status-3','status-4']);
    assert.equal(await evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    await click('出題設定に戻る','.next-problem-library header button');
    await click('判定保留','.next-status-filter button');
    await until(()=>evaluate(()=>document.querySelector('.next-filters')?.textContent.includes('2')),'判定保留の出題数');
  }
});

test("問題と対局から、開いた一覧・履歴・出題設定に戻れる", { skip: process.env.TEST_BROWSER !== "1", timeout: 120_000 }, async (t) => {
  const { dir, origin, form, request } = await startServer(t);
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  assert.equal((await request(owner, "/api/next-move-problems", "POST", [kifu])).status, 201);
  const at = "2026-12-02T00:00:00.000Z";
  assert.equal((await request(owner, "/api/next-move-answers", "POST", {
    id: kifu.id, status: "不正解", answeredAt: at, answer: kifu.playedMove,
  })).status, 201);
  for (const [kind, item] of [["koushu", whiteKingEscape], ["hisshi", hisshi[1]]]) {
    const response = await request(owner, `/api/user-records/${kind}-history`, "POST", {
      value: { [item.id]: { status: "incorrect", at, attempts: 1, seconds: 0, answer: "" } },
    });
    assert(response.ok, await response.text());
  }
  for (const [kind, player] of [["pc", "black"], ["dojo", "white"]]) {
    const sfen = InitialPositionSFEN.STANDARD;
    const response = await request(owner, `/api/user-records/${kind}-match-history`, "POST", {
      value: { version: 1, games: [{ id: kind, player, initialSfen: sfen, sfen, seconds: 1, moves: [], result: "引き分け" }] },
    });
    assert(response.ok, await response.text());
  }
  await writeFile(join(dir, "koushu-problems.json"), JSON.stringify({ problems: [blackKingEscape, whiteKingEscape] }));
  const { send, evaluate, click, home, capture } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });

  for (const [width, height] of [[375, 812], [844, 390], [1280, 900]]) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await home();
    await click("次の一手", ".mobile-home-menu button");
    for (const [setup, kind, format, item, board] of [
      ["必死問題", "悪手反省", "normal", kifu, ".kifu-practice"],
      ["棋譜からの問題", "好手問題", "koushu", whiteKingEscape, ".koushu-practice"],
      ["好手問題", "必死問題", "hisshi", hisshi[1], ".hisshi-practice"],
    ]) {
      await click(setup, '[aria-label="次の一手の問題形式"] button');
      await click("次の一手一覧", ".next-library-link");
      const kindButtons = '[aria-labelledby="next-library-kind-label"] button';
      await click("すべて", kindButtons);
      await click("すべて", '.next-problem-library [aria-label="挑戦状況"] button');
      const explainedSelected = ".next-problem-library .tsume-library-chips button[aria-pressed='true']";
      if (await evaluate(selector => [...document.querySelectorAll(selector)].some(button => button.textContent === "解説あり"), explainedSelected)) {
        await click("解説あり", explainedSelected);
      }
      await until(() => evaluate(() => new Set([...document.querySelectorAll(".next-problem-library li[data-problem-kind]")]
        .map(row => row.dataset.problemKind)).size === 3), "すべての形式を表示");
      const spacing = await evaluate(() => {
        const library = document.querySelector(".next-problem-library");
        const rect = selector => library.querySelector(selector).getBoundingClientRect();
        const outer = rect(".tsume-library-main");
        const status = rect(".tsume-library-status");
        const filters = rect(".tsume-library-filters");
        const cards = rect(".tsume-library-list");
        const chips = [...library.querySelectorAll(".tsume-library-chips button")].map(button => button.getBoundingClientRect());
        return {
          inset: Math.min(status.left - outer.left, filters.left - outer.left, cards.left - outer.left,
            outer.right - status.right, outer.right - filters.right, outer.right - cards.right),
          gaps: [filters.top - status.bottom, cards.top - filters.bottom],
          oneRow: chips.every(chip => Math.abs(chip.top - chips[0].top) < 1),
          touchTargets: chips.every(chip => chip.width >= 44 && chip.height >= 44),
          visibleHands: [...library.querySelectorAll(".tsume-library-board .research-start-hand")].some(hand => hand.getClientRects().length),
        };
      });
      assert(spacing.inset >= 13, `一覧の外枠との間隔（${width}px）: ${spacing.inset}`);
      assert(spacing.gaps.every(gap => gap >= 12), `絞り込みと問題カードの間隔（${width}px）: ${spacing.gaps}`);
      assert.equal(spacing.visibleHands, false, `一覧のミニ盤（${width}px）`);
      if (width < 900) {
        assert(spacing.oneRow, `絞り込みボタンが1行に収まる（${width}px）`);
        assert(spacing.touchTargets, `絞り込みボタンを押せる大きさ（${width}px）`);
      }
      if (format === "normal") await capture(`next-library-${width}`);
      await click("不正解", '.next-problem-library [aria-label="挑戦状況"] button');
      await click(kind, kindButtons);
      assert(await evaluate(() => document.querySelector('.next-problem-library [aria-label="挑戦状況"] button[aria-pressed="true"]').textContent.includes("不正解")));
      assert(await evaluate(format => [...document.querySelectorAll(".next-problem-library li[data-problem-kind]")]
        .every(row => row.dataset.problemKind === format), format));
      const row = `.next-problem-library li[data-problem-id="${item.id}"]`;
      await until(() => evaluate(selector => Boolean(document.querySelector(`${selector} .research-start-board`)), row), `${kind}の初形`);
      assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (kind === "好手問題") {
        await click("解説あり", ".next-problem-library .tsume-library-chips button");
        assert.equal(await evaluate(() => document.querySelectorAll(".next-problem-library li[data-problem-id]").length), 1);
      }
      await click("この問題を解く", `${row} button`);
      await until(() => evaluate((selector, id) => document.querySelector(selector)?.dataset.problemId === id, board, item.id), `${kind}を開く`);
      if (kind === "好手問題") {
        await click("自由検討", `${board} .tsume-actions button`);
        await click("次の一手へ戻る", ".app-menu-button");
      }
      await click("一覧に戻る", ".app-menu-button");
      assert(await evaluate((kind, kindButtons) => document.querySelector(`${kindButtons}[aria-pressed="true"]`).textContent === kind &&
        document.querySelector('.next-problem-library [aria-label="挑戦状況"] button[aria-pressed="true"]').textContent.includes("不正解"),
      kind, kindButtons));
      if (kind === "好手問題") assert(await evaluate(() => document.querySelector(".next-problem-library .tsume-library-chips button[aria-pressed='true']").textContent === "好手問題"
        && [...document.querySelectorAll(".next-problem-library .tsume-library-chips button[aria-pressed='true']")].some(button => button.textContent === "解説あり")));
      await click("出題設定に戻る", ".next-problem-library header button");
      await click("回答履歴", ".next-setup-actions button");
      await click("もう一度解く", ".next-answer-history-entry button");
      await click("回答履歴に戻る", ".app-menu-button");
      await until(() => evaluate(() => Boolean(document.querySelector(".next-answer-history-entry"))), "回答履歴を再表示");
      await click("この条件で出題", 'button.primary');
      await click("出題設定に戻る", ".app-menu-button");
    }
    const openList = () => click("次の一手一覧", ".next-library-link");
    const checkSavedFilters = () => until(() => evaluate(() => {
      const list = document.querySelector(".next-problem-library");
      return list?.querySelector('[aria-label="挑戦状況"] [aria-pressed="true"] span')?.textContent === "未挑戦" &&
        list.querySelector('[aria-labelledby="next-library-kind-label"] [aria-pressed="true"]')?.textContent === "好手問題" &&
        [...list.querySelectorAll(".tsume-library-chips [aria-pressed='true']")].some(button => button.textContent === "解説あり");
    }), "一覧を開き直しても絞り込みを復元");
    await openList();
    await click("未挑戦", '.next-problem-library [aria-label="挑戦状況"] button');
    await click("好手問題", '[aria-labelledby="next-library-kind-label"] button');
    await click("解説あり", ".next-problem-library .tsume-library-chips button");
    await click("出題設定に戻る", ".next-problem-library header button");
    await openList();
    await checkSavedFilters();
    await home();
    await click("次の一手", ".mobile-home-menu button");
    await openList();
    await checkSavedFilters();
    for (const mode of ["PCと対戦", "終盤道場"]) {
      await home();
      await click(mode, ".mobile-home-menu button");
      await click("対戦履歴", ".pc-match .practice-history-toggle");
      await click("", ".pc-match-saved button");
      await click("対戦履歴に戻る", ".app-menu-button");
      await until(() => evaluate(() => Boolean(document.querySelector(".pc-match-saved button"))), "対戦履歴を再表示");
    }
  }
});
