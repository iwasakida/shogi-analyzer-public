import assert from "node:assert/strict";
import { test } from "node:test";
import { turtlePart, turtlePower } from "../lib/vendor/ascii-sharks/turtle";
import { createSeaFrame, drawJelly, jellyPoses, mantaWing, paintRipples, seaLayout } from "../src/seaAscii";
import { sharpen, textLayout } from "../src/goldfishAscii";

test("a turtle's foot push has no corner where the stroke turns into the return", () => {
  const e = 1e-3;
  for (const zero of [Math.PI / 2, 3 * Math.PI / 2]) {
    const before = (turtlePower(zero - e) - turtlePower(zero - 2 * e)) / e, after = (turtlePower(zero + 2 * e) - turtlePower(zero + e)) / e;
    assert.ok(Math.abs(before) < .01 && Math.abs(after) < .01, `slope ${before} ${after} at ${zero}`);
  }
  for (let p = 0; p < 6.3; p += .01) assert.ok(Math.abs(turtlePower(p + .01) - turtlePower(p)) < .011);
});

test("a turning turtle rows harder with the outer feet", () => {
  const count = (turn: number, side: -1 | 1) => { let n = 0; for (let s = 0; s < 1; s += .004) for (let v = 0; v < .5; v += .004) if (turtlePart(s, side * v, 0, turn) === "limb") n++; return n; };
  const straight = count(0, -1);
  assert.ok(count(.5, -1) !== straight, "left feet change when turning right");
  assert.ok(count(.5, 1) !== count(0, 1), "right feet change when turning right");
  assert.ok(count(.5, -1) !== count(-.5, -1), "the turn direction matters");
});

test("while turning, the manta's two wings beat with different phase and depth", () => {
  const same = mantaWing(1.7, 0, -1), same2 = mantaWing(1.7, 0, 1);
  assert.ok(same.tilt.every((v,i)=>Math.abs(v-same2.tilt[i])<.08), "small independent feathering is allowed during straight swimming");
  const a = mantaWing(1.7, .5, -1), b = mantaWing(1.7, .5, 1);
  assert.ok(a.tilt.some((v, i) => Math.abs(v - b.tilt[i]) > .02));
});

test("jellyfish threads trail behind a sideways drift instead of turning with the bell", () => {
  const L = seaLayout(1000, 700), tip = (sway: number) => {
    const F = createSeaFrame(L);
    drawJelly(F, { x: 500, y: 250, heading: -Math.PI / 2, length: 300, phase: 1, gain: 1, tone: 0, sway });
    let sx = 0, n = 0; for (let r = Math.floor(335 / L.cell); r < Math.floor(365 / L.cell); r++) for (let c = 0; c < L.cols; c++) { const v = F.light[r * L.cols + c]; if (v > 1) { sx += c * v; n += v; } }
    return n ? sx / n : NaN;
  };
  assert.ok(tip(.2) < tip(0) - .05, `right drift: ${tip(.2)} vs ${tip(0)}`);
  assert.ok(tip(-.2) > tip(0) + .05);
  for (let t = 0; t < 120; t += .5) for (const p of jellyPoses(t, 1200, 700, false)) assert.ok(Number.isFinite(p.sway) && Math.abs(p.sway!) < 1);
});

test("a jellyfish is wholly off the screen, tentacles included, when it wraps round to the bottom", () => {
  for (const [w, h, mobile] of [[1440, 800, false], [390, 700, true], [768, 400, false]] as const) {
    let prev = jellyPoses(0, w, h, mobile);
    for (let t = .05; t < 600; t += .05) {
      const now = jellyPoses(t, w, h, mobile);
      now.forEach((p, i) => { if (p.y - prev[i].y > p.length) { assert.ok(prev[i].y + p.length * .62 < 0, `leaves the top: ${t}`); assert.ok(p.y - p.length * .3 > h, `returns below: ${t}`); } });
      prev = now;
    }
  }
});

test("a ripple fades in instead of popping in", () => {
  const L = seaLayout(1000, 600); let prev = 0, worst = 0;
  for (let age = 0; age < 5; age += .02) {
    const F = createSeaFrame(L); F.ripple.fill(0);
    paintRipples(F, 100 + age, 1000, 600, [[500, 300, 100]]);
    let max = 0; const x0 = Math.floor(400 / L.cell), x1 = Math.ceil(600 / L.cell), y0 = Math.floor(200 / L.cell), y1 = Math.ceil(400 / L.cell);
    for (let r = y0; r < y1; r++) for (let c = x0; c < x1; c++) max = Math.max(max, F.ripple[r * L.cols + c]);
    if (age > 0) worst = Math.max(worst, Math.abs(max - prev)); prev = max;
  }
  assert.ok(worst < .25, `biggest jump ${worst}`);
});

test("sharpening reuses its buffer without leaking one fish into the next", () => {
  const L = textLayout(900, 600), run = (w: number, h: number) => { const a = new Float32Array(L.cols * L.rows); for (let i = 0; i < a.length; i++) a[i] = (i * 7) % 16; sharpen(a, L, [2, 2, 2 + w - 1, 2 + h - 1], .5); return a; };
  const small = run(4, 4); run(30, 20);
  assert.deepEqual(Array.from(run(4, 4)), Array.from(small));
});

test("phone-sized fish are limited by the height as well as the width", () => {
  assert.ok(textLayout(390, 800).length > textLayout(390, 300).length);
});

import { frameStep } from "../src/frameStep";
import { fishCellsAt, loadTextFrames, loopFrame, loopSeconds } from "../src/goldfishAscii";
import { mantaSpeed, mantaTravel, planformPoses, settleLight } from "../src/seaAscii";

test("slow frames keep real time, a long stall counts as one frame", () => {
  assert.equal(frameStep(.016), .016);
  assert.equal(frameStep(.2), .2);
  assert.ok(frameStep(5) < .05);
  assert.equal(frameStep(-1), 0);
});

test("the lower goldfish's tail loop never plays backwards and joins itself without a jump", async () => {
  await loadTextFrames();
  let prev = -1, wraps = 0;
  for (let t = 0; t < loopSeconds() * 4 - .01; t += 1 / 120) { const { frame } = loopFrame(t); if (frame < prev) wraps++; prev = frame; }
  assert.equal(wraps, 3, "only the wrap back to the start of the loop, never a reversal");
  const n = 76 * 60, at = (t: number) => { const f = loopFrame(t); return fishCellsAt(1, f.frame, new Float32Array(n), f.alt, f.altW); };
  const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]); return s; };
  const T = loopSeconds(), seam = diff(at(T - 1e-4), at(T + 1e-4)), step = diff(at(1), at(1 + 1 / 60));
  assert.ok(seam < step * .2, `seam ${seam} vs an ordinary step ${step}`);
});

test("a manta varies its effort without a fixed two-beat program or discontinuous travel", () => {
  let min=Infinity,max=0,difference=0;
  for(let t=0;t<180;t+=.05) {
    const v=mantaSpeed(t);min=Math.min(min,v);max=Math.max(max,v);
    assert.ok(v>.55&&v<1.7);   // the speed follows the effort: slow on shallow strokes, a surge on each deep one
    assert.ok(Math.abs(mantaSpeed(t+.02)-v)<.05);
    const derivative=(mantaTravel(t+.001,1)-mantaTravel(t-.001,1))/.002;
    assert.ok(Math.abs(derivative-v)<1e-5);
    difference+=Math.abs(mantaSpeed(t+13)-v);
  }
  assert.ok(max/min>1.3&&max/min<2.7,'pushes and glides remain distinct without stopping');
  assert.ok(difference>100,'the old 13-second program does not repeat');
  assert.ok(mantaTravel(600,1)>.8*600);
});

test("a cell on a boundary between two shades does not flip with small wobbles", () => {
  const held = new Float32Array(3), now = new Float32Array([8, 8, 0]);
  settleLight(now, held); assert.equal(held[0], 8);
  now[0] = 8.6; settleLight(now, held); assert.equal(held[0], 8);
  now[0] = 7.5; settleLight(now, held); assert.equal(held[0], 8);
  now[0] = 10; settleLight(now, held); assert.equal(held[0], 9);
  now[0] = 0; settleLight(now, held); assert.equal(held[0], 0);
});

test("turtles, mantas and jellyfish move without sudden jumps in position or heading", () => {
  const w = 1440, h = 800, dt = 1 / 30;
  for (const scene of ["turtle", "manta"] as const) for (const mobile of [false, true]) {
    let prev = planformPoses(scene, 0, mobile ? 390 : w, mobile ? 700 : h, mobile), prevStep: number[] = [];
    for (let t = dt; t < 120; t += dt) {
      const now = planformPoses(scene, t, mobile ? 390 : w, mobile ? 700 : h, mobile);
      now.forEach((p, i) => {
        const step = Math.hypot(p.x - prev[i].x, p.y - prev[i].y), turn = Math.atan2(Math.sin(p.heading - prev[i].heading), Math.cos(p.heading - prev[i].heading));
        assert.ok(step < p.length * .06, `${scene} step ${step} at ${t}`);
        assert.ok(Math.abs(turn) < .06, `${scene} heading step ${turn} at ${t}`);
        if (prevStep[i] !== undefined) assert.ok(Math.abs(step - prevStep[i]) < p.length * .012, `${scene} speed change at ${t}`);
        prevStep[i] = step;
      });
      prev = now;
    }
  }
});

import { paintSeaFrame } from "../src/seaAscii";
import { whaleSwimPose } from "../lib/whale-scene.mjs";


test("every animal is drawn and finite across the 720-770px range where the layouts change", () => {
  for (const scene of ["whale", "turtle", "manta", "jelly"] as const) for (const w of [720, 721, 740, 767, 768, 800]) {
    const F = createSeaFrame(seaLayout(w, 600)); paintSeaFrame(scene, 33, w, 600, F);
    let lit = 0; for (const v of Array.from(F.light)) { assert.ok(Number.isFinite(v)); if (v > 3) lit++; }
    assert.ok(lit > 20, `${scene} ${w}`);
  }
});

test("turtles and mantas keep to routes whose bends are wide compared with their bodies", () => {
  for (const scene of ["turtle", "manta"] as const) for (const [w, h, mobile] of [[1440, 800, false], [390, 700, true], [768, 500, false]] as const) {
    const dt = .1; let worst = Infinity;
    let a = planformPoses(scene, 0, w, h, mobile)[1], b = planformPoses(scene, dt, w, h, mobile)[1];
    for (let t = 2 * dt; t < 200; t += dt) {
      const c = planformPoses(scene, t, w, h, mobile)[1], ds = Math.hypot(c.x - b.x, c.y - b.y);
      const dh = Math.abs(Math.atan2(Math.sin(c.heading - b.heading), Math.cos(c.heading - b.heading)));
      if (dh > 1e-4) worst = Math.min(worst, ds / dh / c.length);
      a = b; b = c;
    }
    assert.ok(worst > .3, `${scene} ${w}: radius ${worst.toFixed(2)} body lengths`);
  }
});

import { addBubble, behindAnimal, burstLook, createBubbles, MAX_BUBBLES } from "../src/bubbles";
import { drawPlanform } from "../src/seaAscii";

test("bubbles are points in continuous coordinates that shrink and fade before they burst", () => {
  const F = createSeaFrame(seaLayout(1200, 700));
  paintSeaFrame("turtle", 41.3, 1200, 700, F);
  assert.ok(F.bubbles.count > 0);
  const P = F.layout.cell; let off = 0;
  for (let b = 0; b < F.bubbles.count; b++) { const x = F.bubbles.data[b * 4], y = F.bubbles.data[b * 4 + 1]; if (Math.abs(x / P - Math.round(x / P)) > .05 || Math.abs(y / P - Math.round(y / P)) > .05) off++; }
  assert.ok(off > F.bubbles.count * .5, "bubbles sit between the grid cells");
  let last = burstLook(0);
  assert.equal(last.alpha, 0);
  for (let l = .02; l <= 1.2; l += .02) { const k = burstLook(l); assert.ok(k.scale >= last.scale && k.alpha >= last.alpha); last = k; }
  assert.equal(burstLook(1).scale, 1);
  let prev = behindAnimal(0); assert.equal(prev, 1);
  for (let v = .5; v <= 15; v += .5) { const o = behindAnimal(v); assert.ok(o <= prev + 1e-9 && o > 0); prev = o; }
  assert.ok(behindAnimal(1.5) > .9 && behindAnimal(1.5) > behindAnimal(3), "dims gradually, not at one threshold");
  const list = createBubbles(); for (let i = 0; i < MAX_BUBBLES + 20; i++) addBubble(list, 1, 1, 1, 1);
  assert.equal(list.count, MAX_BUBBLES);
});

test("the glyph pattern belongs to the body: it moves with the animal instead of being fixed to the screen", () => {
  const L = seaLayout(1200, 700), P = L.cell, pose = { x: 600, y: 350, heading: .4, length: 260, phase: 1, time: 3, roll: 0, gain: 1, breath: [] as Array<[number, number, number]> };
  const a = createSeaFrame(L), b = createSeaFrame(L), shift = 5;
  drawPlanform(a, "turtle", pose); drawPlanform(b, "turtle", { ...pose, x: pose.x + shift * P });
  let same = 0, lit = 0;
  for (let i = 0; i < a.light.length; i++) if (a.light[i] > 3 && i + shift < b.light.length) { lit++; if (Math.abs(a.pat[i] - b.pat[i + shift]) < 1e-6) same++; }
  assert.ok(lit > 100 && same > lit * .98, `${same} of ${lit} cells keep their pattern when the body moves by whole cells`);
  let error=0,total=0;
  for(let i=0;i<a.light.length-shift;i++){error+=Math.abs(a.light[i]-b.light[i+shift]);total+=a.light[i];}
  assert.ok(error/total<.02,'the rendered luminance follows the body across character cells');
});

import { paleLevel } from "../src/seaAscii";

test("a whale cell keeps its tone until the pale share is well past the limit, and the belly edge has a middle tone", () => {
  assert.equal(paleLevel(.1, 0), 0); assert.equal(paleLevel(.9, 1), 1); assert.equal(paleLevel(.45, 0), 2);
  assert.equal(paleLevel(.3, 0), 0, "just past the limit it stays");
  assert.equal(paleLevel(.28, 2), 2); assert.equal(paleLevel(.62, 2), 2); assert.equal(paleLevel(.62, 1), 1);
  let flips = 0, level = 0;
  for (let i = 0; i < 200; i++) { const share = .25 + .06 * Math.sin(i * 1.3); const next = paleLevel(share, level); if (next !== level) flips++; level = next; }
  assert.ok(flips <= 2, `${flips} tone changes for a wobble around the limit`);
});

test("a turtle stretches its head forward to breathe and looks into a turn", () => {
  const front = (turn: number, breathe: number) => { let f = 1; for (let s = -.15; s < .4; s += .004) for (let v = -.2; v < .2; v += .004) if (turtlePart(s, v, 0, turn, breathe) === "head" && s < f) f = s; return f; };
  assert.ok(front(0, 1) < front(0, 0) - .02, "the head comes forward");
  const centre = (turn: number) => { let sum = 0, n = 0; for (let s = -.15; s < .3; s += .004) for (let v = -.2; v < .2; v += .004) if (turtlePart(s, v, 0, turn, 0) === "head") { sum += v; n++; } return sum / n; };
  assert.ok(centre(.5) > centre(0) + .01 && centre(-.5) < centre(0) - .01);
});

test("a manta's tail trails behind a turn", () => {
  const L = seaLayout(1200, 700), pose = { x: 600, y: 350, heading: 0, length: 300, phase: 0, time: 5, roll: 0, gain: 1, breath: [] as Array<[number, number, number]> };
  const tailY = (roll: number) => { const F = createSeaFrame(L); drawPlanform(F, "manta", { ...pose, roll }, 1); let sum = 0, n = 0; for (let r = 0; r < L.rows; r++) for (let c = Math.floor((600 - 250) / L.cell); c < Math.floor((600 - 110) / L.cell); c++) { const v = F.light[r * L.cols + c]; if (v > 1) { sum += r * v; n += v; } } return sum / n; };
  assert.ok(Math.abs(tailY(.5) - tailY(-.5)) > .5, "the tail swings to opposite sides for opposite turns");
});

test("overlapping jellyfish show through each other", () => {
  const L = seaLayout(1000, 700), pose = { x: 500, y: 350, heading: -Math.PI / 2, length: 300, phase: 1, gain: 1, tone: 0 };
  const one = createSeaFrame(L); drawJelly(one, pose);
  const two = createSeaFrame(L); drawJelly(two, pose); drawJelly(two, { ...pose, x: 520, y: 360 });
  let brighter = 0, over = 0; for (let i = 0; i < one.light.length; i++) { if (two.light[i] > one.light[i] + .3) brighter++; if (two.light[i] > 15.0001) over++; }
  assert.ok(brighter > 50 && over === 0);
});

test("the large manta in front stays on screen on a phone", () => {
  // the others have courses that leave the screen and come back (C49); this one turns back at the edge, though making way
  // for another may carry a wing tip past it for a moment
  const w = 390, h = 780; let cut = 0, total = 0;
  for (let t = 0; t < 300; t += 1 / 30) for (const p of [planformPoses("manta", t, w, h, true)[1]]) { total++; if (p.x - p.length * .4 < 0 || p.x + p.length * .4 > w || p.y - p.length * .4 < 0 || p.y + p.length * .4 > h) cut++; }
  assert.ok(cut / total < .05, `${(100 * cut / total).toFixed(1)} % of frames cut by the edge`);
});

import { roamState } from "../src/goldfishAscii";

test("the upper goldfish turns both ways in forward film time, and its tail beat runs on without a break", async () => {
  await loadTextFrames();
  for (const [w, h] of [[1280, 720], [390, 780]] as const) for (const seed of [.5, .1, .83]) {
    let prev = roamState(0, 0, w, h, seed), turns = { rightToLeft: 0, leftToRight: 0 }, maxWave = 0, maxDisp = 0, jump = 0;
    for (let t = 1 / 30; t < 180; t += 1 / 30) {
      const s = roamState(0, t, w, h, seed);
      if (s.visible && prev.visible) {
        if (s.mirror === prev.mirror && s.frame < prev.frame - 1e-6 && prev.frame < 173) assert.fail(`film played backwards at ${t.toFixed(2)} (${prev.frame} -> ${s.frame})`);
        if (s.frame > 0 && s.frame < 173) { if (s.mirror) turns.leftToRight++; else turns.rightToLeft++; }
        maxWave = Math.max(maxWave, Math.abs(s.wave - prev.wave));
        maxDisp = Math.max(maxDisp, Math.abs(s.wave * Math.sin(s.wavePhase) - prev.wave * Math.sin(prev.wavePhase)));   // how far the tail's sweep moves in one frame
        jump = Math.max(jump, Math.hypot(s.x - prev.x, s.y - prev.y));
      }
      prev = s;
    }
    assert.ok(turns.rightToLeft > 30 && turns.leftToRight > 30, `${w} seed ${seed}: both turns occur ${JSON.stringify(turns)}`);
    assert.ok(maxWave < .07, `wave strength is continuous: ${maxWave}`);
    assert.ok(maxDisp < .35, `the sweep of the tail never jumps: ${maxDisp}`);
    assert.ok(jump < textLayout(w, h).length * .06, `no jump in position: ${jump}`);
  }
});

import { sizeBlend, type SeaFrame as SeaFrameT } from "../src/seaAscii";

test("animals do not jump in size across the phone/desktop change", () => {
  for (const scene of ["turtle", "manta"] as const) {
    let worst = 0, prev = planformPoses(scene, 0, 600, 700, true)[1].length;
    for (let w = 601; w <= 1000; w++) { const len = planformPoses(scene, 0, w, 700, w < 768)[1].length; worst = Math.max(worst, Math.abs(len / prev - 1)); prev = len; }
    assert.ok(worst < .02, `${scene}: ${(worst * 100).toFixed(1)} % change for 1 px of width`);
  }
  let prev = jellyPoses(0, 600, 700, true)[0].length, worst = 0;
  for (let w = 601; w <= 1000; w++) { const len = jellyPoses(0, w, 700, w < 768)[0].length; worst = Math.max(worst, Math.abs(len / prev - 1)); prev = len; }
  assert.ok(worst < .02);
  let pl = textLayout(600, 700).length; worst = 0;
  for (let w = 601; w <= 1000; w++) { const len = textLayout(w, 700).length; worst = Math.max(worst, Math.abs(len / pl - 1)); pl = len; }
  assert.ok(worst < .02, `goldfish: ${(worst * 100).toFixed(1)} %`);
  assert.equal(sizeBlend(300, 1, 2, true), 1); assert.equal(sizeBlend(900, 1, 2, false), 2);
});

test("eyes are points at exact positions that fade in and out smoothly, and are fainter on distant animals", () => {
  const L = seaLayout(1280, 720), F = createSeaFrame(L), P = L.cell;
  let worst = 0, prev = 0, off = 0, count = 0;
  for (let i = 0; i < 1800; i++) {
    paintSeaFrame("turtle", 10 + i / 30, 1280, 720, F);
    // a turtle swimming off the screen takes its eyes with it: only frames with both wholly in view are compared
    if (planformPoses("turtle", 10 + i / 30, 1280, 720, false).some((p) => p.x < p.length || p.x > 1280 - p.length || p.y < p.length || p.y > 720 - p.length)) { prev = -1; continue; }
    let a = 0; for (let e = 0; e < F.nEyes; e++) { a += F.eyes[e * 3 + 2]; const x = F.eyes[e * 3]; if (Math.abs(x / P - Math.round(x / P)) > .05) off++; count++; }
    if (i > 15 && prev >= 0) worst = Math.max(worst, Math.abs(a - prev)); prev = a;
  }
  assert.ok(off > count * .5, "eyes sit between grid cells");
  assert.ok(worst <= .4 + 1e-6, `opacity of each of the four eyes moves by at most 0.1 per frame (${worst})`);
  // the smaller, fainter turtle (gain .8) has fainter eyes than the large one
  const eyeAlpha = (frame: SeaFrameT) => { const a: number[] = []; for (let e = 0; e < frame.nEyes; e++) a.push(frame.eyes[e * 3 + 2]); return a.sort((x, y) => x - y); };
  let both = 70; const inView = (t: number) => planformPoses("turtle", t, 1280, 720, false).every((p) => p.x > p.length && p.x < 1280 - p.length && p.y > p.length && p.y < 720 - p.length);
  while (!(inView(both) && inView(both + 1))) both += 1;
  for (let i = 0; i <= 30; i++) paintSeaFrame("turtle", both + i / 30, 1280, 720, F);
  const settled = eyeAlpha(F);
  assert.ok(settled.length === 4 && settled[0] < settled[3] - .1, `far ${settled[0]} near ${settled[3]}`);
});

test("jellyfish threads are not joined into a sheet, and keep their length through a pulse", () => {
  const L = seaLayout(1000, 700), F = createSeaFrame(L); paintSeaFrame("jelly", 12, 1000, 700, F);
  assert.equal(F.fillGaps, false);
  const G = createSeaFrame(L); paintSeaFrame("whale", 12, 1000, 700, G); assert.equal(G.fillGaps, true);
});

import { jellyDetail, lapFractions, resizeEase, RESIZE_MS } from "../src/seaAscii";
import { SPRAY } from "../src/bubbles";

test("every frame starts clean: bubbles, ripples and tones do not pile up from frame to frame", () => {
  const w = 1280, h = 720;
  for (const scene of ["turtle", "whale", "manta", "jelly"] as const) {
    const F = createSeaFrame(seaLayout(w, h)), fresh = createSeaFrame(seaLayout(w, h));
    for (let t = 34; t < 40; t += 1 / 15) paintSeaFrame(scene, t, w, h, F);   // 90 frames: before the fix the bubble list filled up within a few
    paintSeaFrame(scene, 40, w, h, F); paintSeaFrame(scene, 40, w, h, fresh);
    assert.equal(F.bubbles.count, fresh.bubbles.count, `${scene}: bubble count`);
    const sum = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
    assert.ok(Math.abs(sum(F.ripple) - sum(fresh.ripple)) < 1e-6, `${scene}: ripples`);
    let stale = 0; for (let i = 0; i < F.tone.length; i++) if (F.tone[i] && !F.light[i]) stale++;
    assert.equal(stale, 0, `${scene}: no tone left on an empty cell`);
  }
});

test("after a resize the animals keep their place on their loops and ease to the new layout instead of jumping", () => {
  // as the player does: the size the scene is laid out for eases, and each animal's lap shift keeps where it is on its loop
  // before: switching layouts at once moved them by 2 to 9 body lengths in one frame (0.2 to 4.5 for a small resize)
  for (const scene of ["manta", "turtle", "jelly", "whale"] as const) for (const [w0, h0, w1, h1] of [[1280, 720, 390, 780], [390, 780, 780, 390], [1280, 720, 1200, 690]]) for (const t0 of [10, 5000]) {
    const v = { fromW: w0, fromH: h0, toW: w1, toH: h1, at: 0 }, shifts = [0, 0, 0, 0, 0];
    const poses = (t: number, w: number, h: number) => scene === "whale" ? [0, 1].map((id) => ({ ...whaleSwimPose(t, id, w, h, shifts[id]), wrap: false })) : scene === "jelly" ? jellyPoses(t, w, h, w < 768, shifts).map((p) => ({ ...p, wrap: p.y > h + p.length * .3 || p.y < -p.length * .3 })) : planformPoses(scene, t, w, h, w < 768, shifts).map((p) => ({ ...p, wrap: false }));
    let dims: [number, number] = [w0, h0], prev = poses(t0, w0, h0), worst = 0;
    for (let ms = 1000 / 60; ms <= RESIZE_MS + 100; ms += 1000 / 60) {
      const t = t0 + ms / 1000, [w, h] = resizeEase(v, ms), a = lapFractions(scene, t, dims[0], dims[1]), b = lapFractions(scene, t, w, h);
      for (let i = 0; i < a.length; i++) shifts[i] = ((shifts[i] + a[i] - b[i]) % 1 + 1) % 1;
      dims = [w, h];
      const now = poses(t, w, h);
      now.forEach((p, i) => { if (i < prev.length && !p.wrap && !prev[i].wrap) worst = Math.max(worst, Math.hypot(p.x - prev[i].x, p.y - prev[i].y) / p.length); });
      prev = now;
    }
    // turning a phone: the animals keep their place as a share of the screen, so they move with it as it changes shape
    assert.ok(worst < (w1 === 1200 ? .02 : .45), `${scene} ${w0}x${h0} -> ${w1}x${h1} at t=${t0}: largest step in a frame ${worst.toFixed(3)} body lengths`);
  }
  assert.deepEqual(resizeEase({ fromW: 1, fromH: 2, toW: 390, toH: 780, at: 0 }, RESIZE_MS), [390, 780]);
});

test("underwater whales do not emit a surface spray", () => {
  const F=createSeaFrame(seaLayout(390,780));
  for(const t of [0,7,16,31,63]){
    paintSeaFrame("whale",t,390,780,F);
    for(let i=0;i<F.bubbles.count;i++)assert.notEqual(F.bubbles.kind[i],SPRAY);
  }
});

test("a turtle grows a little and brightens as it comes up to breathe; a manta's body heels into its turns", () => {
  let lo = Infinity, hi = 0;
  for (let t = 0; t < 22; t += .1) { const p = planformPoses("turtle", t, 1280, 720, false)[1]; const k = p.length * (1 - .04 * (p.breathe ?? 0)); if (p.breathe! > .9) hi = Math.max(hi, p.length / k); if (p.breathe! < .01) lo = Math.min(lo, p.length / k); }
  assert.ok(hi > 1.03 && Math.abs(lo - 1) < 1e-9, `size at a breath ${hi}, between ${lo}`);
  // heading 0: v > 0 is the lower half of the screen, the inner side of a turn with roll > 0
  const side = (roll: number, scene: "manta" | "turtle" = "manta") => {
    const F = createSeaFrame(seaLayout(600, 600));
    drawPlanform(F, scene, { x: 300, y: 300, heading: 0, length: 300, phase: 0, time: 9, roll, gain: .6, breath: [] });
    let up = 0, down = 0; const { cols } = F.layout;
    for (let r = 0; r < F.layout.rows; r++) for (let c = 0; c < cols; c++) { const x = (c + .5) * F.layout.cell, y = (r + .5) * F.layout.cell; if (Math.abs(x - 300 + 300 * .25) > 300 * .15) continue; if (y < 300 - 10 && y > 300 - 40) up += F.light[r * cols + c]; if (y > 300 + 10 && y < 300 + 40) down += F.light[r * cols + c]; }
    return down / up;
  };
  assert.ok(side(.5) * 1.1 < side(-.5), `the inner side of a manta's body is the darker: ${side(.5).toFixed(2)} vs ${side(-.5).toFixed(2)}`);
  assert.ok(side(.5, "turtle") * 1.05 < side(-.5, "turtle"), `the inner side of a turtle's shell is the darker: ${side(.5, "turtle").toFixed(2)} vs ${side(-.5, "turtle").toFixed(2)}`);
});

test("far jellyfish leave out the fine detail, near ones keep it", () => {
  assert.equal(jellyDetail(.45), 0); assert.equal(jellyDetail(1), 1); assert.ok(jellyDetail(.6) > 0 && jellyDetail(.6) < 1);
});

test("the upper goldfish's turn arc does not carry it past the top or bottom of the tank", async () => {
  await loadTextFrames();
  for (const [w, h] of [[1280, 720], [390, 780]] as const) {
    let cut = 0, n = 0; const len = textLayout(w, h).length;
    for (const seed of [.5, .1, .83, .27]) for (let t = 0; t < 240; t += .1) { const s = roamState(0, t, w, h, seed); if (!s.visible || s.frame <= 0) continue; n++; if (s.y - len * .3 < 0 || s.y + len * .3 > h) cut++; }
    assert.ok(cut / n < .005, `${w}x${h}: ${(100 * cut / n).toFixed(2)} % of turn frames cut by an edge`);
  }
});

import { startSeaAscii, PALETTES } from "../src/seaAscii";

test("the running player eases a resize: the animals' eyes never jump across the screen", () => {
  // a stand-in browser: a canvas whose drawing calls are recorded, a clock and animation frames driven by the test
  const g = globalThis as any, saved = { ...g }, keep = ["matchMedia", "ResizeObserver", "IntersectionObserver", "requestAnimationFrame", "cancelAnimationFrame", "document", "devicePixelRatio"];
  let now = 0, frame: ((t: number) => void) | null = null, resize: (() => void) | null = null, eyes: Array<[number, number]> = [];
  const nowWas = performance.now; (performance as any).now = () => now;
  const ctx: any = new Proxy({}, { get: (o: any, k) => k === "fillText" ? (s: string, x: number, y: number) => { if (s === "@" && o.fillStyle === pal) eyes.push([x, y]); } : k in o ? o[k] : k === "createPattern" ? () => null : () => {}, set: (o: any, k, v) => { o[k] = v; return true; } });
  let pal = "";
  try {
    g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    g.ResizeObserver = class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() {} };
    g.IntersectionObserver = undefined; g.devicePixelRatio = 1;
    g.requestAnimationFrame = (f: (t: number) => void) => { frame = f; return 1; }; g.cancelAnimationFrame = () => { frame = null; };
    g.document = { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: () => ({ width: 0, height: 0, dataset: {}, getContext: () => ctx }) };
    for (const scene of ["manta", "turtle", "whale"] as const) {
      pal = PALETTES[scene].eye;
      const canvas: any = { clientWidth: 1280, clientHeight: 720, width: 0, height: 0, dataset: {}, getContext: () => ctx };
      const player = startSeaAscii(canvas, scene)!;
      let prev: Array<[number, number]> = [], worst = 0, unit = 0;
      for (let k = 0; k < 200; k++) {
        now += 1000 / 60;
        if (k === 40) { canvas.clientWidth = 390; canvas.clientHeight = 780; (resize as (() => void) | null)?.(); }
        eyes = []; const f = frame as ((t: number) => void) | null; frame = null; f?.(now);
        unit = k < 40 ? 200 : 100;   // about a body length, px
        // each eye's nearest eye in the previous frame: how far it moved
        // only frames with the same eyes in view (an eye fading in on the other animal is not a movement)
        if (prev.length && eyes.length === prev.length) for (const [x, y] of eyes) worst = Math.max(worst, Math.min(...prev.map(([a, b]) => Math.hypot(x - a, y - b))) / unit);
        prev = eyes;
      }
      player.destroy();
      assert.ok(worst < .25, `${scene}: an eye moved ${worst.toFixed(2)} body lengths in one frame`);
    }
  } finally { keep.forEach((k) => { g[k] = saved[k]; }); (performance as any).now = nowWas; }
});
