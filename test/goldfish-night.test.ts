import test from 'node:test';
import assert from 'node:assert/strict';
import {createTank, stepTank, nightLayout, tankLight, SEG, BODY, TURN} from '../src/goldfishNight';

// 夜の水槽の黄金の金魚: the swimming is continuous, stays on the screen, and the fish is drawn whole
for (const [w, h] of [[1280, 720], [390, 780]]) {
  test(`night goldfish swim smoothly inside a ${w}x${h} screen`, () => {
    const L = nightLayout(w, h), T = createTank(w, h, L.unit, .5), dt = 1 / 120;
    const prev = T.fish.map(f => ({x: f.j[0], y: f.j[1], yaw: f.yaw, v: f.speed}));
    let inside = 0, steps = 0;
    for (let n = 0; n < 120 * 180; n++) {
      stepTank(T, dt); steps++;
      T.fish.forEach((f, i) => {
        const p = prev[i], step = Math.hypot(f.j[0] - p.x, f.j[1] - p.y);
        assert.ok(step < .6 * dt, `fish ${i} jumped ${step} at ${T.time}`);                       // under 0.6 body lengths a second
        assert.ok(Math.abs(Math.atan2(Math.sin(f.yaw - p.yaw), Math.cos(f.yaw - p.yaw))) <= TURN * dt + 1e-9);
        assert.ok(Math.abs(f.speed - p.v) < .5 * dt, 'speed changes gently');
        for (let k = 1; k <= SEG; k++) assert.ok(Math.abs(Math.hypot(f.j[k * 3] - f.j[k * 3 - 3], f.j[k * 3 + 1] - f.j[k * 3 - 2], f.j[k * 3 + 2] - f.j[k * 3 - 1]) - f.size / BODY) < 1e-9);
        if (f.j[0] > 0 && f.j[0] < T.w && f.j[1] > 0 && f.j[1] < T.h) inside++;
        p.x = f.j[0]; p.y = f.j[1]; p.yaw = f.yaw; p.v = f.speed;
      });
    }
    assert.ok(inside / (steps * 2) > .98, `noses on screen ${(inside / (steps * 2)).toFixed(3)}`);
    const light = tankLight(T, L, new Float32Array(L.cols * L.rows));
    let lit = 0, max = 0; light.forEach(v => { if (v > .3) lit++; if (v > max) max = v; });
    assert.ok(lit > 150 && max > .8 && max < 1.4, `drawn cells ${lit}, brightest ${max}`);
  });
}
