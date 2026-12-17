import DATA from './goldfishBody.json';

/**
 * Goldfish as a body, like the whale: every LED dot of the approved design (sampled from the side-view art,
 * colour included) is attached to a 3-D body. Dots inside the body outline sit on a rounded trunk (near and far
 * side), dots outside it are thin fin membranes. The body bends in a travelling wave, the fins flow from their
 * roots, and the whole fish can turn about its vertical axis; the result is depth-tested into a grid of LED dots.
 * At rest, seen from the side, it reproduces the approved design.
 */

type Rec = [number, number, number, number, number, number, number, number, number, number, number, number];
interface Raw { length: number; pitch: [number, number]; axis: [number, number]; snout: [number, number]; dots: Rec[] }

export interface GoldfishModel {
  /** Dot pitch of the design, as a fraction of the body length. */
  pitch: number;
  /** Whether the snout points right in the design. */
  faceRight: boolean;
  /** Snout and tail-root positions (body-length units, from the body centre). */
  snout: [number, number]; root: [number, number]; eye: [number, number];
  /** Per sample: x, y, z(surface), r, g, b, fin, s, d, ux, uy, side, phase. */
  samples: Float32Array;
  count: number;
}

const STRIDE = 13;
/** Lateral half-width of the trunk relative to its half-height (a fancy goldfish is deep and round). */
const ROUNDNESS = .24;

/**
 * `slim` < 1 makes the fish slimmer (less tall) without changing its length. `level` turns the design so the body axis
 * (snout to tail root) is horizontal, plus `extra` radians (positive lifts the head). `eye` is the eye position in the
 * design (body lengths from the body centre); dots there are drawn as the dark eye on both sides of the head.
 */
function buildModel(raw: Raw, faceRight: boolean, opts: {slim?: number; level?: boolean; extra?: number; eye: [number, number]}): GoldfishModel {
  const slim = opts.slim ?? 1;
  const px = raw.pitch[0] / raw.length, py = raw.pitch[1] / raw.length;
  const target = faceRight ? Math.PI : 0, now = Math.atan2(raw.axis[1], raw.axis[0]);
  let d = opts.level ? target - now : 0;
  if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
  d -= (opts.extra ?? 0) * (faceRight ? -1 : 1);
  const c = Math.cos(d), sn = Math.sin(d);
  const turn = (x: number, y: number): [number, number] => [x * c - y * sn, (x * sn + y * c) * slim];
  const out: number[] = [];
  const [ex, ey] = turn(...opts.eye), eyeR = .95 * (px + py) / 2;
  // several samples per design dot, so no holes open up when the fish is turned or bent (fins swing the most)
  const subs2 = [[-.25, -.25], [.25, -.25], [-.25, .25], [.25, .25]];
  const subs3 = [-1 / 3, 0, 1 / 3].flatMap(a => [-1 / 3, 0, 1 / 3].map(b => [a, b]));
  // the eye is exactly one LED: the trunk dot nearest the design's eye
  let eyeDot = -1, best = Infinity;
  raw.dots.forEach((dt, i) => { if (dt[5]) return; const [tx, ty] = turn(dt[0], dt[1]); const dd = Math.hypot(tx - ex, ty - ey); if (dd < best) { best = dd; eyeDot = i; } });
  for (let di = 0; di < raw.dots.length; di++) {
    const [x, y, r0, g0, b0, fin, s, v, h, dd, ux0, uy0] = raw.dots[di];
    const [ux, uy] = [ux0 * c - uy0 * sn, ux0 * sn + uy0 * c];
    for (const [ox, oy] of di === eyeDot ? [[0, 0]] : fin ? subs3 : subs2) {    // the eye: a single sample, one cell
      const [sx, sy] = turn(x + ox * px, y + oy * py);
      let r = r0, g = g0, b = b0;
      if (!fin) {
        const e = Math.hypot(sx - ex, sy - ey) / eyeR;
        if (di === eyeDot) { r *= .04; g *= .03; b *= .02; }      // the eye: one dark LED, as in the design
        else if (e < 4.5 && Math.max(r, g, b) < 200) { r = 250; g = 238; b = 190; }   // one clean eye: no dark specks beside it
      }
      if (fin) out.push(sx, sy, 0, r, g, b, 1, s, dd, ux, uy, 1, Math.atan2(uy, ux));
      else {
        // the eye sits a hair proud of the surface, so its LED always wins the cell it falls in
        const z = ROUNDNESS * h * slim * Math.sqrt(Math.max(0, 1 - v * v)) + (di === eyeDot ? .012 : 0);
        out.push(sx, sy, z, r, g, b, 0, s, v, 0, 0, 1, 0);      // near side
        out.push(sx, sy, -z, r, g, b, 0, s, v, 0, 0, -1, 0);    // far side (seen when the fish has turned)
      }
    }
  }
  const snout = turn(...raw.snout), root = turn(raw.snout[0] + raw.axis[0], raw.snout[1] + raw.axis[1]);
  return {pitch: (px + py) / 2, faceRight, snout, root, eye: [ex, ey], samples: new Float32Array(out), count: out.length / STRIDE};
}

const raw = DATA as unknown as {upper: Raw; lower: Raw};
let cache: {upper: GoldfishModel; lower: GoldfishModel} | null = null;
export function goldfishModels() {
  if (!cache) cache = {
    upper: buildModel(raw.upper, true, {slim: .88, level: true, extra: -.06, eye: [.32, -.144]}),
    lower: buildModel(raw.lower, false, {eye: [-.368, -.032]}),
  };
  return cache;
}

const extents = new WeakMap<GoldfishModel, {minX: number; maxX: number; minY: number; maxY: number}>();
/** Horizontal / vertical extent of the fish at rest, in body lengths from its centre (as designed, not mirrored). */
export function restExtent(model: GoldfishModel) {
  let e = extents.get(model);
  if (!e) {
    e = {minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity};
    for (let k = 0; k < model.count; k++) {
      const x = model.samples[k * STRIDE], y = model.samples[k * STRIDE + 1];
      e.minX = Math.min(e.minX, x); e.maxX = Math.max(e.maxX, x); e.minY = Math.min(e.minY, y); e.maxY = Math.max(e.maxY, y);
    }
    extents.set(model, e);
  }
  return e;
}

export interface GoldfishPose {
  /** Screen position of the body centre, px. */
  x: number; y: number;
  /** Body length on screen, px (snout to tail root). */
  length: number;
  /** Rotation about the vertical axis: 0 = as in the design, PI = mirrored. */
  yaw: number;
  /** Swimming clock in seconds (drives tail beat and fin flow). */
  time: number;
  /** 0 = still (exactly the design), 1 = normal swimming. */
  effort: number;
  /** Sideways bend of the body (turns), -1..1. */
  bend: number;
  /** Depth tilt: positive leans the head toward the viewer. */
  pitchTilt?: number;
  /** Rotation in the screen plane (radians, positive turns the right end down): swimming up or down. */
  screenTilt?: number;
  /** Rotation of the tail end; the body twists between `yaw` (head) and this, so a turn is led by the head. */
  yawTail?: number;
  /** 0..1: fins fan out sideways (they spread as the fish turns toward the viewer). */
  splay?: number;
  /** Drawing surface (0 = home background, 1 = card). */
  slot?: number;
  /** Cell size as a multiple of the design's dot pitch (the text version uses larger cells). */
  cell?: number;
}

const TAU = Math.PI * 2;
/** The camera sits a little off the pure side view, so the body's sideways swing reads on screen. */
const VIEW_BIAS = .14;
const EYE_DISTANCE = 5;
const TAIL_HZ = 1.15, FIN_HZ = .55;

export interface Grid { cols: number; rows: number; depth: Float32Array; rgb: Float32Array; ox: number; oy: number; pitch: number }
const grids = new WeakMap<GoldfishModel, Grid[]>();

/** Depth-tests the posed fish into LED cells of `pitch` px, centred on the fish. Returns the grid (for drawing / QA). */
export function rasterGoldfish(model: GoldfishModel, pose: GoldfishPose): Grid {
  const cell = pose.cell ?? 1, L = pose.length, P = model.pitch * L * cell;
  const half = Math.ceil(1.6 / (model.pitch * cell)) + 2, cols = half * 2, rows = half * 2;
  // separate buffers per drawing surface (`slot`), so the home background and a card can draw the same fish
  const slot = pose.slot ?? 0;
  let list = grids.get(model);
  if (!list) { list = []; grids.set(model, list); }
  let grid = list[slot];
  if (!grid || grid.cols !== cols) {
    grid = {cols, rows, depth: new Float32Array(cols * rows), rgb: new Float32Array(cols * rows * 3), ox: 0, oy: 0, pitch: P};
    list[slot] = grid;
  }
  grid.depth.fill(-1e9); grid.pitch = P;
  // the dot lattice moves with the fish, so a swimming fish glides instead of crawling across a fixed lattice
  grid.ox = pose.x - half * P; grid.oy = pose.y - half * P;
  const yawHead = pose.yaw, yawTail = pose.yawTail ?? pose.yaw;
  const tilt = pose.pitchTilt || 0, cpt = Math.cos(tilt), spt = Math.sin(tilt);
  const sTilt = pose.screenTilt || 0, cs = Math.cos(sTilt), ss = Math.sin(sTilt);
  const tail = TAU * TAIL_HZ * pose.time, flow = TAU * FIN_HZ * pose.time, e = pose.effort, splay = pose.splay || 0;
  const S = model.samples, n = model.count, [rx, ry] = model.root;
  const toTail = model.faceRight ? -1 : 1;   // which way is "toward the tail" along x in the design
  // heading along the body: theta(u) = aK + bK * u, from the head's yaw at the snout to the tail's yaw 1.7 lengths behind
  const bK = (yawTail - yawHead) * toTail / 1.7, aK = yawHead - bK * model.snout[0] + VIEW_BIAS * Math.cos(yawHead);
  for (let k = 0; k < n; k++) {
    const o = k * STRIDE;
    let x = S[o], y = S[o + 1], z = S[o + 2];
    const fin = S[o + 6], s = S[o + 7];
    // the body swims with a wave that runs from behind the head to the tail: each part swings sideways (seen from the
    // side, it turns away and back, so it shortens and lengthens) a little later than the part in front of it
    const sb = Math.max(0, s - .15);
    const swing = e * (.32 * Math.pow(sb, 1.4)) * Math.sin(tail - TAU * .55 * s) + pose.bend * .9 * sb * sb;
    // a slight up-and-down flex runs down the body too, and the head nods a little with every beat
    y += e * .012 * Math.sin(tail - TAU * .7 * s + .8) * (.3 + s);
    if (fin) {
      const d = S[o + 8], ux = S[o + 9], uy = S[o + 10], ph = S[o + 12];
      const side = uy < 0 ? 1 : -1;                     // fins above / below the body
      if (s > .9) {
        // tail fin: its lobes open and close with the beat and the tips lag behind like silk
        const beat = tail - TAU * .55 * d;
        const ang = e * (.16 * Math.sin(beat) + .14 * side * Math.sin(beat + 1.2)) + .06 * Math.sin(flow - TAU * .8 * d + ph);
        const dx = x - rx, dy = y - ry, ca = Math.cos(ang), sa = Math.sin(ang);
        x = rx + dx * ca - dy * sa; y = ry + dx * sa + dy * ca;
        z += e * .22 * d * Math.sin(beat - 1.1);         // the tips trail the body's swing
      } else if (side < 0 && s < .7) {
        // pectoral and pelvic fins row: forward-down, then back, the tips following
        const row = Math.sin(TAU * 1.4 * pose.time - TAU * .5 * d + ph);
        const ang = (.1 + .15 * e) * row * Math.min(1, d * 6), ca = Math.cos(ang) - 1, sa = Math.sin(ang);
        x += d * (ux * ca - uy * sa); y += d * (ux * sa + uy * ca);
        z += .15 * d * Math.sin(TAU * 1.4 * pose.time - TAU * .5 * d + ph + 1.2);
      } else {
        // dorsal and long trailing fins ripple from the root like cloth
        const wave = Math.sin(TAU * 1.1 * d - flow * 1.6 + ph * .6 + s * 1.4);
        const amp = (.07 + .2 * e) * d;
        x += -uy * amp * wave; y += ux * amp * wave;
        z += (.06 + .14 * e) * d * Math.sin(TAU * .9 * d - flow * 1.9 + ph);
      }
      x += toTail * .04 * e * d;                          // fins trail a little behind when swimming
      z += splay * .55 * d * side;                        // fanned out sideways (seen when the fish faces the viewer)
    }
    // the sideways swing: rotate this part about the point of the spine in front of it (x-z plane)
    if (swing !== 0) {
      // pivot a little ahead of this part along the spine, so the body bends rather than hinging at the head
      const pivot = model.snout[0] + toTail * Math.max(.15, s - .35);
      const dx = x - pivot, ca = Math.cos(swing), sa = Math.sin(swing);
      x = pivot + dx * ca; z += -dx * sa * toTail;
    }
    // tilt around the horizontal axis (head toward / away from the viewer)
    const y2 = y * cpt - z * spt, z2 = y * spt + z * cpt;
    // the spine curves smoothly from the head's heading to the tail's (seen from above it is an arc), so a turn led by
    // the head bends the whole body round instead of rotating parts of it separately
    const u = x;
    let X: number, Z: number, th: number;
    if (Math.abs(bK) < 1e-6) { th = aK; X = u * Math.cos(aK); Z = -u * Math.sin(aK); }
    else { th = aK + bK * u; X = (Math.sin(th) - Math.sin(aK)) / bK; Z = (Math.cos(th) - Math.cos(aK)) / bK; }
    const ct = Math.cos(th), st = Math.sin(th);
    X += z2 * st; Z += z2 * ct;
    const kp = EYE_DISTANCE / (EYE_DISTANCE - Z);
    const PX = X * kp, PY = y2 * kp;
    const sx = pose.x + (PX * cs - PY * ss) * L, sy = pose.y + (PX * ss + PY * cs) * L;
    const col = Math.floor((sx - grid.ox) / P), row = Math.floor((sy - grid.oy) / P);
    if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
    const at = row * cols + col;
    if (Z <= grid.depth[at]) continue;
    grid.depth[at] = Z;
    // shading: the trunk is a little darker where its surface turns away; fins dim when seen edge-on
    let light: number;
    if (fin) light = .92 + .08 * Math.max(Math.abs(ct), splay);
    else {
      const v = S[o + 8], nz = S[o + 11] * Math.sqrt(Math.max(0, 1 - v * v)), facing = nz * ct;
      light = .95 + .05 * Math.max(0, facing) - .05 * Math.max(0, -facing);
    }
    grid.rgb[at * 3] = S[o + 3] * light; grid.rgb[at * 3 + 1] = S[o + 4] * light; grid.rgb[at * 3 + 2] = S[o + 5] * light;
  }
  return grid;
}

// LED dot stamps, cached per quantised colour and size
const stamps = new Map<string, HTMLCanvasElement>();
function stamp(r: number, g: number, b: number, size: number) {
  // colours are quantised so the few hundred LED shades of the design are drawn from a small cache of stamps
  const q = (v: number) => Math.min(255, Math.round(v / 20) * 20);
  const R = q(r), G = q(g), B = q(b), key = `${R},${G},${B},${size}`;
  let c = stamps.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = size;
    const x = c.getContext('2d')!, m = size / 2;
    // the design's LED: a large near-white core with an orange rim; lit neighbours touch, so a lit area reads as
    // bright dots on an orange glow, while a lone dot stands out with dark around it. Dim dots (eye, markings,
    // fin edges) are the same LED at lower brightness and turn orange as they dim.
    const lum = Math.min(1, Math.max(R, G, B, 1) / 245);
    const warm = 1 - lum;                                   // dimmer LEDs look more orange
    const core = [255, 252 - 70 * warm, 228 - 170 * warm].map(v => Math.round(v * lum));
    const rim = [226, 128, 28].map(v => Math.round(v * Math.pow(lum, 1.15)));
    // orange cell (rounded, so lone dots look round) with the bright core on top
    x.fillStyle = `rgb(${rim[0]},${rim[1]},${rim[2]})`;
    const rr = size * .38; x.beginPath();
    x.moveTo(rr, 0); x.arcTo(size, 0, size, size, rr); x.arcTo(size, size, 0, size, rr); x.arcTo(0, size, 0, 0, rr); x.arcTo(0, 0, size, 0, rr); x.fill();
    const grad = x.createRadialGradient(m, m, 0, m, m, m * .82);
    grad.addColorStop(0, `rgb(${core[0]},${core[1]},${core[2]})`);
    grad.addColorStop(.6, `rgb(${core[0]},${core[1]},${core[2]})`);
    grad.addColorStop(1, `rgba(${core[0]},${core[1]},${core[2]},0)`);
    x.fillStyle = grad; x.beginPath(); x.arc(m, m, m * .82, 0, TAU); x.fill();
    if (stamps.size > 3000) stamps.clear();
    stamps.set(key, c);
  }
  return c;
}

export function stampCount() { return stamps.size; }

/** A lit LED dot of the design (for the golden bubbles). */
export function ledDot(size: number) { return stamp(250, 236, 190, Math.max(2, Math.round(size))); }

// pixel copies of the stamps, for writing the dots straight into an image
const stampPixels = new Map<HTMLCanvasElement, Uint32Array>();
function pixelsOf(c: HTMLCanvasElement) {
  let px = stampPixels.get(c);
  if (!px) {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    px = new Uint32Array(d.buffer.slice(0));
    if (stampPixels.size > 3000) stampPixels.clear();
    stampPixels.set(c, px);
  }
  return px;
}

interface Painter { canvas: HTMLCanvasElement; image: ImageData | null; words: Uint32Array | null; prev: [number, number, number, number] | null }
const painters = new WeakMap<Grid, Painter>();

/**
 * Draws the rastered fish as LED dots. Each lit cell's dot is copied as pixels into one image of the fish (cells never
 * overlap, so this is a plain copy), and that image is laid on the scene in a single draw. Only the cells around the
 * fish are cleared, uploaded and drawn.
 */
export function drawGoldfish(ctx: CanvasRenderingContext2D, grid: Grid, dpr: number) {
  const {cols, rows, depth, rgb, pitch: P} = grid, size = Math.max(2, Math.round(P * dpr));
  let p = painters.get(grid);
  if (!p) { p = {canvas: document.createElement('canvas'), image: null, words: null, prev: null}; painters.set(grid, p); }
  const W = cols * size, H = rows * size, x = p.canvas.getContext('2d');
  if (!x) return;
  if (p.canvas.width !== W || p.canvas.height !== H || !p.image) {
    p.canvas.width = W; p.canvas.height = H; p.image = x.createImageData(W, H); p.words = new Uint32Array(p.image.data.buffer); p.prev = null;
  }
  const words = p.words!;
  let c0 = cols, c1 = -1, r0 = rows, r1 = -1;
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) if (depth[row * cols + col] !== -1e9) {
    if (col < c0) c0 = col; if (col > c1) c1 = col; if (row < r0) r0 = row; if (row > r1) r1 = row;
  }
  // clear what the previous frame drew
  const clear = (a: number, b: number, c: number, d: number) => {
    for (let y = c * size; y < (d + 1) * size; y++) words.fill(0, y * W + a * size, y * W + (b + 1) * size);
  };
  if (p.prev) clear(...p.prev);
  if (c1 < 0) { p.prev = null; return; }
  for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) {
    const at = row * cols + col;
    if (depth[at] === -1e9) continue;
    const src = pixelsOf(stamp(rgb[at * 3], rgb[at * 3 + 1], rgb[at * 3 + 2], size));
    let o = row * size * W + col * size;
    for (let j = 0, k = 0; j < size; j++, o += W) for (let i = 0; i < size; i++, k++) words[o + i] = src[k];
  }
  const u = p.prev ? [Math.min(c0, p.prev[0]), Math.max(c1, p.prev[1]), Math.min(r0, p.prev[2]), Math.max(r1, p.prev[3])] : [c0, c1, r0, r1];
  x.putImageData(p.image!, 0, 0, u[0] * size, u[2] * size, (u[1] - u[0] + 1) * size, (u[3] - u[2] + 1) * size);
  p.prev = [c0, c1, r0, r1];
  ctx.drawImage(p.canvas, c0 * size, r0 * size, (c1 - c0 + 1) * size, (r1 - r0 + 1) * size,
    grid.ox + c0 * P, grid.oy + r0 * P, (c1 - c0 + 1) * P, (r1 - r0 + 1) * P);
}
