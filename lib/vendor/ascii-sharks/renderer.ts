import {goldfishPart} from './goldfish';
import {WaterScenery} from "./scenery";
import {jellyPart,jellyRim,jellyStrand,jellyStrandWidth} from "./jellyfish";
import { whalePart,whaleRoll,whaleSurface,whaleColor,whaleGroove } from "./whale";
import { rayPart,mantaStroke } from "./ray";
import { turtlePart, turtleSeam } from "./turtle";
import { bodyReach } from "./body";
/**
 * Draws the World as a grid of ASCII cells:
 *   1. a pure black cell grid
 *   2. a wake field that diffuses where things swim, lighting the dots cyan
 *   3. fish as tiny round dots, one per cell
 *   4. sharks rasterised cell-by-cell with supersampled edges: grey blocks
 *      shaded by the light, dense glyphs, and shimmering accent colours
 */
import { clamp, hash3, smoothstep } from "./math";
import { SHARK_NODES, type Shark, type SharkKind, type World } from "./world";

const ALPHA_LEVELS = 6;
const FISH_ALPHAS = [0.25, 0.36, 0.46, 0.58, 0.68];

// Dot colour classes: blue, green, red, pale; the last entry is the cyan wake.
const DOT_RGB: [number, number, number][] = [
  [48, 52, 235],
  [52, 205, 60],
  [228, 50, 44],
  [190, 212, 255],
  [110, 230, 255],
];
const DOT_BASE_ALPHA = [1, 1, 1, 1, 1];
const WAKE = DOT_RGB.length - 1;

const ACCENTS = ["#e0892c", "#e03a32", "#b44ae0", "#33c8cc", "#3cb54a", "#3150e8", "#d9c14a"];

// Sparse glyphs on bright skin, dense glyphs in shadow, so the texture
// reinforces the shading instead of fighting it.
const SKIN_RAMP = ":;t%SX8#@";
const FIN_GLYPHS = "%;tS:";
const RIDGE_GLYPHS = "@8%";
const EDGE_HEAVY = ":;";
const EDGE_LIGHT = ".',`";


const FLAG_BODY = 1;
const FLAG_EDGE = 2;
const FLAG_FIN = 3;
const FLAG_RIDGE = 4;
const FLAG_EYE = 5;
/** Dark skin markings: tiger bars, zebra-shark spots. */
const FLAG_MARK = 6;
const FLAG_THREAD = 7;
const MARK_GLYPHS = "#%@";

// Sub-cell sample offsets for anti-aliased silhouettes.
const SUBSAMPLES = [0.25, 0.3, 0.75, 0.3, 0.25, 0.72, 0.75, 0.72];

/** Classic top-down half-width at s ∈ [0, 1] (snout → tail), as a fraction of length. */
export function classicHalfWidth(s: number) {
  if (s < 0.13) return 0.09 * Math.pow(Math.sin(((s / 0.13) * Math.PI) / 2), 0.95);
  if (s < 0.3) return 0.09 + 0.016 * smoothstep(0.13, 0.3, s);
  if (s < 0.84) return 0.019 + 0.087 * Math.pow(1 - (s - 0.3) / 0.54, 1.25);
  const k = (s - 0.84) / 0.16;
  return 0.019 * (1 - k) + 0.012 * Math.sin(k * Math.PI);
}

/** Body outline and fin layout per species. All values are fractions of length. */
interface SharkShape {
  halfWidth: (s: number) => number;
  /** Pectoral fin: leading root, trailing root, tip position along the body, and reach. */
  pectoral: [number, number, number, number];
  /** Notched (falcate) trailing edge on the pectorals. */
  falcate: boolean;
  /** Pelvic fins: leading root, trailing root, tip, reach. */
  pelvic: [number, number, number, number];
  /** Forked caudal fin reach, or 0 when the tail is a ribbon (zebra shark). */
  caudal: number;
  dorsal: [number, number];
  secondDorsal: [number, number];
  /**
   * Hammerheads' cephalofoil: half-span, how far its tips sweep back, its depth, and the
   * notch in the middle of the front edge. All fractions of length; absent for other sharks.
   */
  head?: { span: number; sweep: number; depth: number; notch: number };
  /** null when the eyes sit somewhere else (hammerhead: on the cephalofoil tips). */
  eye: [number, number] | null;
  gills: [number, number];
  /** Skin colour multipliers (r, g, b). */
  tint: [number, number, number];
}

const SHAPES: Record<SharkKind, SharkShape> = {
  goldfish: {
    halfWidth:s=>.135*Math.sqrt(Math.max(0,1-((s-.235)/.235)**2)),
    pectoral:[.2,.4,.53,.28],falcate:false,pelvic:[1,1,1,0],caudal:0,
    dorsal:[1,1],secondDorsal:[1,1],eye:null,gills:[1,1],tint:[1,.65,.24],
  },
  jellyfish: {
    halfWidth: () => .235,
    pectoral: [.06,.30,.20,.24],
    falcate: false, pelvic: [1,1,1,0], caudal: 0,
    dorsal: [1,1], secondDorsal: [1,1], eye: null, gills: [1,1],
    tint: [.96,.88,1.08],
  },
  ray: {
    halfWidth: (s) => .135 * Math.sqrt(Math.max(0,1-((s-.29)/.26)**2)),
    pectoral: [.075,.59,.33,.44],
    falcate: false,
    pelvic: [1,1,1,0],
    caudal: 0,
    dorsal: [1,1],
    secondDorsal: [1,1],
    eye: [.12,.14],
    gills: [1,1],
    tint: [1.05,.97,.82],
  },
  turtle: {
    halfWidth: (s) => s < 0.16 ? 0.065 * Math.sqrt(Math.max(0,1-((s-.08)/.08)**2))
      : s < 0.24 ? 0.035 : s < 0.91 ? 0.235 * Math.sqrt(Math.max(0,1-((s-.575)/.335)**2)) : 0.018 * (1-s)/.09,
    pectoral: [0.27, 0.45, 0.22, 0.34],
    falcate: false,
    pelvic: [0.7, 0.84, 0.9, 0.27],
    caudal: 0,
    dorsal: [1, 1],
    secondDorsal: [1, 1],
    eye: [0.06, 0.1],
    gills: [1, 1],
    tint: [0.88, 1.04, 0.9],
  },
  whale: {
    halfWidth: (s) => s < 0.12 ? 0.075 + 0.045 * smoothstep(0, 0.12, s)
      : s < 0.38 ? 0.12 : s < 0.86 ? 0.12 * (1 - smoothstep(0.38, 0.9, s)) + 0.012 : 0.014,
    pectoral: [0.2, 0.4, 0.53, 0.29],
    falcate: false,
    pelvic: [0.9, 0.99, 0.96, 0.16],
    caudal: 0.16,
    dorsal: [0.58, 0.63],
    secondDorsal: [1, 1],
    eye: [0.09, 0.13],
    gills: [1, 1],
    tint: [0.8, 0.95, 1.08],
  },
  classic: {
    halfWidth: classicHalfWidth,
    pectoral: [0.17, 0.45, 0.50, 0.26],
    falcate: true,
    pelvic: [0.57, 0.65, 0.69, 0.085],
    caudal: 0.085,
    dorsal: [0.33, 0.47],
    secondDorsal: [0.71, 0.76],
    eye: [0.1, 0.14],
    gills: [0.19, 0.29],
    tint: [0.92, 0.97, 1.05],
  },
  // Slim neck under a wide, swept-back cephalofoil (drawn in sampleShark),
  // tall first dorsal, long upper tail lobe. Bronze-olive grey.
  hammerhead: {
    halfWidth: (s) => {
      if (s < 0.06) return 0.045;
      if (s < 0.3) return 0.045 + 0.061 * smoothstep(0.06, 0.3, s);
      return classicHalfWidth(s) * 0.92;
    },
    head: { span: 0.17, sweep: 0.035, depth: 0.09, notch: 0 },
    pectoral: [0.19, 0.43, 0.48, 0.235],
    falcate: true,
    pelvic: [0.56, 0.63, 0.67, 0.075],
    caudal: 0.11,
    dorsal: [0.28, 0.44],
    secondDorsal: [0.7, 0.74],
    eye: null,
    gills: [0.16, 0.26],
    tint: [0.96, 0.98, 0.9],
  },
  // Blunt, square snout on a heavy body; barred back. Warm grey-brown.
  tiger: {
    halfWidth: (s) => {
      if (s < 0.13) return 0.1 * Math.pow(Math.sin(((s / 0.13) * Math.PI) / 2), 0.45);
      if (s < 0.3) return 0.1 + 0.014 * smoothstep(0.13, 0.3, s);
      if (s < 0.84) return 0.019 + 0.095 * Math.pow(1 - (s - 0.3) / 0.54, 1.2);
      const k = (s - 0.84) / 0.16;
      return 0.019 * (1 - k) + 0.012 * Math.sin(k * Math.PI);
    },
    pectoral: [0.15, 0.42, 0.53, 0.25],
    falcate: true,
    pelvic: [0.57, 0.65, 0.69, 0.085],
    caudal: 0.095,
    dorsal: [0.33, 0.46],
    secondDorsal: [0.71, 0.75],
    eye: [0.08, 0.12],
    gills: [0.19, 0.28],
    tint: [1.08, 0.97, 0.82],
  },
  // Short rounded head, body done by half-length, then a long ribbon of a
  // tail fin. Broad rounded pectorals, spotted sandy skin.
  zebra: {
    halfWidth: (s) => {
      if (s < 0.1) return 0.075 * Math.pow(Math.sin(((s / 0.1) * Math.PI) / 2), 0.7);
      if (s < 0.28) return 0.075 + 0.025 * smoothstep(0.1, 0.28, s);
      if (s < 0.55) return 0.022 + 0.078 * Math.pow(1 - (s - 0.28) / 0.27, 1.1);
      const k = (s - 0.55) / 0.45;
      return 0.022 * (1 - k * k) + 0.012 * Math.sin(k * Math.PI);
    },
    pectoral: [0.12, 0.3, 0.36, 0.19],
    falcate: false,
    pelvic: [0.42, 0.48, 0.51, 0.065],
    caudal: 0,
    dorsal: [0.36, 0.44],
    secondDorsal: [0.49, 0.53],
    eye: [0.06, 0.09],
    gills: [0.13, 0.2],
    tint: [1.08, 0.97, 0.74],
  },
  // Great hammerhead: a broader, nearly straight-edged cephalofoil with a notch at the centre,
  // a towering sickle first dorsal (drawn long and bright from above), and a cooler slate skin.
  greathammer: {
    halfWidth: (s) => {
      if (s < 0.05) return 0.04;
      if (s < 0.3) return 0.04 + 0.07 * smoothstep(0.05, 0.3, s);
      return classicHalfWidth(s) * 0.95;
    },
    head: { span: 0.21, sweep: 0.006, depth: 0.085, notch: 0.014 },
    pectoral: [0.16, 0.38, 0.49, 0.24],
    falcate: true,
    pelvic: [0.55, 0.62, 0.67, 0.085],
    caudal: 0.13,
    dorsal: [0.24, 0.45],
    secondDorsal: [0.68, 0.74],
    eye: null,
    gills: [0.15, 0.25],
    tint: [0.86, 0.93, 1.02],
  },
  // Shortfin mako: a long conical snout, a torpedo body that narrows hard to the tail stalk,
  // and a tall crescent tail. Metallic indigo back.
  mako: {
    halfWidth: (s) => {
      if (s < 0.17) return 0.088 * Math.pow(Math.sin(((s / 0.17) * Math.PI) / 2), 1.5);
      if (s < 0.32) return 0.088 + 0.012 * smoothstep(0.17, 0.32, s);
      if (s < 0.86) return 0.014 + 0.086 * Math.pow(1 - (s - 0.32) / 0.54, 1.45);
      const k = (s - 0.86) / 0.14;
      return 0.014 * (1 - k) + 0.01 * Math.sin(k * Math.PI);
    },
    pectoral: [0.18, 0.4, 0.5, 0.21],
    falcate: true,
    pelvic: [0.58, 0.64, 0.68, 0.06],
    caudal: 0.13,
    dorsal: [0.34, 0.45],
    secondDorsal: [0.76, 0.79],
    eye: [0.11, 0.15],
    gills: [0.2, 0.3],
    tint: [0.78, 0.9, 1.2],
  },
  // Thresher: a compact body over the front half, then the upper tail lobe as a long whip
  // that's as long as the shark itself. Big eyes, long sickle pectorals, bronze-violet skin.
  thresher: {
    halfWidth: (s) => {
      if (s < 0.08) return 0.07 * Math.pow(Math.sin(((s / 0.08) * Math.PI) / 2), 0.75);
      if (s < 0.2) return 0.07 + 0.02 * smoothstep(0.08, 0.2, s);
      if (s < 0.48) return 0.012 + 0.078 * Math.pow(1 - (s - 0.2) / 0.28, 1.3);
      // The whip: thin, with a slight sickle swell before it tapers out.
      const k = (s - 0.48) / 0.52;
      return 0.012 * (1 - k) + 0.006 * Math.sin(k * Math.PI * 0.9) + 0.002;
    },
    pectoral: [0.12, 0.27, 0.36, 0.2],
    falcate: true,
    pelvic: [0.37, 0.41, 0.44, 0.045],
    caudal: 0,
    dorsal: [0.24, 0.32],
    secondDorsal: [0.45, 0.47],
    eye: [0.05, 0.1],
    gills: [0.11, 0.18],
    tint: [1.0, 0.9, 1.08],
  },
  // Nurse shark: a blunt, broad head, a heavy flattened body with both dorsals set far back,
  // rounded paddle pectorals, and a long low tail with no lower lobe. Tawny brown.
  nurse: {
    halfWidth: (s) => {
      if (s < 0.08) return 0.085 * Math.pow(Math.sin(((s / 0.08) * Math.PI) / 2), 0.4);
      if (s < 0.3) return 0.085 + 0.02 * smoothstep(0.08, 0.3, s);
      if (s < 0.72) return 0.022 + 0.083 * Math.pow(1 - (s - 0.3) / 0.42, 1.1);
      const k = (s - 0.72) / 0.28;
      return 0.022 * (1 - k * k) + 0.014 * Math.sin(k * Math.PI);
    },
    pectoral: [0.16, 0.34, 0.4, 0.17],
    falcate: false,
    pelvic: [0.45, 0.52, 0.55, 0.075],
    caudal: 0,
    dorsal: [0.5, 0.58],
    secondDorsal: [0.63, 0.69],
    eye: [0.05, 0.075],
    gills: [0.14, 0.22],
    tint: [1.1, 0.96, 0.76],
  },
};

const KINDS = Object.keys(SHAPES) as SharkKind[];

function inTriangle(
  px: number, py: number,
  ax: number, ay: number, bx: number, by: number, cx: number, cy: number,
) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

/** Visible dark-grey cell grid, snapped to device pixels. Shared with the sidebar backdrop. */
export function paintGrid(g: CanvasRenderingContext2D, W: number, H: number, cw: number, ch: number, dpr: number) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.strokeStyle = "rgba(255,255,255,0.008)";
  g.lineWidth = 1;
  g.beginPath();
  for (let c = 0; c <= Math.ceil(W / cw); c++) {
    const x = Math.round(c * cw * dpr) + 0.5;
    g.moveTo(x, 0);
    g.lineTo(x, H * dpr);
  }
  for (let r = 0; r <= Math.ceil(H / ch); r++) {
    const y = Math.round(r * ch * dpr) + 0.5;
    g.moveTo(0, y);
    g.lineTo(W * dpr, y);
  }
  g.stroke();
}

export class AsciiRenderer {
  private scenery = new WaterScenery();
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private cw = 12;
  private ch = 18;
  private cols = 0;
  private rows = 0;
  private fontFamily = "ui-monospace, Menlo, monospace";

  private dotKind = new Uint8Array(0); // 0 none, 1 blue, 2 green, 3 red, 4 pale
  private dotPhase = new Float32Array(0);
  private dotFreq = new Float32Array(0);
  private energy = new Float32Array(0);
  private energyTmp = new Float32Array(0);
  private heat = new Float32Array(0);
  private bucketOf = new Uint8Array(0);
  private bucketOrder = new Int32Array(0);
  private bucketCounts = new Int32Array(DOT_RGB.length * ALPHA_LEVELS + 1);
  private dotStyles: string[] = [];

  private sharkFlag = new Uint8Array(0);
  private sharkShade = new Float32Array(0);
  private whaleSurface = new Float32Array(0);
  private rollTime = 0;
  private sharkKey = new Uint32Array(0);
  private sharkDepth = new Float32Array(0);
  private sharkKind = new Uint8Array(0);
  /** Cells darkened by a shark's shadow on the seabed. */
  private sharkShadow = new Uint8Array(0);
  private spine = new Float32Array(SHARK_NODES * 2);
  private arc = new Float32Array(SHARK_NODES);
  private arcTotal = 1;
  private shape = SHAPES.classic;
  private sharkId = 0;
  private stroke = 0;
  private swimPhase = 0;
  private finTipLeft = 0;
  private finTipRight = 0;
  private finX = 0;
  private finY = 0;
  private finTx = 0;
  private finTy = 1;
  private tailX = 0;
  private tailY = 0;
  private tailTx = 0;
  private tailTy = 1;
  // Scratch outputs of sampleShark(), to avoid allocating per sample.
  private hitFlag = 0;
  private hitShade = 0;
  private hitS = 0;
  private hitV = 0;
  private hitDist = 0;

  /** Cells holding a fish this frame (frame stamp); dots skip them. */
  private fishStamp = new Uint32Array(0);
  private frameId = 0;
  /** Fish cells bucketed by brightness, so each bucket is one fillStyle. */
  private fishBuckets: number[][] = FISH_ALPHAS.map(() => []);
  private fishStyles = FISH_ALPHAS.map((a) => `rgba(230,238,255,${a})`);

  constructor(private canvas: HTMLCanvasElement, private density = 1, private goldfish = false) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
    this.bg = document.createElement("canvas");

    for (let c = 0; c < DOT_RGB.length; c++) {
      const [r, g, b] = DOT_RGB[c];
      for (let l = 0; l < ALPHA_LEVELS; l++) {
        const a = (DOT_BASE_ALPHA[c] * (l + 1)) / ALPHA_LEVELS;
        this.dotStyles.push(`rgba(${r},${g},${b},${a.toFixed(3)})`);
      }
    }
  }

  get cellWidth() {
    return this.cw;
  }

  get cellHeight() {
    return this.ch;
  }

  setFontFamily(family: string) {
    if (family) this.fontFamily = family;
  }

  resize(width: number, height: number, dpr: number) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.cw = Math.max(6,Math.round(clamp(Math.round(width / 124), 8, 13)*this.density));
    this.ch = Math.round(this.cw * (this.goldfish?1:1.45));
    this.cols = Math.ceil(width / this.cw);
    this.rows = Math.ceil(height / this.ch);

    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.bg.width = this.canvas.width;
    this.bg.height = this.canvas.height;

    const n = this.cols * this.rows;
    this.dotKind = new Uint8Array(n);
    this.dotPhase = new Float32Array(n);
    this.dotFreq = new Float32Array(n);
    this.energy = new Float32Array(n);
    this.energyTmp = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.bucketOf = new Uint8Array(n);
    this.bucketOrder = new Int32Array(n);
    this.sharkFlag = new Uint8Array(n);
    this.sharkShade = new Float32Array(n);
    this.whaleSurface = new Float32Array(n);
    this.sharkKey = new Uint32Array(n);
    this.sharkDepth = new Float32Array(n);
    this.sharkKind = new Uint8Array(n);
    this.sharkShadow = new Uint8Array(n);
    this.fishStamp = new Uint32Array(n);

    for (let i = 0; i < n; i++) {
      const col = i % this.cols;
      const row = (i / this.cols) | 0;
      // No ambient dots: the grid stays black. Only the cyan wake lights cells.
      this.dotKind[i] = 0;
      this.dotPhase[i] = hash3(col, row, 23) * Math.PI * 2;
      this.dotFreq[i] = 0.3 + hash3(col, row, 37) * 1.1;
    }
    this.paintBackground();
  }

  private paintBackground() {
    const g = this.bg.getContext("2d");
    if (!g) return;
    const { width: W, height: H, dpr, cw, ch } = this;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#000";
    g.fillRect(0, 0, W, H);
    paintGrid(g, W, H, cw, ch, dpr);
  }

  render(world: World, dt: number) {
    const { ctx, dpr, cols, ch } = this;
    if (cols === 0) return;
    const t = world.time;

    this.scenery.update(world);
    this.consumeEvents(world);
    this.rasterizeSharks(world.sharks, t);
    const goldfish=world.sharks.every(animal=>animal.kind==='goldfish');
    if(!goldfish)this.depositWake(world);
    this.diffuse(dt);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bg, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.markFish(world);
    if(!goldfish)this.drawDots(t);
    else for(let i=0;i<22;i++){
      const x=(hash3(i,0,71)*this.width+Math.sin(t*.1+i)*7+this.width)%this.width;
      const y=(hash3(i,0,83)*this.height-t*(1+hash3(i,0,17)*2)%this.height+this.height)%this.height;
      ctx.fillStyle=`rgba(238,174,83,${.12+.2*(.5+.5*Math.sin(t*.4+i))})`;
      ctx.beginPath();ctx.arc(x,y,.7+hash3(i,0,29)*.7,0,Math.PI*2);ctx.fill();
    }

    ctx.font = `600 ${Math.round(ch * 0.74)}px ${this.fontFamily}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    this.scenery.draw(ctx);

    this.drawHeat();
    this.drawFish();
    this.drawSharks(t);
  }

  // ── simulation → field ──────────────────────────────────────────────

  private cellIndex(x: number, y: number) {
    const c = Math.floor(x / this.cw);
    const r = Math.floor(y / this.ch);
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return -1;
    return r * this.cols + c;
  }

  private stamp(field: Float32Array, x: number, y: number, radius: number, amount: number) {
    const c0 = Math.floor(x / this.cw);
    const r0 = Math.floor(y / this.ch);
    for (let r = r0 - radius; r <= r0 + radius; r++) {
      for (let c = c0 - radius; c <= c0 + radius; c++) {
        if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) continue;
        const d = Math.hypot(c - c0, (r - r0) * 1.4);
        if (d > radius + 0.5) continue;
        const i = r * this.cols + c;
        field[i] = Math.min(1.6, field[i] + amount * (1 - d / (radius + 1)));
      }
    }
  }

  private consumeEvents(world: World) {
    for (const e of world.events) {
      if (e.kind === "eat") {
        this.stamp(this.heat, e.x, e.y, 2, 1);
        this.stamp(this.energy, e.x, e.y, 3, 0.9);
      } else {
        this.stamp(this.energy, e.x, e.y, 6, 1.4);
      }
    }
    world.events.length = 0;
  }

  private depositWake(world: World) {
    const { energy } = this;
    for (const f of world.fish) {
      if (!f.alive) continue;
      const i = this.cellIndex(f.x, f.y);
      if (i >= 0) energy[i] = Math.min(1.6, energy[i] + 0.012 + f.alarm * 0.03);
    }
    for (const sh of world.sharks) {
      // The tail sweeps the most water.
      for (let k = SHARK_NODES - 6; k < SHARK_NODES; k++) {
        const i = this.cellIndex(sh.nodes[k * 2], sh.nodes[k * 2 + 1]);
        if (i >= 0) energy[i] = Math.min(1.6, energy[i] + 0.05 + sh.speed * 0.0012);
      }
    }
    if (world.pointer.active) {
      this.stamp(energy, world.pointer.x, world.pointer.y, 1, 0.08);
    }
  }

  /** Blur + decay so wakes spread out like ripples and fade. */
  private diffuse(dt: number) {
    const { cols, rows, energy, energyTmp: tmp, heat } = this;
    const decay = Math.exp(-dt * 1.5);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const l = c > 0 ? energy[i - 1] : energy[i];
        const rt = c < cols - 1 ? energy[i + 1] : energy[i];
        const u = r > 0 ? energy[i - cols] : energy[i];
        const d = r < rows - 1 ? energy[i + cols] : energy[i];
        tmp[i] = (energy[i] * 4 + l + rt + u + d) * 0.125 * decay;
      }
    }
    this.energy = tmp;
    this.energyTmp = energy;
    const heatDecay = Math.exp(-dt * 2.2);
    for (let i = 0; i < heat.length; i++) heat[i] *= heatDecay;
  }

  // ── sharks ──────────────────────────────────────────────────────────

  /**
   * Classify one point against the current shark (spine/arc already built).
   * Body coordinates: s along the spine (0 snout → 1 tail), v across it.
   * Writes hit* fields and returns whether the point is on the shark.
   */
  private sampleShark(px: number, py: number, L: number) {
    const { spine, arc } = this;
    const N = SHARK_NODES;
    let best = Infinity;
    let bestAcross = Infinity;
    let bestS = 0;
    let bestSign = 1;
    let bestNx = 0;
    let bestNy = 0;
    for (let k = 0; k < N - 1; k++) {
      const ax = spine[k * 2];
      const ay = spine[k * 2 + 1];
      const sx = spine[(k + 1) * 2] - ax;
      const sy = spine[(k + 1) * 2 + 1] - ay;
      const len2 = sx * sx + sy * sy || 1;
      const rawU=((px-ax)*sx+(py-ay)*sy)/len2;
      const u = clamp(rawU, 0, 1);
      const qx = ax + sx * u;
      const qy = ay + sy * u;
      const d2 = (px - qx) ** 2 + (py - qy) ** 2;
      if (d2 < best) {
        best = d2;
        const len = Math.sqrt(len2);
        // Extend only the two end segments; clamping s made tail lobes wrap into a ring.
        const projected=(k===0&&rawU<0)||(k===N-2&&rawU>1)?rawU:u;
        bestS = (arc[k] + projected * len) / this.arcTotal;
        bestAcross=projected===u?d2:((sx*(py-ay)-sy*(px-ax))/len)**2;
        bestSign = sx * (py - ay) - sy * (px - ax) >= 0 ? 1 : -1;
        bestNx = (-sy / len) * bestSign;
        bestNy = (sx / len) * bestSign;
      }
    }

    const a = Math.sqrt(bestAcross);
    const s = bestS;
    const u = s * L;
    const shape = this.shape;
    const fx=px-this.finX,fy=py-this.finY;
    const finS=(shape.pectoral[0]+shape.pectoral[1])*.5+(fx*this.finTx+fy*this.finTy)/L;
    const finV=(-fx*this.finTy+fy*this.finTx)/L;
    if(shape === SHAPES.goldfish) {
      const anterior=goldfishPart(finS,finV,this.swimPhase);
      const tail=goldfishPart(s,a*bestSign/L,this.swimPhase);
      const part=anterior&&anterior!=='tail'?anterior:tail==='tail'?'tail':null;
      this.hitDist=a;this.hitS=part==='tail'?s:finS;this.hitV=part==='tail'?a*bestSign:finV*L;
      if(!part)return false;
      const eye=part==='body'&&Math.hypot((finS-.115)/.018,(finV+.045)/.018)<1;
      this.hitFlag=eye?FLAG_EYE:part==='body'?FLAG_BODY:FLAG_FIN;
      this.hitShade=part==='body'?.88-Math.abs(finV)*1.5:.52+.14*Math.sin(this.hitS*28-this.swimPhase);
      return true;
    }
    if(shape === SHAPES.jellyfish) {
      // Strands are drawn along continuous curves below, independently of nearest-spine folds.
      const bell=jellyPart(finS,finV,this.swimPhase);
      const isBell=bell==='bell'||bell==='rim'||bell==='rib';
      this.hitDist=a;this.hitS=isBell?finS:s;this.hitV=isBell?finV*L:a*bestSign;
      if(!isBell)return false;
      this.hitFlag=bell==='rim'?FLAG_RIDGE:bell==='rib'?FLAG_MARK:FLAG_BODY;
      const dome=Math.max(0,1-((finS-.2)/.22)**2-(finV/.25)**2);
      this.hitShade=bell==='bell'?.2+.38*Math.sqrt(dome):.45;
      return true;
    }
    if(shape === SHAPES.ray) {
      // The flexible tail must not steal the nearest-spine sample of a broad wing.
      const disc=rayPart(finS,finV,this.swimPhase);
      const part=disc&&disc!=='tail'?disc:rayPart(s,a*bestSign/L,this.swimPhase)==='tail'?'tail':null;
      const at=part==='tail'?s:finS,v=part==='tail'?a*bestSign/L:finV;
      this.hitDist=a;this.hitS=at;this.hitV=v*L;
      if(!part)return false;
      const r=Math.abs(v)/.55;
      const shoulder=part==='body'&&at>.2&&at<.27&&Math.abs(v)>.06;
      this.hitFlag=shoulder?FLAG_MARK:part==='wing'?FLAG_FIN:FLAG_BODY;
      this.hitShade=part==='body'?.76-Math.abs(v)*1.2:part==='wing'?.56-r*.14+Math.cos(mantaStroke(this.swimPhase)-r*.3)*r*.15+.06*Math.sin((at-.12)*Math.PI/.51):.43;
      return true;
    }
    if(shape === SHAPES.turtle) {
      const at=finS,v=finV;
      const part=turtlePart(at,v,this.swimPhase);
      this.hitDist=a; this.hitS=at; this.hitV=v*L;
      if(!part)return false;
      const shellEdge=((at-.55)/.32)**2+(v/.255)**2;
      const seam=part==='shell'&&turtleSeam(at,v,Math.min(.035,this.cw/L*.95));
      this.hitFlag=part==='shell'&&shellEdge>.85?FLAG_RIDGE:seam?FLAG_MARK:part==='limb'?FLAG_FIN:FLAG_BODY;
      this.hitShade=part==='shell'?.8-.14*Math.min(1,shellEdge):part==='limb'?.33:.28;
      return true;
    }
    if(shape === SHAPES.whale) {
      const tx=px-this.tailX,ty=py-this.tailY;
      const tailS=.9+(tx*this.tailTx+ty*this.tailTy)/L,tailV=(-tx*this.tailTy+ty*this.tailTx)/L;
      const body=whalePart(s,a*bestSign/L,this.stroke,whaleRoll(this.rollTime,this.sharkId,s))==='body';
      const flipper=whalePart(finS,finV,this.stroke,whaleRoll(this.rollTime,this.sharkId,.3))==='flipper';
      const part=body?'body':flipper?'flipper':whalePart(tailS,tailV,this.stroke,whaleRoll(this.rollTime,this.sharkId,.95))==='fluke'?'fluke':null;
      const at=body?s:flipper?finS:tailS,v=body?a*bestSign/L:flipper?finV:tailV;
      this.hitDist=a;this.hitS=at;this.hitV=v*L;
      if(!part)return false;
      const surface=whaleSurface(at,v,whaleRoll(this.rollTime,this.sharkId,part==='flipper'?.3:part==='fluke'?.95:at));
      const grooves=part==='body'&&whaleGroove(at,v,whaleRoll(this.rollTime,this.sharkId,at));
      const blowhole=part==='body'&&surface>.45&&at>.165&&at<.185&&Math.abs(v)<.018;
      const mouth=part==='body'&&at>.035&&at<.22&&Math.abs(Math.abs(v)-.087)<.008;
      this.hitFlag=blowhole||mouth||grooves?FLAG_MARK:part==='body'?FLAG_BODY:FLAG_FIN;
      this.hitShade=part==='body'?.66-Math.min(.32,Math.abs(v)*2):part==='fluke'?.64-Math.abs(v)*.8+this.stroke*.12:.6-Math.min(.2,Math.abs(v)*.6);
      return true;
    }
    this.hitDist = a;
    this.hitS = s;
    this.hitV = a * bestSign;
    // A caudal fin pivots as one surface; a bent nearest-spine map can lock a lobe to one side.
    if(shape.caudal>0) {
      const dx=px-this.tailX,dy=py-this.tailY;
      const at=.86+(dx*this.tailTx+dy*this.tailTy)/L,v=(-dx*this.tailTy+dy*this.tailTx)/L;
      const width=shape.halfWidth(at);
      const body=at>=.86&&at<=1&&Math.abs(v)<=width;
      if(body||inTriangle(at,Math.abs(v),.86,0,.95,0,1,shape.caudal)) {
        this.hitS=at;this.hitV=v*L;this.hitFlag=body?FLAG_BODY:FLAG_FIN;
        const across=Math.abs(v)/(body?width||1:shape.caudal);
        const facing=(this.tailTy*.6-this.tailTx*.8)*Math.sign(v)*across;
        this.hitShade=body?.58-across*across*.42+facing*.26:.46-.2*across+facing*.06;
        return true;
      }
    }
    // End-segment projection must not extend the head or tail beyond its outline.
    if(s<0||s>1)return false;
    const w = shape.halfWidth(s) * L;

    const head = this.shape.head;
    if (head && u < L * (head.sweep + head.depth + head.notch)) {
      // Cephalofoil: a wide wing across the snout, its tips swept back toward the eyes,
      // and on a great hammerhead a shallow notch in the middle of the front edge.
      const span = L * head.span;
      const r = a / span;
      const front = L * head.sweep * r * r + L * head.notch * Math.max(0, 1 - r / 0.14);
      // Full depth almost to the tips, so the wing reads as a solid bar rather than a thin line.
      const depth = L * head.depth * (1 - 0.2 * r * r * r * r);
      if (r <= 1 && u >= front && u <= front + depth) {
        this.hitFlag = FLAG_BODY;
        this.hitShade = 0.62 - 0.2 * r + (u < front + L * 0.012 ? 0.1 : 0);
        return true;
      }
    }

    if (a <= w && (shape.caudal===0 || s<.86)) {
      const across = a / (w || 1);
      // Rounded back lit from the top-left; flanks fall off into shadow.
      const facing = (bestNx * -0.6 + bestNy * -0.8) * across;
      let shade = 0.58 - across * across * 0.42 + facing * 0.26;
      let flag = FLAG_BODY;
      if (s > shape.dorsal[0] && s < shape.dorsal[1] && across < 0.3) {
        // First dorsal fin, catching the light.
        flag = FLAG_RIDGE;
        shade = 1;
      } else if (s > shape.secondDorsal[0] && s < shape.secondDorsal[1] && across < 0.4) {
        shade = Math.max(shade, 0.82);
      } else if (s > shape.gills[0] && s < shape.gills[1] && across > 0.58) {
        // Five gill slits.
        if (Math.floor(((s - shape.gills[0]) / (shape.gills[1] - shape.gills[0])) * 5) % 2 === 0) shade *= 0.45;
      } else if (s < 0.05) {
        // Pale snout tip.
        shade = Math.max(shade, 0.7);
      } else if (shape === SHAPES.zebra && s > 0.08 && s < 0.55 && (across < 0.1 || Math.abs(across - 0.6) < 0.08)) {
        // Zebra sharks carry pale ridges down the back.
        shade = Math.max(shade, 0.8);
      } else if (this.marked(s, a * bestSign, L, across)) {
        flag = FLAG_MARK;
      }
      this.hitFlag = flag;
      this.hitShade = shade;
      return true;
    }

    const [p0, p1, p2] = shape.pectoral;
    // A paired fin keeps its planform in the shoulder frame while the torso bends.
    const fu=finS,fv=finV;
    const tip=(fv>0?this.finTipRight:this.finTipLeft)/L;
    const r=Math.abs(fv)/tip;
    const front=p0+(p2-p0)*r;
    const back=p1+(p2-p1)*r-(shape.falcate?.012:0)*Math.sin(Math.PI*r);
    if(r<=1&&fu>=front&&fu<=back) {
      this.hitS=fu;this.hitV=fv*L;
      this.hitFlag = this.marked(fu, fv*L, L, 0) ? FLAG_MARK : FLAG_FIN;
      const chord=(fu-front)/Math.max(.001,back-front);
      this.hitShade = .6-.22*r+.08*(1-2*chord);
      return true;
    }
    const [v0, v1, v2, vr] = shape.pelvic;
    if (inTriangle(u,a,L*v0,0,L*v1,0,L*v2,L*vr)) {
      this.hitFlag = FLAG_FIN;
      // The root catches light; the thin lobes darken gradually rather than forming a flat block.
      const span=a/(L*vr);
      const facing=(bestNx*-.6+bestNy*-.8)*span;
      this.hitShade = .6-.27*span+.12*facing;
      return true;
    }
    return false;
  }

  /** Whether a body point (s along, v across) falls on a dark marking. */
  private marked(s: number, v: number, L: number, across: number) {
    if (this.shape === SHAPES.turtle) {
      if(s < .25 || s > .89) return false;
      return across > .83 || across < .055 || (Math.abs(s-.43)<.012 || Math.abs(s-.64)<.012 || Math.abs(s-.79)<.012);
    }
    if (this.shape === SHAPES.tiger) {
      // Wavy vertical bars over the back half, fading out toward the head.
      if (s < 0.2 || s > 0.9 || across > 0.85) return false;
      const wobble = 0.35 * Math.sin((v / L) * 25 + s * 5);
      const bar = Math.sin(s * Math.PI * 2 * 9 + wobble);
      return bar > 0.65 - 0.5 * smoothstep(0.2, 0.42, s) + 0.4 * smoothstep(0.8, 0.9, s);
    }
    if (this.shape === SHAPES.zebra) {
      // Leopard spots on a jittered grid, so they ride along with the skin.
      if (s < 0.07) return false;
      const gu = (s * L) / (L * 0.06);
      const gv = v / (L * 0.045);
      const cu = Math.floor(gu);
      const cv = Math.floor(gv);
      const jx = hash3(cu, cv, this.sharkId) * 0.5 + 0.25;
      const jy = hash3(cu, cv, this.sharkId + 11) * 0.5 + 0.25;
      return (gu - cu - jx) ** 2 + (gv - cv - jy) ** 2 < 0.08;
    }
    return false;
  }

  /**
   * Build a smooth, undulating render spine from the sim spine, then
   * supersample every cell in the shark's bounding box against the shape.
   * Fully covered cells become solid skin; partial cells become edge glyphs.
   */
  private rasterizeSharks(sharks: Shark[], t: number) {
    const { sharkFlag, sharkShade, sharkKey, sharkDepth, sharkKind, sharkShadow, spine, arc, cw, ch, cols, rows } = this;
    sharkFlag.fill(0);
    this.rollTime=t;
    sharkShadow.fill(0);

    for (const sh of sharks) {
      const L = sh.length;
      const N = SHARK_NODES;
      const n = sh.nodes;
      const swim = clamp(sh.speed / 60, 0.4, 1.4);
      this.shape = SHAPES[sh.kind];
      this.sharkId = sh.id;
      this.stroke = Math.sin(sh.phase);
      this.swimPhase = sh.phase;
      const kindIndex = KINDS.indexOf(sh.kind);
      const gentle=sh.kind==='goldfish'||sh.kind==='turtle'||sh.kind==='whale'||sh.kind==='ray'||sh.kind==='jellyfish';

      // Keep the shoulders quiet; the reference-sized travelling wave grows into the tail.
      for (let k = 0; k < N; k++) {
        const s = k / (N - 1);
        const a = Math.max(0, k - 1);
        const b = Math.min(N - 1, k + 1);
        let tx = n[a * 2] - n[b * 2];
        let ty = n[a * 2 + 1] - n[b * 2 + 1];
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl;
        ty /= tl;
        const amp = sh.kind === "jellyfish" ? L*.012*Math.max(0,(s-.32)/.68)**1.6*swim
          : L * (sh.kind === "turtle" || sh.kind === "whale" || sh.kind === "ray" ? 0 : 0.05) * (0.1 + 0.9 * Math.pow(s, 1.8)) * swim * (.1+.9*smoothstep(.22,.62,s));
        const off = amp * Math.sin(sh.phase - s * 5.2);
        // Vertical tail flex changes its top-view length, not a sideways wag.
        const flex=sh.kind==='whale'?L*.025*this.stroke**2*Math.max(0,(s-.55)/.45)**2:0;
        spine[k * 2] = n[k * 2] - ty * off+tx*flex;
        spine[k * 2 + 1] = n[k * 2 + 1] + tx * off+ty*flex;
      }
      // Slightly foreshorten the inside fin; never stretch its partner.
      const bank = clamp(sh.turn * 0.075, -0.045, 0.045);
      const reachFin = this.shape.pectoral[3];
      this.finTipRight = L * reachFin * (1 - Math.max(0,bank));
      this.finTipLeft = L * reachFin * (1 + Math.min(0,bank));
      const at=(this.shape.pectoral[0]+this.shape.pectoral[1])*.5*(N-1);
      const joint=Math.floor(at),fraction=at-joint;
      this.finX=spine[joint*2]+(spine[joint*2+2]-spine[joint*2])*fraction;
      this.finY=spine[joint*2+1]+(spine[joint*2+3]-spine[joint*2+1])*fraction;
      const a=Math.max(0,joint-1),b=Math.min(N-1,joint+2);
      const tx=spine[b*2]-spine[a*2],ty=spine[b*2+1]-spine[a*2+1],length=Math.hypot(tx,ty)||1;
      this.finTx=tx/length;this.finTy=ty/length;
      if(sh.kind==='whale'||this.shape.caudal>0) {
        const root=sh.kind==='whale'?.9:.86;
        const at=root*(N-1),joint=Math.floor(at),fraction=at-joint;
        this.tailX=spine[joint*2]+(spine[joint*2+2]-spine[joint*2])*fraction;
        this.tailY=spine[joint*2+1]+(spine[joint*2+3]-spine[joint*2+1])*fraction;
        // Carry the incoming body wave into the fin instead of adding a separate hinge beat.
        const tx=spine[joint*2+2]-spine[joint*2],ty=spine[joint*2+3]-spine[joint*2+1],length=Math.hypot(tx,ty)||1;
        this.tailTx=tx/length;this.tailTy=ty/length;
        if(sh.kind!=='whale')for(let k=joint+1;k<N;k++) {
          const distance=(k/(N-1)-root)*L;
          spine[k*2]=this.tailX+this.tailTx*distance;
          spine[k*2+1]=this.tailY+this.tailTy*distance;
        }
      }

      arc[0]=0;
      for(let k=1;k<N;k++)arc[k]=arc[k-1]+Math.hypot(spine[k*2]-spine[(k-1)*2],spine[k*2+1]-spine[(k-1)*2+1]);
      this.arcTotal=arc[N-1]||1;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let k = 0; k < N; k++) {
        minX = Math.min(minX, spine[k * 2]);
        maxX = Math.max(maxX, spine[k * 2]);
        minY = Math.min(minY, spine[k * 2 + 1]);
        maxY = Math.max(maxY, spine[k * 2 + 1]);
      }
      const reach = L * bodyReach(sh.kind);
      const c0 = Math.max(0, Math.floor((minX - reach) / cw));
      const c1 = Math.min(cols - 1, Math.floor((maxX + reach) / cw));
      const r0 = Math.max(0, Math.floor((minY - reach) / ch));
      const r1 = Math.min(rows - 1, Math.floor((maxY + reach) / ch));
      if (c0 > c1 || r0 > r1) continue;

      const skipBeyond = reach + Math.hypot(cw, ch);
      const shadowDc = Math.round((L * 0.035) / cw) + 1;
      const shadowDr = Math.round((L * 0.02) / ch) + 1;

      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const x = c * cw;
          const y = r * ch;
          const centerHit = this.sampleShark(x + cw / 2, y + ch / 2, L);
          if (!centerHit && this.hitDist > skipBeyond) continue;
          const flag = this.hitFlag;
          const shade = this.hitShade;
          const s = this.hitS;
          const v = this.hitV;

          let hits = centerHit ? 1 : 0;
          for (let k = 0; k < SUBSAMPLES.length; k += 2) {
            if (this.sampleShark(x + SUBSAMPLES[k] * cw, y + SUBSAMPLES[k + 1] * ch, L)) hits++;
          }
          if (hits === 0) continue;
          const coverage = hits / 5;

          const i = r * cols + c;
          // Body-anchored key so each glyph rides along with the skin.
          const key = (hash3(Math.round(s * 52), Math.round(v / (L * .025)), sh.id) * 4294967295) >>> 0;
          sharkKey[i] = key;
          sharkDepth[i] = sh.depth;
          sharkKind[i] = kindIndex;
          if(sh.kind==='whale')this.whaleSurface[i]=flag===FLAG_FIN?Math.cos(whaleRoll(t,sh.id,s<.7?.3:.95)):whaleSurface(s,v/L,whaleRoll(t,sh.id,s));

          if (centerHit && coverage >= 0.6) {
            sharkFlag[i] = flag;
            const flicker = (hash3(key, 0, Math.floor(t * (gentle?1.5:6))) - 0.5) * (gentle?.025:.06);
            sharkShade[i] = clamp(shade + flicker, 0, 1);
            const sc = c + shadowDc;
            const sr = r + shadowDr;
            if (sc < cols && sr < rows) sharkShadow[sr * cols + sc] = 1;
          } else {
            sharkFlag[i] = FLAG_EDGE;
            sharkShade[i] = coverage;
          }
        }
      }
      // A sub-cell caudal lobe still needs a connected row of visible cells during rotation.
      if(sh.kind!=='whale'&&this.shape.caudal>0)for(const side of [-1,1]) {
        const steps=Math.ceil(L*this.shape.caudal*3/Math.min(cw,ch));
        for(let step=0;step<=steps;step++) {
          const r=step/steps,along=L*(.045+.095*r),across=side*L*this.shape.caudal*r;
          const x=this.tailX+this.tailTx*along-this.tailTy*across,y=this.tailY+this.tailTy*along+this.tailTx*across;
          const i=this.cellIndex(x,y);
          if(i<0||(sharkFlag[i]&&sharkFlag[i]!==FLAG_EDGE))continue;
          const dx=(i%cols+.5)*cw-this.tailX,dy=(Math.floor(i/cols)+.5)*ch-this.tailY;
          const s=.86+(dx*this.tailTx+dy*this.tailTy)/L,v=-dx*this.tailTy+dy*this.tailTx;
          const span=clamp(Math.abs(v)/(L*this.shape.caudal),0,1);
          const facing=(this.tailTy*.6-this.tailTx*.8)*Math.sign(v)*span;
          sharkFlag[i]=FLAG_FIN;sharkShade[i]=.46-.2*span+facing*.06;
          sharkDepth[i]=sh.depth;sharkKind[i]=kindIndex;
          sharkKey[i]=(hash3(Math.round(s*52),Math.round(v/(L*.025)),sh.id)*4294967295)>>>0;
        }
      }
      // Preserve a thin interior chord when a paired fin falls between area samples.
      if(sh.kind==='whale'||sh.kind==='ray'||sh.kind==='zebra'||this.shape.caudal>0)for(let path=0;path<(sh.kind==='whale'?2:1);path++)for(const side of [-1,1]) {
        const fluke=sh.kind==='whale'&&path===1;
        const root=fluke?.9:(this.shape.pectoral[0]+this.shape.pectoral[1])*.5;
        const x=fluke?this.tailX:this.finX,y=fluke?this.tailY:this.finY,tx=fluke?this.tailTx:this.finTx,ty=fluke?this.tailTy:this.finTy;
        const steps=Math.ceil(L*.6*3/Math.min(cw,ch));
        for(let step=0;step<=steps;step++) {
          const r=step/steps*.99;let s:number,v:number;
          if(fluke){v=side*.24*Math.cos(.8*this.stroke)*r*Math.cos(whaleRoll(t,sh.id,.95));s=(.885+.075*r**.75+.95+.055*Math.sin(Math.PI*r))*.5;}
          else if(sh.kind==='whale'){s=.37+.75*.17*(2*r-1);v=side*(.17+.66*.17*(2*r-1))*Math.cos(whaleRoll(t,sh.id,.3));}
          else if(sh.kind==='ray') {
            const beat=mantaStroke(sh.phase);
            v=side*.55*Math.cos(.9*Math.cos(beat))*r;
            s=(.12+.18*r+.02*r*r+.63-.31*r+.05*Math.sin(Math.PI*r))*.5+.012*Math.sin(beat-.3*r)*r*r;
          }else {
            const [p0,p1,p2]=this.shape.pectoral;
            s=(p0+p1)*.5+(p2-(p0+p1)*.5)*r-(this.shape.falcate?.006*Math.sin(Math.PI*r):0);
            v=side*r*(side>0?this.finTipRight:this.finTipLeft)/L;
          }
          const px=x+tx*(s-root)*L-ty*v*L,py=y+ty*(s-root)*L+tx*v*L,i=this.cellIndex(px,py);
          if(i<0||(sharkFlag[i]&&sharkFlag[i]!==FLAG_EDGE)||!this.sampleShark(px,py,L))continue;
          const dx=(i%cols+.5)*cw-x,dy=(Math.floor(i/cols)+.5)*ch-y;
          const at=root+(dx*tx+dy*ty)/L,across=(-dx*ty+dy*tx)/L;
          sharkFlag[i]=this.hitFlag;sharkShade[i]=this.hitShade;
          sharkDepth[i]=sh.depth;sharkKind[i]=kindIndex;
          if(sh.kind==='whale')this.whaleSurface[i]=this.hitFlag===FLAG_FIN?Math.cos(whaleRoll(t,sh.id,fluke?.95:.3)):whaleSurface(this.hitS,this.hitV/L,whaleRoll(t,sh.id,this.hitS));
          sharkKey[i]=(hash3(Math.round(at*52),Math.round(across/.025),sh.id)*4294967295)>>>0;
        }
      }
      // A sub-cell tail needs a continuous cell path, even between sample points.
      if(sh.kind==='ray'||sh.kind==='zebra')for(let k=10;k<N-1;k++) {
        const x=spine[k*2],y=spine[k*2+1],dx=spine[k*2+2]-x,dy=spine[k*2+3]-y;
        const steps=Math.ceil(Math.hypot(dx,dy)/(Math.min(cw,ch)*.5));
        for(let step=0;step<=steps;step++) {
          const i=this.cellIndex(x+dx*step/steps,y+dy*step/steps);
          if(i<0||(sharkFlag[i]&&sharkFlag[i]!==FLAG_EDGE))continue;
          sharkFlag[i]=FLAG_FIN;sharkShade[i]=.42;sharkDepth[i]=sh.depth;sharkKind[i]=kindIndex;
          const px=(i%cols+.5)*cw-x,py=(Math.floor(i/cols)+.5)*ch-y,length=Math.hypot(dx,dy)||1;
          const s=(arc[k]+(px*dx+py*dy)/length)/this.arcTotal,v=(-px*dy+py*dx)/length;
          sharkKey[i]=(hash3(Math.round(s*52),Math.round(v/(L*.025)),sh.id)*4294967295)>>>0;
        }
      }
      // Smooth normals and connected segments prevent turn-induced kinks and detached strands.
      if(sh.kind==='jellyfish')for(let strand=0;strand<8;strand++) {
        let previousX:number|undefined,previousY:number|undefined;
        const start=jellyRim(sh.phase)-.008;
        for(let step=0;step<=200;step++) {
          const s=start+(1-start)*step/200,v=jellyStrand(s,strand,sh.phase);
          if(v===null)break;
          const at=s*(N-1),k=Math.min(N-2,Math.floor(at)),u=at-k;
          const a=Math.max(0,k-1),b=Math.min(N-1,k+2);
          const dx0=spine[k*2+2]-spine[a*2],dy0=spine[k*2+3]-spine[a*2+1],l0=Math.hypot(dx0,dy0)||1;
          const dx1=spine[b*2]-spine[k*2],dy1=spine[b*2+1]-spine[k*2+1],l1=Math.hypot(dx1,dy1)||1;
          const tx=dx0/l0*(1-u)+dx1/l1*u,ty=dy0/l0*(1-u)+dy1/l1*u,length=Math.hypot(tx,ty)||1;
          const x=spine[k*2]+(spine[k*2+2]-spine[k*2])*u-ty/length*v*L,y=spine[k*2+1]+(spine[k*2+3]-spine[k*2+1])*u+tx/length*v*L;
          const px=previousX??x,py=previousY??y,sx=(previousX===undefined?tx:x-px)/cw,sy=(previousY===undefined?ty:y-py)/ch;
          const direction=Math.abs(sx)>Math.abs(sy)*2?0:Math.abs(sy)>Math.abs(sx)*2?1:sx*sy>0?2:3;
          previousX=x;previousY=y;
          const steps=Math.max(1,Math.ceil(Math.hypot(x-px,y-py)/(Math.min(cw,ch)*.4)));
          const width=strand<2?jellyStrandWidth(s,strand,sh.phase)*L:0;
          for(let segment=0;segment<=steps;segment++) {
            const cx=px+(x-px)*segment/steps,cy=py+(y-py)*segment/steps,cc=Math.floor(cx/cw),rr=Math.floor(cy/ch);
            for(let row=Math.max(0,Math.floor((cy-width)/ch));row<=Math.min(rows-1,Math.floor((cy+width)/ch));row++)for(let col=Math.max(0,Math.floor((cx-width)/cw));col<=Math.min(cols-1,Math.floor((cx+width)/cw));col++) {
              if((col!==cc||row!==rr)&&Math.hypot((col+.5)*cw-cx,(row+.5)*ch-cy)>width)continue;
              const i=row*cols+col;
              if(sharkFlag[i]&&sharkFlag[i]!==FLAG_EDGE&&sharkFlag[i]!==FLAG_THREAD)continue;
              sharkFlag[i]=strand<2?FLAG_FIN:FLAG_THREAD;sharkShade[i]=.45;sharkDepth[i]=sh.depth;sharkKind[i]=kindIndex;
              if(strand<2) {
                this.sampleShark((col+.5)*cw,(row+.5)*ch,L);
                sharkKey[i]=(hash3(Math.round(this.hitS*52),Math.round(this.hitV/(L*.025)),sh.id)*4294967295)>>>0;
              }else sharkKey[i]=(((hash3(strand,Math.round(s*52),sh.id)*4294967295)>>>0)&~3)|direction;
            }
          }
        }
      }
      // Pin one eye to each flank; a filled eye zone produced rows of "ooo".
      const {head,eye}=this.shape;
      const eyeS=sh.kind==='turtle'?.083:sh.kind==='whale'?.113:head?head.sweep*.81+head.depth*.45:eye?(eye[0]+eye[1])/2:null;
      if(eyeS!==null&&(sh.kind!=='whale'||Math.cos(whaleRoll(t,sh.id,eyeS))>.2)) {
        const at=eyeS*(N-1),k=Math.floor(at),u=at-k;
        const dx=spine[k*2+2]-spine[k*2],dy=spine[k*2+3]-spine[k*2+1],length=Math.hypot(dx,dy)||1;
        for(const side of [-1,1]) {
          const offset=(sh.kind==='whale'?Math.cos(whaleRoll(t,sh.id,eyeS)):1)*L*(sh.kind==='turtle'?.058:sh.kind==='whale'?.09:sh.kind==='ray'?.105:head?head.span*.9:this.shape.halfWidth(eyeS)*.82)*side;
          const x=spine[k*2]+dx*u-dy/length*offset,y=spine[k*2+1]+dy*u+dx/length*offset;
          const i=this.cellIndex(x,y);
          if(i>=0&&sharkFlag[i])sharkFlag[i]=FLAG_EYE;
        }
      }
    }
  }

  private drawSharks(t: number) {
    const { ctx, cols, rows, cw, ch, sharkFlag, sharkShade, sharkKey, sharkDepth, sharkKind } = this;
    const n = cols * rows;
    for (let i = 0; i < n; i++) {
      const flag = sharkFlag[i];
      if (!flag) continue;
      const col = i % cols;
      const row = (i / cols) | 0;
      const x = col * cw;
      const y = row * ch;
      const key = sharkKey[i];
      const shade = sharkShade[i];
      const dim = 0.7 + 0.3 * sharkDepth[i];
      const kind=KINDS[sharkKind[i]];
      const calm=kind==="whale"||kind==="turtle"||kind==="ray"||kind==="jellyfish";
      const [tr, tg, tb] = SHAPES[kind].tint;

      // Colours re-roll on a staggered clock so the hide shimmers.
      const tick = Math.floor(t * (calm?.65:2.4) + (key % 997) / 97);
      const roll = hash3(key, tick, 7);

      if(kind==='goldfish') {
        const cx=x+cw/2,cy=y+ch/2;
        if(flag===FLAG_EYE){ctx.fillStyle='#201407';ctx.beginPath();ctx.arc(cx,cy,cw*.25,0,Math.PI*2);ctx.fill();continue;}
        const opacity=(flag===FLAG_EDGE?.42:flag===FLAG_FIN?.68:1)*dim;
        ctx.fillStyle=`rgba(255,131,32,${opacity*.22})`;
        ctx.beginPath();ctx.arc(cx,cy,cw*.58,0,Math.PI*2);ctx.fill();
        ctx.fillStyle=`rgba(255,${Math.round(180+shade*75)},${Math.round(60+shade*125)},${opacity})`;
        ctx.beginPath();ctx.arc(cx,cy,cw*(flag===FLAG_EDGE?.13:.25),0,Math.PI*2);ctx.fill();
        continue;
      }
      if(kind==='whale') {
        const surface=this.whaleSurface[i];
        const rgb=whaleColor(surface,flag===FLAG_FIN&&surface<-.3?.2+.8*((key>>>4)%5)/4:shade);
        // The whale theme inverts the black canvas to white; encode its material colours inversely.
        const ink=(values:number[])=>`rgb(${values.map(value=>255-value).join(',')})`;
        ctx.fillStyle=ink(rgb);
        if(flag!==FLAG_EDGE)ctx.fillRect(x+1,y+1,cw-1,ch-1);
        ctx.fillStyle=ink(flag===FLAG_MARK||flag===FLAG_EYE?[64,94,111]:rgb.map(value=>Math.max(45,value-42)));
        const glyph=flag===FLAG_EYE?'o':flag===FLAG_MARK?'│':flag===FLAG_EDGE?'·':flag===FLAG_FIN?';':SKIN_RAMP[clamp(Math.floor((1-shade)*8.99)+((key>>>4)%3)-1,0,SKIN_RAMP.length-1)];
        ctx.fillText(glyph,x+cw/2,y+ch/2+1);
        continue;
      }
      if(flag===FLAG_THREAD) {
        ctx.fillStyle=`rgba(185,166,204,${dim*.95})`;
        ctx.fillText(['−','│','\\','/'][key&3],x+cw/2,y+ch/2+1);
        continue;
      }
      if (flag === FLAG_EDGE) {
        // Soft, anti-aliased silhouette: no block, just a light glyph.
        const set = shade >= 0.5 ? EDGE_HEAVY : EDGE_LIGHT;
        const g = (70 + shade * 80) * dim;
        ctx.fillStyle =
          !calm && roll < 0.07
            ? ACCENTS[key % ACCENTS.length]
            : `rgb(${Math.round(g * tr)},${Math.round(g * tg)},${Math.min(255, Math.round(g * tb + 6))})`;
        ctx.fillText(set[(key >>> 8) % set.length], x + cw / 2, y + ch / 2 + 1);
        continue;
      }

      let level: number;
      let glyph: string;
      if (flag === FLAG_RIDGE) {
        level = 226;
        glyph = RIDGE_GLYPHS[(key >>> 8) % RIDGE_GLYPHS.length];
      } else if (flag === FLAG_EYE) {
        level = 12;
        glyph = "o";
      } else if (flag === FLAG_MARK) {
        // The home theme inverts the canvas: higher values make the fixed stripes/spots darker.
        level = kind==='tiger'||kind==='zebra'?192+shade*24:24+shade*22;
        glyph = kind==='turtle'||kind==='jellyfish'?'·':MARK_GLYPHS[(key >>> 8) % MARK_GLYPHS.length];
      } else if (flag === FLAG_FIN) {
        level = 40 + shade * 120;
        glyph = FIN_GLYPHS[(key >>> 8) % FIN_GLYPHS.length];
      } else {
        level = 46 + shade * 160;
        const jitter = ((key >>> 4) % 3) - 1;
        glyph = SKIN_RAMP[clamp(Math.floor((1 - shade) * 8.99) + jitter, 0, SKIN_RAMP.length - 1)];
        if((kind==='turtle'&&shade>.6)||kind==='jellyfish')glyph=':';
      }
      level *= dim;
      // Tinted per species; the classic tint is a cool blue-grey, like a back seen through deep water.
      ctx.fillStyle = `rgb(${Math.min(255, Math.round(level * tr))},${Math.min(255, Math.round(level * tg))},${Math.min(255, Math.round(level * tb + 4))})`;
      ctx.fillRect(x + 1, y + 1, cw - 1, ch - 1);

      let color: string;
      if (flag === FLAG_EYE) color = "#9aa0ad";
      else if (flag === FLAG_MARK) {
        const ink=kind==='tiger'||kind==='zebra'?150:70;
        color=`rgb(${Math.round(ink*tr)},${Math.round(ink*tg)},${Math.round(ink*tb)})`;
      }
      else if (!calm && roll < 0.09) color = ACCENTS[key % ACCENTS.length];
      else if (roll < (calm?.055:.13)) color = "#ffffff";
      else color = shade > 0.55 ? "#0e0f13" : "#1b1d24";
      ctx.fillStyle = color;
      ctx.fillText(glyph, x + cw / 2, y + ch / 2 + 1);
    }
  }

  // ── fish, dots, heat ────────────────────────────────────────────────

  /**
   * Snap each fish to a cell and bucket it by brightness: far fish are dim,
   * near fish brighter, and turning or panicking fish glint. Nearer fish
   * claim a cell first when two land in the same one.
   */
  private markFish(world: World) {
    const { fishStamp, fishBuckets, sharkFlag } = this;
    const frame = ++this.frameId;
    for (const bucket of fishBuckets) bucket.length = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (const f of world.fish) {
        if (!f.alive || (f.depth > 0.78 ? 0 : 1) !== pass) continue;
        const i = this.cellIndex(f.x, f.y);
        if (i < 1 || i >= sharkFlag.length-1 || [i-1,i,i+1].some(cell=>fishStamp[cell]===frame||sharkFlag[cell])) continue;
        fishStamp[i-1]=frame;fishStamp[i+1]=frame;
        fishStamp[i] = frame;
        const glint = clamp(Math.abs(f.turn) / 3.5, 0, 1);
        const v = 0.3 + (0.4 * (f.depth - 0.55)) / 0.45 + 0.3 * Math.max(glint, f.alarm);
        fishBuckets[clamp(Math.floor(v * FISH_ALPHAS.length), 0, FISH_ALPHAS.length - 1)].push(i);
      }
    }
  }

  private drawFish() {
    const { ctx, cw, ch, cols, fishBuckets } = this;
    const radius=Math.min(.85,cw*.09);
    for (let b = 0; b < fishBuckets.length; b++) {
      const bucket = fishBuckets[b];
      if (!bucket.length) continue;
      ctx.fillStyle = this.fishStyles[b];
      ctx.beginPath();
      for (const i of bucket) {
        const x=(i%cols)*cw+cw/2,y=((i/cols)|0)*ch+ch/2;
        ctx.moveTo(x+radius,y);
        ctx.arc(x,y,radius,0,Math.PI*2);
      }
      ctx.fill();
    }
  }

  private drawHeat() {
    const { ctx, heat, cols, cw, ch } = this;
    for (let i = 0; i < heat.length; i++) {
      const h = heat[i];
      if (h < 0.08) continue;
      const col = i % cols;
      const row = (i / cols) | 0;
      ctx.fillStyle = h > 0.5 ? `rgba(255,120,60,${h.toFixed(2)})` : `rgba(220,40,40,${(h * 1.6).toFixed(2)})`;
      ctx.fillText(h > 0.6 ? "*" : "·", col * cw + cw / 2, row * ch + ch / 2 + 1);
    }
  }

  /**
   * Every cell's dot twinkles on its own clock, is modulated by slow
   * caustic light bands, and flares cyan where the wake field is strong.
   * Dots are bucketed by colour/alpha so each bucket is one fillStyle.
   */
  private drawDots(t: number) {
    const { ctx, cols, rows, cw, ch, dotKind, dotPhase, dotFreq, energy, sharkFlag, sharkShadow, fishStamp, frameId } = this;
    const { bucketOf, bucketOrder, bucketCounts } = this;
    const n = cols * rows;
    const SKIP = bucketCounts.length - 1;
    bucketCounts.fill(0);

    for (let i = 0; i < n; i++) {
      const e = energy[i];
      const kind = dotKind[i];
      if (sharkFlag[i] || fishStamp[i] === frameId || (kind === 0 && e < 0.45)) {
        bucketOf[i] = SKIP;
        continue;
      }
      let bucket: number;
      if (e > 0.45) {
        const level = clamp(Math.floor((e - 0.45) * 5), 0, ALPHA_LEVELS - 1);
        bucket = WAKE * ALPHA_LEVELS + level;
      } else {
        const col = i % cols;
        const row = (i / cols) | 0;
        // Dots stay bright and crisp; the twinkle is a gentle breathe, not a fade.
        const twinkle = 0.5 + 0.5 * Math.sin(t * dotFreq[i] + dotPhase[i]);
        const caustic = 0.85 + 0.15 * Math.sin(col * 0.11 + t * 0.35) * Math.sin(row * 0.17 - t * 0.27);
        let v = clamp((0.55 + 0.45 * twinkle) * caustic + e * 2, 0, 1);
        if (sharkShadow[i]) v *= 0.2;
        bucket = (kind - 1) * ALPHA_LEVELS + clamp(Math.floor(v * ALPHA_LEVELS), 0, ALPHA_LEVELS - 1);
      }
      bucketOf[i] = bucket;
      bucketCounts[bucket]++;
    }

    // Counting sort cells by bucket.
    const starts = new Int32Array(bucketCounts.length);
    for (let b = 1; b < bucketCounts.length; b++) starts[b] = starts[b - 1] + bucketCounts[b - 1];
    const cursor = starts.slice();
    for (let i = 0; i < n; i++) {
      const b = bucketOf[i];
      if (b !== SKIP) bucketOrder[cursor[b]++] = i;
    }

    const small = Math.max(2, Math.round(cw * 0.19));
    const large = small + 1;
    for (let b = 0; b < SKIP; b++) {
      const count = bucketCounts[b];
      if (!count) continue;
      ctx.fillStyle = this.dotStyles[b];
      const size = b >= WAKE * ALPHA_LEVELS ? large : small;
      const start = starts[b];
      for (let k = start; k < start + count; k++) {
        const i = bucketOrder[k];
        const col = i % cols;
        const row = (i / cols) | 0;
        // Sit the dot low-right in its cell, as in the reference.
        ctx.fillRect(Math.round(col * cw + cw * 0.66 - size / 2), Math.round(row * ch + ch * 0.64 - size / 2), size, size);
      }
    }
  }
}
