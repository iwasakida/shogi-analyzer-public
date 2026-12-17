import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fishCellsAt, roamState, setTextFrames, stampFish, textLayout} from '../src/goldfishAscii';

const film = JSON.parse(readFileSync(new URL('../src/goldfishTextFrames.json', import.meta.url), 'utf8'));
setTextFrames(film);
const screens = [[1440, 900], [390, 265]] as const;

test('the two fish of the reference film decode into films of their own, dot for dot', () => {
  film.fish.forEach((f: {cols: number; rows: number; frames: string[]}, i: number) => {
    const light = new Float32Array(f.cols * f.rows);
    let lit = 0, max = 0;
    fishCellsAt(i, 1, light).forEach(v => { if (v > 4) lit++; max = Math.max(max, v); });
    assert(max <= 15 && lit > 0, `fish ${i}: ${lit} lit cells`);
  });
});

test('each fish roams freely: smooth, leaving the screen and coming back, never swimming backwards', () => {
  for (const [w, h] of screens) for (const seed of [.5]) {
    const L = textLayout(w, h);
    let none = 0, n = 0, turns = 0;
    const exits = [0, 0], ways = [new Set<number>(), new Set<number>()];
    const mirrored = (s: ReturnType<typeof roamState>) => s.flip ? 1 - s.mix : s.mix;
    const prev = [roamState(0, 0, w, h, seed), roamState(1, 0, w, h, seed)];
    assert(prev[0].visible && prev[1].visible, 'both fish are on screen at the start');
    for (let t = .25; t < 160; t += .25) {
      const s = [0, 1].map(i => roamState(i, t, w, h, seed));
      n++; if (!s[0].visible && !s[1].visible) none++;
      s.forEach((x, i) => {
        const p = roamState(i, t-1/60, w, h, seed);
        if (p.visible && x.visible) {
          assert(Math.hypot(x.x - p.x, x.y - p.y) < L.length * .03, `fish ${i} jumps at ${t}`);
          if (x.x > 0 && x.x < w) assert(Math.abs(x.angle - p.angle) < .05, `fish ${i} tilts abruptly at ${t}`);
          // the picture only ever turns over gradually (during a turn), never in one step
          assert(Math.abs(mirrored(x) - mirrored(p)) < .1, `fish ${i} flips on screen at ${t}`);
          if (Math.abs(x.x - p.x) > L.length * .002) assert.equal(Math.sign(x.x - p.x), x.facing, `fish ${i} swims backwards at ${t}`);
          if (i === 0 && prev[i].facing !== x.facing) turns++;
          ways[i].add(x.facing);
        }
        if (prev[i].visible && !x.visible) { exits[i]++; assert(prev[i].x < 0 || prev[i].x > w, `fish ${i} vanishes on screen at ${t}`); }
        prev[i] = x;
      });
    }
    assert(turns > 0, `upper fish turned ${turns} times`);
    assert(exits[0] > 0 && exits[1] > 0, `exits ${exits}`);
    assert(ways[0].size === 2 && ways[1].size === 2, 'each fish swims both ways');
    assert(none / n < .03, `screen empty ${(100 * none / n).toFixed(1)}% of the time`);
  }
});

test('the fish make way for each other before they would overlap', () => {
  for (const [w, h] of screens) for (const seed of [.1, .5, .9]) {
    const L = textLayout(w, h);
    let both = 0, over = 0;
    for (let t = 0; t < 160; t += .5) {
      const [a, b] = [roamState(0, t, w, h, seed), roamState(1, t, w, h, seed)];
      if (!a.visible || !b.visible || a.x < 0 || a.x > w || b.x < 0 || b.x > w) continue;
      both++;
      if (Math.abs(a.x - b.x) < .75 * L.length && Math.abs(a.y - b.y) < .4 * L.length) over++;
    }
    assert(over <= both * .01, `${w}x${h} seed ${seed}: overlapping ${over} of ${both}`);
  }
});

test('a fish is stamped into the glyph grid where it is, mirrored when it swims the other way', () => {
  const w = 1440, h = 900, L = textLayout(w, h), f = film.fish[1];
  const src = fishCellsAt(1, 0, new Float32Array(f.cols * f.rows));
  const centre = (flip: boolean) => {
    const light = new Float32Array(L.cols * L.rows);
    stampFish(1, src, light, L, 700, 450, flip);
    let sx = 0, sw = 0;
    light.forEach((v, i) => { sx += (i % L.cols + .5) * L.cell * v; sw += v; });
    return {x: sx / sw, total: sw};
  };
  const a = centre(false), b = centre(true);
  assert(a.total > 0 && Math.abs(a.total - b.total) / a.total < .05);
  // the lower fish faces left: its head (most of its weight) lies left of the pivot, and right when mirrored
  assert(Math.abs(a.x - 700) < L.length * .3 && Math.abs(b.x - 700) < L.length * .3);
  assert(Math.sign(a.x - 700) === -Math.sign(b.x - 700));
});
