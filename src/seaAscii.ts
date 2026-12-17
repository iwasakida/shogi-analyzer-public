import {paintManta} from './mantaBody';
import {asciiCell} from './asciiCell';
import {swimClock} from '../lib/swim-cycle.mjs';
/**
 * 夜の海とクジラ / 夜の池と亀 / 夜の浅瀬とマンタ: the animals of the light home designs, drawn as text on black.
 *
 * How it is built (the method of ascii-magic.com's pieces and of its image-to-ASCII editor, and of the approved
 * 「夜の水槽と金魚」 design in this app):
 *   1. a pure function of time renders the animal into a fine raster (several samples per character cell);
 *   2. each character cell gets a brightness 0..15 from the coverage and shade of its samples, so silhouettes are
 *      anti-aliased (thin edges become light glyphs such as ' ` : instead of jagged outlines);
 *   3. the cells are drawn exactly like the goldfish design: a glyph whose ink follows the brightness
 *      (' ` : ; ! t o S X % 8 # @) on a small rounded block, in one theme colour per design.
 *
 * The whale and manta use connected 3D surfaces; turtles use the pond planform and jellyfish a translucent bell
 * with separately delayed oral arms and filaments. Their palettes retain each theme's blue, green, gold or teal.
 *
 * Motion rules (emilkowalski/skills): slow ease-in-out curves, no looping cuts, nothing runs while hidden or off screen,
 * and reduced motion shows one still frame, as the other home designs do.
 */
import { frameStep } from './frameStep';
import { companions, type Anchor, type Sprite } from './seaCompanions';
import { addBubble, burstLook, createBubbles, drawBubbles, type BubbleList } from './bubbles';
import { createWhaleModel } from '../lib/whale-model.mjs';
import { makeWhaleRaster, rasterWhale, whaleSwimPose } from '../lib/whale-scene.mjs';
import { turtlePart, turtleSeam } from '../lib/vendor/ascii-sharks/turtle';
import { jellyContraction, jellyRim, jellyStrand, jellyStrandWidth, jellyThrust } from '../lib/vendor/ascii-sharks/jellyfish';

export type SeaScene = 'whale' | 'turtle' | 'manta' | 'jelly';

const TAU = Math.PI * 2;
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smoothstep = (a: number, b: number, v: number) => { const x = clamp((v - a) / (b - a)); return x * x * (3 - 2 * x); };
function hash(a: number, b: number) { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); }

/* ---------- layout (same cell sizes as the goldfish design) ---------- */
export interface SeaLayout { cell: number; cols: number; rows: number; mobile: boolean }
export function seaLayout(w: number, h: number): SeaLayout {
  const mobile = w < 768;
  // fine cells, as in the goldfish design since 2026-11-12: more glyphs per animal, so outlines are smoother and details show
  const cell = mobile ? Math.max(4, Math.min(5, Math.round(w / 98))) : Math.max(5, Math.min(7, Math.round(w / 256)));
  return { cell, cols: Math.ceil(w / cell) + 1, rows: Math.ceil(h / cell) + 1, mobile };
}

/* ---------- colours ---------- */
type Ramp6 = [number, number, number, number, number, number];
/** `alt`: a second colour for cells marked with tone 1 (the whale's pale belly and flippers, the lavender jellyfish). */
interface Palette { sheet: string; dot: string; block: Ramp6; glyph: Ramp6; edge: string; accents: [string, string]; eye: string; mote: string; alt?: { block: Ramp6; glyph: Ramp6; edge: string } }
export const PALETTES: Record<SeaScene, Palette> = {
  // block rgb dark→light, glyph rgb dark→light
  whale: { sheet: '#03070c', dot: 'rgba(110,160,210,.05)', block: [10, 28, 52, 40, 86, 140], glyph: [52, 96, 156, 196, 228, 252], edge: '120,176,226', accents: ['#9fd8ff', '#5fb2f0'], eye: '#e9f8ff', mote: '150,200,236',
    alt: { block: [40, 60, 78, 128, 150, 166], glyph: [120, 146, 170, 250, 252, 248], edge: '214,230,240' } },
  turtle: { sheet: '#040805', dot: 'rgba(130,200,150,.05)', block: [14, 36, 22, 54, 112, 72], glyph: [44, 92, 58, 196, 240, 178], edge: '150,214,166', accents: ['#d9ffa0', '#8fe0a6'], eye: '#f2ffe8', mote: '150,214,170',
    alt: { block: [40, 52, 24, 150, 160, 90], glyph: [92, 104, 44, 244, 240, 170], edge: '214,220,150' } },
  manta: { sheet: '#070604', dot: 'rgba(226,200,130,.05)', block: [48, 38, 14, 146, 118, 48], glyph: [132, 100, 40, 255, 236, 168], edge: '236,212,140', accents: ['#fff1a8', '#ffd36a'], eye: '#fff1c8', mote: '236,214,150',
    alt: { block: [90, 86, 76, 214, 208, 190], glyph: [150, 138, 104, 255, 252, 238], edge: '244,240,224' } },
  jelly: { sheet: '#0a0d15', dot: 'rgba(150,170,210,.05)', block: [16, 32, 44, 46, 92, 104], glyph: [70, 140, 152, 218, 250, 246], edge: '130,200,206', accents: ['#d7e4e8', '#b9ddd8'], eye: '#e8fbff', mote: '160,200,220',
    alt: { block: [30, 26, 56, 84, 72, 140], glyph: [92, 78, 150, 232, 220, 255], edge: '176,160,236' } },
};

/* ---------- fine raster shared by the planform animals ---------- */
/** Brightness 0..15 per character cell, plus an "eye" mark. */
export interface SeaFrame { light: Float32Array; eye: Uint8Array; bubbles: BubbleList; ripple: Float32Array; tone: Uint8Array; held: Float32Array; pat: Float32Array; toneHeld: Uint8Array; eyes: Float32Array; nEyes: number; eyeAlpha: Float32Array; eyeSeen: Uint8Array; eyeCall: number; fillGaps: boolean; layout: SeaLayout; sprites: Sprite[] }
/** Eyes are points at exact positions with their own opacity (not marks in the glyph grid), so a small eye keeps its place and fades with the animal's distance. */
function addEye(F: SeaFrame, key: number, x: number, y: number, target: number) {
  // each eye keeps its own opacity from frame to frame and moves it by at most a tenth per frame: a few samples more or
  // less (the animal moving by a fraction of a cell) never makes it blink
  const k = key & 255, prev = F.eyeAlpha[k], alpha = prev + Math.max(-.1, Math.min(.1, target - prev));
  F.eyeAlpha[k] = alpha; F.eyeSeen[k] = 1;
  if (alpha <= .02 || F.nEyes >= 32) return;
  const o = F.nEyes * 3; F.eyes[o] = x; F.eyes[o + 1] = y; F.eyes[o + 2] = alpha; F.nEyes++;
}
const smoothEye = (n: number) => smoothstep(1, 5, n);   // a few samples fade the eye in; it does not blink on and off as a sample drops out
export function createSeaFrame(L: SeaLayout): SeaFrame { const n = L.cols * L.rows; return { light: new Float32Array(n), eye: new Uint8Array(n), bubbles: createBubbles(), ripple: new Float32Array(n), tone: new Uint8Array(n), held: new Float32Array(n), pat: new Float32Array(n).fill(-1), toneHeld: new Uint8Array(n), eyes: new Float32Array(3 * 32), nEyes: 0, eyeAlpha: new Float32Array(256), eyeSeen: new Uint8Array(256), eyeCall: 0, fillGaps: true, layout: L, sprites: [] }; }

/** Sample a planform animal (local coords s 0 head → 1 tail, v across, both in body lengths) into the cells it covers. */
type Material = (s: number, v: number) => number;   // 0 = empty, otherwise brightness 0..1 (≥ 2: eye)
/** A material may mark the sample it just returned as the animal's second colour (a turtle's skin beside its shell). */
let sampleTone = 0;
function stampPlanform(F: SeaFrame, x: number, y: number, heading: number, length: number, centre: number, reach: number, material: Material, gain = 1, tone = 0, extent?: { s0: number; s1: number; v: number }, screen = false, over = false) {
  const { cell: P, cols, rows } = F.layout, c = Math.cos(heading), s0 = Math.sin(heading), R = length * reach;
  const c0 = Math.max(0, Math.floor((x - R) / P)), c1 = Math.min(cols - 1, Math.ceil((x + R) / P));
  const r0 = Math.max(0, Math.floor((y - R) / P)), r1 = Math.min(rows - 1, Math.ceil((y + R) / P));
  const N = 3, inv = 1 / (N * N), ex = [0, 0], ey = [0, 0], en = [0, 0];
  for (let r = r0; r <= r1; r++) for (let q = c0; q <= c1; q++) {
    let sum = 0, eye = 0, second = 0, hits = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const px = (q + (i + .5) / N) * P - x, py = (r + (j + .5) / N) * P - y;
      const along = (px * c + py * s0) / length, across = (-px * s0 + py * c) / length;
      const sLocal = centre - along;
      if (extent && (sLocal < extent.s0 || sLocal > extent.s1 || across > extent.v || across < -extent.v)) continue;   // outside the animal's box: nothing to sample
      sampleTone = 0;
      const m = material(sLocal, across);
      if (m > 0) { hits++; second += sampleTone; }
      if (m >= 2) { eye++; sum += 1; const side = across < 0 ? 0 : 1; ex[side] += px + x; ey[side] += py + y; en[side]++; } else sum += m;
    }
    if (sum <= 0) continue;
    const k = r * cols + q, v = (sum * inv) ** .85 * 15 * gain;      // a slight lift keeps thin fins and threads from dropping out of a cell
    if (over) {
      // a solid animal painted after the ones behind it: it hides them, and its outline blends by how much of the cell it covers
      const share = hits * inv, keep = (1 - share) ** 2;
      F.light[k] = Math.min(15, v + F.light[k] * keep);
      if (share >= .5) { F.tone[k] = tone || (second * 2 > hits ? 1 : 0); const cx = (q + .5) * P - x, cy = (r + .5) * P - y; F.pat[k] = hash(Math.floor((centre - (cx * c + cy * s0) / length) * length / P) + length * .013, Math.floor((-cx * s0 + cy * c) / length * length / P)); }
      if (eye >= 2) F.eye[k] = 1;
      continue;
    }
    const old = F.light[k], merged = screen && old > 0 ? 15 - (15 - v) * (15 - old) / 15 : v;      // translucent animals: overlapping light adds up (screen blend) instead of one hiding the other
    if (v > old || merged > old) {
      F.light[k] = Math.min(15, merged);
      if (v > old) {
        F.tone[k] = tone || (second * 2 > hits ? 1 : 0);
        // the glyph pattern is fixed to the body: it is picked from where the cell lies on the animal, so it travels with it
        const cx = (q + .5) * P - x, cy = (r + .5) * P - y;
        F.pat[k] = hash(Math.floor((centre - (cx * c + cy * s0) / length) * length / P) + length * .013, Math.floor((-cx * s0 + cy * c) / length * length / P));
      }
    }
    if (eye >= 2) F.eye[k] = 1;
  }
  const call = F.eyeCall++;
  for (let side = 0; side < 2; side++) if (en[side]) addEye(F, call * 2 + side, ex[side] / en[side], ey[side] / en[side], smoothEye(en[side]) * Math.min(1, gain));   // fainter with the animal, as a far animal's body is
}

/**
 * Size of an animal between the phone and the desktop layout. The layouts change at 768 px; so that the animals do not
 * jump in size when a window is resized or a tablet turned across that width, the size moves between the two over 704..832 px.
 */
export function sizeBlend(w: number, phone: number, desktop: number, mobile: boolean) {
  const q = smoothstep(704, 832, w);
  return mobile && w >= 768 ? phone : phone + (desktop - phone) * q;
}

/* ---------- routes: each animal has its own smooth closed course, travelled by arc length ---------- */
interface Route { key: string; arc: Float64Array; total: number; at: (a: number) => [number, number, number, number] }
const routes = new Map<string, Route>();
/**
 * A course of its own for every animal, so they do not circle one track like a carousel. Each sweeps the long side of the
 * screen once out and once back per lap while weaving across the short side (two and three waves per lap, mixed
 * differently for each animal), which gives long glides, S-bends and crossings at different heights; some go clockwise,
 * some the other way. `out` courses leave the screen at their far ends and turn round out of sight, so the animal swims
 * away and comes back from another height; the others stay wholly in view and bank through their turns.
 */
export interface Course { dir: 1 | -1; b1?: number; b2: number; p2: number; b3: number; p3: number; out: number; minor: number; cx: number; cy: number; start: number }
export function swimRoute(w: number, h: number, length: number, margin: number, c: Course): Route {
  const b1 = c.b1 ?? 0, key = [w, h, length, margin, c.dir, b1, c.b2, c.p2, c.b3, c.p3, c.out, c.minor, c.cx, c.cy].map((n) => n.toFixed(2)).join('|');
  const hit = routes.get(key); if (hit) return hit;
  const weave = (a: number) => b1 * Math.cos(a) + c.b2 * Math.sin(2 * a + c.p2) + c.b3 * Math.sin(3 * a + c.p3), dWeave = (a: number) => -b1 * Math.sin(a) + 2 * c.b2 * Math.cos(2 * a + c.p2) + 3 * c.b3 * Math.cos(3 * a + c.p3);
  // the slowest crossing speed at the two far ends sets how tight the turn there is
  const endSpeed = Math.min(Math.abs(dWeave(Math.PI / 2)), Math.abs(dWeave(-Math.PI / 2)));
  const size = (long: number, short: number) => {
    // a course in view leaves room for the body's reach and for the slow drift added to it
    const minor = Math.max(length * .32, short * (c.out > 0 ? .5 : .47) - length * (margin - (c.out > 0 ? 0 : .1))) * c.minor;
    let major = c.out > 0 ? long * .5 + length * c.out : Math.max(length * .45, long * .455 - length * margin);
    if (c.out <= 0) major = Math.max(length * .45, Math.min(major, (endSpeed * minor) ** 2 / (length * .6)));   // a turn in view is at least four tenths of a body wide
    return [major, minor];
  };
  const [ax, ay] = size(w, h), [by, bx] = size(h, w), q = smoothstep(.5, 2.1, h / w);   // wide screens: the long side is x; tall ones: y (the same figure turned a quarter)
  const x0 = w * (.5 + c.cx * (1 - q)), y0 = h * (.5 + c.cy * (1 - q) + c.cx * q);
  const at = (a0: number): [number, number, number, number] => {
    const a = a0 * c.dir, s = Math.sin(a), co = Math.cos(a), wv = weave(a), dw = dWeave(a);
    return [x0 + (1 - q) * ax * s - q * bx * wv, y0 + (1 - q) * ay * wv + q * by * s, c.dir * ((1 - q) * ax * co - q * bx * dw), c.dir * ((1 - q) * ay * dw + q * by * co)];
  };
  const steps = 2048, arc = new Float64Array(steps + 1); let [px, py] = at(0);
  for (let i = 1; i <= steps; i++) { const [nx, ny] = at(i * TAU / steps); arc[i] = arc[i - 1] + Math.hypot(nx - px, ny - py); px = nx; py = ny; }
  const route = { key, arc, total: arc[steps], at };
  if (routes.size > 48) routes.clear();
  routes.set(key, route); return route;
}
export const COURSES: Record<'turtle' | 'manta', Course[]> = {
  // index 1 is the large animal in front: it stays in view, on a plain oval (the only figure whose turns stay wide on a
  // screen not much taller than the animal); its oval slowly shrinks and widens, and the others weave round it
  // the weave is phased so that every course crosses its far ends briskly: a wide turn there, never a pivot
  manta: [
    { dir: -1, b2: .7, p2: .35, b3: .3, p3: 0, out: .75, minor: 1.05, cx: 0, cy: -.04, start: .62 },
    { dir: 1, b1: 1, b2: 0, p2: 0, b3: 0, p3: 0, out: 0, minor: 1, cx: 0, cy: .02, start: .08 },
    { dir: 1, b2: .25, p2: Math.PI / 2, b3: .7, p3: Math.PI / 2, out: .8, minor: 1.2, cx: 0, cy: .05, start: .33 },
    { dir: -1, b2: .8, p2: 3.3, b3: .3, p3: Math.PI, out: .78, minor: 1.25, cx: 0, cy: -.02, start: .87 },
  ],
  turtle: [
    { dir: -1, b2: .75, p2: 2.9, b3: .25, p3: 0, out: .7, minor: 1.1, cx: 0, cy: -.03, start: .55 },
    { dir: 1, b1: 1, b2: 0, p2: 0, b3: 0, p3: 0, out: 0, minor: 1, cx: 0, cy: .02, start: .05 },
  ],
};
function along(route: Route, distance: number) {
  const d = ((distance % route.total) + route.total) % route.total, a = route.arc;
  let lo = 0, hi = a.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid] > d) hi = mid; else lo = mid; }
  const u = (d - a[lo]) / (a[hi] - a[lo] || 1), angle = (lo + u) * TAU / (a.length - 1);
  const [x, y, dx, dy] = route.at(angle);
  return { x, y, heading: Math.atan2(dy, dx) };
}

/* ---------- turtle (「静かな池と亀」 planform) ---------- */
/**
 * Flippers, drawn as paddles and not as sticks with a ball on the end: the two front ones are long, tapered blades that
 * beat together (a sea turtle's "flight"): they swing forward on the recovery, folded and foreshortened, and sweep back
 * with the power stroke, the tip lagging the root so the blade bends. The hind ones are short rounded paddles that trim
 * gently, one after the other. Each is a centre line of segments with a width at every point.
 */
const N_FRONT = 12, N_HIND = 6;
interface Flipper { x: Float32Array; y: Float32Array; w: Float32Array; hind: boolean; sign: number }
function turtleFlippers(phase: number, turn: number): Flipper[] {
  const out: Flipper[] = [];
  for (const sign of [-1, 1]) {
    const effort = 1 + clamp(turn, -.6, .6) * (sign < 0 ? 1 : -1) * .8;
    {
      const n = N_FRONT, x = new Float32Array(n + 1), y = new Float32Array(n + 1), w = new Float32Array(n + 1);
      const lift = Math.max(0, -Math.sin(phase - .5)) ** 1.2, L = .33 * (1 - .26 * lift), A = .72 * effort;
      let px = .4, py = sign * .17; x[0] = px; y[0] = py; w[0] = .03;
      for (let i = 1; i <= n; i++) {
        const u = i / n, th = .55 + .45 * u - A * Math.cos(phase - 1.15 * u);   // 0 = straight out sideways, larger = swept back
        px += Math.sin(th) * L / n; py += sign * Math.cos(th) * L / n; x[i] = px; y[i] = py;
        w[i] = .078 * (1 - u) ** .6 * (.45 + .55 * smoothstep(0, .28, u)) * (1 - .25 * lift);
      }
      out.push({ x, y, w, hind: false, sign });
    }
    {
      const n = N_HIND, x = new Float32Array(n + 1), y = new Float32Array(n + 1), w = new Float32Array(n + 1);
      const ph = phase + (sign > 0 ? 0 : Math.PI) * .6 + 1.2, L = .17;
      let px = .78, py = sign * .13; x[0] = px; y[0] = py; w[0] = .035;
      for (let i = 1; i <= n; i++) {
        const u = i / n, th = 1.05 + .3 * Math.sin(ph - .8 * u) + .15 * u;
        px += Math.sin(th) * L / n; py += sign * Math.cos(th) * L / n; x[i] = px; y[i] = py;
        w[i] = .056 * (1 - u ** 2.4) ** .7 * (.5 + .5 * smoothstep(0, .3, u));
      }
      out.push({ x, y, w, hind: true, sign });
    }
  }
  return out;
}
/** Brightness of the flipper under (s, v), or 0 outside every flipper. */
function flipperAt(F: Flipper[], s: number, v: number) {
  let best = 0;
  for (const f of F) {
    if (f.sign * v < -.02) continue;
    const n = f.x.length - 1;
    for (let i = 0; i < n; i++) {
      const ax = f.x[i], ay = f.y[i], dx = f.x[i + 1] - ax, dy = f.y[i + 1] - ay, l2 = dx * dx + dy * dy || 1e-9;
      const t = clamp(((s - ax) * dx + (v - ay) * dy) / l2), d = Math.hypot(s - ax - dx * t, v - ay - dy * t), w = f.w[i] + (f.w[i + 1] - f.w[i]) * t;
      if (d >= w) continue;
      const u = (i + t) / n, rim = d / w;
      // a blade: a bright leading edge, a dark rim, ribs running along its length
      const b = (f.hind ? .4 : .46) + .26 * (1 - rim * rim) * (1 - .35 * u) + (rim > .7 ? -.12 : 0) + .07 * Math.sin(u * 30 + (v - f.y[i]) * 60);
      if (b > best) best = b;
    }
  }
  return best;
}
const SCUTE = [[.36, 0], [.55, 0], [.74, 0], [.45, .14], [.65, .14], [.45, -.14], [.65, -.14]];
function turtleMaterial(phase: number, seam: number, turn = 0, breathe = 0, heading = 0): Material {
  const flippers = turtleFlippers(phase, turn);
  // one light for the pond, from the upper left of the screen, turned into the turtle's own frame: the dome of the shell
  // is bright on the side that faces it and shaded on the other, whichever way the turtle swims
  const ls = .6 * Math.cos(heading) + .8 * Math.sin(heading), lv = .6 * Math.sin(heading) - .8 * Math.cos(heading);
  return (s, v) => {
    const part = turtlePart(s, v, phase, turn, breathe, 1, true);
    if (part !== 'shell') sampleTone = 1;   // skin: head, neck, flippers and tail are paler and yellower than the shell
    if (!part) return flipperAt(flippers, s, v);
    if (part === 'head') {
      const reach = .035 * breathe, look = .014 * Math.sin(phase - .6) + clamp(turn, -.6, .6) * .045;
      if (Math.hypot(s + reach - .062, Math.abs(v - look) - .046) < .015) return 2;
      if (s + reach < .035 && Math.abs(v - look) < .035) return .38; // beak
      return .62 + .18 * Math.cos((v - look) * 25) + .12 * Math.cos((s + reach) * 32);
    }
    if (part === 'shell') {
      const e = ((s - .55) / .32) ** 2 + (v / .255) ** 2;
      // the rim: a ring of small marginal plates, dark notches between them
      if (e > .8) return (.3 + .2 * (1 - e) / .2) * (.72 + .28 * Math.cos(Math.atan2(v / .255, (s - .55) / .32) * 11) ** 2) * (1 + .5 * (ls * (s - .55) / .32 + lv * v / .255));
      if (turtleSeam(s, v, seam * .55)) return .23; // the seams between the plates, dark enough to read as lines
      let near = 9; for (const [x, y] of SCUTE) near = Math.min(near, Math.hypot(s - x, (v - y) * 1.08));
      // each plate is a low dome: brightest at its centre, falling off to the seam
      const growth = .035 * Math.cos(near * 185) * smoothstep(.015, .06, near);
      const lit = 1 + .42 * (ls * (s - .55) / .32 + lv * v / .255);
      return (.3 + growth + .26 * Math.sqrt(Math.max(0, 1 - e)) + .42 * (1 - clamp(near / .11)) ** 1.2) * lit * (1 - .22 * turn * clamp(v / .255, -1, 1));
    }
    if (part === 'neck') return .5;
    if (part === 'limb') return .5 + .14 * Math.cos(s * 90) * Math.cos(v * 90);   // scaly legs, a little brighter than the shell's rim
    return .34;                                                                     // tail
  };
}

/* ---------- manta (「陽だまりの浅瀬」 planform, with a slower, fuller wing stroke) ---------- */
/**
 * Mantas fly rather than paddle: two or three slow, deep wing beats, then a long glide with the wings held a little
 * raised. Each beat is a wave that starts at the shoulder and runs out to the tip, so the tip lags and curls. Seen from
 * above, a wing that is raised or lowered looks narrower (its span is foreshortened) and darker; a level wing is widest
 * and brightest. `mantaWing` gives the wing angle along the span at time t.
 */
const MANTA_BEAT = 3.1;            // nominal stroke length; the activity envelope controls bouts
const WING_SAMPLES = 24;
export interface MantaWing { reach: Float32Array; tilt: Float32Array; height: Float32Array; trail: Float32Array; span: number }
/**
 * `trail` is the height of the trailing edge: the stroke reaches it a little after the leading edge and swings it further,
 * so the membrane ripples from front to back as well as from shoulder to tip. The down stroke is quicker than the lift
 * (the phase is warped), and no two beats are quite alike: depth and tip lag drift slowly.
 */
export function mantaWing(t: number, roll = 0, side = 0): MantaWing {
  const own = swimClock(t, .9).time, env = mantaActivity(own);   // beats fade in and out, never a jolt
  const phase = TAU * own / MANTA_BEAT - side * roll * .5 + side * .075 * Math.sin(t * .19), glide = .16 * (1 - env);                    // glide: wings held slightly raised
  const reach = new Float32Array(WING_SAMPLES + 1), tilt = new Float32Array(WING_SAMPLES + 1), height = new Float32Array(WING_SAMPLES + 1), trail = new Float32Array(WING_SAMPLES + 1);
  const depth = env * (.8 + .09 * Math.sin(t * .083) + .06 * Math.sin(t * .31 + 1.7)) * (1 - side * roll * .22), lagAlong = 1.85 + .3 * Math.sin(t * .057 + .6);
  const stroke = (w: number) => Math.sin(w - .34 * Math.sin(w));           // falls faster than it rises
  let x = 0, z = 0, zt = 0;
  for (let i = 0; i <= WING_SAMPLES; i++) {
    const r = i / WING_SAMPLES, wave = phase - lagAlong * r;
    const feather = .13 * r ** 3 * Math.sin(phase - 2.4 * r);
    const shape = .06 + .94 * r ** 1.25;
    const rawAngle = depth * shape * stroke(wave) + feather * env + glide * r + roll * .3;
    const angle = 1 * Math.tanh(rawAngle / 1);
    const rawTrail = depth * shape * (1 + .12 * r) * stroke(wave - .38) + feather * env + glide * r + roll * .3;
    tilt[i] = angle;
    if (i) { x += Math.cos(angle) / WING_SAMPLES; z += Math.sin(angle) / WING_SAMPLES; zt += Math.sin(.98 * Math.tanh(rawTrail / .98)) / WING_SAMPLES; }
    reach[i] = x; height[i] = z; trail[i] = zt;
  }
  return { reach, tilt, height, trail, span: .55 };
}
/** Long, overlapping activity changes create bouts and glides without a repeating two-stroke program. */
const MANTA_ACTIVITY = [[.3, .17, .9], [.16, .071, -1.3]];
const mantaDrive = (t: number) => .54 + MANTA_ACTIVITY.reduce((v, [a, w, p]) => v + a * Math.cos(w * t + p), 0);
// a cruising manta never stops beating: between bouts the stroke only grows shallow
const mantaActivity = (t: number) => .45 + .55 * smoothstep(.12, .82, mantaDrive(t));
export function mantaSpeed(t: number) {
  const clock = swimClock(t, .9), u = clock.time, g = mantaDrive(u);
  return (.66 + .46 * g + .22 * g * Math.sin(TAU * u / MANTA_BEAT - 2.4)) * clock.rate;   // speed follows the effort: shallow strokes carry it slowly, each deep down stroke surges it forward
}
/** Mean of mantaSpeed over a long time: the steady part of the stroke drive. */
const MANTA_MEAN = .66 + .46 * .54;
/** Exact integral of the activity and stroke products; no numerical table seams or growing cache. */
export function mantaTravel(t: number, base: number) {
  const omega = TAU / MANTA_BEAT, phase = -2.4;
  const sinIntegral = (u: number, w: number, p: number) => (Math.cos(p) - Math.cos(w * u + p)) / w;
  const integral = (u: number) => {
    let drive = .54 * u, pulse = .54 * sinIntegral(u, omega, phase);
    for (const [a, w, p] of MANTA_ACTIVITY) {
      drive += a * (Math.sin(w * u + p) - Math.sin(p)) / w;
      pulse += a * .5 * (sinIntegral(u, omega + w, phase + p) + sinIntegral(u, omega - w, phase - p));
    }
    return .66 * u + .46 * drive + .22 * pulse;
  };
  return base * integral(swimClock(t, .9).time);
}
/* ---------- pond ripples (the fading rings of 「静かな池と亀」) ---------- */
/** Rings spreading on the surface: now and then somewhere on the pond, and where a turtle comes up to breathe. */
export function paintRipples(F: SeaFrame, t: number, w: number, h: number, breath: Array<[number, number, number]>) {
  const { cell: P, cols, rows, mobile } = F.layout, LIFE = 5.2, maxR = mobile ? 70 : 120;
  const rings: Array<[number, number, number, number]> = [];
  const GAP = 3.1;
  // the rings of the turtles' own breathing are stronger than the ones that drop on the pond now and then
  for (let k = Math.floor(t / GAP) - 2; k <= Math.floor(t / GAP); k++) rings.push([w * (.06 + .88 * hash(k, 3.3)), h * (.08 + .84 * hash(k, 7.7)), k * GAP + hash(k, 1.1) * 1.4, .55]);
  for (const r of breath) rings.push([r[0], r[1], r[2], 1]);
  for (const [x, y, born, strength] of rings) {
    const age = t - born; if (age < 0 || age > LIFE) continue;
    const grow = 1 - (1 - age / LIFE) ** 3, fade = (1 - age / LIFE) ** 1.4;
    for (let n = 0; n < 3; n++) {
      const rad = maxR * grow - n * P * 2.2; if (rad < P) continue;
      const amp = strength * fade * smoothstep(6, 18, rad) * (n ? .72 - .2 * n : 1), c0 = Math.max(0, Math.floor((x - rad - P) / P)), c1 = Math.min(cols - 1, Math.ceil((x + rad + P) / P));
      const r0 = Math.max(0, Math.floor((y - rad - P) / P)), r1 = Math.min(rows - 1, Math.ceil((y + rad + P) / P));
      for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) {
        const d = Math.abs(Math.hypot((cc + .5) * P - x, (rr + .5) * P - y) - rad); if (d > P * .9) continue;
        const k = rr * cols + cc, v = amp * (1 - d / (P * .9));
        if (v > F.ripple[k]) F.ripple[k] = v;
      }
    }
  }
}

/* ---------- whale (the 3D humpback of 「淡い海とクジラ」) ---------- */
let whaleModels: Float32Array[] | null = null;
type WhaleRaster = ReturnType<typeof makeWhaleRaster>;
let whaleRaster: WhaleRaster | null = null;
/**
 * Colour tone of a whale cell from the share of pale samples in it: 0 the dark back, 1 the pale belly or flipper and 2 a
 * blend between them, so the belly's edge is a gradient and not a hard line. The cell keeps its previous tone until the
 * share has moved well past the limit, so it does not flicker between tones as the whale rolls.
 */
export function paleLevel(share: number, prev: number) {
  const lo = .25, hi = .65, d = .1;
  if (prev === 0 && share < lo + d) return 0;
  if (prev === 1 && share > hi - d) return 1;
  if (prev === 2 && share >= lo - d && share <= hi + d) return 2;
  return share < lo ? 0 : share > hi ? 1 : 2;
}
/**
 * A whale's pose as the sea shows it: the swim pose of the model plus what keeps it from looking like a toy on a rail. It
 * rocks a little sideways with each tail stroke (the body is pushed against the water), and it rises and sinks in depth: nearer
 * it is larger and brighter, deeper it is smaller and dimmer, over minutes, so it never swims the same loop at the same size.
 */
export function whalePoseAt(t: number, id: number, w: number, h: number, shift = 0) {
  const pose = whaleSwimPose(t, id, w, h, shift), depth = Math.sin(t * .037 + id * 2.3) * .7 + Math.sin(t * .0113 + id * 1.1) * .3;
  const sway = pose.length * .02 * Math.sin(pose.phase - .9) * (.4 + .6 * (pose.effort ?? .6)), nx = -Math.sin(pose.heading), ny = Math.cos(pose.heading);
  return { ...pose, x: pose.x + nx * sway, y: pose.y + ny * sway, length: pose.length * (1 + .1 * depth), depth, gain: 1 + .14 * depth };
}
function paintWhales(F: SeaFrame, t: number, w: number, h: number, shifts: ArrayLike<number> = []) {
  if (!whaleModels) whaleModels = [createWhaleModel(3), createWhaleModel(19)];
  const { cell: P, cols, rows } = F.layout, sub = P / 2;
  if (!whaleRaster || whaleRaster.cell !== sub || whaleRaster.cols !== Math.ceil(w / sub) || whaleRaster.rows !== Math.ceil(h / sub)) whaleRaster = makeWhaleRaster(w, h, sub);
  const R = whaleRaster; R.depth.fill(-1e9); R.owner.fill(0); R.eye.fill(0);
  const scale = sizeBlend(w, 1.15, 1.12, false);   // continuous across the 768 px layout change, as the other animals' sizes
  const depthGain = [1, 1];
  for (let id = 0; id < 2; id++) { const pose = whalePoseAt(t, id, w, h, shifts[id] ?? 0); pose.length *= scale; depthGain[id] = pose.gain; rasterWhale(whaleModels[id], pose, t, R); }
  {
    const acc = new Map<number, [number, number, number, number]>();
    for (let k = 0; k < R.eye.length; k++) if (R.eye[k] && R.owner[k]) {
      const tag = R.owner[k] * 3 + R.eye[k], a = acc.get(tag) ?? [0, 0, 0, R.owner[k]];
      a[0] += (k % R.cols + .5) * sub; a[1] += (Math.floor(k / R.cols) + .5) * sub; a[2]++; acc.set(tag, a);
    }
    acc.forEach((a, tag) => addEye(F, 128 + tag, a[0] / a[2], a[1] / a[2], smoothEye(a[2] / 2) * (a[3] === 2 ? .8 : 1)));
  }
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    let sum = 0, eye = 0, pale = 0, n = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const rr = r * 2 + j, cc = q * 2 + i; if (rr >= R.rows || cc >= R.cols) continue;
      const k = rr * R.cols + cc; if (!R.owner[k]) continue;
      if (R.eye[k]) { eye++; sum += 1; continue; }
      const lum = (.3 * R.rgb[k * 3] + .55 * R.rgb[k * 3 + 1] + .15 * R.rgb[k * 3 + 2]) / 255;
      n++; if (lum > .74) pale++;
      // the deep blue back reads as mid glyphs, the pale belly and flippers as dense bright ones; the far whale is dimmer
      // and the round body is modelled by the light from the upper left: lit flank, shaded far side, a darker outline where it turns away
      sum += (.4 + .6 * lum ** 1.2) * (.56 + .96 * R.lit[k] ** 1.15) * (.72 + .28 * clamp(R.rim[k] / .45)) * (R.owner[k] === 2 ? .8 : 1) * depthGain[R.owner[k] - 1];
    }
    if (sum <= 0) { F.toneHeld[r * cols + q] = 0; continue; }
    const k = r * cols + q;
    if (sum / 4 * 15 > F.light[k]) { for (let j = 0; j < 4; j++) { const o = (r * 2 + (j >> 1)) * R.cols + q * 2 + (j & 1); if ((q * 2 + (j & 1)) < R.cols && R.owner[o]) { F.pat[k] = hash(R.key[o], 5); break; } } }   // the pattern follows the whale's own surface points
    F.light[k] = Math.max(F.light[k], sum / 4 * 15);
    F.tone[k] = F.toneHeld[k] = paleLevel(n ? pale / n : 0, F.toneHeld[k]);   // dark back, pale belly, and a blend between them along the edge of the belly
    if (eye >= 2) F.eye[k] = 1;
  }

}

/* ---------- bubbles: the rising streams of the goldfish design ---------- */
export function bubblesAt(time: number, w: number, h: number, F: SeaFrame, emitters: number) {
  const { cell: P, mobile } = F.layout;
  for (let e = 0; e < emitters; e++) {
    const period = 7 + 6 * hash(77 + e, 1), off = period * hash(77 + e, 2), now = Math.floor((time + off) / period);
    for (let k = now - 4; k <= now; k++) {
      const start = k * period - off, rk = (j: number) => hash(77 + e * 31 + k * 7.3, j);
      const x0 = w * (.06 + .88 * rk(1)), count = 4 + Math.floor(7 * rk(2));
      let tb = start;
      for (let j = 0; j < count; j++) {
        const rb = (q: number) => hash(77 + e * 31 + k * 7.3 + j * 1.91, q);
        tb += .15 + .35 * rb(1);
        const age = time - tb; if (age < 0) break;
        const size = rb(2) < .18 ? 3 : rb(2) < .55 ? 2 : 1, rise = (mobile ? 30 : 40) * (.8 + .35 * size + .3 * rb(3));
        const y = h + P - age * rise;
        const burst = h * (.12 + .55 * rb(4));
        if (y < burst || y > h + P) continue;
        const look = burstLook((y - burst) / (h * .08));                              // a bubble shrinks and fades just before it bursts
        const x = x0 + Math.sin(age * (1.6 + rb(5)) + j) * P * (1 + size * .4) + (rb(6) - .5) * P * 4;
        addBubble(F.bubbles, x, y, size * look.scale, look.alpha);
      }
    }
  }
}

/* ---------- one frame of a scene ---------- */
/** `shifts`: per animal, a fraction of its lap added to its course (see lapFractions); none outside a resize. */
export function paintSeaFrame(scene: SeaScene, t: number, w: number, h: number, F: SeaFrame, shifts: ArrayLike<number> = []) {
  F.light.fill(0); F.pat.fill(-1); F.eye.fill(0); F.nEyes = 0; F.eyeCall = 0; for (let k = 0; k < 256; k++) { if (!F.eyeSeen[k]) F.eyeAlpha[k] = 0; F.eyeSeen[k] = 0; } F.fillGaps = scene !== 'jelly';   // jellyfish threads lie close: they are not to be joined into a sheet
  F.bubbles.count = 0; F.ripple.fill(0); F.tone.fill(0);
  bubblesAt(t, w, h, F, F.layout.mobile ? (scene === 'manta' || scene === 'jelly' ? 1 : 2) : scene === 'manta' || scene === 'jelly' ? 2 : 3);
  const mobile = w < 768;   // from the size the scene is laid out for (it eases after a resize), not from the glyph grid
  if (scene === 'whale') {
    paintWhales(F, t, w, h, shifts);
    const scale = sizeBlend(w, 1.15, 1.12, false);
    waterLight(F, t, w, h);
    F.sprites = companions(scene, t, w, h, mobile, [0, 1].map((id): Anchor => { const at = (dt: number) => { const p=whalePoseAt(t-dt,id,w,h,shifts[id]??0);return {...p,length:p.length*scale}; }, p = at(0); return { ...p, past: at }; }));
    return;
  }
  if (scene === 'jelly') { for (const j of jellyPoses(t, w, h, mobile, shifts)) drawJelly(F, j); F.sprites = companions(scene, t, w, h, mobile, []); return; }
  const poses = planformPoses(scene, t, w, h, mobile, shifts);
  if (scene === 'turtle') paintRipples(F, t, w, h, poses.flatMap((p) => p.breath));
  for (const p of [...poses].sort((a, b) => a.length - b.length)) drawPlanform(F, scene, p, p.gain);   // far (small) first: the near ones pass in front
  waterLight(F, t, w, h);
  const history = new Map<number, PlanformPose[]>();
  F.sprites = companions(scene, t, w, h, mobile, poses.map((p, i): Anchor => ({ x: p.x, y: p.y, heading: p.heading, length: p.length, past: (dt) => {
    let past = history.get(dt);
    if (!past) { past = planformPoses(scene, t - dt, w, h, mobile, shifts); history.set(dt, past); }
    return past[i];
  } })));
}

/**
 * Light in the water: a body is not one flat tone. Seen through the surface it is dappled by slow, broad bands of light
 * that pass over it, and the deeper it is (the lower on the screen) the dimmer it gets. Smooth, slow and screen-fixed
 * (not painted on the body), so the body moves through the light as it would through real water.
 */
export function waterLight(F: SeaFrame, t: number, w: number, h: number) {
  const { cell: P, cols, rows } = F.layout, L = F.light;
  for (let r = 0; r < rows; r++) {
    const y = (r + .5) * P, depth = .82 + .22 * (1 - Math.min(1, y / h)), by = y * .0085;
    for (let q = 0; q < cols; q++) {
      const i = r * cols + q, v = L[i]; if (v <= 0) continue;
      const x = (q + .5) * P, band = 1 + .12 * Math.sin(x * .011 + by - t * .42) + .07 * Math.sin(-x * .007 + y * .013 + t * .27);
      L[i] = Math.min(15, v * depth * band);
    }
  }
}
/** `lap`: how far round its loop the animal is (0..1, before any shift), used to keep its place across a resize. */
export interface PlanformPose { x: number; y: number; heading: number; length: number; phase: number; time: number; roll: number; gain: number; breath: Array<[number, number, number]>; breathe?: number; lap?: number; pitch?: number }
/** Paint one turtle or manta into the frame at a pose. */
export function drawPlanform(F: SeaFrame, scene: 'turtle' | 'manta', p: PlanformPose, gain = 1) {
  if (scene === 'turtle') stampPlanform(F, p.x, p.y, p.heading, p.length, .55, .62, turtleMaterial(p.phase, Math.max(.02, 1.3 * F.layout.cell / p.length), p.roll, p.breathe ?? 0, p.heading), gain, 0, undefined, false, true);
  else {
    const eyes = paintManta(F, {...p, gain}, [mantaWing(p.time, p.roll, -1), mantaWing(p.time, p.roll, 1)]), key = F.eyeCall++;
    eyes.forEach(([x,y,a],i) => addEye(F,key*2+i,x,y,a));
  }
}
/* ---------- the school: bodies that steer after their courses and round each other ---------- */
/**
 * A course says where an animal is headed, not where it is. Each body swims after a point a little ahead of it on its
 * course, turning no faster than a body of its size can, and always moves the way it points, at a speed that surges with
 * its strokes: it cannot slide sideways or turn on the spot. When another animal is near, or about to be, it steers
 * away (the smaller one gives way more) and eases off if the other is right ahead, so two never swim through each other.
 *
 * The bodies are stepped at a fixed rate from a fixed moment, so a given time always gives the same picture; the last
 * half minute is kept, for wakes and for the rings a turtle left behind. Positions are kept as fractions of the screen, so
 * the school carries on through a resize.
 */
interface Swimmer { index: number; length: number; cruise: number; inView: boolean; place: (at: number) => [number, number]; effort: (at: number) => number }
export interface Body { x: number; y: number; heading: number; rate: number; speed: number }
const SCHOOL_DT = 1 / 30, SCHOOL_KEEP = 40, SCHOOL_WARM = 50;
interface School { step: number; first: number; n: number; state: Float64Array; shots: Map<number, Float64Array> }
const schools = new Map<string, School>();
function schoolStep(scene: 'turtle' | 'manta', S: School, swimmers: Swimmer[], w: number, h: number) {
  const n = S.n, st = S.state, time = S.step * SCHOOL_DT, dt = SCHOOL_DT, next = new Float64Array(st);
  for (let i = 0; i < n; i++) {
    const sw = swimmers[i], o = i * 5, x = st[o] * w, y = st[o + 1] * h, th = st[o + 2], om = st[o + 3], L = sw.length;
    const tx = Math.cos(th), ty = Math.sin(th);
    // the point it swims after: half a body ahead of where its course has it now
    const lead = .5 * L / sw.cruise, [cx, cy] = sw.place(time + lead), gx = cx - x, gy = cy - y, gap = Math.hypot(gx, gy) || 1;
    let dx = gx / gap, dy = gy / gap, blocked = 0;
    for (let j = 0; j < n; j++) if (j !== i) {
      const q = j * 5, other = swimmers[j], rx = x - st[q] * w, ry = y - st[q + 1] * h, d = Math.hypot(rx, ry) || 1;
      const room = (scene === 'manta' ? .64 : .54) * (L + other.length), range = room * 1.9;
      // where the two will be in two seconds if neither turns: it starts to give way before they are close
      const px = rx + (tx * st[o + 4] - Math.cos(st[q + 2]) * st[q + 4]) * 2, py = ry + (ty * st[o + 4] - Math.sin(st[q + 2]) * st[q + 4]) * 2, soon = Math.hypot(px, py);
      const near = Math.min(d, .5 * (d + soon)); if (near > range) continue;
      let ax = rx / d + .6 * px / (soon || 1), ay = ry / d + .6 * py / (soon || 1); const al = Math.hypot(ax, ay) || 1; ax /= al; ay /= al;
      // it cannot back away: what points straight back along its heading is mostly dropped, the sideways part steers it
      const along = ax * tx + ay * ty; ax -= .6 * along * tx; ay -= .6 * along * ty;
      const s = Math.min(1.6, (range - near) / (range - room * .9)), weight = 6 * s * s * other.length / (L + other.length);
      dx += ax * weight; dy += ay * weight;
      if (along < 0) blocked += -along * s * s * other.length / (L + other.length);   // the other is ahead: ease off
    }
    if (sw.inView) {
      // the one that stays in view turns back before its wings leave the screen
      const reach = L * (scene === 'manta' ? .62 : .5), soft = L * .35, wall = (over: number) => Math.max(0, over / soft) ** 2 * 2.5;
      dx += wall(reach + soft - x) - wall(x + reach + soft - w); dy += wall(reach + soft - y) - wall(y + reach + soft - h);
    }
    const want = Math.atan2(dy, dx), err = Math.atan2(Math.sin(want - th), Math.cos(want - th));
    const speed = st[o + 4], limit = Math.max(speed, sw.cruise * .5) / (.5 * L);   // no tighter than half a body length
    const target = Math.max(-limit, Math.min(limit, err * 1.5)), om1 = om + (target - om) * (1 - Math.exp(-dt / .45));
    // it keeps up with its course: quicker when it has fallen behind, slower when it has cut a corner
    const pace = sw.cruise * (1 + .4 * Math.tanh((gap - .5 * L) / (.6 * L))) * (1 - Math.min(.45, .9 * blocked));
    const settled = (st[o + 4] / (sw.effort(time) || 1)), eased = settled + (pace - settled) * (1 - Math.exp(-dt / .8)), v = eased * sw.effort(time + dt);
    const th1 = th + om1 * dt;
    next[o] = (x + Math.cos(th1) * v * dt) / w; next[o + 1] = (y + Math.sin(th1) * v * dt) / h; next[o + 2] = th1; next[o + 3] = om1; next[o + 4] = v;
  }
  S.state = next; S.step++; S.shots.set(S.step, next);
  if (S.shots.size > SCHOOL_KEEP / SCHOOL_DT + 8) { const drop = S.step - Math.ceil(SCHOOL_KEEP / SCHOOL_DT) - 4; for (const k of Array.from(S.shots.keys())) if (k < drop) S.shots.delete(k); S.first = Math.max(S.first, drop); }
}
let schoolSize: [number, number] = [1, 1];
function schoolAt(scene: 'turtle' | 'manta', t: number, swimmers: Swimmer[]): Body[] {
  const [w, h] = schoolSize, k0 = Math.floor(t / SCHOOL_DT), n = swimmers.length;
  let S = schools.get(scene);
  // far from what is kept (a first frame, a jump in time, a look far back): begin again from the courses, long enough
  // before the moment asked for that the bodies have settled into their own way of swimming them
  if (!S || S.n !== n || k0 < S.first || k0 + 1 - S.step > (SCHOOL_KEEP + SCHOOL_WARM) / SCHOOL_DT) {
    const begin = Math.floor((k0 * SCHOOL_DT - SCHOOL_WARM) / 20) * 20, step = Math.round(begin / SCHOOL_DT), state = new Float64Array(n * 5);
    swimmers.forEach((sw, i) => { const a = sw.place(begin - .2), b = sw.place(begin + .2), c = sw.place(begin); state.set([c[0] / w, c[1] / h, Math.atan2(b[1] - a[1], b[0] - a[0]), 0, sw.cruise], i * 5); });
    S = { step, first: step, n, state, shots: new Map([[step, state]]) }; schools.set(scene, S);
  }
  while (S.step < k0 + 1) schoolStep(scene, S, swimmers, w, h);
  const a = S.shots.get(k0)!, b = S.shots.get(k0 + 1)!, u = t / SCHOOL_DT - k0;
  return swimmers.map((_, i) => {
    const o = i * 5, turn = Math.atan2(Math.sin(b[o + 2] - a[o + 2]), Math.cos(b[o + 2] - a[o + 2]));
    return { x: a[o] + (b[o] - a[o]) * u, y: a[o + 1] + (b[o + 1] - a[o + 1]) * u, heading: a[o + 2] + turn * u, rate: a[o + 3] + (b[o + 3] - a[o + 3]) * u, speed: a[o + 4] + (b[o + 4] - a[o + 4]) * u };
  });
}
/** Two turtles or four mantas, each on a course of its own (COURSES), at its own depth. */
/** `shifts`: per animal, a fraction of a lap added to where its course puts it (the player keeps each animal's place on its loop through a resize). */
export function planformPoses(scene: 'turtle' | 'manta', t: number, w: number, h: number, mobile: boolean, shifts: ArrayLike<number> = []): PlanformPose[] {
  const unit = sizeBlend(w, Math.max(100, Math.min(scene === 'manta' ? 150 : 160, w * (scene === 'manta' ? .38 : .4), h * .6)), Math.max(200, Math.min(330, w * .2, h * .42)), mobile);
  const animals = scene === 'turtle' ? [{ size: .74, gain: .8, seed: 1 }, { size: .94, gain: 1, seed: 0 }] : [{ size: .8, gain: .8, seed: 1 }, { size: 1.08, gain: 1, seed: 0 }, { size: .60, gain: .68, seed: 2 }, { size: .66, gain: .72, seed: 3 }];
  // a manta's wings reach further from its centre than a turtle's body does, so its course keeps further from the edges
  const big = unit * animals[1].size;
  const swimmers = animals.map((a, index) => {
    const length = unit * a.size, shift = a.seed * 4.7;           // each animal keeps its own rhythm
    const course = COURSES[scene][index], route = swimRoute(w, h, length, scene === 'manta' ? .62 : .52, course);
    // Small (far) animals cover less of the screen per second than the large one in front.
    const cruise = (big * .45 + length * .55) * (scene === 'turtle' ? .085 : .155), base = scene === 'turtle' ? cruise : cruise / MANTA_MEAN, stride = .42, omega = base / (length * stride) * TAU;
    // turtle gait: speed swells with each stroke, and the stroke phase follows the distance swum (as in ascii-sharks)
    // two pushes per stroke (one for each diagonal pair), the speed peaking a little after each
    const distanceAt = (o: number) => scene === 'turtle' ? base * o + (base * .5 / omega) * Math.sin(omega * o - 2) : mantaTravel(o, base);
    const drift = (o: number) => [w * .02 * Math.sin(o * .019 + a.seed * 1.3) + w * .008 * Math.sin(o * .047 + a.seed), h * .03 * Math.sin(o * .023 + a.seed * 2.2) + h * .012 * Math.sin(o * .0091 + a.seed * 3.1)];
    const inwardAt = (o: number) => course.out > 0 ? 0 : .11 * (.5 + .5 * Math.sin(o * .017 + a.seed * 1.4)) + .05 * (.5 + .5 * Math.sin(o * .0071 + 2));
    const raw = route.total * course.start, offset = raw + (shifts[index] ?? 0) * route.total;
    /** Where its course, the slow change of that course and the current put it at scene time `at`. */
    const place = (at: number): [number, number] => {
      const o = at + shift, p = along(route, distanceAt(o) - distanceAt(shift) + offset), k = inwardAt(o), [dx, dy] = drift(o);
      return [p.x + (w * .5 - p.x) * k + dx, p.y + (h * .5 - p.y) * k + dy];
    };
    /** How hard it is swimming at that moment, about 1 on average: a manta surges with each down stroke, a turtle with each pull. */
    const effort = (at: number) => scene === 'turtle' ? 1 + .5 * Math.cos(omega * (at + shift) - 2) : mantaSpeed(at + shift) / MANTA_MEAN;
    return { a, index, length, shift, route, base, cruise, stride, distanceAt, raw, place, effort, inView: course.out <= 0 };
  });
  schoolSize = [w, h];
  const bodies = schoolAt(scene, t, swimmers), bodiesAt = (at: number) => at === t ? bodies : schoolAt(scene, at, swimmers);
  return swimmers.map(({ a, index, length, shift, route, base, stride, distanceAt, raw }) => {
    const own = t + shift, strokeDistance = distanceAt(own), distance = strokeDistance - distanceAt(shift);
    const phase = scene === 'turtle' ? strokeDistance / (length * stride) * TAU : 0;
    // where the body is, which way it points and how fast it is turning come from the school: it steers after its
    // course and round the others, and always moves the way it points
    const me = bodies[index], x = me.x * w, y = me.y * h, heading = me.heading;
    // banking: it rolls into its turns (how fast the heading is changing, over the quarter of a body it is about to swim)
    const turn = clamp(me.rate * length * .25 / Math.max(base * .4, me.speed), -1, 1);
    // a turtle comes up to breathe every 11 s: rings spread from where its head was
    const breath: Array<[number, number, number]> = [];
    if (scene === 'turtle') {
      const B = 11, k = Math.floor(own / B);
      for (const kk of [k - 1, k]) {
        const born = kk * B + 2 - shift, at = bodiesAt(born)[index];
        breath.push([at.x * w + Math.cos(at.heading) * length * .5, at.y * h + Math.sin(at.heading) * length * .5, born]);
      }
    }
    // the head comes up as the turtle breathes: a smooth bump around the moment its rings appear
    let breathe = 0; if (scene === 'turtle') for (const kk of [Math.floor(own / 11) - 1, Math.floor(own / 11), Math.floor(own / 11) + 1]) { const x = (own - (kk * 11 + 2)) / 1.1; breathe = Math.max(breathe, Math.exp(-x * x)); }
    // coming up to breathe it rises toward the surface: seen from above it grows a little and catches more light, then sinks back
    // A manta's two wings beat together, so a stroke lifts and tips the body (heave and pitch) and drives it forward; it
    // does not push it sideways. A turtle's paddles do rock it a little from side to side.
    const mantaTime = swimClock(own, .9).time, env = scene === 'manta' ? mantaActivity(mantaTime) : 0, bp = TAU * mantaTime / MANTA_BEAT;
    const beat = scene === 'manta' ? env * Math.sin(bp - .8) : Math.sin(phase - .5) * .8, beat2 = scene === 'manta' ? 0 : Math.sin(phase + .4) * .5;
    const depth = Math.sin(own * (scene === 'manta' ? .043 : .031) + a.seed * 2.1 + 1) * .75 + Math.sin(own * .0117 + a.seed) * .25;
    const nx = -Math.sin(heading), ny = Math.cos(heading);
    const sway = length * .012 * beat2, yaw = scene === 'manta' ? 0 : .012 * beat + .008 * Math.sin(own * .067 + a.seed * 2.7);
    // the nose lifts on the down stroke and as the animal climbs toward the surface, and dips as it dives
    const pitch = scene === 'manta' ? .13 * env * Math.sin(bp - 2.1) + .16 * (Math.cos(own * .043 + a.seed * 2.1 + 1) * .75 + Math.cos(own * .0117 + a.seed) * .068) : 0;
    const zoom = 1 - .08 * (1 - depth) - .035 * (1 - beat) * (scene === 'manta' ? 1 : 0);
    return { x: x + nx * sway, y: y + ny * sway, heading: heading + yaw, length: length * zoom * (1 + .04 * breathe), phase, time: own, roll: clamp(turn * 1.6 + yaw * .8, -.6, .6), gain: a.gain * (1 + .16 * depth) * (1 + .12 * breathe), breath, breathe, pitch, lap: (distance + raw) / route.total };
  });
}

/* ---------- jellyfish (「淡い紫のクラゲ」 model, after the kurage reference film) ---------- */
/**
 * Side view of the bell, four ruffled oral arms and eight fine threads from lib/vendor/ascii-sharks/jellyfish.ts (the
 * light design's jellyfish): a quick contraction and a long soft refill, the pulse reaching the thread tips later. As
 * in the reference film, several jellyfish at different depths drift up the screen — the far ones smaller and fainter,
 * most of them teal, one lavender — each leaning a little as it swims, and coming back from below after leaving.
 */
/** `sway`: sideways speed of the bell in body lengths per second (positive: toward the right of the screen); the threads trail behind it. */
export interface JellyPose { x: number; y: number; heading: number; length: number; phase: number; gain: number; tone: number; sway?: number; trail?: number[]; lap?: number }
const JELLIES = [
  { size: 1, gain: 1, tone: 0, x: .62, period: 4.2, speed: .085, seed: 0 },
  { size: .78, gain: .82, tone: 1, x: .16, period: 3.7, speed: .08, seed: 1 },
  { size: .66, gain: .72, tone: 0, x: .86, period: 3.9, speed: .075, seed: 2 },
  { size: .5, gain: .55, tone: 0, x: .36, period: 3.3, speed: .07, seed: 3 },
  { size: .42, gain: .45, tone: 1, x: .74, period: 3.1, speed: .065, seed: 4 },
];
// Water resistance spreads the bell's short push over the glide instead of stopping at every refill.
const THRUST = (() => {
  const n = 480, speed = new Float64Array(n), a = new Float64Array(n + 1);
  let v = .4;
  for (let pass = 0; pass < 12; pass++) for (let i = 0; i < n; i++) {
    v += (jellyThrust(TAU * (i + .5) / n) - v) * (1 - Math.exp(-1 / (n * .21)));
    speed[i] = v;
  }
  for (let i = 0; i < n; i++) a[i + 1] = a[i] + speed[i] / n;
  return a;
})();
/** Integrated propulsion, with a steady drift through the recovery stroke. */
function jellyTravel(cycles: number) {
  const n = THRUST.length - 1, whole = Math.floor(cycles), f = (cycles - whole) * n, i = Math.floor(f);
  const part = THRUST[i] + (THRUST[Math.min(n, i + 1)] - THRUST[i]) * (f - i);
  return (whole * THRUST[n] + part) / THRUST[n] + cycles * .6;
}
export function jellyPoses(t: number, w: number, h: number, mobile: boolean, shifts: ArrayLike<number> = []): JellyPose[] {
  return jellyPosesAt(t, w, h, mobile, shifts).map((p, i) => {
    const j = JELLIES[i], own = t + j.seed * 7.3;
    const vx = Math.cos(own * .03 + j.seed) * w * .0036 + Math.cos(own * .05 + j.seed * 1.7) * w * .00275;
    // The bell follows the slow current, not the instantaneous speed of each pulse or an offscreen wrap.
    const lean = .38 * Math.tanh(vx / (p.length * j.speed * .88));
    return { ...p, heading: -Math.PI / 2 + lean, sway: vx / p.length, trail: jellyTrail(own,w,p.length,j.seed) };
  });
}
/** Exact lateral path history: passive arms follow water traversed several seconds earlier. */
export function jellyTrail(own:number,w:number,length:number,seed:number) {
  const x=(t:number)=>Math.sin(t*.03+seed)*w*.12+Math.sin(t*.05+seed*1.7)*w*.055;
  const now=x(own);
  return Array.from({length:9},(_,i)=>clamp((x(own-i*.75)-now)/length,-.24,.24));
}
function jellyPosesAt(t: number, w: number, h: number, mobile: boolean, shifts: ArrayLike<number>): JellyPose[] {
  const unit = sizeBlend(w, Math.min(180, w * .4, h * .6), Math.max(230, Math.min(380, w * .24, h * .52)), mobile);
  return JELLIES.slice(0, mobile ? 4 : 5).map((j, index) => {
    const length = unit * j.size, own = t + j.seed * 7.3, cycles = swimClock(own, j.seed * 1.9).time / j.period;
    const travel = jellyTravel(cycles) * length * j.speed * j.period * .55;          // about a fifth of a body per pulse: a slow drift
    const span = h + length * 1.4, rise = travel + (j.seed * .37 + (shifts[index] ?? 0)) * span, y = h + length * .5 - ((rise % span) + span) % span;
    const x = w * (.18 + j.x * .64) + Math.sin(own * .03 + j.seed) * w * .12 + Math.sin(own * .05 + j.seed * 1.7) * w * .055;
    return { x, y, heading: -Math.PI / 2, length, phase: TAU * cycles, gain: j.gain, tone: j.tone, lap: (travel + j.seed * span * .37) / span };
  });
}
/** Brightness of the jellyfish at local (s along the axis from the bell top, v across), lengths in body units. */
const JELLY_S = 160;
const GONAD_SIZE = 48;
const JELLY_GONADS = (() => {
  const a = new Float32Array((GONAD_SIZE + 1) ** 2);
  for(let row=0;row<=GONAD_SIZE;row++)for(let col=0;col<=GONAD_SIZE;col++) {
    const x=(col/GONAD_SIZE*2-1)*.8,y=(row/GONAD_SIZE-.55)*1.35;
    for(const [gx,gy] of [[-.18,0],[.18,0],[0,-.18],[0,.18]]) {
      const d=Math.hypot(x-gx,y-gy);a[row*(GONAD_SIZE+1)+col]+=.12*Math.exp(-(((d-.09)/.045)**2));
    }
  }
  return a;
})();
function gonadLight(x:number,q:number) {
  const xx=clamp((x+1)*.5)*GONAD_SIZE,yy=clamp(q)*GONAD_SIZE,col=Math.min(GONAD_SIZE-1,Math.floor(xx)),row=Math.min(GONAD_SIZE-1,Math.floor(yy));
  const u=xx-col,v=yy-row,k=row*(GONAD_SIZE+1)+col,a=JELLY_GONADS;
  return (a[k]*(1-u)+a[k+1]*u)*(1-v)+(a[k+GONAD_SIZE+1]*(1-u)+a[k+GONAD_SIZE+2]*u)*v;
}
/** Oral arms and marginal filaments retain separate delayed bending. */
const NSTR = 12;
/** `detail` 0..1: a far, faint jellyfish (low detail) leaves out the fine radial canals, the ruffles of its arms and the scallops of its rim. */
function jellyMaterial(phase: number, minWidth: number, sway = 0, detail = 1, trail?: number[]): Material {
  // the thread positions and widths along the body are the same for every sample of this frame: tabulate them once
  const pos = new Float32Array(NSTR * (JELLY_S + 1)), wid = new Float32Array(NSTR * (JELLY_S + 1)), start = jellyRim(phase), drag = clamp(sway * 1.1, -.14, .14);
  for (let i = 0; i < NSTR; i++) {
    // a thread keeps its length: where the waves make it longer the tip is cut short, it is not stretched
    const limit = i<4?.52+.04*Math.sin(i*1.7):.37+.055*Math.sin(i*2.1); let arc = 0, prevAt = 0, prevS = 0;
    for (let k = 0; k <= JELLY_S; k++) {
    const s = k / JELLY_S, at = jellyStrand(s, i, phase), o = i * (JELLY_S + 1) + k;
    if (at === null) { pos[o] = NaN; continue; }
    // the threads lag behind the bell's sideways motion, the tips most (a smoothed, limited drift)
    const lagT = clamp((s - start) / (.92 - start));
    const f=lagT**1.3*8,segment=Math.min(7,Math.floor(f));
    const lag=trail?trail[segment]+(trail[segment+1]-trail[segment])*(f-segment):-drag*lagT**1.6;
    const bent=at+lag*(1+.12*Math.sin(i*1.7));
    if(prevS)arc+=Math.hypot(bent-prevAt,s-prevS);prevAt=bent;prevS=s;
    if(arc>limit){pos[o]=NaN;continue;}
    pos[o]=bent;
    wid[o] = Math.max(jellyStrandWidth(s, i, phase), i < 4 ? minWidth*.7 : minWidth * .24) * (i >= 8 ? detail : 1) * smoothstep(0, .055, limit - arc);
    }
  }
  return (s, v) => {
    if (s < 0 || s > 1) return 0;
    const height = jellyRim(phase) - .015, q = clamp((s - .015) / height);
    const radius = .25 * (1 - .24 * jellyContraction(phase - q * .2)), width = radius * Math.sqrt(1 - (1 - q) ** 2);
    const bottom = .015 + height + .028 * (1 - (v / radius) ** 2) + .004 * detail * Math.cos(v / radius * Math.PI * 3 - phase * .35) * (.6 + .4 * jellyContraction(phase - .3));   // the scallops of the rim ripple, a little behind the stroke
    if (s >= .015 && s <= bottom && Math.abs(v) <= width) {
      if (s > bottom - .012) return .8 + .2 * jellyContraction(phase - .25);   // the rim: the brightest line of the bell
      const x = v / Math.max(.01, width);
      const canalDistance = (Math.abs(v) - radius * .46 * Math.sqrt(q)) / Math.max(.012, minWidth * .7);
      const canal = detail * .13 * Math.max(0, 1-canalDistance*canalDistance) ** 2 * smoothstep(.12,.3,q);
      // a glass dome: the skin shows where it turns away from the eye (the outline and the crown), the middle is clear
      const edge = Math.abs(x) ** 5, crown = (1 - q) ** 3;
      // the four gonads: a pale clover seen through the bell
      const clover = detail * gonadLight(x,q);
      return .1 + .22 * crown + .5 * edge + clover * 1.25 + canal;
    }
    const f = s * JELLY_S, k = Math.min(JELLY_S - 1, Math.floor(f)), u = f - k;
    for (let i = 0; i < NSTR; i++) {
      const o = i * (JELLY_S + 1) + k;
      if (!Number.isFinite(pos[o]) || !Number.isFinite(pos[o + 1])) continue;
      const at = pos[o] + (pos[o + 1] - pos[o]) * u, width = wid[o] + (wid[o + 1] - wid[o]) * u;
      if (Math.abs(v - at) < width) {
        const tt = clamp((s - start) / (.92 - start));
        return i < 4 ? .58 - .24 * tt + .1 * detail * Math.sin(s * 45 - phase*.35) : .42 - .2 * tt;   // ruffled arms, fading threads
      }
    }
    return 0;
  };
}
/** How much fine detail a jellyfish of brightness `gain` shows: the near ones all of it, the far small ones none. */
export const jellyDetail = (gain: number) => smoothstep(.5, .7, gain);
export function drawJelly(F: SeaFrame, p: JellyPose) {
  stampPlanform(F, p.x, p.y, p.heading, p.length, .3, .75, jellyMaterial(p.phase, F.layout.cell * (.45 + .45 * p.gain) / p.length, p.sway ?? 0, jellyDetail(p.gain),p.trail), p.gain ** 1.25, p.tone, { s0: 0, s1: .95, v: .4 }, true);   // far jellyfish are fainter and plainer; the near ones show through each other
}

/* ---------- luminance and contour ASCII drawing ---------- */
const glyphs = new Map<string, Array<number | string>>();
/**
 * Backlash on a cell's brightness: a lit cell follows the animal only once it has moved by more than `band`, so a cell
 * sitting on a boundary between two glyphs or shades of block does not flip back and forth with every small wobble.
 */
export function settleLight(now: Float32Array, held: Float32Array, band = 1) {
  for (let i = 0; i < now.length; i++) {
    const v = now[i], h = held[i];
    if (v > .75 && h > .75) { if (v - h > band) held[i] = v - band; else if (h - v > band) held[i] = v + band; }
    else held[i] = v;
  }
}
export function drawSeaCells(ctx: CanvasRenderingContext2D, F: SeaFrame, pal: Palette) {
  const { cell: P, cols, rows } = F.layout, light = F.held, opacity=ctx.globalAlpha;
  settleLight(F.light, F.held);
  glyphs.clear();
  const put = (style: string, x: number, y: number, glyph: string) => { let a = glyphs.get(style); if (!a) glyphs.set(style, a = []); a.push(x, y, glyph); };
  const [, , , b3, b4, b5] = pal.block, [, , , g3, g4, g5] = pal.glyph;
  const base = { block: pal.block, glyph: pal.glyph, edge: pal.edge }, alt = pal.alt ?? base;
  const mix = (a: Ramp6, b: Ramp6) => a.map((v, i) => (v + b[i]) / 2) as Ramp6;
  const tones = [base, alt, { block: mix(base.block, alt.block), glyph: mix(base.glyph, alt.glyph), edge: base.edge }];
  for (let row = 0; row < rows; row++) {
    const y = row * P;
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      let v = (light[i] / 15) ** .8;   // lift the shadows a little: the night animals must stay readable on a dark screen
      if (F.fillGaps && v < .24 && row > 1 && row < rows - 2 && col > 1 && col < cols - 2) {
        // a dark seam inside the body (bright on both sides) stays a dim block, not a black gap
        const up = Math.max(light[i - cols], light[i - 2 * cols]), down = Math.max(light[i + cols], light[i + 2 * cols]);
        const left = Math.max(light[i - 1], light[i - 2]), right = Math.max(light[i + 1], light[i + 2]);
        if (Math.min(up, down) > 7 || Math.min(left, right) > 7) v = .26;
      }
      if (v < .1) {
        const rp = F.ripple[i];                                                       // a ring on the water: fine glyphs, no block
        if (rp > .08) put(`rgba(${pal.edge},${(.24 + .56 * Math.min(1, rp)).toFixed(2)})`, col * P, row * P, rp > .55 ? ':' : '.');
        continue;
      }
      const x = col * P, T = tones[F.tone[i]], [h0, h1, h2, h3, h4, h5] = T.glyph;
      const q=clamp(v);
      put(`rgba(${Math.round(h0+(h3-h0)*q)},${Math.round(h1+(h4-h1)*q)},${Math.round(h2+(h5-h2)*q)},${(.62+.38*Math.sqrt(q)).toFixed(3)})`,x,y,asciiCell(v,F.pat[i]>=0?F.pat[i]:.5));
    }
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(4.5,P * .94).toFixed(1)}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
  glyphs.forEach((cells, style) => {ctx.fillStyle=style;for(let k=0;k<cells.length;k+=3)ctx.fillText(cells[k+2] as string,(cells[k] as number)+P/2,(cells[k+1] as number)+P/2);});
  drawBubbles(ctx, F.bubbles, P, light, cols, rows, [b3, b4, b5], [g3, g4, g5]);
  drawSprites(ctx, F, pal);
  ctx.font = `700 ${Math.max(5, Math.round(P * .82))}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
  for (let e = 0; e < F.nEyes; e++) {
    ctx.globalAlpha = opacity*F.eyes[e * 3 + 2];
    const x=F.eyes[e*3],y=F.eyes[e*3+1];
    ctx.fillStyle=pal.sheet;ctx.beginPath();ctx.arc(x,y,P*.31,0,TAU);ctx.fill();
    ctx.fillStyle=pal.eye;ctx.beginPath();ctx.arc(x-P*.08,y-P*.08,P*.10,0,TAU);ctx.fill();
  }
  ctx.globalAlpha = opacity;
}

/** The characters that live in the water, on the same character grid and in the same size as the bodies; they fade where an animal is. */
function drawSprites(ctx: CanvasRenderingContext2D, F: SeaFrame, pal: Palette) {
  const { cell: P, cols, rows } = F.layout;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(5, Math.round(P * .82))}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
  for (const sp of F.sprites) {
    const c = Math.floor(sp.x / P), q = Math.floor(sp.y / P);
    if (c < 0 || q < 0 || c >= cols || q >= rows) continue;
    const a = sp.a * Math.max(0, 1 - F.held[q * cols + c] / 15 * 3);
    if (a < .03) continue;
    ctx.fillStyle = `rgba(${pal.edge},${a.toFixed(3)})`;
    ctx.fillText(sp.text, c * P + P / 2, q * P + P / 2 + .5);
  }
}

/** A few slow motes and the dotted sheet, the background of the goldfish design. */
function drawSheet(ctx: CanvasRenderingContext2D, w: number, h: number, F: SeaFrame, pal: Palette, time: number, sheet: { c: HTMLCanvasElement | null }) {
  const P = F.layout.cell;
  ctx.fillStyle = pal.sheet; ctx.fillRect(0, 0, w, h);
  if (!sheet.c || sheet.c.width !== Math.round(P) || sheet.c.dataset.dot !== pal.dot) {
    const c = document.createElement('canvas'); c.width = c.height = Math.max(2, Math.round(P)); c.dataset.dot = pal.dot;
    const x = c.getContext('2d'); if (x) { x.fillStyle = pal.dot; x.fillRect(Math.floor(c.width / 2), Math.floor(c.width / 2), 1, 1); }
    sheet.c = c;
  }
  const pattern = ctx.createPattern(sheet.c, 'repeat'); if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, w, h); }
  const n = F.layout.mobile ? 14 : 30;
  for (let i = 0; i < n; i++) {
    const x = ((i * .61803398875) % 1) * w + Math.sin(time * .2 + i) * 6, y = ((i * .38196601125 * h - time * (2 + i % 4)) % h + h) % h;
    ctx.fillStyle = `rgba(${pal.mote},${(.1 + .08 * (i % 3)).toFixed(2)})`;
    ctx.beginPath(); ctx.arc(x, y, .6 + (i % 3) * .35, 0, TAU); ctx.fill();
  }
}

/* ---------- player ---------- */
/**
 * How far round its course each animal is at time t on a w x h screen (0..1 per lap, before any shift). An animal swims a
 * distance that grows with its size and with time, so on a resized screen the same moment would put it somewhere else on
 * its loop; the player adds the difference as a shift, so each animal keeps its place and only the loop's shape eases.
 */
export function lapFractions(scene: SeaScene, t: number, w: number, h: number): number[] {
  if (scene === 'whale') return [0, 1].map((id) => whaleSwimPose(t, id, w, h).lap);
  if (scene === 'jelly') return jellyPoses(t, w, h, w < 768).map((p) => p.lap ?? 0);
  return planformPoses(scene, t, w, h, w < 768).map((p) => p.lap ?? 0);
}
/** How long the scene takes to settle on a new screen size after a resize, ms. */
export const RESIZE_MS = 1500;
/** Size the scene is laid out for at `now`: from the size it had when the resize began to the new one, eased in and out. */
export function resizeEase(v: { fromW: number; fromH: number; toW: number; toH: number; at: number }, now: number): [number, number] {
  const u = smoothstep(0, RESIZE_MS, now - v.at);
  return [v.fromW + (v.toW - v.fromW) * u, v.fromH + (v.toH - v.fromH) * u];
}
/** `manual`: the caller sets the time with renderAt (the dev lab does): no animation loop, and reduced motion does not freeze it. */
export function startSeaAscii(canvas: HTMLCanvasElement, scene: SeaScene, options: { manual?: boolean } = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)'), pal = PALETTES[scene], sheet = { c: null as HTMLCanvasElement | null };
  let raf = 0, last = 0, time = 0, disposed = false, onScreen = true, F = createSeaFrame(seaLayout(1, 1));
  // after a resize (a window dragged, a phone turned, the browser bars sliding) the routes and sizes ease to the new screen
  // over a moment instead of every animal jumping to where the new layout would have it
  const view = { fromW: 0, fromH: 0, toW: 0, toH: 0, at: -1e9 }, shifts = [0, 0, 0, 0, 0];
  let laidOut: [number, number] | null = null;
  function sceneSize(w: number, h: number) {
    const now = performance.now();
    if (!view.toW || options.manual || reduce.matches) { Object.assign(view, { fromW: w, fromH: h, toW: w, toH: h, at: -1e9 }); return [w, h]; }
    if (w !== view.toW || h !== view.toH) { const [cw, ch] = resizeEase(view, now); Object.assign(view, { fromW: cw, fromH: ch, toW: w, toH: h, at: now }); }
    return resizeEase(view, now);
  }
  function draw() {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1;
    const L = seaLayout(w, h);
    if (L.cols !== F.layout.cols || L.rows !== F.layout.rows || L.cell !== F.layout.cell) {
      // a new glyph grid for the new size; the eyes keep their opacity, so they do not blink out and fade back in
      const old = F; F = createSeaFrame(L); F.eyeAlpha.set(old.eyeAlpha); F.eyeSeen.set(old.eyeSeen);
    }
    const t = reduce.matches && !options.manual ? 0 : time;
    drawSheet(ctx, w, h, F, pal, t, sheet);
    const [sw, sh] = sceneSize(w, h);
    if (laidOut && !options.manual && (laidOut[0] !== sw || laidOut[1] !== sh)) {
      // the screen changed: each animal keeps how far round its loop it is
      const before = lapFractions(scene, t + 8, laidOut[0], laidOut[1]), after = lapFractions(scene, t + 8, sw, sh);
      for (let i = 0; i < shifts.length; i++) if (i < before.length && i < after.length) shifts[i] = ((shifts[i] + before[i] - after[i]) % 1 + 1) % 1;
    }
    laidOut = [sw, sh];
    paintSeaFrame(scene, t + 8, sw, sh, F, shifts);
    drawSeaCells(ctx, F, pal);
    canvas.dataset.seaScene = scene; canvas.dataset.seaTime = time.toFixed(2); canvas.dataset.seaState = 'ready';
  }
  function tick(now: number) {
    raf = 0;
    if (disposed || document.hidden || !onScreen || reduce.matches) return;
    if (last) time += frameStep((now - last) / 1000);
    last = now; draw(); raf = requestAnimationFrame(tick);
  }
  function schedule() { cancelAnimationFrame(raf); raf = 0; last = 0; if (disposed || document.hidden || !onScreen || options.manual) return; if (reduce.matches) draw(); else raf = requestAnimationFrame(tick); }
  const observer = new ResizeObserver(draw); observer.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((es) => { onScreen = es.some((e) => e.isIntersecting); schedule(); }) : null; io?.observe(canvas);
  reduce.addEventListener('change', schedule); document.addEventListener('visibilitychange', schedule);
  draw(); schedule();
  return {
    renderAt(t: number) { time = t; draw(); },
    destroy() { disposed = true; cancelAnimationFrame(raf); observer.disconnect(); io?.disconnect(); reduce.removeEventListener('change', schedule); document.removeEventListener('visibilitychange', schedule); },
  };
}

/* ---------- the visitor inside a hovered menu card (the goldfish design's card, for these animals) ---------- */
/** The same body model as the background, rasterized at the visitor's actual card size. */
let visitorWhaleModel: Float32Array | null = null;
export function createSeaCardPainter(scene: SeaScene) {
  const pal = PALETTES[scene], model = scene === 'whale' ? (visitorWhaleModel ??= createWhaleModel(3, true)) : null;
  let F: SeaFrame | null = null, raster: WhaleRaster | null = null;
  return (ctx: CanvasRenderingContext2D, w: number, h: number, p: import('./homeCardVisitor').VisitorPose) => {
    const cell = Math.max(2.2, Math.min(3, p.length / 38));
    const L = {cell, cols: Math.ceil(w / cell) + 1, rows: Math.ceil(h / cell) + 1, mobile: true};
    if (!F || F.layout.cols !== L.cols || F.layout.rows !== L.rows || F.layout.cell !== cell) F = createSeaFrame(L);
    F.light.fill(0); F.eye.fill(0); F.nEyes = 0; F.eyeCall = 0;
    if (scene === 'whale' && model) {
      const sub = cell / 2;
      if (!raster || raster.cell !== sub || raster.cols !== Math.ceil(w / sub) || raster.rows !== Math.ceil(h / sub)) raster = makeWhaleRaster(w, h, sub);
      const R = raster; R.depth.fill(-1e9); R.owner.fill(0); R.eye.fill(0);
      rasterWhale(model, {x: p.x, y: p.y, length: p.length, heading: p.heading - Math.PI, id: 0,
        turn: p.turn, bank: -p.turn * .3, phase: p.phase, effort: p.effort, glide: 0, curiosity: 0, speed: 1, travel: 0, lap: 0}, p.time, R);
      for (let r = 0; r < L.rows; r++) for (let q = 0; q < L.cols; q++) {
        let sum = 0, eye = 0;
        for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
          const rr = r * 2 + j, cc = q * 2 + i; if (rr >= R.rows || cc >= R.cols) continue;
          const k = rr * R.cols + cc; if (!R.owner[k]) continue;
          if (R.eye[k]) { eye++; sum += 1; continue; }
          const lum = (.3 * R.rgb[k * 3] + .55 * R.rgb[k * 3 + 1] + .15 * R.rgb[k * 3 + 2]) / 255;
          sum += (.36 + .64 * lum ** 1.2) * (.5 + .7 * R.lit[k] ** 1.15);
        }
        F.light[r * L.cols + q] = sum / 4 * 15;
        if (eye >= 2) F.eye[r * L.cols + q] = 1;
      }
    } else if (scene === 'jelly') {
      const drift = Math.cos(p.heading) * p.speed / p.length;
      const lean = .32 * Math.tanh(drift * 1.4);
      drawJelly(F, {x: p.x, y: p.y - p.length * .2, heading: -Math.PI / 2 + lean, length: p.length,
        phase: p.phase, gain: 1, tone: 0, sway: drift * .25});
    } else if (scene === 'turtle' || scene === 'manta') {
      drawPlanform(F, scene, {x: p.x, y: p.y, heading: p.heading, length: p.length, phase: p.phase,
        time: p.time, roll: clamp(p.turn * .5, -.35, .35), gain: 1, breath: []});
    }
    drawSeaCells(ctx, F, pal);
  };
}
