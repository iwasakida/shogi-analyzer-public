import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { Position } from "tsshogi";
import { blackKingEscape, whiteKingEscape } from "./fixtures/koushu-lesson.mjs";
import { startBrowser, until } from "./helpers/browser.mjs";
import { startServer } from "./helpers/server.mjs";

test("好手問題の解答後に選考で使った誤答の読み筋を再生できる", { skip: process.env.TEST_BROWSER !== "1", timeout: 120_000 }, async (t) => {
  const { dir, origin, form, data } = await startServer(t);
  const owner = await form("/login", { id: "owner", password: "Owner-secret" });
  const { send, evaluate, click, home } = await startBrowser(t, { dir, origin });
  const [name, value] = owner.cookie.split("=");
  await send("Network.setCookie", { name, value, url: origin });
  const layouts = [[375, 812], [434, 943], [844, 390], [1100, 900], [1200, 900], [1280, 900], [1400, 900], [1920, 1080], [393, 675]];

  for (const [index, [width, height]] of layouts.entries()) {
    const fixture = index % 2 ? blackKingEscape : whiteKingEscape;
    const problem = {...fixture,source:{...fixture.source,type:"pro",blackName:"Keizo Noda",whiteName:"Koichi Fukaura",date:"1996-09-17"}};
    await writeFile(join(dir, "koushu-problems.json"), JSON.stringify({ problems: [problem] }));
    const returned = (await data(owner, "/api/koushu/problems")).problems[0];
    const alternative = returned.lesson.alternative;
    const role = problem.side === "black" ? "駒を取る手" : "浅く読むと選びやすい手";
    assert.equal(alternative, problem.side === "black" ? "1h5h" : "G*6a");
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await home();
    await click("次の一手", ".mobile-home-menu button");
    await click("好手問題", '[aria-label="次の一手の問題形式"] button');
    await click("次の一手一覧", ".next-library-link");
    await click("好手問題", '[aria-labelledby="next-library-kind-label"] button');
    const onlyExplained = await evaluate(() => [...document.querySelectorAll(".next-problem-library button")]
      .find((button) => button.textContent.trim() === "解説あり")?.getAttribute("aria-pressed") === "true");
    if (onlyExplained !== (problem.side === "white")) await click("解説あり", ".next-problem-library button");
    assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await until(() => evaluate((id) => Boolean(document.querySelector(`.next-problem-library [data-problem-id="${id}"] .research-start-board`)), problem.id), "problem preview");
    assert.match(await evaluate(() => document.querySelector(".next-problem-library").textContent), /野田敬三四段 対 深浦康市五段/);
    await click("この問題を解く", ".next-problem-library button");
    const boardState = () => evaluate(() => document.querySelector(".koushu-practice")?.dataset.sfen);
    await until(async () => await boardState() === problem.sfen, `question at ${width}×${height}`);
    assert.match(await evaluate(() => document.querySelector(".koushu-practice").textContent), /☗野田敬三四段 対 ☖深浦康市五段/);
    const bounds = () => evaluate(() => {
      return [".board-grid", ".tsume-actions"].map((selector) => {
        const rect = document.querySelector(`.koushu-practice ${selector}`).getBoundingClientRect();
        return [rect.x + scrollX, rect.y + scrollY, rect.width];
      });
    });
    const explanation = () => evaluate(() => document.querySelector('[aria-label="好手の解説"]')?.textContent ?? null);
    assert.equal(await explanation(), null);
    const before = await bounds();
    if (width < 720) {
      const toolbar = await evaluate(() => {
        const root = document.querySelector(".koushu-practice");
        const rect = (selector) => root.querySelector(selector).getBoundingClientRect();
        const flip = rect(".board-toolbar button");
        return { flipHeight: flip.height, gap: flip.top - rect(".tsume-problem-info").bottom, hands: [rect(".hand-top").height, rect(".hand-bottom").height] };
      });
      assert(toolbar.flipHeight >= 36 && toolbar.flipHeight <= 40 && toolbar.gap >= 0 && toolbar.gap <= 8, "compact flip button and space");
      assert.deepEqual(toolbar.hands, [48, 48], "both hand trays retain their height");
      assert(before[0][2] >= width - (height < 700 ? 76 : 54), "the space saved goes to the board");
    }
    if (width === 393 || width === 375) {
      await click("ヒント", ".koushu-practice .tsume-actions button");
      const move = Position.newBySFEN(problem.sfen).createMoveByUSI(problem.bestMove);
      for (const square of [move.from, move.to]) {
        await click("", `.koushu-practice [data-square="${square.file}${square.rank}"]`);
      }
      await click("解説を見る", ".koushu-practice .tsume-correct-dialog button");
      const verdict = await evaluate(() => {
        const card = document.querySelector(".koushu-practice .next-result-card.correct");
        const note = card.querySelector(".next-hint-used");
        const range = document.createRange();
        range.selectNodeContents(note);
        const heading = card.querySelector("strong").getBoundingClientRect();
        const text = range.getBoundingClientRect();
        return { height: card.getBoundingClientRect().height, lines: range.getClientRects().length, sideBySide: text.left >= heading.right && text.top >= heading.top && text.bottom <= heading.bottom };
      });
      assert(verdict.sideBySide && verdict.lines === 1 && verdict.height <= 42, "a hinted verdict fits on one compact line");
      await click("最初から", ".koushu-practice .tsume-actions button");
      await until(async () => await boardState() === problem.sfen, "question has restarted");
    }
    await click("解答", ".koushu-practice .tsume-actions button");
    await until(() => evaluate((role) => [...document.querySelectorAll(".koushu-practice li small")].some((label) => label.textContent === role), role), "comparison move is visible after reveal");
    assert(await evaluate(() => {
      const result = document.querySelector(".koushu-practice .next-result-card");
      return result?.textContent === "↓ 解答" && !result.querySelector(".next-judgement-reason");
    }), "the revealed answer has one label");
    if (problem.side === "white") {
      const commentary = await explanation();
      assert.match(commentary, /▲７一銀打、△９三玉、▲７二龍/);
      assert.match(commentary, /玉の早逃げ八手の得/);
      assert.match(commentary, /△５五角と打ち、△８八金からの詰めろ/);
    }
    else assert.equal(await explanation(), null);
    const after = await bounds();
    assert.deepEqual(after, before, `board and controls stay in place at ${width}×${height}`);
    assert(await evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no horizontal overflow at ${width}×${height}`);

    assert(await evaluate((role) => {
      const label = [...document.querySelectorAll(".koushu-practice li small")].find((node) => node.textContent === role);
      const button = label?.closest("li")?.querySelector("button");
      button?.click();
      return Boolean(button);
    }, role));
    const expected = Position.newBySFEN(problem.sfen);
    expected.doMove(expected.createMoveByUSI(alternative));
    await until(async () => await boardState() === expected.sfen, "replay starts with the chosen comparison move");
    const reply = returned.evaluated[alternative].pv[1];
    expected.doMove(expected.createMoveByUSI(reply));
    await click("〉", ".koushu-practice .next-replay-nav button");
    await until(async () => await boardState() === expected.sfen, "replay shows the opponent's reply");
    assert.deepEqual(await bounds(), after, `review controls stay in place at ${width}×${height}`);
    await click("自由検討", ".koushu-practice .tsume-actions button");
    await until(() => evaluate(() => /野田敬三四段/.test(document.querySelector(".normal-workspace .board-wrap")?.textContent) &&
      /深浦康市五段/.test(document.querySelector(".normal-workspace .board-wrap")?.textContent)), "ranks follow the board into analysis");
  }
});
