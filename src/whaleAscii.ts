/**
 * 「夜の海とクジラ」: black water and whales drawn only with text.
 *
 * Approach (taken from how ASCII-art pieces such as ascii-magic.com's are built, "a function from time to a frame of text"):
 *   1. a pure function of time paints a brightness (0..1) for every character cell,
 *   2. brightness is turned into a character of a dark-to-light ramp (" .:-=+*#%@") with an ordered (Bayer) dither,
 *   3. the grid is drawn on a canvas in a monospace font, only while visible, and as one still frame for reduced motion.
 * Motion follows the usual UI-animation rules (emilkowalski/skills): slow ease-in-out curves only, a long smooth
 * swimming wave rather than a looping cut, and nothing runs while the tab is hidden or the user asks for less motion.
 *
 * Whale shape: a side view. A spine curve carries a travelling wave that grows toward the tail; the body is a
 * thickness profile around that spine (rounded head, widest at the shoulder, thin tail stock), with a dorsal fin,
 * a swinging pectoral fin, belly grooves, an eye, a mouth line and tail flukes that foreshorten as they beat.
 * Everything is a function of time, so any frame can be reproduced (tests, the still frame for reduced motion).
 */

export interface WhaleLayout { cell: number; cw: number; cols: number; rows: number }
export interface WhaleState { x: number; y: number; length: number; dir: 1 | -1; phase: number; depth: number; visible: boolean }

export const RAMP = ' .:-=+*#%@';
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** A small deterministic hash in 0..1, so particles are reproducible. */
export function hash(n: number) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }

export function whaleLayout(w: number, h: number): WhaleLayout {
  const cell = clamp(Math.round(w / 52), 9, 15), cw = cell * .6;
  return { cell, cw, cols: Math.ceil(w / cw), rows: Math.ceil(h / cell) };
}
/** Body length in pixels for a screen of w × h. */
export function whaleLength(w: number, h: number) { return clamp(Math.min(w * .78, h * 2.1), 200, 820); }

/** Where a whale is at `time` (seconds): it crosses the whole screen slowly, then leaves and comes back. */
export function whaleState(index: 0 | 1, time: number, w: number, h: number): WhaleState {
  const big = index === 0, L = whaleLength(w, h) * (big ? 1 : .52);
  const period = big ? 52 : 70, offset = big ? .22 : .62;
  const p = ((time / period + offset) % 1 + 1) % 1;            // 0..1 along the course
  const travel = w + L * 1.3, dir: 1 | -1 = big ? 1 : -1;
  const eased = p + Math.sin(p * TAU) * .012;                    // a faint surge, never a stop
  const head = dir === 1 ? -L * .2 + eased * travel + L * .0 : w + L * .2 - eased * travel;
  const x = head - dir * L / 2;                                  // body centre
  const drift = Math.sin(time * TAU / (big ? 19 : 27) + (big ? 0 : 2.1));
  const y = big ? h * (.43 + .07 * drift) : h * (.72 + .045 * drift);
  const beat = big ? .24 : .17;                                  // tail beats per second
  return { x, y, length: L, dir, phase: time * beat * TAU + (big ? 0 : 1.7), depth: big ? 0 : 1, visible: x + L > -10 && x - L < w + 10 };
}

/** Spine height at body parameter u (0 head … 1 tail), in units of the body length. */
function spine(u: number, phase: number) {
  const env = .02 + .1 * Math.pow(u, 1.8);
  // the wave is driven by `phase`; its slow envelope (every 4th beat) lifts and lowers the head a little
  return env * Math.sin(TAU * .72 * u - phase) + .035 * Math.sin(phase * .25) * (u - .3);
}
/** Half thickness at u in units of the body length. */
function thickness(u: number) {
  let g: number;
  if (u < .3) { const q = (.3 - u) / .3; g = Math.sqrt(Math.max(0, 1 - q * q)); }
  else g = Math.pow(Math.max(0, 1 - Math.pow((u - .3) / .64, 1.55)), 1.15);
  return .098 * Math.max(g, u < .94 ? .1 : 0);
}
function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return [Math.hypot(px - ax - dx * t, py - ay - dy * t), t] as const;
}

/** Brightness (0..1) of one whale at pixel (px,py); 0 where there is no whale. */
export function whaleLight(s: WhaleState, time: number, px: number, py: number): number {
  const L = s.length, u = s.dir === 1 ? (s.x + L / 2 - px) / L : (px - (s.x - L / 2)) / L;
  const ph = s.phase;
  let out = 0;
  // body
  if (u > -.01 && u < .945) {
    const uc = Math.max(0, u), ys = s.y + spine(uc, ph) * L;
    const hh = thickness(uc) * L, d0 = (py - ys) / (hh || 1);
    const fin = u > .56 && u < .8 ? .85 * Math.exp(-Math.pow((u - .66) / .035, 2)) * smooth(-.2, -1, d0) : 0;
    const top = d0 < 0 ? 1 + fin : 1;
    const d = d0 / top;
    if (Math.abs(d) < 1) {
      const lit = Math.pow(Math.max(0, -d), .9);
      const rim = Math.pow(Math.abs(d), 7);
      let b = .5 + .4 * lit + .3 * rim;
      if (d > .12 && u > .08 && u < .64) b *= .8 + .2 * Math.sin(Math.PI * (d - .12) / .88 * 8.5 + u * 5); // belly grooves
      b *= .9 + .1 * Math.sin(px * .045 + py * .031 + time * .6);                                                    // water shimmer
      const eye = Math.hypot((u - .085) * L, (py - (ys + .1 * hh))) ; if (eye < L * .0085 + 1) b = 1; else if (eye < L * .017 + 2) b *= .15;
      const mouth = (py - (ys + (.34 + .75 * u) * hh)); if (u < .24 && Math.abs(mouth) < Math.max(1.2, L * .0042)) b *= .12;
      out = Math.max(out, b);
    }
  }
  // pectoral fin (a long tapered paddle that rows slowly)
  {
    const uf = .27, bx = s.dir === 1 ? s.x + L / 2 - uf * L : s.x - L / 2 + uf * L;
    const by = s.y + spine(uf, ph) * L + .6 * thickness(uf) * L;
    const a = .95 + .3 * Math.sin(ph * .5 + 1);
    const ex = bx - s.dir * Math.cos(a) * .17 * L, ey = by + Math.sin(a) * .17 * L;
    const [dist, t] = segmentDistance(px, py, bx, by, ex, ey), r = (.034 - .026 * t) * L;
    if (dist < r) out = Math.max(out, .62 + .3 * Math.pow(dist / r, 4));
  }
  // tail flukes
  if (u > .85) {
    const u0 = .93, eps = .01, y0 = spine(u0, ph), y1 = spine(u0 + eps, ph);
    const tx = s.dir === 1 ? s.x + L / 2 - u0 * L : s.x - L / 2 + u0 * L, ty = s.y + y0 * L;
    let bx = -s.dir * eps * L, by = (y1 - y0) * L; const bl = Math.hypot(bx, by); bx /= bl; by /= bl;
    const rx = px - tx, ry = py - ty, a = rx * bx + ry * by, b = (-rx * by + ry * bx);
    const span = .115 * L, flat = .5 + .5 * Math.abs(Math.cos(ph * .5 + .6)), bb = b / (.4 + .6 * flat), q = Math.abs(bb) / span;
    if (q < 1) {
      const le = .012 * L + .11 * L * Math.pow(q, 1.15), te = le + (.05 * (1 - Math.pow(q, 1.5)) + .012) * L;
      if (a > le - .06 * L && a < te - .06 * L + .06 * L && a > le && a < te) out = Math.max(out, .6 + .3 * Math.pow(q, 3) + .1 * Math.sin(q * 11 + ph));
    }
    if (u < .945 && Math.abs(a) < .04 * L && Math.abs(b) < .012 * L) out = Math.max(out, .4); // tail stock joins the flukes
  }
  return Math.min(1, out) * (s.depth ? .8 : 1);
}

/** Faint light shafts from the surface, plus slowly drifting plankton. Returns brightness 0..1. */
export function waterLight(time: number, w: number, h: number, px: number, py: number) {
  const depth = py / h;
  const ray = Math.pow(Math.max(0, Math.sin(px * .0105 - py * .0062 + time * .07 + Math.sin(px * .003 + time * .05) * 1.3)), 6);
  return ray * (1 - depth) * .1;
}
export function planktonAt(time: number, w: number, h: number, L: WhaleLayout, out: Float32Array) {
  const n = Math.round(w * h / 5200);
  for (let i = 0; i < n; i++) {
    const sx = hash(i * 3.1), sy = hash(i * 7.7 + 1), sp = .006 + .012 * hash(i * 1.3 + 9);
    const x = ((sx * w + time * (4 + 8 * hash(i + .5)) + Math.sin(time * .2 + i) * 6) % w + w) % w;
    const y = ((sy * h - time * sp * h * 4) % h + h) % h;
    const c = Math.floor(x / L.cw), r = Math.floor(y / L.cell);
    if (c < 0 || c >= L.cols || r < 0 || r >= L.rows) continue;
    const tw = .5 + .5 * Math.sin(time * (.6 + hash(i * 2.2)) + i * 5);
    const k = r * L.cols + c; out[k] = Math.max(out[k], .12 + .22 * tw * hash(i * 4.4 + 2));
  }
}
/** Bubbles the near whale breathes out every so often, rising and swaying. */
export function blowBubbles(time: number, w: number, h: number, L: WhaleLayout, out: Float32Array) {
  const gap = 15, count = 9;
  for (let k = Math.floor(time / gap) - 1; k <= Math.floor(time / gap); k++) {
    const t0 = k * gap + 4;
    for (let i = 0; i < count; i++) {
      const ts = t0 + i * .22, age = time - ts;
      if (age < 0 || age > 6) continue;
      const s = whaleState(0, ts, w, h); if (!s.visible) continue;
      const hx = s.dir === 1 ? s.x + s.length / 2 - .2 * s.length : s.x - s.length / 2 + .2 * s.length;
      const hy = s.y + spine(.2, s.phase) * s.length - thickness(.2) * s.length;
      const x = hx + Math.sin(age * 1.7 + i) * 9 + age * 3 * (hash(i + k) - .5), y = hy - age * (22 + 9 * hash(i * 2 + k)) * h / 700;
      const c = Math.floor(x / L.cw), r = Math.floor(y / L.cell);
      if (c < 0 || c >= L.cols || r < 0 || r >= L.rows) continue;
      out[r * L.cols + c] = Math.max(out[r * L.cols + c], .75 * (1 - age / 6) + .1);
    }
  }
}

/** Fill the brightness grids for one moment: `near` (the big whale, bubbles) and `far` (the small whale, water). */
export function paintWhaleFrame(time: number, w: number, h: number, L: WhaleLayout, near: Float32Array, far: Float32Array) {
  near.fill(0); far.fill(0);
  const sn = whaleState(0, time, w, h), sf = whaleState(1, time, w, h);
  for (let r = 0; r < L.rows; r++) {
    const py = (r + .5) * L.cell;
    for (let c = 0; c < L.cols; c++) {
      const px = (c + .5) * L.cw, k = r * L.cols + c;
      far[k] = waterLight(time, w, h, px, py);
      if (sf.visible) { const v = whaleLight(sf, time, px, py); if (v > far[k]) far[k] = v; }
      if (sn.visible) near[k] = whaleLight(sn, time, px, py);
    }
  }
  planktonAt(time, w, h, L, far); blowBubbles(time, w, h, L, near);
}

const NEAR = '222,240,246', FAR = '120,172,196';
/** Draw the grids as text. Ordered dither keeps the soft gradients of the body readable in so few characters. */
export function drawWhaleText(ctx: CanvasRenderingContext2D, L: WhaleLayout, near: Float32Array, far: Float32Array, w: number, h: number) {
  ctx.setTransform(ctx.getTransform()); ctx.globalAlpha = 1;
  ctx.fillStyle = '#04070a'; ctx.fillRect(0, 0, w, h);
  ctx.font = `600 ${Math.round(L.cell * .9)}px ui-monospace,"SFMono-Regular",Menlo,monospace`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const max = RAMP.length - 1, buckets: Array<Array<[number, number]>> = Array.from({ length: max * 2 }, () => []);
  for (let r = 0; r < L.rows; r++) for (let c = 0; c < L.cols; c++) {
    const k = r * L.cols + c, isNear = near[k] >= far[k] && near[k] > 0, v = isNear ? near[k] : far[k];
    if (v <= .02) continue;
    const idx = clamp(Math.floor(Math.pow(v, .85) * max + (BAYER[(r & 3) * 4 + (c & 3)] / 16 - .5) + .5), 0, max);
    if (idx < 1) continue;
    buckets[(idx - 1) * 2 + (isNear ? 0 : 1)].push([c, r]);
  }
  buckets.forEach((cells, b) => {
    if (!cells.length) return;
    const idx = (b >> 1) + 1, alpha = .3 + .7 * idx / max;
    ctx.fillStyle = `rgba(${b & 1 ? FAR : NEAR},${alpha.toFixed(2)})`;
    const ch = RAMP[idx];
    for (const [c, r] of cells) ctx.fillText(ch, (c + .5) * L.cw, (r + .5) * L.cell + .5);
  });
}

/** Start the animation on a canvas (full screen behind the home menu). */
export function startWhaleAscii(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let raf = 0, last = 0, time = 0, disposed = false, near = new Float32Array(0), far = new Float32Array(0);
  function draw() {
    if (!ctx || disposed) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const L = whaleLayout(w, h), n = L.cols * L.rows;
    if (near.length !== n) { near = new Float32Array(n); far = new Float32Array(n); }
    const t = motion.matches ? 6 : time;
    paintWhaleFrame(t, w, h, L, near, far);
    drawWhaleText(ctx, L, near, far, w, h);
    const s = whaleState(0, t, w, h); canvas.dataset.whaleX = s.x.toFixed(0); canvas.dataset.whaleTime = t.toFixed(2); canvas.dataset.whaleState = 'ready';
  }
  function tick(now: number) { raf = 0; if (disposed || document.hidden || motion.matches) return; if (last) time += Math.min((now - last) / 1000, .1); last = now; draw(); raf = requestAnimationFrame(tick); }
  function schedule() { cancelAnimationFrame(raf); raf = 0; last = 0; if (disposed || document.hidden) return; if (motion.matches) draw(); else raf = requestAnimationFrame(tick); }
  const observer = new ResizeObserver(draw); observer.observe(canvas);
  motion.addEventListener('change', schedule); document.addEventListener('visibilitychange', schedule);
  draw(); schedule();
  return {
    renderAt(t: number) { time = t; draw(); },
    destroy() { disposed = true; cancelAnimationFrame(raf); observer.disconnect(); motion.removeEventListener('change', schedule); document.removeEventListener('visibilitychange', schedule); },
  };
}
