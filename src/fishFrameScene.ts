import {drawGoldfish, goldfishModels, ledDot, rasterGoldfish, restExtent, type GoldfishModel, type Grid} from './goldfishBody';
import {frameStep} from './frameStep';

/**
 * Home-screen goldfish, seen from the side as in an aquarium, drawn from a body model (like the whale) that carries
 * the approved LED-dot design. Each fish swims straight along its lane with a beating tail and flowing fins, and at
 * the end of the lane makes a U-turn toward the viewer: the body curls into a C as the head comes round, the fish
 * rotates as a solid body (it never flips like paper), then flexes back as it sets off the other way.
 * Everything is a pure function of time, so tests and QA can sample any moment.
 */

export interface FishKind {
  model: 'upper' | 'lower';
  /** Seconds of a U-turn. */
  turnSeconds: number;
  /** Cruising speed in body lengths per second. */
  speed: number;
  /** Tail-beat clock rate (1 = model default). */
  beat: number;
  /** Vertical position of the lane on wide screens (fraction of height). */
  laneY: number;
}

export const UPPER: FishKind = {model: 'upper', turnSeconds: 2.6, speed: .3, beat: 1, laneY: .3};
export const LOWER: FishKind = {model: 'lower', turnSeconds: 2.4, speed: .27, beat: .86, laneY: .7};
export function fishKind(index: number) { return index === 0 ? UPPER : LOWER; }

/** Seconds after a turn during which the body flexes back the other way. */
export const RECOIL_SECONDS = .9;
/** Swims (one way) per cycle; each has its own length, depth and speed, so the fish roams instead of pacing. */
export const LEGS = 6;
/** Swims per cycle when roaming (some of them leave the screen). */
export const ROAM_LEGS = 10;
/** How much nearer the fish is after a U-turn (size), and how long it takes to drift back to its depth. */
const NEAR = .1, DRIFT_SECONDS = 3;

export interface FishLayout {
  w: number; h: number; length: number; mobile: boolean; index: number;
  /** Roam freely: some swims leave the screen and the fish comes back in somewhere else. */
  roam?: boolean;
}

export function layoutFor(w: number, h: number, index: number, roam = false): FishLayout {
  const mobile = w < 768;
  // same on-screen size as the design sprites had (cell width x body-length share of the cell)
  const cell = mobile ? Math.min(w * .55, h * .68) : Math.min(w * (index === 0 ? .24 : .32), h * .40);
  return {w, h, length: cell * .61, mobile, index: mobile ? 1 : index, roam};
}

const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const hash = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/** Fraction of the lane covered after t of T seconds: constant speed with gentle start and stop (r seconds). */
export function laneProgress(t: number, T: number, r: number) {
  const tt = Math.max(0, Math.min(T, t)), area = T - r;
  const ramp = (x: number) => x / 2 - r / (2 * Math.PI) * Math.sin(Math.PI * x / r);
  let a: number;
  if (tt < r) a = ramp(tt);
  else if (tt > T - r) a = area - ramp(T - tt);
  else a = r / 2 + (tt - r);
  return a / area;
}

function modelOf(kind: FishKind): GoldfishModel { return goldfishModels()[kind.model]; }

/** Radius of the U-turn (toward the viewer): the fish keeps its cruising speed through it. */
const turnRadius = (kind: FishKind, L: FishLayout) => kind.speed * L.length * kind.turnSeconds / Math.PI;

/** Range of the body centre for the fish moving right (+1) or left (-1), keeping the whole fish (and its U-turn) on screen. */
function lane(kind: FishKind, L: FishLayout, facing: 1 | -1) {
  const m = modelOf(kind), e = restExtent(m), designRight = m.faceRight;
  const [lo, hi] = (facing === 1) === designRight ? [e.minX, e.maxX] : [-e.maxX, -e.minX];
  const margin = L.w * .02 + turnRadius(kind, L) * 1.1;
  let a = margin - lo * L.length, b = L.w - margin - hi * L.length;
  if (b < a) a = b = (a + b) / 2;
  return {lo: a, hi: b};
}

interface Leg { dir: 1 | -1; x0: number; x1: number; y0: number; y1: number; v: number; t0: number; T: number; out: boolean; yBack: number }
const plans = new Map<string, {legs: Leg[]; period: number}>();

/**
 * The cycle of swims for one fish: each leg turns at a different place (not always at the edge of the screen), changes
 * depth on the way and has its own pace; the last leg ends where the first began, so the cycle repeats seamlessly.
 */
function plan(kind: FishKind, L: FishLayout) {
  const key = `${kind.model}:${L.w}:${L.h}:${L.length}:${L.mobile}:${L.roam ? 1 : 0}`;
  let p = plans.get(key);
  if (p) return p;
  const m = modelOf(kind), first: 1 | -1 = m.faceRight ? 1 : -1;
  const R = lane(kind, L, 1), Lf = lane(kind, L, -1);
  const lo = Math.max(R.lo, Lf.lo), hi = Math.min(R.hi, Lf.hi), span = Math.max(0, hi - lo);
  const e = restExtent(m), top = -e.minY * L.length + L.h * .03, bottom = L.h - e.maxY * L.length - L.h * .03;
  const cy = L.mobile ? L.h * .5 : L.h * kind.laneY, room = Math.max(0, Math.min(cy - top, bottom - cy));
  const seed = kind.model === 'upper' ? 11 : 29;
  const legs: Leg[] = [];
  let x = first === 1 ? lo : hi, y = cy, t = 0;
  const legsN = L.roam ? ROAM_LEGS : LEGS;
  // how far past the edge the body centre must be for the whole fish (and its turn) to be out of sight
  const offscreen = Math.max(e.maxX, -e.minX) * L.length + turnRadius(kind, L) * 1.3 + L.w * .02;
  for (let i = 0; i < legsN; i++) {
    const dir: 1 | -1 = i % 2 === 0 ? first : (first === 1 ? -1 : 1);
    const last = i === legsN - 1;
    // roaming: now and then the fish swims right out of the tank and comes back in a little later, elsewhere
    const out = !!L.roam && !last && i > 0 && hash(seed + 120 + i) < .5;
    // where this swim ends: the far side of the screen, but not always right at the edge
    const reach = last ? 1 : .55 + .45 * hash(seed + i);
    const x1 = out ? (dir === 1 ? L.w + offscreen : -offscreen) : last ? (first === 1 ? lo : hi) : dir === 1 ? lo + span * reach : hi - span * reach;
    const v = kind.speed * L.length * (.85 + .3 * hash(seed + 80 + i));
    const T = Math.max(1.5, Math.abs(x1 - x) / v);
    // depth change along the way, never steeper than about 25 degrees
    const dy = Math.max(-v * T * .3, Math.min(v * T * .3, (last ? cy : cy + room * (hash(seed + 40 + i) * 2 - 1) * .9) - y));
    const y1 = last ? cy : y + dy;
    // out of sight, the fish changes depth before it comes back
    const yBack = out ? cy + room * (hash(seed + 160 + i) * 2 - 1) * .9 : y1;
    legs.push({dir, x0: x, x1, y0: y, y1, v: Math.abs(x1 - x) / T, t0: t, T, out, yBack});
    t += T + kind.turnSeconds * (out ? 1.6 : 1); x = x1; y = yBack;
  }
  p = {legs, period: t};
  if (plans.size > 20) plans.clear();
  plans.set(key, p);
  return p;
}

export function timing(kind: FishKind, L: FishLayout) {
  const p = plan(kind, L);
  return {cruise: p.legs[0].T, turn: kind.turnSeconds, period: p.period};
}

export interface FishState {
  /** Body centre on screen. */
  x: number; y: number;
  /** Rotation about the vertical axis of the head (0 = as designed) and of the tail (it follows the head in a turn). */
  yaw: number; yawTail: number;
  /** Fins fanned out sideways (0..1), body rolled toward the viewer, and tilt in the screen plane (swimming up/down). */
  splay: number; roll: number; tilt: number;
  /** Sideways bend of the body (-1..1). */
  bend: number;
  /** Swimming effort (tail and fin amplitude). */
  effort: number;
  /** Size factor: the fish comes slightly toward the viewer in a turn. */
  grow: number;
  /** Swimming clock for the tail beat. */
  clock: number;
  facing: 1 | -1; turning: boolean;
}

/** State of fish `L.index` at `time` (seconds). Pure function of its arguments. */
export function goldfishMotion(time: number, L: FishLayout, offset: number): FishState {
  const kind = fishKind(L.index), m = modelOf(kind), P = plan(kind, L);
  let t = (time + offset) % P.period; if (t < 0) t += P.period;
  const first: 1 | -1 = m.faceRight ? 1 : -1, spin = m.faceRight ? -Math.PI : Math.PI;
  const yawOf = (facing: 1 | -1) => (facing === first ? 0 : spin);
  const slow = time + offset;
  const wave = L.h * .006 * Math.sin(2 * Math.PI * slow / 3.9 + L.index);
  const clock = slow * kind.beat;
  const baseEffort = .85 + .15 * Math.sin(2 * Math.PI * slow / 6.1 + L.index);
  let i = P.legs.length - 1;
  while (i > 0 && P.legs[i].t0 > t) i--;
  const leg = P.legs[i], s = t - leg.t0;
  let x: number, y: number, yaw: number, yawTail: number, bend = 0, effort = baseEffort, grow = 1, splay = 0, roll = 0, tilt = 0;
  let facing: 1 | -1 = leg.dir, turning = false;
  if (s < leg.T) {
    // constant pace along the swim (no slowing down before the turn); depth changes along a gentle S
    const u = s / leg.T;
    x = leg.x0 + (leg.x1 - leg.x0) * u;
    const k = smooth(u), dk = 6 * u * (1 - u);
    y = leg.y0 + (leg.y1 - leg.y0) * k;
    const vy = (leg.y1 - leg.y0) * dk / leg.T;
    tilt = leg.dir * Math.max(-.35, Math.min(.35, Math.atan2(vy, leg.v)));
    yaw = yawTail = yawOf(leg.dir);
    // ...and it drifts back to its depth while swimming on
    grow = 1 + NEAR * (1 - smooth(s / DRIFT_SECONDS));
    // flex back after the previous turn
    if (s < RECOIL_SECONDS) {
      const prevSpin = yawOf(leg.dir) - yawOf(leg.dir === 1 ? -1 : 1), w = Math.sin(Math.PI * s / RECOIL_SECONDS);
      bend = -.4 * Math.sign(prevSpin) * w; effort += .35 * w;
    }
  } else {
    // U-turn toward the viewer at cruising speed: the head swims round a half circle (sideways it comes out and back,
    // in depth it comes toward us) and the body follows it, so the fish never stops
    turning = true;
    const q = (s - leg.T) / (kind.turnSeconds * (leg.out ? 1.6 : 1)), to: 1 | -1 = leg.dir === 1 ? -1 : 1;
    const R = turnRadius(kind, L), a = Math.PI * q;
    x = leg.x1 + leg.dir * R * Math.sin(a);
    y = leg.y1 + (leg.yBack - leg.y1) * smooth(q) - L.h * .015 * Math.sin(a);
    const y0 = yawOf(leg.dir), y1 = yawOf(to), d = y1 - y0;
    // the head leads and the tail follows well behind, so at mid-turn the fish is curled (head toward us, tail
    // still going the old way) and never shows itself edge-on like a sheet of paper
    const lag = .32;
    const ease = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c) * .4 + c * .6; };
    yaw = y0 + d * ease(q / (1 - lag));
    yawTail = y0 + d * ease((q - lag) / (1 - lag));
    bend = .35 * Math.sign(d) * Math.sin(a);
    splay = Math.sin(a) ** 2;
    roll = .22 * Math.sin(a);
    const g0 = 1 + NEAR * (1 - smooth(leg.T / DRIFT_SECONDS));   // (it may not have drifted all the way back yet)
    grow = g0 + (1 + NEAR - g0) * (1 - Math.cos(a)) / 2;   // the U-turn brings it a little toward us...
    effort = baseEffort + .4 * Math.sin(a);
    facing = q < .5 ? leg.dir : to;
  }
  return {x, y: y + wave, yaw, yawTail, splay, roll, tilt, bend, effort, grow, clock, facing, turning};
}

/** Start offset (seconds into the cycle) so each fish first appears cruising, not turning. */
export function startOffset(kind: FishKind, L: FishLayout, random: number) {
  const leg = plan(kind, L).legs[0];
  return RECOIL_SECONDS + (leg.T - RECOIL_SECONDS) * (.1 + .7 * random);
}

export interface Bubble { x: number; y: number; size: number; alpha: number }

/**
 * Golden bubbles as in the reference, all drawn with the panel's LEDs (snapped to the lattice):
 *  - an aerator column at the bottom-left: single dots and little clusters of 2-3 rising in irregular groups,
 *    wobbling and speeding up, thinning out as they rise;
 *  - a few loose specks drifting slowly upward around the tank, fading in and out.
 * Nothing comes out of the fish's mouth. Pure function of time.
 */
export function goldfishBubbles(time: number, w: number, h: number, seed: number): Bubble[] {
  const out: Bubble[] = [], mobile = w < 768;
  const P = goldfishModels().lower.pitch * layoutFor(w, h, 1).length;      // LED pitch of the fish
  const snap = (v: number) => Math.round(v / P) * P;
  const scale = Math.sqrt(h / 900);
  // aerator column
  const x0 = w * (mobile ? .1 : .05) + P * 1.5 * Math.sin(time * .19 + seed * 6);
  const top = h * (mobile ? .45 : .4), every = .06;
  for (let k = Math.floor((time - 14) / every); k <= Math.floor(time / every); k++) {
    // groups: a busy second or so, then a few quieter ones
    const group = .5 + .5 * Math.sin(k * every * 1.7 + seed * 5) * Math.sin(k * every * .43 + 2);
    if (hash(k * 13 + 5) > .2 + .7 * group) continue;
    const age = time - k * every; if (age < 0) continue;
    const speed = (46 + 26 * hash(k * 3 + 1)) * scale;
    const y = h + P - (speed * age + 9 * scale * age * age);
    if (y < top - P * 3) continue;
    const fade = Math.min(1, age * 4, Math.max(0, (y - top) / (h * .22)));
    if (fade <= 0) continue;
    // the column widens a little as it rises; each bubble wobbles on its own
    const spread = P * (2 + 2.5 * (1 - (y - top) / (h - top)));
    const x = x0 + spread * (hash(k * 11) - .5) * 2 + P * .7 * Math.sin(age * (3 + 2 * hash(k)) + k);
    const n = hash(k * 7 + 3) < .45 ? 1 : hash(k * 7 + 4) < .6 ? 2 : 3;   // single, pair or trio
    for (let i = 0; i < n; i++) {
      const dx = i === 0 ? 0 : (i === 1 ? 1 : -1) * P * (hash(k + i * 9) < .5 ? 1 : 0);
      const dy = i === 0 ? 0 : P * (i === 1 ? -1 : 1) * (hash(k + i * 5) < .5 ? 1 : 0);
      out.push({x: snap(x + dx), y: snap(y + dy), size: P, alpha: fade * (i ? .85 : 1)});
    }
  }
  // loose specks drifting up through the water
  const specks = mobile ? 7 : 16;
  for (let i = 0; i < specks; i++) {
    const life = 9 + 6 * hash(i * 3 + 1), phase = hash(i * 7 + seed * 13) * life;
    const cycle = Math.floor((time + phase) / life), age = (time + phase) - cycle * life;
    const u = hash(i * 31 + cycle * 17), v = hash(i * 29 + cycle * 19);
    const x = w * (.08 + .84 * u) + P * .8 * Math.sin(age * .9 + i);
    const y = h * (.2 + .75 * v) - 14 * scale * age;
    const alpha = Math.sin(Math.PI * age / life) ** 2 * (.55 + .45 * hash(i * 5 + cycle));
    if (alpha < .05) continue;
    out.push({x: snap(x), y: snap(y), size: P, alpha});
  }
  return out;
}

/** One unlit LED of the panel (a faint grey dot). */
function panelCell(size: number) {
  const c = document.createElement('canvas'); c.width = c.height = Math.max(2, size);
  const x = c.getContext('2d');
  if (x) { x.fillStyle = 'rgb(12,11,10)'; x.beginPath(); x.arc(size / 2, size / 2, size * .36, 0, Math.PI * 2); x.fill(); }
  return c;
}

export function startFishFrameScene(canvas: HTMLCanvasElement, options: {seed?: number} = {}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0, last = 0, time = 0, disposed = false, grid: HTMLCanvasElement | null = null;
  const seed = options.seed ?? Math.random();
  function draw() {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w*dpr) || canvas.height !== Math.round(h*dpr)) { canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr); }
    ctx.setTransform(dpr,0,0,dpr,0,0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#030303'; ctx.fillRect(0,0,w,h);
    // the unlit LEDs of the panel, faintly visible like the design's background
    const gp = goldfishModels().lower.pitch * layoutFor(w, h, 1).length;
    if (!grid || grid.width !== Math.round(gp * dpr)) grid = panelCell(Math.round(gp * dpr));
    const pattern = ctx.createPattern(grid, 'repeat');
    if (pattern) { ctx.save(); ctx.scale(1 / dpr, 1 / dpr); ctx.fillStyle = pattern; ctx.fillRect(0, 0, w * dpr, h * dpr); ctx.restore(); }
    const mobile = w < 768, count = mobile ? 1 : 2;
    for (let n = 0; n < count; n++) {
      const L = layoutFor(w, h, n), kind = fishKind(L.index);
      const s = goldfishMotion(time, L, startOffset(kind, L, (seed + n * .37) % 1));
      const grid = rasterGoldfish(modelOf(kind), {x: s.x, y: s.y, length: L.length * s.grow, yaw: s.yaw, yawTail: s.yawTail, splay: s.splay, pitchTilt: s.roll, screenTilt: s.tilt, time: s.clock, effort: s.effort, bend: s.bend});
      drawGoldfish(ctx, grid, dpr);
      if (n === 0) { canvas.dataset.fishYaw = s.yaw.toFixed(3); canvas.dataset.fishFrame = s.turning ? 'turn' : 'swim'; }
    }
    for (const b of goldfishBubbles(time, w, h, seed)) {
      if (b.alpha <= 0) continue;
      ctx.globalAlpha = b.alpha; ctx.drawImage(ledDot(b.size * dpr), b.x - b.size / 2, b.y - b.size / 2, b.size, b.size);
    }
    ctx.globalAlpha = 1;
    canvas.dataset.fishTime = time.toFixed(2);
  }
  function tick(now: number) { raf=0; if(disposed || document.hidden || motion.matches)return; if(last)time+=Math.min((now-last)/1000,.1); last=now; draw(); raf=requestAnimationFrame(tick); }
  function schedule() { cancelAnimationFrame(raf); raf=0; last=0; if(disposed||document.hidden)return; if(motion.matches)draw(); else raf=requestAnimationFrame(tick); }
  const observer = new ResizeObserver(draw); observer.observe(canvas);
  motion.addEventListener('change',schedule); document.addEventListener('visibilitychange',schedule); schedule(); draw();
  return {
    /** Draws the scene at an exact time (QA captures). */
    renderAt(t: number) { time = t; draw(); },
    destroy() { disposed=true; cancelAnimationFrame(raf); observer.disconnect(); motion.removeEventListener('change',schedule); document.removeEventListener('visibilitychange',schedule); },
  };
}

/**
 * The goldfish that swims inside a home card while the pointer is on it (or it has keyboard focus), like the other
 * home designs' visitors. The card's CSS moves the canvas along its patrol route; the fish faces the way it is being
 * carried, and when that flips it makes the same head-first U-turn toward the viewer as on the home screen.
 */
export interface CardPainter {
  /** Cell size as a multiple of the design dot pitch, given the fish length in px. */
  cell?: (length: number) => number;
  /** Width of the visitor in the card, px (default 112). */
  width?: number;
  draw: (ctx: CanvasRenderingContext2D, grid: Grid, dpr: number) => void;
}

export function startFishCard(canvas: HTMLCanvasElement, painter: CardPainter = {draw: drawGoldfish}) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const host = canvas.closest('.mobile-home-card'), route = canvas.closest<HTMLElement>('.home-card-animal-route');
  const wrap = canvas.closest<HTMLElement>('.home-card-animal');
  // a little larger than the text-art visitors, so the LED dots read; and carried without rotating
  const vw = painter.width ?? 112;
  wrap?.style.setProperty('--visitor-w', `${vw}px`); wrap?.style.setProperty('--visitor-aspect', `${vw}/${Math.round(vw * 80 / 112)}`);
  route?.style.setProperty('offset-rotate', '0deg');
  const model = goldfishModels().lower, first: 1 | -1 = model.faceRight ? 1 : -1, spin = model.faceRight ? -Math.PI : Math.PI;
  const yawOf = (f: 1 | -1) => (f === first ? 0 : spin);
  const entry = canvas.closest<HTMLElement>('.home-card-animal-entry');
  let raf = 0, last = 0, time = 0, disposed = false, hovered = false, focused = false, leaving = false, leaveTimer = 0;
  let facing: 1 | -1 = first, turnFrom: 1 | -1 = first, turnAt = -1e9, tilt = 0, ready = false;
  const TURN = 1.6;
  // As the sea animals' visitors (src/seaAscii.ts startSeaCard): the route's CSS animation is the one clock, and the way
  // the fish is carried is the route's own tangent (a little ahead and behind on the route), measured inside the card's
  // entry box, so the entry's slide-in, scrolling or a low frame rate never make it face the wrong way.
  const routeAnimation = () => route?.getAnimations().find(a => (a as CSSAnimation).animationName === 'home-animal-patrol') ?? null;
  const routeAt = () => { const r = route!.getBoundingClientRect(), e = entry?.getBoundingClientRect(); return {x: r.left + r.width / 2 - (e ? e.left : 0), y: r.top + r.height / 2 - (e ? e.top : 0)}; };
  function routeVelocity(a: Animation) {
    const T = Number(a.currentTime); if (!Number.isFinite(T)) return null;
    a.currentTime = T + 80; const ahead = routeAt(); a.currentTime = Math.max(0, T - 80); const behind = routeAt(); a.currentTime = T;
    return {vx: (ahead.x - behind.x) / .16, vy: (ahead.y - behind.y) / .16};
  }
  function draw(dt: number) {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    // which way the route is carrying the fish
    const anim = route ? routeAnimation() : null;
    if (anim) {
      const T = Number(anim.currentTime); if (Number.isFinite(T)) time = T / 1000;
      const v = routeVelocity(anim);
      if (v) {
        const want: 1 | -1 = v.vx >= 0 ? 1 : -1;
        // the very first look already faces the way it swims (no turn on arrival); later a change of way is a real U-turn
        if (!ready) { facing = turnFrom = want; turnAt = -1e9; }
        else if (Math.abs(v.vx) > 4 && want !== facing && time - turnAt > TURN) { turnFrom = facing; facing = want; turnAt = time; }
        const target = Math.abs(v.vx) + Math.abs(v.vy) > 1 ? facing * Math.max(-.4, Math.min(.4, Math.atan2(v.vy, Math.abs(v.vx) + 1e-6))) : 0;
        tilt = ready && dt > 0 ? tilt + (target - tilt) * Math.min(1, dt * 3) : target; ready = true;
        if (time < turnAt) turnAt = -1e9;   // the route's clock went back (a new lap of a paused animation): no half-finished turn
      }
    }
    const q = Math.max(0, Math.min(1, (time - turnAt) / TURN)), turning = q < 1;
    const y0 = yawOf(turnFrom), d = yawOf(facing) - y0, lag = .32;
    const ease = (v: number) => { const c = Math.max(0, Math.min(1, v)); return c * c * (3 - 2 * c) * .4 + c * .6; };
    const yaw = turning ? y0 + d * ease(q / (1 - lag)) : yawOf(facing);
    const yawTail = turning ? y0 + d * ease((q - lag) / (1 - lag)) : yaw;
    const a = Math.PI * q, e = restExtent(model);
    const length = Math.min(w / (e.maxX - e.minX) * .92, h / (e.maxY - e.minY) * .92) * (turning ? 1 + .06 * Math.sin(a) : 1);
    const grid = rasterGoldfish(model, {x: w / 2, y: h / 2, length, yaw, yawTail, time: time * .9, effort: 1 + (turning ? .4 * Math.sin(a) : 0),
      bend: turning ? .35 * Math.sign(d) * Math.sin(a) : 0, splay: turning ? Math.sin(a) ** 2 : 0, pitchTilt: turning ? .22 * Math.sin(a) : 0,
      screenTilt: turning ? 0 : tilt, slot: 1, cell: painter.cell?.(length) ?? 1});
    painter.draw(ctx, grid, dpr);
    canvas.dataset.fishCard = turning ? 'turn' : 'swim';
  }
  const active = () => hovered || focused || leaving;
  function tick(now: number) {
    raf = 0; if (disposed || !active() || document.hidden) return;
    const dt = last ? frameStep((now - last) / 1000) : 0; last = now; if (!routeAnimation()) time += dt;
    draw(dt); raf = requestAnimationFrame(tick);
  }
  function schedule() {
    cancelAnimationFrame(raf); raf = 0; last = 0;
    if (disposed || !active() || document.hidden) return;
    if (motion.matches) draw(0); else raf = requestAnimationFrame(tick);
  }
  // after the pointer leaves, the fish keeps swimming (and is drawn) while the card fades it out, so a still body never slides away
  const stopLeaving = () => { leaving = false; delete wrap?.dataset.leaving; schedule(); };
  const startLeaving = () => { if (hovered || focused) return; leaving = true; if (wrap) wrap.dataset.leaving = '1'; window.clearTimeout(leaveTimer); leaveTimer = window.setTimeout(stopLeaving, 700); };
  const settle = () => { window.clearTimeout(leaveTimer); leaving = false; delete wrap?.dataset.leaving; };
  const enter = () => { settle(); hovered = true; schedule(); }, leave = () => { hovered = false; startLeaving(); schedule(); };
  const focus = () => { settle(); focused = true; schedule(); }, blur = () => { focused = false; startLeaving(); schedule(); };
  host?.addEventListener('pointerenter', enter); host?.addEventListener('pointerleave', leave);
  host?.addEventListener('focusin', focus); host?.addEventListener('focusout', blur);
  document.addEventListener('visibilitychange', schedule); motion.addEventListener('change', schedule);
  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (!raf) draw(0); }) : null; resizeObserver?.observe(canvas);
  draw(0);
  return {
    destroy() {
      disposed = true; cancelAnimationFrame(raf); resizeObserver?.disconnect(); window.clearTimeout(leaveTimer); delete wrap?.dataset.leaving;
      host?.removeEventListener('pointerenter', enter); host?.removeEventListener('pointerleave', leave);
      host?.removeEventListener('focusin', focus); host?.removeEventListener('focusout', blur);
      document.removeEventListener('visibilitychange', schedule); motion.removeEventListener('change', schedule);
      wrap?.style.removeProperty('--visitor-w'); wrap?.style.removeProperty('--visitor-aspect'); route?.style.removeProperty('offset-rotate');
    },
  };
}
