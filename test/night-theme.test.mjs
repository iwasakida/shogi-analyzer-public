import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import postcss from 'postcss';

// the night theme is generated from the stylesheet before every build; regenerate it here so the test sees the current one
execFileSync(process.execPath, [new URL('../scripts/build-night-theme.mjs', import.meta.url).pathname]);
const css = readFileSync(new URL('../app/night-theme.css', import.meta.url), 'utf8');
const root = postcss.parse(css);

const hex = v => { const m = /#([0-9a-f]{6})\b/i.exec(v); return m ? [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16)) : null; };
const lin = c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
const lum = rgb => .2126 * lin(rgb[0]) + .7152 * lin(rgb[1]) + .0722 * lin(rgb[2]);
const contrast = (a, b) => { const x = lum(a) + .05, y = lum(b) + .05; return Math.max(x, y) / Math.min(x, y); };

test('every night rule only applies while the theme is on, and the design home screens and the board are left alone', () => {
  root.walkRules(rule => {
    for (const s of rule.selectors) assert(/theme-night/.test(s), `unscoped selector ${s}`);
    assert(!/home-screen|\.square\b|\.piece\b|board-grid/.test(rule.selector), `should be left alone: ${rule.selector}`);
  });
});

test('night text remains readable against the page background', () => {
  const vars = {};
  root.walkRules(':root:where(.theme-night)', r => r.walkDecls(d => { vars[d.prop] = d.value; }));
  assert.equal(vars['color-scheme'], 'dark');
  assert(lum(hex(vars['--paper'])) < .01, `paper ${vars['--paper']}`);
  assert(contrast(hex(vars['--ink']), hex(vars['--paper'])) > 12, 'ink on paper');
  assert(contrast(hex(vars['--muted']), hex(vars['--paper'])) > 4.5, 'muted text on paper');
});

test('where a rule sets both its background and its text, the text stays readable', () => {
  root.walkRules(rule => {
    let bg = null, fg = null;
    rule.walkDecls(d => {
      if (/^background(-color)?$/.test(d.prop) && /^#[0-9a-f]{6}$/i.test(d.value.trim())) bg = hex(d.value);
      if (d.prop === 'color' && /^#[0-9a-f]{6}$/i.test(d.value.trim())) fg = hex(d.value);
    });
    if (bg && fg) { assert(contrast(bg, fg) >= 4.5, `${rule.selector}: ${contrast(bg, fg).toFixed(2)}`); }
  });
});
