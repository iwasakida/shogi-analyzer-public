/**
 * 夜の水槽の黄金の金魚 — the home background of the goldfish-ascii design, made from numbers only (no film, no stored
 * frames). Each fish is a small swimming body in a shallow tank:
 *   1. a steering model moves its nose (heading, pitch and speed change smoothly; it swims to places, rests, turns);
 *   2. a chain of points follows the nose, so the body and the long tail bend through every turn;
 *   3. a tail-beat wave runs down that chain, driven by how hard the fish is swimming;
 *   4. the body (a tube) and the fins (thin sheets of rays) are built around the chain in 3D and drawn into a small
 *      depth buffer, which is averaged into the brightness of the screen's glyph cells;
 *   5. the cells are drawn as gold ASCII characters.
 * Everything up to step 4 is plain arithmetic and runs without a browser (see test/goldfish-night.test.ts).
 */
import {asciiCell} from './asciiCell';
import {frameStep} from './frameStep';
import {addBubble, burstLook, createBubbles, drawBubbles, type BubbleList} from './bubbles';

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number) => x < a ? a : x > b ? b : x;
const smooth = (x: number) => { const c = clamp(x, 0, 1); return c * c * (3 - 2 * c); };
const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** Smooth noise in -1..1: one random value per whole number of `t`, eased between them. */
function noise(t: number, k: number) { const i = Math.floor(t), f = t - i, u = f * f * (3 - 2 * f); return (hash(i, k) * (1 - u) + hash(i + 1, k) * u) * 2 - 1; }
function rng(seed: number) {
  let a = Math.floor(seed * 4294967296) >>> 0 || 1;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/* ---------- layout ---------- */

export interface NightLayout { cell: number; cols: number; rows: number; unit: number; mobile: boolean }
/** Glyph grid of a w x h screen. `unit` is the body length (nose to tail root) of the larger fish in px; the tail adds about as much again. */
export function nightLayout(w: number, h: number): NightLayout {
  const mobile = w < 768;
  const cell = mobile ? clamp(Math.round(w / 98), 4, 5) : clamp(Math.round(w / 256), 5, 7);
  // between 704 and 832 px the size moves from the phone's to the desktop's, so it does not jump at the 768 px change
  const phone = clamp(Math.min(w * .48, h * .46), 142, 202), desk = clamp(Math.min(w * .265, h * .45), 240, 385);   // a little smaller since 2026-11-14 (user request)
  const total = phone + (desk - phone) * smooth((w - 704) / 128);
  return {cell, cols: Math.ceil(w / cell) + 1, rows: Math.ceil(h / cell) + 1, unit: total / 1.85, mobile};
}

/* ---------- swimming ---------- */

/** Points of the chain behind the nose: the first BODY of them are the body, the rest carry the tail fin. */
export const SEG = 20, BODY = 10;
const SWIM = 0, REST = 1;
/** Cruising speed in body lengths per second, the fastest turn in rad/s, and the steepest climb or dive in rad. */
export const CRUISE = .3, TURN = .95, PITCH = .32;

export interface NightFish {
  id: number; size: number; lane: number;
  /** Chain points (x right, y down, z towards the viewer) in units of the layout's `unit`; point 0 is the nose. */
  j: Float64Array;
  yaw: number; pitch: number; yawRate: number; pitchRate: number; speed: number;
  /** Tail beat: phase of the wave, and how hard the fish is working (0 drifting .. about 1.3 pushing off). */
  phase: number; effort: number;
  /** Pectoral fins: phase of their paddling, and how much the fish is resting (0 cruising .. 1 hovering). */
  paddle: number; rest: number;
  mode: number; until: number; wx: number; wy: number; wz: number; restNext: boolean; side: number; /** Resting nose-down, picking at the sand. */ forage: boolean;
  /** Swimming comes in bouts: a few strokes of the tail, then a glide with the tail nearly still. */
  bout: boolean; boutUntil: number;
  /** How hard it is slowing down (0..1): the pectoral fins spread to brake. */
  brake: number;
  rnd: () => number; nextBubble: number;
}
interface Bubble { x: number; y: number; size: number; burst: number; seed: number; age: number }
export interface NightTank { w: number; h: number; time: number; fish: NightFish[]; bubbles: Bubble[]; seed: number; /** A place the fish are curious about for a while (where the pointer rests or the screen was touched), in units. */ lure?: {x: number; y: number; until: number} }

/** Where a nose may be asked to go, in units: the screen less a margin that keeps the body and fins in view. */
function bounds(T: NightTank) {
  const narrow = T.w < 5, mx = narrow ? .5 : .8;
  return {x0: mx, x1: Math.max(mx + .4, T.w - mx), y0: .62, y1: Math.max(1, T.h - .55)};
}

function pickPlace(f: NightFish, T: NightTank) {
  const b = bounds(T), hx = f.j[0], hy = f.j[1], span = b.x1 - b.x0;
  let x = hx, y = hy;
  for (let n = 0; n < 12; n++) {
    x = b.x0 + span * f.rnd(); y = b.y0 + (b.y1 - b.y0) * f.rnd();
    // mostly a long swim across the tank, sometimes a short one nearby
    const far = Math.abs(x - hx) > span * (n < 8 ? .38 : .15), level = Math.abs(y - hy) < Math.abs(x - hx) * .55 + .2;
    const o = T.fish[1 - f.id], apart = !o || Math.hypot(x - o.wx, y - o.wy) > 1.7;
    if (far && level && (apart || n > 9)) break;
  }
  // now and then the smaller fish goes where the larger is going, a little below it: they swim as a pair
  const mate = T.fish[0];
  if (f.id === 1 && mate && mate.mode === SWIM && f.rnd() < .3) { x = clamp(mate.wx - Math.sign(mate.wx - mate.j[0]) * 1.25, b.x0, b.x1); y = clamp(mate.wy + (mate.wy > (b.y0 + b.y1) / 2 ? -1.05 : 1.05), b.y0, b.y1); }
  // something of interest: come and look, each fish to its own side of it
  if (T.lure && T.time < T.lure.until && f.rnd() < .7) { x = clamp(T.lure.x + (f.id ? .55 : -.55) * f.size, b.x0, b.x1); y = clamp(T.lure.y + (f.id ? .3 : -.2), b.y0, b.y1); }
  if (f.rnd() < .22) y = b.y1 - .15 * f.rnd();                 // sometimes down to the sand, to pick at it
  f.wx = x; f.wy = y; f.wz = f.lane + (f.rnd() - .5) * .3;
  f.mode = SWIM; f.until = T.time + 30; f.restNext = f.rnd() < .42;
  // a turn back the way it came goes round by the front (facing the viewer) more often than by the back
  f.side = f.rnd() < .68 ? 1 : -1;
}

export function createTank(w: number, h: number, unit: number, seed = .5): NightTank {
  const T: NightTank = {w: w / unit, h: h / unit, time: 0, fish: [], bubbles: [], seed};
  const b = bounds(T);
  for (let id = 0; id < 2; id++) {
    const rnd = rng((seed * 977 + id * 131 + .123) % 1), size = id ? .8 : 1, yaw = id ? Math.PI : 0;
    const j = new Float64Array((SEG + 1) * 3);
    const x = b.x0 + (b.x1 - b.x0) * (id ? .7 : .3), y = b.y0 + (b.y1 - b.y0) * (id ? .7 : .28);
    for (let i = 0; i <= SEG; i++) { j[i * 3] = x - Math.cos(yaw) * i * size / BODY; j[i * 3 + 1] = y; j[i * 3 + 2] = id ? -.28 : .28; }
    const f: NightFish = {id, size, lane: id ? -.28 : .28, j, yaw, pitch: 0, yawRate: 0, pitchRate: 0, speed: CRUISE * size * .8, phase: rnd() * TAU, effort: .7, paddle: rnd() * TAU, rest: 0, mode: SWIM, until: 0, wx: x, wy: y, wz: 0, restNext: false, side: 1, forage: false, bout: true, boutUntil: 1 + rnd(), brake: 0, rnd, nextBubble: 2 + rnd() * 5};
    pickPlace(f, T);
    T.fish.push(f);
  }
  return T;
}

/** A new screen size: the fish keep their places in proportion, and go on to places inside the new tank. */
export function resizeTank(T: NightTank, w: number, h: number, unit: number) {
  const nw = w / unit, nh = h / unit;
  if (Math.abs(nw - T.w) < 1e-6 && Math.abs(nh - T.h) < 1e-6) return;
  const kx = nw / T.w, ky = nh / T.h;
  T.w = nw; T.h = nh;
  const b = bounds(T);
  for (const f of T.fish) {
    const dx = f.j[0] * kx - f.j[0], dy = f.j[1] * ky - f.j[1];
    for (let i = 0; i <= SEG; i++) { f.j[i * 3] += dx; f.j[i * 3 + 1] += dy; }
    f.wx = clamp(f.wx * kx, b.x0, b.x1); f.wy = clamp(f.wy * ky, b.y0, b.y1);
  }
  for (const u of T.bubbles) { u.x *= kx; u.y *= ky; }
}

function stepFish(f: NightFish, other: NightFish, T: NightTank, dt: number) {
  const J = f.j, time = T.time, hx = J[0], hy = J[1], hz = J[2], size = f.size;
  const dx = f.wx - hx, dy = f.wy - hy, dz = f.wz - hz, flat = Math.hypot(dx, dz), dist = Math.hypot(flat, dy);
  if (f.mode === SWIM && (dist < .5 * size || time > f.until)) {
    if (f.restNext) { f.mode = REST; f.until = time + 2 + 3.5 * f.rnd(); f.forage = hy > T.h * .62 && f.rnd() < .7; if (f.forage) f.until += 2; } else pickPlace(f, T);
  } else if (f.mode === REST && time > f.until) pickPlace(f, T);

  // where it wants to point
  let err: number, wantPitch: number, wantSpeed: number;
  const cruise = CRUISE * size * (1 + .3 * noise(time * .11, f.id * 31 + 5));
  if (f.mode === SWIM) {
    err = wrap(Math.atan2(dz, dx) + .3 * noise(time * .14, f.id * 17 + 1) * smooth(dist / 1.5) - f.yaw);
    // nearly straight behind: go round by the chosen side, even if that is the slightly longer way
    if (Math.abs(err) > 2.5) { const round = err - Math.sign(err) * TAU; if (Math.sin(f.yaw + err / 2) * f.side < 0 && Math.sin(f.yaw + round / 2) * f.side > 0) err = round; }
    wantPitch = clamp(Math.atan2(-dy, Math.max(flat, .6)), -PITCH, PITCH) * smooth(1.3 - Math.abs(err) / 2) + .08 * noise(time * .2, f.id * 13 + 2);
    if (time > f.boutUntil) { f.bout = !f.bout; f.boutUntil = time + (f.bout ? .9 + .9 * f.rnd() : .5 + .9 * f.rnd()); }
    wantSpeed = cruise * (f.bout ? 1.18 : .72) * (1 - .62 * smooth(Math.abs(err) / 1.7)) * (f.restNext ? .22 + .78 * smooth(dist / (1.8 * size)) : 1);
  } else {
    err = .5 * noise(time * .16, f.id * 23 + 3) * .6 - f.yawRate * .3;
    wantPitch = f.forage ? -.42 + .1 * Math.sin(time * 4.2 + f.id) : .1 * noise(time * .23, f.id * 29 + 4);
    wantSpeed = .035 * size;
  }
  // keep a little apart from the other fish: the one above climbs, the one below sinks
  const ox = other.j[BODY * 3 / 2 | 0] - hx, oy = other.j[1] - hy;
  const near = (1 - smooth(Math.abs(ox) / 2)) * (1 - smooth(Math.abs(oy) / 1));
  wantPitch += .4 * near * (oy >= 0 ? 1 : -1);
  wantPitch *= .3 + .7 * Math.abs(Math.cos(f.yaw));          // seen head-on a climb looks steeper than it is, so it climbs less then

  // heading, pitch and speed follow smoothly
  const wantRate = clamp(2 * err, -TURN, TURN);
  f.yawRate += (wantRate - f.yawRate) * (1 - Math.exp(-dt / .5));
  f.yaw = wrap(f.yaw + f.yawRate * dt);
  const wantPitchRate = clamp(1.6 * (clamp(wantPitch, -PITCH, PITCH) - f.pitch), -.5, .5);
  f.pitchRate += (wantPitchRate - f.pitchRate) * (1 - Math.exp(-dt / .5));
  f.pitch += f.pitchRate * dt;
  const was = f.speed;
  f.speed += (wantSpeed - f.speed) * (1 - Math.exp(-dt / (wantSpeed > f.speed ? .9 : 1.6)));
  // the tail works harder to speed up and to turn, and idles in a glide
  const c0 = CRUISE * size, effort = clamp(.22 + (f.bout || f.mode === REST ? .62 : .1) * was / c0 + 1.7 * Math.max(0, wantSpeed - was) / c0 + .3 * Math.abs(f.yawRate) / TURN, 0, 1.35);
  f.effort += (effort - f.effort) * (1 - Math.exp(-dt / .4));
  f.brake += (clamp((was - wantSpeed * 1.45) / c0 * 2.2, 0, 1) - f.brake) * (1 - Math.exp(-dt / .3));
  f.phase += TAU * (.55 + .7 * f.effort) * dt;
  f.rest += ((f.mode === REST ? 1 : 1 - smooth(f.speed / (.2 * size))) - f.rest) * (1 - Math.exp(-dt / .7));
  f.paddle += TAU * (.7 + .9 * f.rest) * dt;

  // the nose moves along the heading, with a slight surge on each stroke of the tail
  const cp = Math.cos(f.pitch), fx = cp * Math.cos(f.yaw), fy = -Math.sin(f.pitch), fz = cp * Math.sin(f.yaw);
  const v = f.speed * (1 + .06 * f.effort * Math.sin(2 * f.phase)) * dt;
  J[0] += fx * v; J[1] += fy * v + .018 * size * Math.cos(time * 1.2 + f.id * 2) * f.rest * dt; J[2] += fz * v;   // a resting fish rises and sinks a little

  // the chain follows: each point keeps its distance from the one before, straightens slowly, and bends only so far
  let px = -fx, py = -fy, pz = -fz;
  const len = size / BODY;
  for (let i = 1; i <= SEG; i++) {
    const o = i * 3;
    let x = J[o] - J[o - 3], y = J[o + 1] - J[o - 2], z = J[o + 2] - J[o - 1], n = Math.hypot(x, y, z) || 1;
    x /= n; y /= n; z /= n;
    const body = i <= BODY, k = 1 - Math.exp(-dt * (body ? 5 - .3 * i : 1.1));
    x += (px - x) * k; y += (py - y) * k; z += (pz - z) * k; n = Math.hypot(x, y, z) || 1; x /= n; y /= n; z /= n;
    const limit = body ? .17 : .3, c = x * px + y * py + z * pz;
    if (c < Math.cos(limit)) {
      let qx = x - c * px, qy = y - c * py, qz = z - c * pz; const qn = Math.hypot(qx, qy, qz) || 1; qx /= qn; qy /= qn; qz /= qn;
      const cl = Math.cos(limit), sl = Math.sin(limit); x = px * cl + qx * sl; y = py * cl + qy * sl; z = pz * cl + qz * sl;
    }
    J[o] = J[o - 3] + x * len; J[o + 1] = J[o - 2] + y * len; J[o + 2] = J[o - 1] + z * len;
    px = x; py = y; pz = z;
  }
}

/** Advances the tank by `dt` seconds (keep it small: the caller steps at 1/120 s). */
export function stepTank(T: NightTank, dt: number) {
  T.time += dt;
  stepFish(T.fish[0], T.fish[1], T, dt); stepFish(T.fish[1], T.fish[0], T, dt);
  // now and then a fish lets a few bubbles go from its mouth
  for (const f of T.fish) {
    if (T.time < f.nextBubble) continue;
    const many = 1 + Math.floor(f.rnd() * 3);
    for (let n = 0; n < many; n++) T.bubbles.push({x: f.j[0] + (f.rnd() - .5) * .06, y: f.j[1] - n * .07, size: .9 + f.rnd() * 1.6, burst: .12 + .5 * f.rnd(), seed: f.rnd() * 100, age: -n * .25});
    f.nextBubble = T.time + 5 + 9 * f.rnd();
  }
  for (let i = T.bubbles.length - 1; i >= 0; i--) {
    const u = T.bubbles[i]; u.age += dt;
    if (u.age < 0) continue;
    u.y -= (.3 + .12 * u.size) * dt; u.x += Math.sin(u.age * 2.3 + u.seed) * .05 * dt;
    if (u.y < u.burst * T.h - .1) T.bubbles.splice(i, 1);
  }
}

/* ---------- shape ---------- */

/** Parts of the look that can be switched (in use: scales, veil, uneven, slim, fine, and eye 4 = the eye is drawn as its own glyph cells; the rest were trials): scales on the body, fins as see-through rays, uneven outlines, fewer filled cells, a deep-bodied long-tailed breed. */
export const LOOK = {scales: true, veil: true, uneven: true, sparse: false, breed: false, eye: 4, slim: false, shade: true, flow: true, fine: true};


/** Half height of the body along its length (0 nose .. 1 tail root), in body lengths. */
const DEPTH = [0, .085, .125, .155, .178, .195, .207, .214, .215, .211, .203, .192, .178, .162, .145, .127, .109, .091, .074, .060, .050];
const DORSAL = [.2, .3, .3, .26, .21, .16, .1];
function table(t: number[], x: number) {
  const n = t.length - 1, f = clamp(x, 0, 1) * n, i = Math.min(n - 1, Math.floor(f)), u = f - i;
  const p0 = t[Math.max(0, i - 1)], p1 = t[i], p2 = t[i + 1], p3 = t[Math.min(n, i + 2)];
  return p1 + .5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)));
}
// a plump, round body: deeper than a wild fish's
const halfH = (s: number) => (LOOK.breed ? 1.34 - .2 * s : LOOK.slim ? .98 : 1.22) * (s < .05 ? DEPTH[1] * Math.sqrt(Math.max(0, s) / .05) : table(DEPTH, s));
const halfW = (s: number) => halfH(s) * (.78 - .26 * s);
const midY = (s: number) => .035 * s * s - .02 * Math.sin(Math.PI * s) + (LOOK.breed ? .035 * Math.sin(Math.PI * Math.min(1, s * 1.5)) : 0);
const RINGS = [0, .012, .03, .06, .1, .15, .2, .26, .32, .38, .44, .5, .56, .62, .68, .74, .8, .86, .92, .97, 1];
const AROUND = 12;
const EYE = {s: .12, a: 1.3, r: .052};

// the chain at half-point steps, with the tail beat added: position, and the frame (along the body, up, sideways) at each
const NS = SEG * 2 + 1;
const SP = new Float64Array(NS * 3), ST = new Float64Array(NS * 3), SU = new Float64Array(NS * 3), SN = new Float64Array(NS * 3);
const fP = new Float64Array(3), fT = new Float64Array(3), fU = new Float64Array(3), fN = new Float64Array(3);
function frames() {
  for (let i = 0; i < NS; i++) {
    const a = Math.max(0, i - 1) * 3, b = Math.min(NS - 1, i + 1) * 3, o = i * 3;
    let x = SP[b] - SP[a], y = SP[b + 1] - SP[a + 1], z = SP[b + 2] - SP[a + 2], n = Math.hypot(x, y, z) || 1; x /= n; y /= n; z /= n;
    ST[o] = x; ST[o + 1] = y; ST[o + 2] = z;
    let ux = y * x, uy = y * y - 1, uz = y * z; n = Math.hypot(ux, uy, uz) || 1; ux /= n; uy /= n; uz /= n;       // screen-up, squared to the body
    SU[o] = ux; SU[o + 1] = uy; SU[o + 2] = uz;
    SN[o] = y * uz - z * uy; SN[o + 1] = z * ux - x * uz; SN[o + 2] = x * uy - y * ux;
  }
}
/** Sideways swing of the tail beat at `s` body lengths behind the nose (the tail fin runs on to about 2), in body lengths. */
function beat(s: number, phase: number, amp: number) {
  const env = s <= 1 ? .01 - .045 * s + .105 * s * s : .07 + .15 * (s - 1);
  return amp * env * Math.sin(phase - TAU * (.85 * Math.min(s, 1) + 1.1 * Math.max(0, s - 1)));
}
function buildSpine(f: NightFish, unit: number) {
  const J = f.j, SB = f.size * unit, amp = .2 + .85 * f.effort, droop = .1 * f.rest;
  for (let i = 0; i < NS; i++) {
    const a = i >> 1;
    for (let d = 0; d < 3; d++) {
      if (i & 1) { const p0 = J[Math.max(0, a - 1) * 3 + d], p1 = J[a * 3 + d], p2 = J[(a + 1) * 3 + d], p3 = J[Math.min(SEG, a + 2) * 3 + d]; SP[i * 3 + d] = (-p0 + 9 * p1 + 9 * p2 - p3) / 16 * unit; }
      else SP[i * 3 + d] = J[a * 3 + d] * unit;
    }
  }
  frames();
  for (let i = 0; i < NS; i++) {
    const s = i / (2 * BODY), o = i * 3, lat = beat(s, f.phase, amp) * SB;
    SP[o] += SN[o] * lat; SP[o + 1] += SN[o + 1] * lat; SP[o + 2] += SN[o + 2] * lat;
    if (s > 1) SP[o + 1] += droop * (s - 1) * (s - 1) * SB;        // a resting fish lets its tail hang
  }
  frames();
}
/** How far the body is banked into its turn (rad), for the frame being drawn. */
let bank = 0;
/** Frame of the chain at `q` points behind the nose, into fP, fT, fU, fN. */
function frameAt(q: number) {
  const f = clamp(q * 2, 0, NS - 1.001), i = Math.floor(f), u = f - i, o = i * 3;
  for (let d = 0; d < 3; d++) {
    fP[d] = SP[o + d] + (SP[o + 3 + d] - SP[o + d]) * u; fT[d] = ST[o + d] + (ST[o + 3 + d] - ST[o + d]) * u;
    fU[d] = SU[o + d] + (SU[o + 3 + d] - SU[o + d]) * u; fN[d] = SN[o + d] + (SN[o + 3 + d] - SN[o + d]) * u;
  }
  const r = bank * (1 - smooth((q - BODY * .8) / (BODY * .6)));
  if (r) { const c = Math.cos(r), sn = Math.sin(r); for (let d = 0; d < 3; d++) { const a = fU[d], b = fN[d]; fU[d] = a * c + b * sn; fN[d] = b * c - a * sn; } }
}

/* ---------- drawing a fish into samples ---------- */

/** Samples per glyph cell along each axis. */
const SS = 3;
let RW = 0, RH = 0;
let rZ = new Float32Array(0), rBody = new Float32Array(0), rFin = new Float32Array(0), rFinLight = new Float32Array(0), rFinSum = new Float32Array(0);
const V = new Float32Array(6 * 4096);
let vn = 0, pOx = 0, pOy = 0, pS = 1, pCx = 0, pCy = 0, pCz = 0, pDepth = 0;
/** Adds a point of the fish (px, z towards the viewer) with three values to carry across its triangles; nearer points are drawn a little larger. */
function vert(x: number, y: number, z: number, a: number, b: number, c: number) {
  const k = 1 + pDepth * (z - pCz), o = vn;
  V[o] = (pCx + (x - pCx) * k - pOx) * pS; V[o + 1] = (pCy + (y - pCy) * k - pOy) * pS; V[o + 2] = z; V[o + 3] = a; V[o + 4] = b; V[o + 5] = c;
  vn += 6; return o;
}
/**
 * Fills one triangle. Body: nearest surface wins; its values are shade, place along the body and angle round it (for
 * the eye and the gill cover). Fin: a thin sheet in front of the body (or beside it) adds to the veil there; its values
 * are how solid it is, the ray count across it, and its shade.
 */
function tri(fin: boolean, i0: number, i1: number, i2: number) {
  const x0 = V[i0], y0 = V[i0 + 1], x1 = V[i1], y1 = V[i1 + 1], x2 = V[i2], y2 = V[i2 + 1];
  const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  if (Math.abs(area) < 1e-5) return;
  const ax = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - .5)), bx = Math.min(RW - 1, Math.floor(Math.max(x0, x1, x2) - .5));
  const ay = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - .5)), by = Math.min(RH - 1, Math.floor(Math.max(y0, y1, y2) - .5));
  const inv = 1 / area;
  for (let y = ay; y <= by; y++) {
    const py = y + .5;
    for (let x = ax; x <= bx; x++) {
      const px = x + .5;
      const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv, w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv, w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const i = y * RW + x, z = w0 * V[i0 + 2] + w1 * V[i1 + 2] + w2 * V[i2 + 2];
      const a = w0 * V[i0 + 3] + w1 * V[i1 + 3] + w2 * V[i2 + 3], b = w0 * V[i0 + 4] + w1 * V[i1 + 4] + w2 * V[i2 + 4], c = w0 * V[i0 + 5] + w1 * V[i1 + 5] + w2 * V[i2 + 5];
      if (fin) {
        if (z < rZ[i] - 1) continue;
        const ray = .5 + .5 * Math.cos(TAU * b), fill = .8 * clamp((a - .4) * 2.2, 0, 1), solid = LOOK.veil ? Math.min(1, a * (fill + (1 - fill) * (ray * ray * 1.1 + .12))) : a * (.62 + .38 * Math.cos(TAU * b));
        rFin[i] = 1 - (1 - rFin[i]) * (1 - solid); rFinLight[i] += solid * c; rFinSum[i] += solid;
        continue;
      }
      if (z <= rZ[i]) continue;
      let g = a;
      if (b < .34) {
        const side = c < Math.PI ? c : TAU - c;
        const kind = LOOK.eye, er = kind === 4 ? 1e-4 : kind === 1 ? .034 : kind === 2 ? .04 : kind === 3 ? .03 : EYE.r;
        const es = (b - EYE.s) / er, ea = (side - EYE.a) * .11 / er, d2 = es * es + ea * ea;
        if (d2 < 1) g *= kind === 1 ? .12 : kind === 3 ? .5 : es < -.15 && ea < -.15 ? 1.1 : .14;        // the eye: dark, with a catch-light unless it is the plain small one
        else if (d2 < 2.1 && kind === 0) g = Math.max(g, 1.04);                                           // the large eye has a bright ring
        else if (side > .75 && side < 2.5 && Math.abs(b - (.25 + .045 * Math.cos((side - 1.6) * 1.5))) < .009) g *= .85;   // edge of the gill cover
      }
      if (LOOK.scales) {
        const side = c < Math.PI ? c : TAU - c;
        g *= 1 + .19 * Math.sin(TAU * 13 * b + 3 * Math.sin(side * 6)) * Math.sin(side * 7 + 1);   // rows of scales
        g *= side < .4 ? .8 : side > 2.3 ? .86 : 1;                                             // a darker ridge along the back, a softer belly
        if (Math.abs(side - 1.55 - .25 * b) < .05 && b > .3) g *= .84;                           // the line along the flank
      }
      rZ[i] = z; rBody[i] = g;
    }
  }
}
function quads(fin: boolean, first: number, across: number, along: number) {
  for (let j = 0; j < across - 1; j++) for (let k = 0; k < along - 1; k++) {
    const a = first + (j * along + k) * 6, b = a + 6, c = a + along * 6, d = c + 6;
    tri(fin, a, b, c); tri(fin, b, d, c);
  }
}

// light: from above and a little in front; `HALF` is the direction halfway to the viewer, for the gold's glint
const LIGHT = [.251, -.724, .643], HALF = [.138, -.399, .906];

/** Draws one fish into the sample buffer, and averages it into the glyph cells `light` (kept under anything nearer drawn later). */
/** Eyes that face the viewer in the frame being drawn: x, y, radius (px) and how squarely each faces. */
export const eyes: number[] = [];
function drawFish(f: NightFish, L: NightLayout, light: Float32Array, dim: number, tint?: Float32Array) {
  const {cell, cols, rows, unit} = L, J = f.j, SB = f.size * unit;
  // the cells it may reach
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i <= SEG; i++) { const x = J[i * 3] * unit, y = J[i * 3 + 1] * unit; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const reach = SB * .95;
  const c0 = Math.max(0, Math.floor((x0 - reach) / cell)), c1 = Math.min(cols - 1, Math.ceil((x1 + reach) / cell));
  const r0 = Math.max(0, Math.floor((y0 - reach) / cell)), r1 = Math.min(rows - 1, Math.ceil((y1 + reach) / cell));
  if (c1 < c0 || r1 < r0) return;
  RW = (c1 - c0 + 1) * SS; RH = (r1 - r0 + 1) * SS;
  const n = RW * RH;
  if (rZ.length < n) { rZ = new Float32Array(n); rBody = new Float32Array(n); rFin = new Float32Array(n); rFinLight = new Float32Array(n); rFinSum = new Float32Array(n); }
  rZ.fill(-1e9, 0, n); rBody.fill(0, 0, n); rFin.fill(0, 0, n); rFinLight.fill(0, 0, n); rFinSum.fill(0, 0, n);
  pOx = c0 * cell; pOy = r0 * cell; pS = SS / cell; pDepth = .1 / unit;
  pCx = J[15] * unit; pCy = J[16] * unit; pCz = 0;

  buildSpine(f, unit);
  bank = clamp(f.yawRate * .32, -.28, .28);
  const amp = .2 + .85 * f.effort, phase = f.phase, glide = clamp(f.speed / (CRUISE * f.size), 0, 1);

  // body: rings of points round the chain
  vn = 0;
  for (let k = 0; k < RINGS.length; k++) {
    const s = RINGS[k]; frameAt(s * BODY);
    const h = halfH(s) * SB, wd = halfW(s) * SB, mid = midY(s) * SB, slope = (halfH(s + .012) - halfH(Math.max(0, s - .012))) / (s < .012 ? s + .012 : .024);
    for (let m = 0; m <= AROUND; m++) {
      const a = m / AROUND * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const x = fP[0] + fU[0] * (mid + h * ca) + fN[0] * wd * sa, y = fP[1] + fU[1] * (mid + h * ca) + fN[1] * wd * sa, z = fP[2] + fU[2] * (mid + h * ca) + fN[2] * wd * sa;
      // which way the skin faces there
      const eu = ca * .78, en = sa;
      let nx = fU[0] * eu + fN[0] * en - fT[0] * slope, ny = fU[1] * eu + fN[1] * en - fT[1] * slope, nz = fU[2] * eu + fN[2] * en - fT[2] * slope;
      const nn = Math.hypot(nx, ny, nz) || 1; nx /= nn; ny /= nn; nz /= nn;
      const lit = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]), glint = Math.pow(Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]), 14);
      vert(x, y, z, LOOK.shade ? (.4 + .44 * lit + .42 * glint) * (.66 + .34 * Math.max(0, nz)) : (.6 + .28 * lit + .34 * glint) * (.78 + .22 * Math.max(0, nz)), s, a);
    }
  }
  quads(false, 0, RINGS.length, AROUND + 1);
  // an eye of a fish behind this one is hidden where this one's body covers it
  for (let i = eyes.length - 4; i >= 0; i -= 4) {
    const sx = Math.floor((eyes[i] - pOx) * pS), sy = Math.floor((eyes[i + 1] - pOy) * pS);
    if (sx >= 0 && sy >= 0 && sx < RW && sy < RH && rBody[sy * RW + sx] > 0) eyes.splice(i, 4);
  }
  frameAt(EYE.s * BODY);
  for (const sgn of [-1, 1]) {
    const ca = Math.cos(EYE.a), sa = Math.sin(EYE.a) * sgn, facing = fU[2] * ca * .78 + fN[2] * sa;
    if (facing < .3) continue;
    const up = (midY(EYE.s) + halfH(EYE.s) * ca) * SB, out = halfW(EYE.s) * sa * SB, z = fP[2] + fU[2] * up + fN[2] * out, k = 1 + pDepth * (z - pCz);
    eyes.push(pCx + (fP[0] + fU[0] * up + fN[0] * out - pCx) * k, pCy + (fP[1] + fU[1] * up + fN[1] * out - pCy) * k, .034 * SB * k, facing);
  }

  // fins: fans of rays; each is a small grid of points, drawn after the body so the body hides what is behind it
  const fan = (rays: number, steps: number, at: (u: number, v: number, j: number) => void) => {
    const first = vn;
    for (let j = 0; j < rays; j++) for (let k = 0; k < steps; k++) at(j / (rays - 1), k / (steps - 1), j);
    quads(true, first, rays, steps);
  };
  const lean = -f.yawRate * .07;
  const rag = (j: number, k: number) => LOOK.uneven ? .8 + .22 * hash(j * 3.1 + k, f.id * 5 + 2) : 1, big = LOOK.breed ? 1.22 : 1, tailBig = big * (LOOK.flow ? 1.36 : 1), dorsalBig = big * (LOOK.flow ? 1.12 : 1);
  // dorsal fin: a tall sail that leans back and ripples behind the body's wave
  vn = 0;
  fan(13, 6, (u, v, j) => {
    const s = .3 + .48 * u; frameAt(s * BODY);
    const top = (midY(s) + halfH(s) * .9) * SB, len = table(DORSAL, u) * SB * v * rag(j, 1) * dorsalBig * (1 - .14 * glide * (1 - f.rest)), tilt = .1 + 1.0 * u + .4 * v;
    const up = top + len * Math.cos(tilt), back = len * Math.sin(tilt), out = (.05 * Math.sin(phase - TAU * .85 * s - 1.5 * v) * amp + lean) * v * v * SB;
    vert(fP[0] + fU[0] * up + fT[0] * back + fN[0] * out, fP[1] + fU[1] * up + fT[1] * back + fN[1] * out, fP[2] + fU[2] * up + fT[2] * back + fN[2] * out, .8 * (1 - .5 * v * v), j, .7);
  });
  // tail fin: two veils side by side, joined at the root; each a forked fan whose rays trail along the chain
  for (const side of [-1, 1]) {
    vn = 0;
    fan(LOOK.veil ? 13 : 17, 8, (u, v, j) => {
      const al = -.95 + 1.85 * u, lobes = .4 + .42 * Math.exp(-(((al - .5) / .34) ** 2)) + .42 * Math.exp(-(((al + .5) / .34) ** 2)) - .1 * Math.exp(-((al / .22) ** 2));
      const r = lobes * (1 - .5 * smooth((Math.abs(al) - .68) / .26)) * v * rag(j, 7 + side) * tailBig * (LOOK.uneven ? (al > 0 ? 1.12 : .9) : 1);                                  // distance out along the ray, in body lengths
      frameAt(BODY + BODY * r * Math.cos(al));
      const up = (midY(1) + r * Math.sin(al) - (.03 + .07 * (1 - glide)) * r * r + .025 * r * Math.sin(phase - 4.5 * r - al + side) * amp) * SB;
      const out = (side * r * (.05 + .1 * (.5 - .5 * Math.sin(al))) + .055 * r * Math.sin(phase - TAU * (.85 + 1.1 * r * Math.cos(al)) - .9 * al - .7 * side) * amp + lean * r * r) * SB;
      vert(fP[0] + fU[0] * up + fN[0] * out, fP[1] + fU[1] * up + fN[1] * out, fP[2] + fU[2] * up + fN[2] * out, .78 * (1 - .6 * v * v) * (v > .99 ? .6 : 1), j, .68);
    });
  }
  for (const side of [-1, 1]) {
    // pectoral fins: small fans that paddle, most when the fish is resting
    vn = 0;
    const swing = .22 + .3 * f.rest + .5 * f.brake + (.14 + .34 * f.rest) * Math.sin(f.paddle + side * 1.3), cb = Math.cos(swing), sb = Math.sin(swing) * side;
    fan(6, 4, (u, v, j) => {
      const s = .255; frameAt(s * BODY);
      const a = side * (Math.PI / 2 + .6), h = (midY(s) + halfH(s) * Math.cos(a) * .92) * SB, wd = halfW(s) * Math.sin(a) * .92 * SB;
      const g = .1 + 1.05 * u + .25 * v, len = .2 * (.72 + .28 * Math.sin(Math.PI * u)) * SB * v;
      const back = len * Math.cos(g) * cb, up = h - len * Math.sin(g), out = wd + len * Math.cos(g) * sb;
      vert(fP[0] + fT[0] * back + fU[0] * up + fN[0] * out, fP[1] + fT[1] * back + fU[1] * up + fN[1] * out, fP[2] + fT[2] * back + fU[2] * up + fN[2] * out, .7 * (1 - .4 * v * v), j, .66);
    });
    // pelvic fins: a pair hanging under the belly, trailing back
    vn = 0;
    fan(6, 5, (u, v, j) => {
      const s = .47; frameAt(s * BODY);
      const a = side * (Math.PI - .32), h = (midY(s) + halfH(s) * Math.cos(a) * .9) * SB, wd = halfW(s) * Math.sin(a) * .9 * SB;
      const g = .5 + .75 * u - .3 * v * glide, len = .27 * (.68 + .32 * Math.sin(Math.PI * u)) * SB * v;
      const out = wd + side * len * .28 + .04 * Math.sin(phase - TAU * .85 * s - 2 * v) * amp * v * SB;
      vert(fP[0] + fT[0] * len * Math.cos(g) + fU[0] * (h - len * Math.sin(g)) + fN[0] * out, fP[1] + fT[1] * len * Math.cos(g) + fU[1] * (h - len * Math.sin(g)) + fN[1] * out, fP[2] + fT[2] * len * Math.cos(g) + fU[2] * (h - len * Math.sin(g)) + fN[2] * out, .72 * (1 - .45 * v * v), j, .66);
    });
    // anal fins: a small pair under the tail root
    vn = 0;
    fan(6, 4, (u, v, j) => {
      const s = .7 + .1 * u; frameAt(s * BODY);
      const h = (midY(s) - halfH(s) * .88) * SB, g = .45 + .55 * u - .25 * v * glide, len = .2 * (.6 + .4 * Math.sin(Math.PI * (.15 + .85 * u))) * SB * v;
      const out = side * (halfW(s) * .25 * SB + len * .22) + .04 * Math.sin(phase - TAU * .85 * s - 2 * v) * amp * v * SB;
      vert(fP[0] + fT[0] * len * Math.cos(g) + fU[0] * (h - len * Math.sin(g)) + fN[0] * out, fP[1] + fT[1] * len * Math.cos(g) + fU[1] * (h - len * Math.sin(g)) + fN[1] * out, fP[2] + fT[2] * len * Math.cos(g) + fU[2] * (h - len * Math.sin(g)) + fN[2] * out, .72 * (1 - .45 * v * v), j, .66);
    });
  }

  // samples to cells: the fish covers what was there in proportion to how much of the cell it fills
  const per = 1 / (SS * SS);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    let sum = 0, cover = 0, fins = 0;
    for (let sy = 0; sy < SS; sy++) {
      let i = ((r - r0) * SS + sy) * RW + (c - c0) * SS;
      for (let sx = 0; sx < SS; sx++, i++) {
        const body = rBody[i], veil = rFin[i];
        if (body <= 0 && veil <= 0) continue;
        const fl = veil > 0 ? rFinLight[i] / rFinSum[i] : 0;
        sum += body > 0 ? body * (1 - .8 * veil) + fl * veil * .9 : fl * veil;
        fins += body > 0 ? veil * .5 : veil;
        cover += body > 0 ? 1 : veil;
      }
    }
    if (cover <= 0) continue;
    const k = r * cols + c;
    light[k] = light[k] * (1 - cover * per) + sum * per * dim;
    if (tint) tint[k] = tint[k] * (1 - cover * per) + fins * per;
  }
}

/** Brightness of every glyph cell (0 dark .. about 1.1 glint) for the tank as it is now; far fish first. */
export function tankLight(T: NightTank, L: NightLayout, light: Float32Array, tint?: Float32Array) {
  light.fill(0); tint?.fill(0); eyes.length = 0;
  const order = [...T.fish].sort((a, b) => a.j[BODY * 3 / 2 + 2] - b.j[BODY * 3 / 2 + 2]);
  order.forEach((f, n) => drawFish(f, L, light, n === 0 ? .9 : 1, tint));
  return light;
}

/* ---------- drawing the cells ---------- */

const RAMP = ["'", '`', ':', ';', '!', 't', 'o', 'S', 'X', '%', '8', '#', '@'];
/** The tank as plain text, one glyph per cell (for looking at shapes without a browser). */
export function tankText(T: NightTank, L: NightLayout) {
  const light = tankLight(T, L, new Float32Array(L.cols * L.rows)), lines: string[] = [];
  for (let r = 0; r < L.rows; r++) { let s = ''; for (let c = 0; c < L.cols; c++) { const v = light[r * L.cols + c]; s += v < .05 ? ' ' : RAMP[clamp(Math.round(v * 12.5 - .5), 0, RAMP.length - 1)]; } lines.push(s.replace(/\s+$/, '')); }
  return lines.join('\n');
}

const SHEET = '#050505', GRID_DOT = 'rgba(214,180,110,.05)';
function sheetCell(cell: number) {
  const c = document.createElement('canvas'); c.width = c.height = Math.max(2, Math.round(cell));
  const x = c.getContext('2d');
  if (x) { x.fillStyle = GRID_DOT; x.fillRect(Math.floor(c.width / 2), Math.floor(c.width / 2), 1, 1); }
  return c;
}
const FONT = 'ui-monospace,"SFMono-Regular",Menlo,monospace';
/** Gold from deep amber (dim fins) through rich gold to the pale glint. */
const BODY_GOLD = [[214, 160, 72], [238, 190, 96], [250, 218, 138], [255, 244, 208]], FIN_GOLD = [[226, 138, 58], [244, 164, 74], [252, 192, 104], [255, 226, 170]];   // the dim end lifted: the fish looked blackish on a dark screen
function gold(q: number, fin = 0) {
  const stops = fin > .5 ? FIN_GOLD : BODY_GOLD, f = clamp(q, 0, 1) * 3, i = Math.min(2, Math.floor(f)), u = f - i, a = stops[i], b = stops[i + 1];
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * u)},${Math.round(a[1] + (b[1] - a[1]) * u)},${Math.round(a[2] + (b[2] - a[2]) * u)})`;
}
/** Characters carry the silhouette and light without opaque tiles beneath them. */
export function drawNightCells(ctx: CanvasRenderingContext2D, light: Float32Array, L: NightLayout, time: number, tint?: Float32Array) {
  const {cell: P, cols, rows} = L, opacity=ctx.globalAlpha;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.max(4.5,P * .94).toFixed(1)}px ${FONT}`;
  for (let row=0;row<rows;row++) for(let col=0;col<cols;col++) {
    const k=row*cols+col,v=light[k];if(v<.045)continue;
    const fin=tint?(tint[k]/Math.max(v,.01)>.55?1:0):0;
    const glint=.025*Math.sin(time*.12+col*.13+row*.07);
    // the dim cells (thin fins, the shaded belly) are lifted most: nothing on the fish reads as black
    const lit=clamp(v,0,1)**.72;
    ctx.fillStyle=gold(clamp(.3+.7*lit+glint,0,1),fin);
    ctx.globalAlpha=opacity*(.8+.2*Math.sqrt(lit));
    ctx.fillText(asciiCell(v),col*P+P/2,row*P+P/2);
  }
  ctx.globalAlpha=opacity;
}

/** The eyes, as cells of the glyph grid like the rest of the fish: one dark cell holding a dim ring glyph (a small dark eye, with no white in it). */
function drawEyes(ctx: CanvasRenderingContext2D, L: NightLayout) {
  const P = L.cell, pad = Math.max(.5, P * .07);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i < eyes.length; i += 4) {
    const n = 1, side = n * P;
    const x = Math.round(eyes[i] / P - n / 2) * P, y = Math.round(eyes[i + 1] / P - n / 2) * P;
    ctx.fillStyle = '#120a03'; ctx.beginPath(); ctx.roundRect(x + pad, y + pad, side - 2 * pad, side - 2 * pad, P * .2 * n); ctx.fill();
    ctx.font = `700 ${Math.max(5, Math.round(side * .86))}px ${FONT}`; ctx.fillStyle = '#8f6632';
    ctx.fillText('o', x + side / 2, y + side / 2 + .5);
  }
}

/** Specks adrift in the dark water: faint glyphs that wander slowly and twinkle, behind the fish. */
function drawSpecks(ctx: CanvasRenderingContext2D, w: number, h: number, L: NightLayout, light: Float32Array, time: number, seed: number) {
  const count = Math.round(clamp(w * h / 16000, 18, 90)), P = L.cell;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `700 ${Math.max(5, Math.round(P * .8))}px ${FONT}`;
  for (let i = 0; i < count; i++) {
    const a = hash(i, seed * 91 + 1), b = hash(i, seed * 91 + 2), c = hash(i, seed * 91 + 3);
    const x = ((a * w + time * (2 + 5 * c) + Math.sin(time * .21 + i) * 14) % (w + 40) + w + 40) % (w + 40) - 20;
    const y = ((b * h - time * (1 + 3 * a) + Math.cos(time * .17 + i * 1.7) * 10) % (h + 40) + h + 40) % (h + 40) - 20;
    const col = Math.floor(x / P), row = Math.floor(y / P);
    if (col >= 0 && row >= 0 && col < L.cols && row < L.rows && light[row * L.cols + col] > .04) continue;
    const alpha = (.1 + .2 * c) * (.6 + .4 * Math.sin(time * (.4 + a) + i * 2.1));
    ctx.fillStyle = `rgba(214,176,108,${Math.max(0, alpha).toFixed(3)})`;
    ctx.fillText(c < .3 ? "'" : c < .55 ? '.' : c < .8 ? ':' : 'o', x, y);
  }
}

/** The night tank itself: a line of sand, and water plants swaying in the corners. */
function drawScenery(ctx: CanvasRenderingContext2D, w: number, h: number, L: NightLayout, time: number, seed: number) {
  const P = L.cell, mobile = L.mobile;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = `700 ${Math.max(5, Math.round(P * .82))}px ${FONT}`;
  // sand
  const floor = (L.rows - 2) * P;
  for (let col = 0; col < L.cols; col++) {
    const r = hash(col, seed * 53 + 20);
    if (r > .62) continue;
    ctx.fillStyle = `rgba(170,128,62,${(.22 + .4 * r).toFixed(2)})`;
    ctx.fillText(r < .2 ? '.' : r < .36 ? ':' : r < .5 ? '_' : 'o', col * P + P / 2, floor + P / 2 + (r < .3 ? 0 : P * .2));
  }
  // plants: stalks of glyphs, leaning with a slow current
  const stalks = mobile ? 12 : 24;
  for (let i = 0; i < stalks; i++) {
    const tuft = Math.floor(i / 3), r1 = hash(tuft, seed * 53 + 11), r2 = hash(i, seed * 53 + 12), left = tuft % 2 === 0;
    const x0 = (left ? w * (.02 + .16 * r1) : w * (.98 - .16 * r1)) + (i % 3 - 1) * P * 2.2, rows = Math.round(h * (mobile ? .07 + .11 * r2 : .1 + .2 * r2) / P);
    let prev = Math.round(x0 / P);
    for (let k = 0; k < rows; k++) {
      const u = k / rows, col = Math.round((x0 + Math.sin(time * .45 + i * 1.7 + u * 2.4) * P * (.3 + 3 * u * u)) / P), d = col - prev; prev = col;
      const x = col * P + P / 2, y = floor - k * P + P / 2, a = (.85 - .4 * u) * (.7 + .3 * r2);
      ctx.fillStyle = `rgba(158,118,54,${a.toFixed(2)})`;
      ctx.fillText(d > 0 ? '/' : d < 0 ? '\\' : k % 3 === 1 ? (i % 2 ? ')' : '(') : '|', x, y);
      if (k > 0 && k % 2 === 0) { ctx.fillStyle = `rgba(158,118,54,${(a * .6).toFixed(2)})`; ctx.fillText((k + i) % 2 ? '}' : '{', x + ((k + i) % 2 ? P : -P), y); }
    }
  }
}

/** Gold bubbles at `time`: short streams rising from the bottom, wobbling, each bubble bursting at its own height. */
function streamBubbles(time: number, w: number, h: number, seed: number, P: number, out: BubbleList) {
  const mobile = w < 768, emitters = mobile ? 2 : 3;
  for (let e = 0; e < emitters; e++) {
    const period = 6 + 5 * hash(seed * 77 + e, 1), off = period * hash(seed * 77 + e, 2), now = Math.floor((time + off) / period);
    for (let k = now - 4; k <= now; k++) {
      const start = k * period - off, rk = (j: number) => hash(seed * 77 + e * 31 + k * 7.3, j);
      const x0 = w * (.06 + .88 * rk(1)), count = 5 + Math.floor(9 * rk(2));
      let tb = start;
      for (let j = 0; j < count; j++) {
        const rb = (q: number) => hash(seed * 77 + e * 31 + k * 7.3 + j * 1.91, q);
        tb += .15 + .35 * rb(1);
        const age = time - tb;
        if (age < 0) break;
        const size = rb(2) < .18 ? 3 : rb(2) < .55 ? 2 : 1, rise = (mobile ? 34 : 46) * (.8 + .35 * size + .3 * rb(3));
        const y = h + P - age * rise, burst = h * (.12 + .55 * rb(4));
        if (y < burst || y > h + P) continue;
        const look = burstLook((y - burst) / (h * .08));
        addBubble(out, x0 + Math.sin(age * (1.6 + rb(5)) + j) * P * (1 + size * .4) + (rb(6) - .5) * P * 4, y, size * look.scale, look.alpha);
      }
    }
  }
}

/** Home background of the 夜の水槽と金魚 design. */
export function startGoldfishNight(canvas: HTMLCanvasElement, options: {seed?: number; manual?: boolean} = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const seed = Math.round((options.seed ?? Math.random()) * 1000) / 1000, STEP = 1 / 120, WARM = 5;
  let raf = 0, last = 0, time = 0, disposed = false, onScreen = true, sheet: HTMLCanvasElement | null = null;
  let tank: NightTank | null = null, light = new Float32Array(0), tint = new Float32Array(0);
  const bubbles: BubbleList = createBubbles();
  /** Brings the tank to `seconds` of swimming (a few seconds are swum before the first frame, so the fish are already under way). */
  function advance(L: NightLayout, w: number, h: number, seconds: number) {
    if (!tank || tank.time > seconds + WARM + STEP) tank = createTank(w, h, L.unit, seed);
    resizeTank(tank, w, h, L.unit);
    const steps = Math.min(120 * 600, Math.floor((seconds + WARM - tank.time) / STEP));
    for (let n = 0; n < steps; n++) stepTank(tank, STEP);
    return tank;
  }
  function draw() {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1;
    ctx.fillStyle = SHEET; ctx.fillRect(0, 0, w, h);
    const L = nightLayout(w, h);
    if (!sheet || sheet.width !== Math.round(L.cell)) sheet = sheetCell(L.cell);
    const pattern = ctx.createPattern(sheet, 'repeat');
    if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, w, h); }
    const T = advance(L, w, h, motion.matches && !options.manual ? 0 : time);
    if (light.length !== L.cols * L.rows) { light = new Float32Array(L.cols * L.rows); tint = new Float32Array(L.cols * L.rows); }
    tankLight(T, L, light, tint);
    drawScenery(ctx, w, h, L, T.time, seed);
    drawSpecks(ctx, w, h, L, light, T.time, seed);
    drawNightCells(ctx, light, L, T.time, tint);
    drawEyes(ctx, L);
    bubbles.count = 0;
    streamBubbles(T.time, w, h, seed, L.cell, bubbles);
    for (const u of T.bubbles) { if (u.age < 0) continue; const look = burstLook((u.y - u.burst * T.h) / .35); addBubble(bubbles, u.x * L.unit, u.y * L.unit, u.size * look.scale, look.alpha * smooth(u.age * 3)); }
    drawBubbles(ctx, bubbles, L.cell, light, L.cols, L.rows, [120, 84, 30], [248, 212, 136]);
    canvas.dataset.fishTime = time.toFixed(2);
    canvas.dataset.fish = T.fish.map(f => `${(f.j[BODY * 3] * L.unit).toFixed(0)},${(f.j[BODY * 3 + 1] * L.unit).toFixed(0)}`).join(';');   // tail root of each fish, px
  }
  function tick(now: number) { raf = 0; if (disposed || document.hidden || !onScreen || motion.matches) return; if (last) time += frameStep((now - last) / 1000); last = now; draw(); raf = requestAnimationFrame(tick); }
  function schedule() { cancelAnimationFrame(raf); raf = 0; last = 0; if (disposed || document.hidden || !onScreen || options.manual) return; if (motion.matches) draw(); else raf = requestAnimationFrame(tick); }
  const observer = new ResizeObserver(draw); observer.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(es => { onScreen = es.some(e => e.isIntersecting); schedule(); }) : null; io?.observe(canvas);
  motion.addEventListener('change', schedule); document.addEventListener('visibilitychange', schedule);
  // the fish come to look where the pointer rests; a touch or click calls them at once
  const point = (e: PointerEvent) => {
    if (!tank || options.manual) return;
    const r = canvas.getBoundingClientRect(), unit = nightLayout(r.width, r.height).unit, down = e.type === 'pointerdown';
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    tank.lure = {x: (e.clientX - r.left) / unit, y: (e.clientY - r.top) / unit, until: tank.time + (down ? 9 : 5)};
    if (down) for (const f of tank.fish) f.until = Math.min(f.until, tank.time + .4 + f.id * .8);
  };
  window.addEventListener('pointermove', point, {passive: true}); window.addEventListener('pointerdown', point, {passive: true});
  draw(); schedule();
  return {
    renderAt(t: number) { time = t; draw(); },
    destroy() { disposed = true; cancelAnimationFrame(raf); observer.disconnect(); io?.disconnect(); motion.removeEventListener('change', schedule); document.removeEventListener('visibilitychange', schedule); window.removeEventListener('pointermove', point); window.removeEventListener('pointerdown', point); },
  };
}

/** A card uses the tank's procedural fish and flexible spine, rather than the retired LED reference model. */
export function createNightCardPainter() {
  const fish = createTank(500, 300, 100, .5).fish[0];
  let light = new Float32Array(0), tint = new Float32Array(0);
  return (ctx: CanvasRenderingContext2D, w: number, h: number, p: import('./homeCardVisitor').VisitorPose) => {
    const cell = Math.max(2.2, Math.min(3, p.length / 38)), unit = p.length / 1.85;
    const L: NightLayout = {cell, cols: Math.ceil(w / cell) + 1, rows: Math.ceil(h / cell) + 1, unit, mobile: true};
    if (light.length !== L.cols * L.rows) { light = new Float32Array(L.cols * L.rows); tint = new Float32Array(light.length); }
    light.fill(0); tint.fill(0); eyes.length = 0;
    fish.yaw = Math.atan2(Math.sin(p.heading) * .65, Math.cos(p.heading));
    fish.yawRate = p.turn; fish.phase = p.phase; fish.effort = p.effort; fish.speed = CRUISE; fish.rest = 0;
    const pitch = -.45 * Math.sin(p.heading), cy = Math.cos(fish.yaw), sy = Math.sin(fish.yaw);
    fish.j[0] = p.x / unit + .5 * cy; fish.j[1] = p.y / unit - .5 * Math.sin(pitch); fish.j[2] = .5 * sy;
    for (let i = 1; i <= SEG; i++) {
      const a = fish.yaw - p.turn * .3 * (i / SEG) ** 2, d = 1 / BODY;
      fish.j[i * 3] = fish.j[i * 3 - 3] - Math.cos(a) * Math.cos(pitch) * d;
      fish.j[i * 3 + 1] = fish.j[i * 3 - 2] + Math.sin(pitch) * d;
      fish.j[i * 3 + 2] = fish.j[i * 3 - 1] - Math.sin(a) * Math.cos(pitch) * d;
    }
    drawFish(fish, L, light, 1, tint);
    drawNightCells(ctx,light,L,p.time,tint);
    drawEyes(ctx,L);
  };
}
