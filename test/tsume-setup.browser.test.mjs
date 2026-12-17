import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import {createTsumeStore} from '../lib/tsume-store.mjs';
import {startBrowser, until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

const {onePly, threePly, fivePly} = JSON.parse(readFileSync(new URL('./fixtures/tsume-positions.json', import.meta.url)));

for (const [width, height] of [[375, 812], [434, 943], [844, 390], [1100, 850], [1200, 850], [1280, 850], [1400, 850], [1920, 850]]) {
  test(`classic tsume waits for a playable selection at ${width}×${height}`, {
    skip: process.env.TEST_BROWSER !== '1', timeout: 60_000,
  }, async t => {
    const classicProblems = {};
    const {dir, origin, form} = await startServer(t, {prepare: dir => {
      const store = createTsumeStore(join(dir, 'tsume.sqlite'));
      store.upsertProblem({sfen: onePly.sfen, attacker: 'black', matePly: 1, sourceType: 'public', verifiedStatus: 'verified', solution: [onePly.userMove]});
      classicProblems[3] = store.upsertProblem({sfen: threePly.sfen, attacker: 'white', matePly: 3, sourceType: 'classic', verifiedStatus: 'verified', solution: threePly.pv});
      classicProblems[5] = store.upsertProblem({sfen: fivePly.sfen, attacker: 'black', matePly: 5, sourceType: 'classic', verifiedStatus: 'verified', solution: fivePly.pv});
      store.close();
    }});
    const owner = await form('/login', {id: 'owner', password: 'Owner-secret'});
    const {send, evaluate, click, home, socket} = await startBrowser(t, {dir, origin});
    const [name, value] = owner.cookie.split('=');
    await send('Network.setCookie', {name, value, url: origin});
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 900});
    const randomRequests = [];
    socket.on('message', raw => {
      const event = JSON.parse(raw);
      if (event.method !== 'Network.requestWillBeSent') return;
      const url = new URL(event.params.request.url);
      if (url.pathname === '/api/tsume/random') randomRequests.push(Object.fromEntries(url.searchParams));
    });
    await home();
    await click('詰将棋', '.mobile-home-menu button');
    const mate = ply => `.tsume-mate-choice[aria-label^="${ply}手詰"]`;
    const start = '.tsume-mobile-start button.primary';
    const status = '.tsume-mobile-load-status';
    await until(() => evaluate(selector => document.querySelector(selector)?.disabled === false, mate(1)), '1-ply problems loaded');
    await click('選択解除', '.tsume-choice-tools button');
    await click('1', mate(1));
    const mateTop = () => evaluate(() => document.querySelector('.tsume-mobile-mate-options').getBoundingClientRect().top);
    const initialMateTop = await mateTop();
    const selectClassic = () => click('古典詰将棋', '.tsume-source-choice');
    await selectClassic();

    const blocked = await evaluate((one, start, status) => {
      document.querySelector(start).click();
      return {
        oneDisabled: document.querySelector(one).disabled,
        selected: document.querySelectorAll('.tsume-mate-choice[aria-pressed="true"]').length,
        count: document.querySelector('.tsume-available-count')?.textContent ?? null,
        disabled: document.querySelector(start).disabled,
        notice: document.querySelector(status).textContent,
      };
    }, mate(1), start, status);
    assert.deepEqual(blocked, {
      oneDisabled: true, selected: 0, count: null, disabled: true,
      notice: '古典詰将棋に1手詰はありません。出題する手数を選んでください。',
    });
    assert.ok(Math.abs(await mateTop() - initialMateTop) <= 1, 'changing the source keeps the mate cards in place');
    assert.ok(await evaluate((start, status) => {
      const button = document.querySelector(start).getBoundingClientRect();
      const notice = document.querySelector(status).getBoundingClientRect();
      return notice.height > 0 && notice.bottom <= button.top && notice.left >= 0 && notice.right <= innerWidth;
    }, start, status), 'the notice fits above the start button');
    assert.deepEqual(randomRequests, []);

    await click('すべて', '.tsume-source-choice');
    assert.equal(await evaluate(selector => document.querySelector(selector).getAttribute('aria-pressed'), mate(1)), 'true');
    await selectClassic();
    const ply = width < 900 ? 3 : 5;
    await click(String(ply), mate(ply));
    assert.equal(await evaluate(selector => document.querySelector(selector).textContent.includes('古典詰将棋に1手詰'), status), false);
    await click('この条件でランダム出題', start);
    await until(() => evaluate(sfen => document.querySelector('.tsume-problem')?.dataset.currentSfen === sfen,
      classicProblems[ply].sfen), 'classic problem opened');
    assert.deepEqual(randomRequests, [{source: 'classic', matePly: String(ply)}]);
  });
}
