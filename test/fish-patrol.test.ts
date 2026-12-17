import test from 'node:test';
import assert from 'node:assert/strict';
import {goldfishModels, restExtent} from '../src/goldfishBody';
import {fishKind, goldfishMotion, layoutFor, startOffset, timing} from '../src/fishFrameScene';

const screens = [[1440, 900], [390, 265]] as const;
const each = (fn: (L: ReturnType<typeof layoutFor>) => void) => {
  for (const [w, h] of screens) for (const n of w < 768 ? [0] : [0, 1]) fn(layoutFor(w, h, n));
};
const modelOf = (index: number) => goldfishModels()[index === 0 ? 'upper' : 'lower'];

test('a cruising fish is fully on screen, keeps swimming forward and faces the way it swims', () => {
  each(L => {
    const m = modelOf(L.index), e = restExtent(m), T = timing(fishKind(L.index), L);
    let prev = goldfishMotion(0, L, 0);
    for (let t = 1 / 30; t < T.period; t += .25) {
      const s = goldfishMotion(t, L, 0);
      if (!s.turning) {
        const mirrored = Math.abs(Math.cos(s.yaw) + 1) < 1e-9;
        assert(mirrored || Math.abs(Math.cos(s.yaw) - 1) < 1e-9, `cruising yaw ${s.yaw}`);
        const drawnRight = mirrored !== m.faceRight;
        assert.equal(drawnRight, s.facing === 1, `faces ${s.facing} at ${t}`);
        const [lo, hi] = mirrored ? [-e.maxX, -e.minX] : [e.minX, e.maxX];
        assert(s.x + lo * L.length >= -1 && s.x + hi * L.length <= L.w + 1, `off screen at ${t}`);
        const ext = restExtent(m);
        assert(s.y + ext.minY * L.length >= -L.h * .02 && s.y + ext.maxY * L.length <= L.h * 1.02, `off screen vertically at ${t}`);
        if (!prev.turning && Math.abs(s.x - prev.x) > 1e-6) assert.equal(Math.sign(s.x - prev.x), s.facing, `swims backwards at ${t}`);
      }
      prev = s;
    }
  });
});

test('nothing jumps: position, rotation and bend change smoothly over a whole cycle', () => {
  each(L => {
    const T = timing(fishKind(L.index), L), dt = 1 / 60;
    let prev = goldfishMotion(0, L, 0);
    for (let t = dt; t <= T.period + 1; t += .25) {
      prev = goldfishMotion(t-dt, L, 0);
      const s = goldfishMotion(t, L, 0);
      assert(Math.abs(s.x - prev.x) < L.length * .03, `x jumps ${s.x - prev.x} at ${t}`);
      assert(Math.abs(s.y - prev.y) < L.h * .004, `y jumps at ${t}`);
      assert(Math.abs(s.yaw - prev.yaw) < .06, `yaw jumps ${s.yaw - prev.yaw} at ${t}`);
      assert(Math.abs(s.bend - prev.bend) < .06, `bend jumps ${s.bend - prev.bend} at ${t}`);
      assert(Math.abs(s.grow - prev.grow) < .01 && Math.abs(s.effort - prev.effort) < .05, `size/effort jumps at ${t}`);
      prev = s;
    }
  });
});

test('a fish appears cruising, not in the middle of a turn', () => {
  each(L => {
    const kind = fishKind(L.index);
    for (const r of [0, .25, .5, .75, .999]) {
      const s = goldfishMotion(0, L, startOffset(kind, L, r));
      assert(!s.turning); assert(Math.abs(s.bend) < 1e-9);
    }
  });
});
