import assert from 'node:assert/strict';
import test from 'node:test';
import {startBrowser, until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`registration keeps input after rejection at ${width}px`, {
    skip: process.env.TEST_BROWSER !== '1', timeout: 45_000,
  }, async t => {
    const {dir, origin} = await startServer(t);
    const {send, load, input, click, evaluate} = await startBrowser(t, {dir, origin});
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 900});
    await load('Page.navigate', {url: origin + '/register'});
    const password = 'Registration-fixture-password';
    const validPassphrase = 'fixture-invite-code';
    const submit = () => click('登録してログイン', 'form button');
    const waitForError = message => until(() => evaluate(message =>
      document.querySelector('[role="status"]')?.textContent.includes(message), message), message);
    const values = () => evaluate(() => ['username', 'password', 'passphrase'].map(id => document.getElementById(id).value));

    await input('#username', 'owner');
    await input('#password', password);
    await input('#passphrase', 'incorrect-fixture');
    await evaluate(() => {
      const fetchOnce = window.fetch;
      window.fetch = () => {
        window.fetch = fetchOnce;
        return Promise.reject(new TypeError('fixture network failure'));
      };
    });
    await submit();
    await waitForError('もう一度お試しください');
    assert.deepEqual(await values(), ['owner', password, 'incorrect-fixture']);

    await submit();
    await waitForError('合言葉が違います');
    assert.deepEqual(await values(), ['owner', password, 'incorrect-fixture']);

    await input('#passphrase', validPassphrase);
    await submit();
    await waitForError('このユーザー名は登録済みです');
    assert.deepEqual(await values(), ['owner', password, validPassphrase]);

    await input('#username', 'registration-fixture');
    await submit();
    await until(() => evaluate(() => location.pathname === '/' && Boolean(document.querySelector('.mobile-home-menu'))), 'logged in after retry');
    assert.equal(await evaluate(async () => (await (await fetch('/api/account')).json()).username), 'registration-fixture');
  });
}
