import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const css = fs.readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const darkHomes = ['goldfish-ascii', 'whale-ascii', 'turtle-ascii', 'manta-ascii', 'jellyfish-ascii', 'goldfish'];

test('暗いホームでもアカウントバーは不透明・キャンバスより前面で、非表示にならない', () => {
  for (const name of darkHomes) {
    const rule = css.split('\n').find((line) => line.startsWith('body:has(') && line.includes(`.home-screen-${name}`) && line.includes('.account-bar { position:relative; z-index:30'));
    assert.ok(rule, `${name}: sticky account bar rule`);
    assert.match(rule, /z-index:30/);
    assert.doesNotMatch(rule, /sticky/, 'sticky would pin the bar under Safari\'s toolbar overlay');
  }
  for (const [variant, color] of [['goldfish-ascii', '#050505'], ['jellyfish-ascii', '#0a0d15'], ['goldfish', '#10151c']]) {
    const rule = css.split('\n').find((line) => line.startsWith('body:has(') && line.includes(`.home-screen-${variant}`) && line.includes(`.account-bar { background:${color}`));
    assert.ok(rule, `${variant}: opaque bar colour ${color}`);
  }
});

test('html/bodyにホームの背景色を持たせ、Safariのツールバー縁が黒いモヤにならない', () => {
  assert.match(css, /html:has\(\.home-screen-jellyfish-ascii\),html:has\(\.home-screen-jellyfish-ascii\) body \{ background:#0a0d15; \}/);
  assert.match(css, /html:has\(\.home-screen-goldfish-ascii[^)]*\) body \{ background:#050505; \}/);
});

test('アカウントバーの表示は :has() だけに頼らず、Reactが付けるクラスでも保証する', () => {
  assert.match(css, /html\.is-home-menu \.account-bar \{ display:flex; \}/);
  assert.match(page, /classList\.toggle\("is-home-menu", mobileView === "home"\)/);
});

test('Safariのツールバー帯を避けるための余白は入れない(帯はSafari側の状態で、通常時に不自然な隙間になる)', () => {
  assert.doesNotMatch(css, /padding-top:52px/);
});
