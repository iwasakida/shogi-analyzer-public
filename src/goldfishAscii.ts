import {frameStep} from './frameStep';
import {addBubble, burstLook, createBubbles, drawBubbles, type BubbleList} from './bubbles';
import {startFishCard} from './fishFrameScene';
import {drawGoldfish} from './goldfishBody';

/**
 * "夜の水槽と金魚" (black water, golden fish): the two goldfish of the reference film, drawn as text in the style of the
 * ASCII sharks. The film is an LED-dot picture; every dot of every frame was read as a brightness 0..15, and the two
 * fish were cut apart, so each is a small film of its own, keeping the eye, the streaks of the body and the fin rays.
 *
 * Upper fish: its film is the whole turn of the reference, about 7 s, from swimming right, twisting toward the viewer,
 * to swimming away to the left (the first 2.7 s from the LED dots, the rest read from a recording of the reference
 * film). It cruises with its tail beating on the first frame (facing right) or that frame read mirrored (facing left); a turn
 * plays the film forward (right to left) or forward and mirrored (left to right), slowing to a stop as it faces the viewer and
 * swimming off the new way. Now and then it swims out of the screen and comes back from either
 * side. Lower fish: beats its long tail while crossing the screen, leaves it, and comes back later (it is only ever
 * turned round off screen). Bubbles rise from the bottom in small streams, as in the film.
 */

interface FishFilmData { name: string; faceRight: boolean; cols: number; rows: number; pivot: [number, number]; frames: string[]; fps?: number; frontal?: number }
interface TextFrames { fps: number; fish: FishFilmData[] }
interface FishFilm { name: string; faceRight: boolean; cols: number; rows: number; pivot: [number, number]; frames: Uint8Array[]; fps?: number; frontal?: number; anchors: Float32Array }

let data: {fps: number; fish: FishFilm[]} | null = null;
let loading: Promise<void> | null = null;
function decode(b64: string, n: number) {
  const bin = atob(b64), out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < bin.length && o < n; i++) {
    const v = bin.charCodeAt(i);
    if (v === 0) { o += bin.charCodeAt(++i); continue; }
    out[o++] = v;
  }
  return out;
}
/**
 * Where the body is in each frame of a film (the centre of its bright cells, smoothed over neighbouring frames). The
 * fish drifts a little inside the recorded film; drawing every frame with its body at the same point leaves only the
 * course it swims on screen, so playing the film never pushes the fish back and forth.
 */
function bodyAnchors(cols: number, frames: Uint8Array[]) {
  const raw = frames.map(fr => {
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < fr.length; i++) if (fr[i] >= 10) { sx += i % cols; sy += Math.floor(i / cols); n++; }
    return n ? [sx / n + .5, sy / n + .5] : [cols / 2, fr.length / cols / 2];
  });
  const out = new Float32Array(frames.length * 2), R = 4;
  for (let k = 0; k < frames.length; k++) {
    let ax = 0, ay = 0, wsum = 0;
    for (let d = -R; d <= R; d++) { const q = Math.max(0, Math.min(frames.length - 1, k + d)), wgt = R + 1 - Math.abs(d); ax += raw[q][0] * wgt; ay += raw[q][1] * wgt; wsum += wgt; }
    out[2 * k] = ax / wsum; out[2 * k + 1] = ay / wsum;
  }
  return out;
}
function parse(d: TextFrames) {
  return {fps: d.fps, fish: d.fish.map(f => {
    const frames = f.frames.map(s => decode(s, f.cols * f.rows));
    return {...f, frames, anchors: bodyAnchors(f.cols, frames)};
  })};
}
/** The body's position in film cells at fractional frame `frame`. */
export function anchorAt(index: number, frame: number, mirror = false): [number, number] {
  const f = data!.fish[index], n = f.frames.length - 1, c = Math.max(0, Math.min(n, frame)), a = Math.floor(c), b = Math.min(n, a + 1), k = c - a;
  const x = f.anchors[2 * a] * (1 - k) + f.anchors[2 * b] * k;
  return [mirror ? f.cols - x : x, f.anchors[2 * a + 1] * (1 - k) + f.anchors[2 * b + 1] * k];
}
/** The film data is a separate chunk, loaded only for this design. */
export function loadTextFrames(): Promise<void> {
  if (data) return Promise.resolve();
  // a failed load is forgotten, so the next call tries again instead of keeping the rejected promise forever
  if (!loading) loading = import('./goldfishTextFrames.json').then(m => { data = parse((m.default ?? m) as unknown as TextFrames); courses.clear(); sides.clear(); }).catch(error => { loading = null; throw error; });
  return loading;
}
/** For tests (Node): use already-parsed film data. */
export function setTextFrames(d: TextFrames) { data = parse(d); courses.clear(); sides.clear(); passesByKey.clear(); }

/** Playback speed of the lower fish's film, and the length of one forward-and-back cycle in seconds. */
export const SPEED = .6;
const lastFrame = () => data ? data.fish[1].frames.length - 1 : 0;
export function cycleSeconds() { return data ? 2 * lastFrame() / data.fps / SPEED : 0; }

/** Film position (fractional frame) at `time`: forward then back, easing into each end so it never jerks. */
export function filmFrame(time: number) {
  if (!data) return 0;
  const n = lastFrame(), T = cycleSeconds(), u = ((time % T) + T) % T / T;
  return n * (1 - Math.cos(2 * Math.PI * u)) / 2;
}

/**
 * The lower fish keeps beating its tail in one direction: a stretch of its film is played over and over, and the end of the
 * stretch is blended into the frames before its start, so the stroke is never run backwards. (The film has no exact loop:
 * these frames, 38..54, were the closest match to each other found in it.)
 */
export const LOOP = {a: 38, length: 16, blend: 6};
/** Frame of the lower fish's loop at `time`, with the frame to blend into it and by how much (0 outside the blend). */
export function loopFrame(time: number, fps = data?.fps ?? 22.857) {
  const L = LOOP.length, u = (((time * fps * SPEED) % L) + L) % L, frame = LOOP.a + u;
  const w = smooth((u - (L - LOOP.blend)) / LOOP.blend);
  return {frame, alt: frame - L, altW: w};
}
/** Seconds of one pass through the lower fish's loop: the period of its tail beat. */
export const loopSeconds = (fps = 22.857) => LOOP.length / (fps * SPEED);

/**
 * Light of every cell of one fish's film at fractional frame `frame` (0..15), blended between neighbouring frames, and with
 * frame `alt` by `altW`. `mirror` / `altMirror` read that picture left to right: the film turns the fish right to left, and
 * read mirrored it is a turn from left to right, still in forward time.
 */
export function fishCellsAt(index: number, frame: number, out: Float32Array, alt?: number, altW = 0, mirror = false, altMirror = false) {
  if (!data) return out;
  const fish = data.fish[index], n = fish.frames.length - 1, C = fish.cols, R = fish.rows;
  const at = (fr: number, i: number, m: boolean) => { const A = fish.frames[fr]; return m ? A[Math.floor(i / C) * C + (C - 1 - i % C)] : A[i]; };
  const f = Math.max(0, Math.min(n, frame)), a = Math.floor(f), b = Math.min(a + 1, n), k = f - a;
  if (alt === undefined || altW <= 0) { for (let i = 0; i < out.length; i++) out[i] = at(a, i, mirror) * (1 - k) + at(b, i, mirror) * k; return out; }
  const g = Math.max(0, Math.min(n, alt)), c = Math.floor(g), d = Math.min(c + 1, n), m = g - c;
  for (let i = 0; i < out.length; i++) out[i] = (at(a, i, mirror) * (1 - k) + at(b, i, mirror) * k) * (1 - altW) + (at(c, i, altMirror) * (1 - m) + at(d, i, altMirror) * m) * altW;
  void R; return out;
}

/* ---------- layout ---------- */

const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
const smooth = (x: number) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };

export interface TextLayout { cell: number; cols: number; rows: number; scale: number; length: number }
/** Glyph grid of a w x h screen and the size of the fish: `scale` is screen cells per film dot, `length` the lower fish's length in px. */
export function textLayout(w: number, h: number): TextLayout {
  const mobile = w < 768;
  const cell = mobile ? Math.max(5, Math.min(6, Math.round(w / 78))) : Math.max(6, Math.min(9, Math.round(w / 200)));
  // between 704 and 832 px the size moves from the phone's to the desktop's, so it does not jump at the 768 px change
  const phone = Math.max(160, Math.min(220, w * .5, h * .5)), desk = Math.max(260, Math.min(420, w * .26, h * .44)), q = Math.max(0, Math.min(1, (w - 704) / 128)), blend = q * q * (3 - 2 * q);
  const length = phone + (desk - phone) * blend;
  const widest = data ? data.fish[1].cols : 76;
  return {cell, cols: Math.ceil(w / cell) + 1, rows: Math.ceil(h / cell) + 1, scale: length / (widest * cell), length};
}
function margin(index: number, L: TextLayout) {
  const f = data!.fish[index];
  return Math.max(f.cols, f.rows) * L.scale * L.cell + L.cell * 2;
}
function lanes(w: number, h: number) { const mobile = w < 768; return {top: h * (mobile ? .2 : .16), bottom: h * (mobile ? .82 : .84)}; }

/* ---------- the upper fish: cruising, real turns, and trips off screen ---------- */

/** The upper fish's film: frames per second, its last frame and the frame where it faces the viewer. */
const upperFilm = () => { const f = data!.fish[0]; return {fps: f.fps ?? data!.fps, last: f.frames.length - 1, frontal: f.frontal ?? (f.frames.length - 1) / 2}; };
/** How much the speed swells with each sweep of the tail (0 would glide at a constant speed). */
const SURGE = .08;
/** One sweep of the tail and back while cruising, in seconds. */
const cruisePeriod = () => 1.5;
/** A turn plays the whole film at its own speed. */
export const turnSeconds = () => upperFilm().last / upperFilm().fps;
/** Progress through the turn's film: starts and ends gently (matching the cruise), its own speed on average. */
const turnEase = (u: number) => u - Math.sin(2 * Math.PI * u) / (2 * Math.PI);
/** Fraction of a turn at which the fish faces the viewer (and stops moving sideways). */
function frontalAt(forward: boolean) {
  const {last, frontal} = upperFilm(), target = forward ? frontal / last : 1 - frontal / last;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (turnEase(m) < target) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** `lift` (turns): 1 when the turn's gentle arc rises, -1 when it sinks (toward the middle of the tank, so the arc never carries the fish past an edge). */
interface Seg { kind: 'cruise' | 'turn' | 'away'; t0: number; t1: number; dir: 1 | -1; x0: number; y0: number; y1: number; v: number; lift?: number }
interface Course { segs: Seg[] }
const courses = new Map<string, Course>();

function upperCourse(t: number, w: number, h: number, seed: number) {
  const key = `u:${w}x${h}:${seed}`;
  let c = courses.get(key);
  if (!c) { if (courses.size > 16) courses.clear(); c = {segs: []}; courses.set(key, c); }
  const L = textLayout(w, h), M = margin(0, L), {top, bottom} = lanes(w, h), P = cruisePeriod(), TT = turnSeconds();
  const r = (k: number, j: number) => hash(seed * 1000 + 31.7 + k * 13.7, j);
  const lane = (k: number, y: number) => Math.max(top, Math.min(bottom, y + (r(k, 3) - .5) * h * .4));
  const speed = (k: number) => L.length * (.12 + .05 * r(k, 4));
  const overshoot = (v: number) => v * TT * .2;
  if (!c.segs.length) {
    // starts on screen, left of centre, swimming right as in the film
    const y0 = top + (bottom - top) * (.05 + .3 * r(0, 2));          // upper half; the lower fish starts in the lower half
    c.segs.push({kind: 'cruise', t0: 0, t1: 0, dir: 1, x0: w * .25, y0, y1: Math.min(lane(0, y0), y0 + h * .08), v: speed(0)});
    const s = c.segs[0], room = w * .72 - s.x0 - overshoot(s.v);
    s.t1 = Math.max(1, Math.round(Math.max(room * .6, 0) / (s.v * P))) * P;
  }
  // a cruise rises or sinks gently: at most about a third of the distance it swims
  const ease = (sg: Seg) => { const lim = .22 * sg.v * (sg.t1 - sg.t0); sg.y1 = sg.y0 + Math.max(-lim, Math.min(lim, sg.y1 - sg.y0)); return sg; };
  if (c.segs.length === 1 && c.segs[0].t0 === 0) ease(c.segs[0]);
  while (c.segs[c.segs.length - 1].t1 < t) {
    const k = c.segs.length, prev = c.segs[k - 1], end = segAt(prev, prev.t1);
    if (prev.kind === 'cruise' && (end.x < -M + 1 || end.x > w + M - 1)) {
      // swam out of the screen: wait, then come back from either side
      c.segs.push({kind: 'away', t0: prev.t1, t1: prev.t1 + 1.5 + 2.5 * r(k, 1), dir: prev.dir, x0: end.x, y0: end.y, y1: end.y, v: 0});
      continue;
    }
    if (prev.kind === 'away') {
      const dir: 1 | -1 = r(k, 1) < .5 ? 1 : -1, y0 = top + (bottom - top) * r(k, 2), v = speed(k);
      const x0 = dir > 0 ? -M : w + M, inside = w * (.3 + .3 * r(k, 5));
      c.segs.push(ease({kind: 'cruise', t0: prev.t1, t1: prev.t1 + Math.max(2, Math.round((M + inside) / (v * P))) * P, dir, x0, y0, y1: lane(k, y0), v}));
      continue;
    }
    if (prev.kind === 'cruise') {
      c.segs.push({kind: 'turn', t0: prev.t1, t1: prev.t1 + TT, dir: prev.dir, x0: end.x, y0: end.y, y1: end.y, v: prev.v, lift: end.y > (top + bottom) / 2 ? 1 : -1});
      continue;
    }
    // after a turn: cruise the new way, either a while on screen (then turn again) or out of the screen
    const dir = -prev.dir as 1 | -1, v = prev.v, y1 = lane(k, end.y);
    const ahead = dir > 0 ? w * .85 - end.x : end.x - w * .15;
    const leave = r(k, 6) < .3;
    const dist = leave ? (dir > 0 ? w + M - end.x : end.x + M) : Math.max(0, Math.min(ahead - overshoot(v), w * (.2 + .35 * r(k, 7))));
    const n = Math.max(1, leave ? Math.ceil(dist / (v * P)) : Math.round(dist / (v * P)));
    c.segs.push(ease({kind: 'cruise', t0: prev.t1, t1: prev.t1 + n * P, dir, x0: end.x, y0: end.y, y1, v}));
  }
  return c.segs;
}

/** Position and pose of the upper fish within a segment. */
/** The last frames of a turn's film are blended into the picture it cruises with afterwards (the film's two ends are not alike). */
const TURN_BLEND = 12;
function segAt(s: Seg, t: number) {
  const span = Math.max(1e-9, s.t1 - s.t0), u = Math.max(0, Math.min(1, (t - s.t0) / span)), {last} = upperFilm();
  if (s.kind === 'cruise') {
    // it keeps its pose (the first frame of the film, facing right, read mirrored when it swims left, so both ways have the
    // same tail instead of one small and one large) and swims with a wave running down its body to the tail, the head steady; the speed swells only slightly with
    // each sweep of the tail. The wave is at full strength where a turn begins or ends: the tail never stops for the turn
    const P = cruisePeriod(), tau = t - s.t0;
    const surge = SURGE * P / (4 * Math.PI) * (1 - Math.cos(4 * Math.PI * tau / P));
    return {x: s.x0 + s.dir * s.v * (tau + surge), y: s.y0 + (s.y1 - s.y0) * smooth(u), frame: 0, mirror: s.dir < 0,
      wave: s.t0 === 0 ? smooth(tau / .8) : 1, wavePhase: 2 * Math.PI * tau / P};
  }
  if (s.kind === 'turn') {
    // Both turns play the film forward: the film turns the fish right to left; read mirrored it turns it left to right,
    // so neither is ever played backwards. The fish slows to a stop as it faces the viewer and swims off the other way
    // (velocity eases from +v to 0 at that moment, then from 0 to -v), rising a little through the turn as it swings round.
    const e = turnEase(u), frame = last * e, uf = frontalAt(true), mirror = s.dir < 0;   // a turn from the left plays the film mirrored
    const d = u < uf ? uf / 3 * (1 - (1 - u / uf) ** 3) : uf / 3 - (1 - uf) / 3 * ((u - uf) / (1 - uf)) ** 3;
    // the tail keeps beating through the turn: the wave's phase runs a whole number of beats, so it joins the cruise on both
    // sides without a jump, and its strength dips only while the fish faces the viewer (where the film's own body bend leads)
    const beats = Math.max(1, Math.round((s.t1 - s.t0) / cruisePeriod())), strength = smooth((Math.abs(2 * u - 1) - .5) / .5);
    return {x: s.x0 + s.dir * s.v * span * d, y: s.y0 - (s.lift ?? 1) * s.v * span * .08 * Math.sin(Math.PI * u), frame, mirror,
      alt: 0, altMirror: !mirror, altW: smooth((frame - (last - TURN_BLEND)) / TURN_BLEND), wave: strength, wavePhase: 2 * Math.PI * beats * u};
  }
  return {x: s.x0, y: s.y0, frame: 0, mirror: false, wave: 0, wavePhase: 0};
}

/* ---------- the lower fish: passes across the screen ---------- */

const LOWER = {speed: .16, vary: .06, slow: .2, phase: .37, start: .3, beat: loopSeconds(), surge: .06};
interface Pass { t0: number; t1: number; dir: 1 | -1; x0: number; x1: number; y0: number; y1: number; v: number; wob: number }
const passesByKey = new Map<string, Pass[]>();

/** Distance swum from t0 to t: speed v, slowed a little in time with the film (closed form of the integral). */
function swum(v: number, t0: number, t: number) {
  const {slow, phase, beat, surge} = LOWER, T = cycleSeconds(), w = 2 * Math.PI / T, p = phase * T, b = 2 * Math.PI / beat;
  return v * ((1 - slow / 2) * (t - t0) + slow / 2 / w * (Math.sin(w * (t + p)) - Math.sin(w * (t0 + p)))
    + surge / b * (Math.cos(b * t0) - Math.cos(b * t)));
}
function timeFor(v: number, t0: number, dist: number) {
  let lo = t0, hi = t0 + dist / (v * (1 - LOWER.slow - LOWER.surge)) + 1;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (swum(v, t0, m) < dist) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
function lowerCourse(t: number, w: number, h: number, seed: number) {
  const key = `l:${w}x${h}:${seed}`;
  let passes = passesByKey.get(key);
  if (!passes) { if (passesByKey.size > 16) passesByKey.clear(); passes = []; passesByKey.set(key, passes); }
  const L = textLayout(w, h), M = margin(1, L), {top, bottom} = lanes(w, h);
  const make = (k: number, t0: number, prev: Pass | null): Pass => {
    const r = (j: number) => hash(seed * 1000 + 97 + k * 13.7, j);
    const dir: 1 | -1 = !prev ? -1 : (r(1) < .65 ? (-prev.dir as 1 | -1) : prev.dir);
    const y0 = top + (bottom - top) * (prev ? r(2) : .65 + .35 * r(2));
    const y1 = Math.max(top, Math.min(bottom, y0 + (r(3) - .5) * h * .5));
    const v = L.length * (LOWER.speed + LOWER.vary * r(4));
    const x0 = dir > 0 ? -M : w + M, x1 = dir > 0 ? w + M : -M;
    return {t0, t1: timeFor(v, t0, Math.abs(x1 - x0)), dir, x0, x1, y0, y1, v, wob: r(5)};
  };
  if (!passes.length) {
    // the first pass is already under way at t = 0, with the fish on screen
    const first = make(0, 0, null), S = Math.abs(first.x1 - first.x0), want = LOWER.start * S;
    let lo = -S / (first.v * (1 - LOWER.slow - LOWER.surge)) - 1, hi = 0;
    for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (swum(first.v, m, 0) > want) lo = m; else hi = m; }
    first.t0 = (lo + hi) / 2; first.t1 = timeFor(first.v, first.t0, S);
    passes.push(first);
  }
  while (passes[passes.length - 1].t1 < t) {
    const prev = passes[passes.length - 1], k = passes.length;
    passes.push(make(k, prev.t1 + 1 + 2.5 * hash(seed * 1000 + 97 + k * 13.7, 9), prev));
  }
  return passes;
}

/* ---------- both fish ---------- */

/** A fish on screen: pivot (px), mirrored or not, film frame, size factor, the way it faces and its tilt (radians). */
export interface FishState { visible: boolean; x: number; y: number; flip: boolean; mix: number; frame: number; grow: number; facing: 1 | -1; angle: number; wave: number; wavePhase: number; alt?: number; altW?: number; mirror?: boolean; altMirror?: boolean }
const hidden: FishState = {visible: false, x: 0, y: 0, flip: false, mix: 0, frame: 0, grow: 1, facing: 1, angle: 0, wave: 0, wavePhase: 0};

/** Where a fish's own course puts it, before it makes way for the other fish. */
function rawState(index: number, time: number, w: number, h: number, seed: number): FishState {
  if (!data) return hidden;
  const fish = data.fish[index];
  if (index === 0) {
    const segs = upperCourse(time, w, h, seed);
    let s = segs[0];
    for (let i = segs.length - 1; i >= 0; i--) if (segs[i].t0 <= time) { s = segs[i]; break; }
    if (s.kind === 'away') return hidden;
    // the film faces right on its first frames and left after the frontal frame; read mirrored it is the other way round
    const p = segAt(s, time), facing = ((p.frame < upperFilm().frontal) === !p.mirror ? 1 : -1) as 1 | -1, q = p as {alt?: number; altW?: number; altMirror?: boolean};
    return {visible: true, x: p.x, y: p.y, flip: false, mix: 0, frame: p.frame, grow: 1, facing, angle: 0, wave: p.wave, wavePhase: p.wavePhase, mirror: p.mirror, alt: q.alt, altW: q.altW, altMirror: q.altMirror};
  }
  const passes = lowerCourse(time, w, h, seed);
  let pass: Pass | null = null;
  for (let i = passes.length - 1; i >= 0; i--) if (passes[i].t0 <= time) { pass = passes[i]; break; }
  if (!pass || time > pass.t1) return hidden;
  const S = Math.abs(pass.x1 - pass.x0), p = Math.min(1, swum(pass.v, pass.t0, time) / S), len = textLayout(w, h).length;
  const x = pass.x0 + (pass.x1 - pass.x0) * p;
  const y = pass.y0 + (pass.y1 - pass.y0) * smooth(p) + Math.sin(2 * Math.PI * (time / 13 + pass.wob)) * Math.min(h * .025, len * .08);
  return {visible: true, x, y, flip: (pass.dir > 0) !== fish.faceRight, mix: 0, ...loopFrame(time), grow: 1, facing: pass.dir, angle: 0, wave: 0, wavePhase: 0};
}

/** Rough half size of each fish on screen (for keeping them apart). */
const HALF = [{w: .42, h: .3}, {w: .48, h: .26}];
/** How strongly two fish are drawn into making way (0 when far apart or either is off the screen, 1 when close). */
function nearness(a: FishState, b: FishState, w: number, h: number) {
  if (!a.visible || !b.visible) return 0;
  const len = textLayout(w, h).length, dx = Math.abs(a.x - b.x), reachX = (HALF[0].w + HALF[1].w) * len;
  const onScreen = (f: FishState) => 1 - smooth(Math.max(0, -f.x, f.x - w) / (len * .6));
  return (1 - smooth((dx - reachX * .9) / (len * 1.6))) * Math.min(onScreen(a), onScreen(b));
}
/**
 * Which fish keeps above while they pass (-1: the upper fish): the order they had when they first came near, kept for
 * as long as they stay near, so they never swap places while close (that would need one to pass through the other).
 * Decided on a fixed grid of moments and remembered, so it is the same however the frames fall.
 */
const SIDE_STEP = .25;
const sides = new Map<string, Map<number, number>>();
function passingSide(time: number, w: number, h: number, seed: number) {
  const key = `${w}x${h}:${seed}`;
  let memo = sides.get(key);
  if (!memo) { if (sides.size > 8) sides.clear(); memo = new Map(); sides.set(key, memo); }
  const sideAt = (g: number): number => {
    const known = memo!.get(g);
    if (known !== undefined) return known;
    // walk back to where they were apart, then forward again, remembering each step
    const chain: number[] = [];
    let k = g, side = -1;
    for (; k > g - 2000; k--) {
      if (memo!.has(k)) { side = memo!.get(k)!; break; }
      const a = rawState(0, k * SIDE_STEP, w, h, seed), b = rawState(1, k * SIDE_STEP, w, h, seed);
      const near = nearness(a, b, w, h) > 0;
      if (!near) { side = a.visible && b.visible ? (a.y - b.y <= 0 ? -1 : 1) : -1; memo!.set(k, side); break; }
      chain.push(k);
    }
    // the first near step takes the order the fish have there; the rest keep it
    for (let q = chain.length - 1; q >= 0; q--) {
      const g2 = chain[q];
      if (q === chain.length - 1 && !memo!.has(g2 - 1)) {
        const a = rawState(0, g2 * SIDE_STEP, w, h, seed), b = rawState(1, g2 * SIDE_STEP, w, h, seed);
        side = a.y - b.y <= 0 ? -1 : 1;
      } else if (q === chain.length - 1) {
        const prevA = rawState(0, (g2 - 1) * SIDE_STEP, w, h, seed), prevB = rawState(1, (g2 - 1) * SIDE_STEP, w, h, seed);
        if (nearness(prevA, prevB, w, h) <= 0) { const a = rawState(0, g2 * SIDE_STEP, w, h, seed), b = rawState(1, g2 * SIDE_STEP, w, h, seed); side = a.y - b.y <= 0 ? -1 : 1; }
      }
      memo!.set(g2, side);
    }
    if (memo!.size > 20000) { const old: number[] = []; memo!.forEach((_v, key) => { if (old.length < 10000) old.push(key); }); old.forEach(key => memo!.delete(key)); }   // forget the oldest half, not everything
    return memo!.get(g) ?? side;
  };
  return sideAt(Math.floor(time / SIDE_STEP));
}
/**
 * Vertical offsets that keep the fish apart: when they draw near (well before touching), the one above rises and the
 * one below sinks, just enough to pass each other, then they drift back to their own courses.
 */
export function avoidance(a: FishState, b: FishState, w: number, h: number, side: number) {
  const near = nearness(a, b, w, h);
  if (near <= 0) return [0, 0];
  const len = textLayout(w, h).length, dy = a.y - b.y, need = (HALF[0].h + HALF[1].h) * len * 1.15;
  // move so that a ends up `need` beyond b on its side
  const gap = need - side * dy, push = (gap > 0 ? gap * gap / (gap + need * .2) : 0) * near;   // eases in from zero: no corner in the speed when they begin to pass
  if (push <= 0) return [0, 0];
  const want = side * push / 2, lo = h * .08, hi = h * .92;
  // keep both inside the screen: what one cannot take, the other does
  const fix = (y: number, o: number) => Math.max(lo - y, Math.min(hi - y, o));
  const fa0 = fix(a.y, want), fb0 = fix(b.y, -want);
  return [fix(a.y, want - (-want - fb0)), fix(b.y, -want - (want - fa0))];
}

/** Where both fish are after making way for each other. */
function placed(time: number, w: number, h: number, seed: number) {
  const a = rawState(0, time, w, h, seed), b = rawState(1, time, w, h, seed);
  if (nearness(a, b, w, h) <= 0) return [a, b];
  const [oa, ob] = avoidance(a, b, w, h, passingSide(time, w, h, seed));
  return [{...a, y: a.y + oa}, {...b, y: b.y + ob}];
}

/**
 * Where fish `index` is at `time` on a w x h screen: its pivot in px, whether its picture is mirrored, its film frame,
 * and how much it is tilted (`angle`, radians): nose up when it rises, nose down when it sinks, as fish do.
 */
export function roamState(index: number, time: number, w: number, h: number, seed = 0): FishState {
  if (!data) return hidden;
  const dt = .35, now = placed(time, w, h, seed)[index];
  if (!now.visible) return now;
  const before = placed(time - dt, w, h, seed)[index], after = placed(time + dt, w, h, seed)[index];
  if (!before.visible || !after.visible) return now;
  const vx = (after.x - before.x) / (2 * dt), vy = (after.y - before.y) / (2 * dt), len = textLayout(w, h).length;
  // tilt with the course; none while it hangs still, facing the viewer in a turn
  const angle = Math.max(-.22, Math.min(.22, Math.sign(vx) * Math.atan2(vy, Math.abs(vx) + len * .03) * .6 * smooth(Math.abs(vx) / (len * .06))));
  // while cruising the whole fish yaws a hair against the sweep of its tail, so the beat is carried by the body and not only its tail
  return {...now, angle: angle + now.wave * .03 * Math.sin(now.wavePhase - .5)};
}

export interface StampOptions { gain?: number; grow?: number; angle?: number; frame?: number; wave?: number; wavePhase?: number; alt?: number; altW?: number; pat?: Float32Array; mirror?: boolean; altMirror?: boolean }
/** Height of the body wave at the tail, in film dots, and its length as a share of the film's width. */
const WAVE = {amp: 3.6, length: .95};
/**
 * Adds fish `index` (its film cells `src`) into the screen grid `light`, its body at (x, y) px, mirrored if `flip`.
 * Options: `gain` weight, `grow` size factor, `angle` tilt (radians), `frame` (the body's anchor in that frame is put at
 * (x, y); without it the film's pivot is), `wave` 0..1 and `wavePhase`: a wave running from the head to the tail, growing
 * toward the tail, the head still. Each screen cell averages 4 x 4 samples of the film's dots.
 */
export function stampFish(index: number, src: Float32Array, light: Float32Array, L: TextLayout, x: number, y: number, flip: boolean, opts: StampOptions = {}) {
  const {gain = 1, grow = 1, angle = 0, frame, wave = 0, wavePhase = 0} = opts;
  if (!data || gain <= 0) return null;
  const f = data.fish[index], {cell: P, cols, rows} = L, unit = L.scale * P * grow, sign = flip ? -1 : 1;
  let [px, py] = frame === undefined ? f.pivot : anchorAt(index, frame, !!opts.mirror);
  if (frame !== undefined && opts.alt !== undefined && opts.altW) { const [qx, qy] = anchorAt(index, opts.alt, !!opts.altMirror); px += (qx - px) * opts.altW; py += (qy - py) * opts.altW; }   // the body anchor blends as the picture does
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // the body wave: which end is the head in this frame (the upper fish's film faces right at its start, left at its end)
  const headRight = index === 0 ? ((frame ?? 0) < (f.frontal ?? 0)) !== !!opts.mirror : f.faceRight;
  const amp = wave * WAVE.amp, k = 2 * Math.PI / (f.cols * WAVE.length);
  const tailWeight = (u: number) => { const t = headRight ? (px + f.cols * .25 - u) / (f.cols * .7) : (u - (px - f.cols * .25)) / (f.cols * .7); return t <= 0 ? 0 : Math.min(1, t) ** 1.6; };
  // screen extent of the (rotated) film box
  const corners = [[0, -WAVE.amp], [f.cols, -WAVE.amp], [0, f.rows + WAVE.amp], [f.cols, f.rows + WAVE.amp]].map(([u, v]) => {
    const dx = sign * (u - px) * unit, dy = (v - py) * unit;
    return [x + dx * cos - dy * sin, y + dx * sin + dy * cos];
  });
  const c0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p[0])) / P)), c1 = Math.min(cols - 1, Math.ceil(Math.max(...corners.map(p => p[0])) / P));
  const r0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p[1])) / P)), r1 = Math.min(rows - 1, Math.ceil(Math.max(...corners.map(p => p[1])) / P));
  if (c0 > c1 || r0 > r1) return null;                                              // entirely off the screen
  const at = (cx: number, cy: number) => (cx < 0 || cy < 0 || cx >= f.cols || cy >= f.rows) ? 0 : src[cy * f.cols + cx];
  const sample = (u: number, v: number) => {
    const fx = u - .5, fy = v - .5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    return (at(ix, iy) * (1 - ax) + at(ix + 1, iy) * ax) * (1 - ay) + (at(ix, iy + 1) * (1 - ax) + at(ix + 1, iy + 1) * ax) * ay;
  };
  const sub = [-.375, -.125, .125, .375];
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    let sum = 0;
    for (const dy of sub) for (const dx of sub) {
      const qx = (c + .5 + dx) * P - x, qy = (r + .5 + dy) * P - y;                     // undo the tilt
      const u = (qx * cos + qy * sin) / unit * sign + px, v = (-qx * sin + qy * cos) / unit + py;
      sum += sample(u, amp ? v - amp * tailWeight(u) * Math.sin(k * u * (headRight ? 1 : -1) + wavePhase) : v);
    }
    const i = r * cols + c;
    light[i] = Math.min(15, light[i] + gain * sum / 16);
    if (opts.pat) {                                                                   // the glyph pattern is fixed to the fish: picked from the film dot under the cell centre
      const qx = (c + .5) * P - x, qy = (r + .5) * P - y;
      opts.pat[i] = hash(Math.floor((qx * cos + qy * sin) / unit * sign + px) / 1.3 + index * 131, Math.floor(((-qx * sin + qy * cos) / unit + py) / 1.3));
    }
  }
  return [c0, r0, c1, r1] as [number, number, number, number];
}

/**
 * Brings back the edges that shrinking the film softened: each cell is pushed away from the average of its neighbours,
 * so the gaps between fin rays, the eye and the streaks of the body stay visible.
 */
let sharpenCopy = new Float32Array(0);
export function sharpen(light: Float32Array, L: TextLayout, rect: [number, number, number, number], amount = .8) {
  const {cols} = L, [c0, r0, c1, r1] = rect, w = c1 - c0 + 1, h = r1 - r0 + 1;
  if (sharpenCopy.length < w * h) sharpenCopy = new Float32Array(w * h);                 // reused between frames, not allocated per frame
  const copy = sharpenCopy;
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) copy[r * w + c] = light[(r + r0) * cols + c + c0];
  const at = (c: number, r: number) => (c < 0 || r < 0 || c >= w || r >= h) ? 0 : copy[r * w + c];
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const v = copy[r * w + c];
    if (v <= 0) continue;
    const blur = (at(c - 1, r) + at(c + 1, r) + at(c, r - 1) + at(c, r + 1)) * .15 + (at(c - 1, r - 1) + at(c + 1, r - 1) + at(c - 1, r + 1) + at(c + 1, r + 1)) * .1;
    light[(r + r0) * cols + c + c0] = Math.max(0, Math.min(15, v + amount * (v - blur)));
  }
}

/* ---------- bubbles ---------- */

/**
 * Bubbles at `time`: short streams rising from the bottom, wobbling, each bubble bursting at its own height.
 * Fills `out` with the bubbles' exact positions, sizes (1 small, 2 medium, 3 large, shrinking as they burst) and opacities.
 */
export function bubblesAt(time: number, w: number, h: number, seed: number, L: TextLayout, out: BubbleList) {
  out.count = 0;
  const mobile = w < 768, emitters = mobile ? 2 : 3, P = L.cell;
  for (let e = 0; e < emitters; e++) {
    const period = 6 + 5 * hash(seed * 77 + e, 1), off = period * hash(seed * 77 + e, 2);
    const now = Math.floor((time + off) / period);
    for (let k = now - 4; k <= now; k++) {
      const start = k * period - off, rk = (j: number) => hash(seed * 77 + e * 31 + k * 7.3, j);
      const x0 = w * (.06 + .88 * rk(1)), count = 5 + Math.floor(9 * rk(2));
      let tb = start;
      for (let j = 0; j < count; j++) {
        const rb = (q: number) => hash(seed * 77 + e * 31 + k * 7.3 + j * 1.91, q);
        tb += .15 + .35 * rb(1);
        const age = time - tb;
        if (age < 0) break;
        const size = rb(2) < .18 ? 3 : rb(2) < .55 ? 2 : 1;
        const rise = (mobile ? 34 : 46) * (.8 + .35 * size + .3 * rb(3));
        const y = h + P - age * rise;
        const burst = h * (.12 + .55 * rb(4));
        if (y < burst || y > h + P) continue;                              // burst, or not yet up from the bottom
        const look = burstLook((y - burst) / (h * .08));                   // just before it bursts a bubble shrinks and fades
        const x = x0 + Math.sin(age * (1.6 + rb(5)) + j) * P * (1 + size * .4) + (rb(6) - .5) * P * 4;
        addBubble(out, x, y, size * look.scale, look.alpha);
      }
    }
  }
  return out;
}

/* ---------- drawing ---------- */

const RAMP = ["'", '`', ':', ';', '!', 't', 'o', 'S', 'X', '%', '8', '#', '@'];

/** Draws the grid's cells as glyphs on rounded blocks, in the gold of the goldfish design, and the bubbles. */
let heldLight = new Float32Array(0);
export function drawTextCells(ctx: CanvasRenderingContext2D, lightNow: Float32Array, L: TextLayout, time: number, bubbles?: BubbleList, pat?: Float32Array) {
  const {cell: P, cols, rows} = L;
  // backlash on the brightness of each cell: it follows the fish only after a real change, not every small wobble
  if (heldLight.length !== lightNow.length) heldLight = new Float32Array(lightNow.length);
  const light = heldLight;
  for (let i = 0; i < light.length; i++) { const v = lightNow[i], h = light[i]; if (v > .75 && h > .75) { if (v - h > 1) light[i] = v - 1; else if (h - v > 1) light[i] = v + 1; } else light[i] = v; }
  const rad = P * .2, pad = Math.max(.5, P * .07);
  // cells are sorted into a few shades first, so each shade of block is one path and each colour of glyph one style
  const SHADES = 10;
  const blocks: number[][] = Array.from({length: SHADES}, () => []);
  const glyphs = new Map<string, number[]>();                      // style -> [x, y, glyph index, ...]
  const put = (style: string, x: number, y: number, g: number) => { let a = glyphs.get(style); if (!a) glyphs.set(style, a = []); a.push(x, y, g); };
  for (let row = 0; row < rows; row++) {
    const y = row * P;
    for (let col = 0; col < cols; col++) {
      const i = row * cols + col;
      let v = light[i] / 15;
      if (v < .24 && row > 1 && row < rows - 2 && col > 1 && col < cols - 2) {
        // a dark streak inside the body (between bright cells above and below, or left and right) is drawn as a dim
        // block, as in the film, not as a black gap across the fish
        const up = Math.max(light[i - cols], light[i - 2 * cols]), down = Math.max(light[i + cols], light[i + 2 * cols]);
        const left = Math.max(light[i - 1], light[i - 2]), right = Math.max(light[i + 1], light[i + 2]);
        if (Math.min(up, down) > 7 || Math.min(left, right) > 7) v = .26;
      }
      if (v < .1) {
        continue;
      }
      const x = col * P, key = col * 7919 + row * 104729, tick = Math.floor(time * .25 + (key % 997) / 83), fixed = !!pat && pat[i] >= 0, roll = fixed ? (pat![i] + time * .03) % 1 : hash(key, tick);
      if (v < .2) {
        // the thinnest edges of the fins: a light glyph without a block, as dim as the dots of the film
        put(`rgba(222,176,100,${(.25 + Math.round(v * 20) / 10).toFixed(2)})`, x, y, v < .15 ? 0 : 2);
        continue;
      }
      // block: deep amber, lighter where the fish is brighter; the fins get dim blocks of their own, as in the film
      const b = Math.min(1, (v - .2) / .8), shade = Math.min(SHADES - 1, Math.floor(b * SHADES));
      blocks[shade].push(x, y);
      // the density of the glyph follows the brightness of the film, so its streaks, eye and fin rays show through
      const spread = roll < .12 ? -3 : roll < .3 ? -1 : roll > .85 ? 1 : 0;   // a mix of glyphs, mostly dense, as in the film
      const level = Math.max(1, Math.min(RAMP.length - 1, Math.round(1.5 + b * (RAMP.length - 2.5)) + spread));
      const accent = fixed ? (pat![i] * 7.77 + time * .02) % 1 : hash(key, tick + 7), q = (shade + .5) / SHADES;
      put(accent < .04 ? '#ffd84a' : accent < .065 ? '#ff9f43' : `rgb(${Math.round(226 + 28 * q)},${Math.round(184 + 52 * q)},${Math.round(108 + 82 * q)})`, x, y, level);
    }
  }
  blocks.forEach((cells, shade) => {
    if (!cells.length) return;
    const b = (shade + .5) / SHADES;
    ctx.fillStyle = `rgba(${Math.round(56 + 88 * b)},${Math.round(40 + 60 * b)},${Math.round(18 + 22 * b)},${(.32 + .58 * b).toFixed(3)})`;
    ctx.beginPath();
    for (let k = 0; k < cells.length; k += 2) ctx.roundRect(cells[k] + pad, cells[k + 1] + pad, P - 2 * pad, P - 2 * pad, rad);
    ctx.fill();
  });
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `700 ${Math.max(5, Math.round(P * .82))}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
  glyphs.forEach((cells, style) => {
    ctx.fillStyle = style;
    for (let k = 0; k < cells.length; k += 3) ctx.fillText(RAMP[cells[k + 2]], cells[k] + P / 2, cells[k + 1] + P / 2 + .5);
  });
  // bubbles: a ring glyph at its exact position, with a faint amber glow like the film's dots
  if (bubbles) drawBubbles(ctx, bubbles, P, light, cols, rows, [120, 84, 30], [248, 212, 136]);
}

const SHEET = '#050505', GRID_DOT = 'rgba(214,180,110,.10)';
function sheetCell(cell: number) {
  const c = document.createElement('canvas'); c.width = c.height = Math.max(2, Math.round(cell));
  const x = c.getContext('2d');
  if (x) { x.fillStyle = GRID_DOT; x.fillRect(Math.floor(c.width / 2), Math.floor(c.width / 2), 1, 1); }
  return c;
}

/** Home background of the text goldfish design. */
export function startGoldfishAscii(canvas: HTMLCanvasElement, options: {seed?: number; manual?: boolean} = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const seed = Math.round((options.seed ?? Math.random()) * 1000) / 1000;
  let raf = 0, last = 0, time = 0, disposed = false, onScreen = true, sheet: HTMLCanvasElement | null = null;
  let light = new Float32Array(0), fishLight = new Float32Array(0), pat = new Float32Array(0), fishPat = new Float32Array(0);
  const bubbles = createBubbles();
  const films: Float32Array[] = [];
  function draw() {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1;
    ctx.fillStyle = SHEET; ctx.fillRect(0, 0, w, h);
    const L = textLayout(w, h);
    if (!sheet || sheet.width !== Math.round(L.cell)) sheet = sheetCell(L.cell);
    const pattern = ctx.createPattern(sheet, 'repeat');
    if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(0, 0, w, h); }
    if (!data) return;
    const n = L.cols * L.rows;
    if (light.length !== n) { light = new Float32Array(n); fishLight = new Float32Array(n); pat = new Float32Array(n); fishPat = new Float32Array(n); } else light.fill(0);
    pat.fill(-1);
    const t = motion.matches && !options.manual ? 0 : time;
    data.fish.forEach((f, i) => {
      if (!films[i] || films[i].length !== f.cols * f.rows) films[i] = new Float32Array(f.cols * f.rows);
      const s = roamState(i, t, w, h, seed);
      if (!s.visible) return;
      fishLight.fill(0);
      const src = fishCellsAt(i, s.frame, films[i], s.alt, s.altW, s.mirror, s.altMirror);
      const rect = stampFish(i, src, fishLight, L, s.x, s.y, s.flip, {grow: s.grow, angle: s.angle, frame: s.frame, wave: s.wave, wavePhase: s.wavePhase, alt: s.alt, altW: s.altW, mirror: s.mirror, altMirror: s.altMirror, pat: fishPat});
      if (!rect) return;
      sharpen(fishLight, L, rect, .5);
      for (let r = rect[1]; r <= rect[3]; r++) for (let c = rect[0]; c <= rect[2]; c++) { const k = r * L.cols + c; if (fishLight[k] > light[k]) { light[k] = fishLight[k]; pat[k] = fishPat[k]; } }
      if (i === 0) { canvas.dataset.fishFrame = s.frame.toFixed(1); canvas.dataset.fishX = s.x.toFixed(0); canvas.dataset.fishFacing = String(s.facing); canvas.dataset.fishTilt = s.angle.toFixed(2); }
    });
    bubblesAt(t, w, h, seed, L, bubbles);
    drawTextCells(ctx, light, L, time, bubbles, pat);
    canvas.dataset.fishTime = time.toFixed(2);
  }
  function tick(now: number) { raf = 0; if (disposed || document.hidden || !onScreen || motion.matches) return; if (last) time += frameStep((now - last) / 1000); last = now; draw(); raf = requestAnimationFrame(tick); }
  function schedule() { cancelAnimationFrame(raf); raf = 0; last = 0; if (disposed || document.hidden || !onScreen || options.manual) return; if (motion.matches) draw(); else raf = requestAnimationFrame(tick); }
  const observer = new ResizeObserver(draw); observer.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(es => { onScreen = es.some(e => e.isIntersecting); schedule(); }) : null; io?.observe(canvas);
  motion.addEventListener('change', schedule); document.addEventListener('visibilitychange', schedule);
  // a failed load leaves the plain sheet and tries again a little later
  const load = (delay: number) => { loadTextFrames().then(() => { draw(); schedule(); }, () => { if (!disposed) window.setTimeout(() => load(Math.min(delay * 2, 30000)), delay); }); };
  load(2000);
  draw();
  return {
    renderAt(t: number) { time = t; draw(); },
    ready: () => loadTextFrames(),
    destroy() { disposed = true; cancelAnimationFrame(raf); observer.disconnect(); io?.disconnect(); motion.removeEventListener('change', schedule); document.removeEventListener('visibilitychange', schedule); },
  };
}

/** Cards of this design are visited by the LED goldfish, as in the goldfish design. */
export function startGoldfishAsciiCard(canvas: HTMLCanvasElement) {
  return startFishCard(canvas, {draw: drawGoldfish});
}
