import assert from 'node:assert/strict';
import test from 'node:test';
import {startBrowser, until} from './helpers/browser.mjs';
import {startServer} from './helpers/server.mjs';

test('login fields align and password reset guidance remains accessible', {
  skip: process.env.TEST_BROWSER !== '1', timeout: 45_000,
}, async t => {
  const {dir, origin, form} = await startServer(t);
  const username = 'login-fixture';
  const password = 'Reset-fixture-password';
  await form('/register', {username, password: 'Original-fixture-password', passphrase: 'fixture-invite-code'});
  const owner = await form('/login', {username: 'owner', password: 'Owner-secret'});
  const {send, load, input, click, evaluate} = await startBrowser(t, {dir, origin});

  for (const [width, height] of [[375, 812], [434, 943], [844, 390], [1100, 850], [1200, 850], [1280, 850], [1400, 850], [1920, 850]]) {
    await send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: width < 900});
    await load('Page.navigate', {url: origin + '/login'});
    await input('#password', password);
    const layout = await evaluate(() => {
      const username = document.getElementById('username');
      const password = document.getElementById('password');
      const bounds = field => {
        const {left, width, height} = field.getBoundingClientRect();
        return {left, width, height};
      };
      return {username: bounds(username), password: bounds(password), masked: password.type === 'password', buttons: password.form.querySelectorAll('button').length};
    });
    assert.deepEqual(layout.username, layout.password, `fields align at ${width}px`);
    assert.equal(layout.masked, true);
    assert.equal(layout.buttons, 1);
    await click('パスワードを忘れた場合', 'summary');
    assert.ok(await evaluate(() => document.querySelector('.login-password-help[open] p')?.textContent.includes('パスワードの再設定を依頼')));
    assert.ok(await evaluate(expected => document.getElementById('password').value === expected, password));
    assert.ok(await evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  const reset = await fetch(origin + '/accounts', {
    method: 'POST', headers: {origin, cookie: owner.cookie},
    body: new URLSearchParams({action: 'reset', username, password}),
  });
  assert.equal(reset.status, 200);
  assert.match(await reset.text(), /パスワードを決め直しました/);
  await input('#username', username);
  await click('ログイン', 'button[type=submit]');
  await until(() => evaluate(() => location.pathname === '/' && Boolean(document.querySelector('.mobile-home-menu'))), 'log in with the reset password');
});
