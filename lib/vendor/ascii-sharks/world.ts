/**
 * Artificial-life sim for the hero: tiny fish schools and the sharks that hunt them.
 *
 * Fish: Reynolds boids (separation / alignment / cohesion) in Couzin-style
 * zones, with a blind spot behind each fish. Alarm spreads from fish to fish
 * through the school (a "wave of agitation"), so a whole school bolts even
 * when only its edge can see the shark. Fleeing fish break sideways around the
 * shark's path, which gives the fountain effect seen in real bait balls.
 *
 * Sharks: Reynolds steering (wander + pursuit + separation) on a
 * follow-the-leader spine. Hunger builds over time and drops when they eat.
 * They prefer fish in sparse spots, since dense schools confuse predators,
 * so stragglers get picked off. Eaten fish come back later as new schools
 * swimming in from the edges, which keeps the population steady.
 */
import {GOLDFISH_PERIOD,goldfishStrokeSpeed} from "../../swim-cycle.mjs";
import { angleDiff, clamp, current, rand, randInt, TAU } from "./math";
import { pickSpecies, SPECIES } from "./species";
import { bodyHalfSpan } from "./body";
import {mantaStroke} from "./ray";
import {jellyThrust} from "./jellyfish";

export const SHARK_NODES = 20;

export type SharkKind = "goldfish" | "jellyfish" | "ray" | "turtle" | "whale" | "classic" | "hammerhead" | "zebra" | "tiger" | "greathammer" | "mako" | "thresher" | "nurse";

/** Which sharks to put in the water; size is relative to the biggest. */
export type SharkSpec = { kind: SharkKind; size: number };

// Four distinct silhouettes and skins; preserve the existing count and size ratios.
const DEFAULT_SHARKS: SharkSpec[] = [
  { kind: "classic", size: 1.12 },
  { kind: "tiger", size: 0.7 * 1.12 },
  { kind: "hammerhead", size: 0.84 * 1.12 },
  { kind: "zebra", size: 0.77 * 1.12 },
];

export interface Fish {
  x: number;
  y: number;
  vx: number;
  vy: number;
  species: number;
  /** 0 calm → 1 panicking. Spreads to neighbours. */
  alarm: number;
  alive: boolean;
  respawnAt: number;
  /** Tail-beat phase. */
  phase: number;
  /** Smoothed angular velocity (rad/s); hard turns flash silver. */
  turn: number;
  /** 0.55 far → 1 near. */
  depth: number;
  /** Rotation sense shared by a school when it mills into a bait ball. */
  millDir: 1 | -1;
}

export interface Shark {
  id: number;
  kind: SharkKind;
  length: number;
  /** Spine positions, snout first: [x0, y0, x1, y1, ...]. */
  nodes: Float32Array;
  radii: Float32Array;
  heading: number;
  speed: number;
  /** Tail-beat phase; drives the body wave in the renderer. */
  phase: number;
  /** Smoothed angular velocity (rad/s); the shark banks its fins into turns. */
  turn: number;
  hunger: number;
  wander: number;
  orbitDir: 1 | -1;
  orbitRadius: number;
  target: Fish | null;
  retargetAt: number;
  /** 0 far / dim → 1 near / bright. */
  depth: number;
}

export interface WorldEvent {
  kind: "eat" | "splash";
  x: number;
  y: number;
}

const FISH_SEPARATION_K = 420;
const FISH_ALIGN_K = 1.4;
const FISH_COHESION_K = 1;
const FISH_FLEE_K = 1100;
const BLIND_COS = -0.6; // ~127° either side of the heading is visible

export class World {
  width = 0;
  height = 0;
  time = 0;
  fish: Fish[] = [];
  sharks: Shark[] = [];
  events: WorldEvent[] = [];
  pointer = { x: 0, y: 0, active: false };

  /** Fish neighbourhood radius; the spatial hash bucket size matches it. */
  private perception = 60;
  /** Per-species personal space in px (x, y). */
  private sepX: number[] = [];
  private sepY: number[] = [];
  private foreignSep = 40;
  private bucketCols = 0;
  private bucketRows = 0;
  private bucketHead = new Int32Array(0);
  private bucketCount = new Uint16Array(0);
  private bucketNext = new Int32Array(0);
  private lastSpawn = 0;
  private tmp = { x: 0, y: 0 };

  /** fishCount overrides the area-based population (the sidebar wants a single small school). */
  constructor(
    private sharkSpecs: SharkSpec[] = DEFAULT_SHARKS,
    private fishCount?: number,
  ) {}

  resize(width: number, height: number, cellW: number, cellH: number) {
    const first = this.width === 0;
    this.width = width;
    this.height = height;
    // Spacing is set in grid cells so every fish lands in its own cell.
    this.sepX = SPECIES.map((sp) => sp.spacing[0] * cellW);
    this.sepY = SPECIES.map((sp) => sp.spacing[1] * cellH);
    this.perception = Math.max(cellH * 3, cellW * 5.5);
    this.foreignSep = cellW * 3;

    if (first || this.fish.length === 0) {
      this.seed();
      return;
    }
    const scale=Math.min(width,height);
    for(const animal of this.sharks) {
      const spec=this.sharkSpecs[animal.id-1];
      const length=clamp(scale*.44,170,430)*spec.size;
      const ratio=length/animal.length;
      for(let k=1;k<SHARK_NODES;k++){animal.nodes[k*2]=animal.nodes[0]+(animal.nodes[k*2]-animal.nodes[0])*ratio;animal.nodes[k*2+1]=animal.nodes[1]+(animal.nodes[k*2+1]-animal.nodes[1])*ratio;}
      const dx=clamp(animal.nodes[0],0,width)-animal.nodes[0],dy=clamp(animal.nodes[1],0,height)-animal.nodes[1];
      for(let k=0;k<SHARK_NODES;k++){animal.nodes[k*2]+=dx;animal.nodes[k*2+1]+=dy;}
      animal.length=length;animal.orbitRadius=scale*.34;
      for(let k=0;k<SHARK_NODES;k++)animal.radii[k]=length*bodyHalfSpan(animal.kind,k/(SHARK_NODES-1))+12;
    }
    this.separateAnimals();
    for (const f of this.fish) {
      f.x = clamp(f.x, 0, width);
      f.y = clamp(f.y, 0, height);
    }
  }

  seed() {
    const { width: W, height: H } = this;
    const minSide = Math.min(W, H);
    const baseLength = clamp(minSide * 0.44, 170, 430);
    const sharkCount = this.sharkSpecs.length;

    this.sharks = [];
    for (let i = 0; i < sharkCount; i++) {
      const { kind, size } = this.sharkSpecs[i];
      const length = baseLength * size;
      const orbitRadius = minSide * rand(0.28, 0.4);
      const a = (i / sharkCount) * TAU + rand(-0.4, 0.4);
      const orbitDir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const reveal=i===0&&(kind==='ray'||kind==='turtle'||kind==='goldfish');
      const x = kind==='jellyfish'?W*(i===0?.78:.23):reveal?W*(kind==='goldfish'?(W<721?.42:.6):kind==='ray'?.7:.45):W / 2 + Math.cos(a) * orbitRadius * (W / minSide) * 0.9;
      const y = kind==='jellyfish'?H*(i===0?.12:.68):reveal?H*(kind==='goldfish'?(W<721?.82:.17):.84):H / 2 + Math.sin(a) * orbitRadius;
      const heading = kind==='jellyfish'?-Math.PI/2:reveal?(kind==='ray'?Math.PI/2:Math.PI):a + (orbitDir * Math.PI) / 2;
      const nodes = new Float32Array(SHARK_NODES * 2);
      const seg = length / (SHARK_NODES - 1);
      for (let n = 0; n < SHARK_NODES; n++) {
        nodes[n * 2] = x - Math.cos(heading) * seg * n;
        nodes[n * 2 + 1] = y - Math.sin(heading) * seg * n;
      }
      this.sharks.push({
        id: i + 1,
        kind,
        length,
        nodes,
        radii:Float32Array.from({length:SHARK_NODES},(_,k)=>length*bodyHalfSpan(kind,k/(SHARK_NODES-1))+12),
        heading,
        speed: kind === "goldfish" ? length*.12 : kind === "whale" ? 19+length*.012 : kind === "jellyfish" ? length*.07 : kind === "turtle" ? length*.08 : kind === "ray" ? length*.105 : 30,
        phase: rand(0, TAU),
        turn: 0,
        hunger: rand(0.25, 0.75),
        wander: 0,
        orbitDir,
        orbitRadius,
        target: null,
        retargetAt: 0,
        depth: clamp(size / Math.max(1,...this.sharkSpecs.map(spec=>spec.size)),.55,1),
      });
    }
    // Smaller (farther) sharks draw first so the big one swims over them.
    this.sharks.sort((a, b) => a.length - b.length);
    this.separateAnimals();

    const total = this.fishCount ?? clamp(Math.round((W * H) / 4800), 75, 320);
    this.fish = [];
    while (this.fish.length < total) {
      const species = pickSpecies();
      const sp = SPECIES[species];
      const size = Math.min(randInt(sp.schoolSize[0], sp.schoolSize[1]), total - this.fish.length);
      const millDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
      const cx = rand(W * 0.06, W * 0.94);
      const cy = rand(H * 0.08, H * 0.92);
      // Mostly level headings: fish cruise sideways far more than up or down.
      const dir = (Math.random() < 0.5 ? 0 : Math.PI) + rand(-0.5, 0.5);
      for (let k = 0; k < size; k++) {
        this.fish.push({
          x: cx + rand(-1, 1) * this.sepX[species] * Math.sqrt(size),
          y: cy + rand(-1, 1) * this.sepY[species] * Math.sqrt(size) * 0.6,
          vx: Math.cos(dir) * sp.cruise,
          vy: Math.sin(dir) * sp.cruise,
          species,
          alarm: 0,
          alive: true,
          respawnAt: 0,
          phase: rand(0, TAU),
          turn: 0,
          depth: rand(0.55, 1),
          millDir,
        });
      }
    }
    this.bucketNext = new Int32Array(this.fish.length);
  }

  splash(x: number, y: number) {
    this.events.push({ kind: "splash", x, y });
    const r = 240;
    for (const f of this.fish) {
      if (!f.alive) continue;
      const dx = f.x - x;
      const dy = f.y - y;
      const d = Math.hypot(dx, dy);
      if (d > r || d < 1e-3) continue;
      // Flash expansion: everybody nearby bolts straight out.
      const k = (1 - d / r) * 260;
      f.vx += (dx / d) * k;
      f.vy += (dy / d) * k;
      f.alarm = 1;
    }
  }

  step(dt: number) {
    this.time += dt;
    this.rebuildHash();
    this.stepFish(dt);
    this.stepSharks(dt);
    this.separateAnimals();
    this.respawn();
    this.separateFishFromAnimals();
  }

  private rebuildHash() {
    const size = this.perception;
    const pad = 2;
    this.bucketCols = Math.ceil(this.width / size) + pad * 2;
    this.bucketRows = Math.ceil(this.height / size) + pad * 2;
    const n = this.bucketCols * this.bucketRows;
    if (this.bucketHead.length !== n) {
      this.bucketHead = new Int32Array(n);
      this.bucketCount = new Uint16Array(n);
    }
    this.bucketHead.fill(-1);
    this.bucketCount.fill(0);
    if (this.bucketNext.length !== this.fish.length) {
      this.bucketNext = new Int32Array(this.fish.length);
    }
    for (let i = 0; i < this.fish.length; i++) {
      const f = this.fish[i];
      if (!f.alive) continue;
      const b = this.bucketOf(f.x, f.y);
      this.bucketNext[i] = this.bucketHead[b];
      this.bucketHead[b] = i;
      this.bucketCount[b]++;
    }
  }

  private bucketOf(x: number, y: number) {
    const size = this.perception;
    const c = clamp(Math.floor(x / size) + 2, 0, this.bucketCols - 1);
    const r = clamp(Math.floor(y / size) + 2, 0, this.bucketRows - 1);
    return r * this.bucketCols + c;
  }

  private stepFish(dt: number) {
    const { fish, sharks, pointer, width: W, height: H, time } = this;
    const R = this.perception;
    const R2 = R * R;
    const foreignSep = this.foreignSep;
    const size = this.perception;
    const cols = this.bucketCols;
    const rows = this.bucketRows;
    const head = this.bucketHead;
    const next = this.bucketNext;
    const cur = this.tmp;
    const calmDecay = Math.exp(-dt * 0.7);
    const contagion = Math.min(1, dt * 6);
    const calmWater=sharks.every(animal=>animal.kind==='goldfish'||animal.kind==='turtle'||animal.kind==='whale'||animal.kind==='ray'||animal.kind==='jellyfish');

    for (let i = 0; i < fish.length; i++) {
      const f = fish[i];
      if (!f.alive) continue;
      const sp = SPECIES[f.species];
      // Alarmed fish want more room: the school flashes apart around a
      // shark and closes back up once the threat fades.
      const spread = 1 + 1.8 * f.alarm;
      const sepX = this.sepX[f.species] * spread;
      const sepY = this.sepY[f.species] * spread;

      const speed = Math.hypot(f.vx, f.vy) || 1;
      const hx = f.vx / speed;
      const hy = f.vy / speed;

      let ax = 0;
      let ay = 0;
      let sx = 0;
      let sy = 0;
      let avx = 0;
      let avy = 0;
      let cx = 0;
      let cy = 0;
      let n = 0;
      let neighbourAlarm = 0;

      const bc = clamp(Math.floor(f.x / size) + 2, 0, cols - 1);
      const br = clamp(Math.floor(f.y / size) + 2, 0, rows - 1);
      for (let r = Math.max(0, br - 1); r <= Math.min(rows - 1, br + 1); r++) {
        for (let c = Math.max(0, bc - 1); c <= Math.min(cols - 1, bc + 1); c++) {
          let j = head[r * cols + c];
          while (j !== -1) {
            if (j !== i) {
              const o = fish[j];
              const dx = o.x - f.x;
              const dy = o.y - f.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < R2 && d2 > 1e-6) {
                const d = Math.sqrt(d2);
                // Blind zone directly behind the fish.
                if ((dx * hx + dy * hy) / d > BLIND_COS) {
                  // Elliptical personal space: wide along x, tight along y.
                  const qx = dx / sepX;
                  const qy = dy / sepY;
                  const q2 = qx * qx + qy * qy;
                  if (q2 < 1) {
                    const q = Math.sqrt(q2) || 1e-3;
                    const k = (1 - q) / q;
                    sx -= qx * k;
                    sy -= qy * k;
                  }
                  if (o.species === f.species) {
                    avx += o.vx;
                    avy += o.vy;
                    cx += dx;
                    cy += dy;
                    n++;
                  } else if (d < foreignSep) {
                    // Different species keep their own schools.
                    const k = ((1 - d / foreignSep) / d) * 0.6;
                    sx -= dx * k;
                    sy -= dy * k;
                  }
                  if (o.alarm > neighbourAlarm) neighbourAlarm = o.alarm;
                }
              }
            }
            j = next[j];
          }
        }
      }

      ax += sx * FISH_SEPARATION_K;
      ay += sy * FISH_SEPARATION_K;
      if (n > 0) {
        const alignK = FISH_ALIGN_K * sp.align;
        const cohesionK = FISH_COHESION_K * sp.cohesion * (1 - 0.8 * f.alarm);
        ax += (avx / n - f.vx) * alignK + (cx / n) * cohesionK;
        ay += (avy / n - f.vy) * alignK + (cy / n) * cohesionK;
        if (sp.mill > 0) {
          // Circle the local centre: the school spins into a bait ball.
          const cl = Math.hypot(cx, cy) || 1;
          ax += (-cy / cl) * f.millDir * sp.mill * (1 - f.alarm);
          ay += (cx / cl) * f.millDir * sp.mill * (1 - f.alarm);
        }
      }

      // Avoid every large animal along its whole body, including the tail.
      let fear = 0;
      for (const sh of sharks) {
        const gentle=sh.kind==='goldfish'||sh.kind==='turtle'||sh.kind==='whale'||sh.kind==='ray';
        const fearR=gentle?35+sh.length*.1:65+sh.length*.2;
        let best = Infinity;
        let bx = 0;
        let by = 0;
        for (let k = 0; k < SHARK_NODES; k++) {
          const nx = sh.nodes[k * 2];
          const ny = sh.nodes[k * 2 + 1];
          const distance=Math.hypot(f.x-nx,f.y-ny)-sh.radii[k];
          if (distance < best) {
            best = distance;
            bx = nx;
            by = ny;
          }
        }
        const d = Math.hypot(f.x-bx,f.y-by);
        if (best >= fearR || d < 1e-3) continue;
        let w = clamp(1-best/fearR,0,1);
        w *= w;
        const awayX = (f.x - bx) / d;
        const awayY = (f.y - by) / d;
        // Fountain effect: break to whichever side of the shark's path you're on.
        const shx = Math.cos(sh.heading);
        const shy = Math.sin(sh.heading);
        const side = shx * (f.y - sh.nodes[1]) - shy * (f.x - sh.nodes[0]) >= 0 ? 1 : -1;
        const force=FISH_FLEE_K*w*(gentle?.22:1);
        ax += (awayX * 0.7 - shy * side * 0.9) * force;
        ay += (awayY * 0.7 + shx * side * 0.9) * force;
        fear = Math.max(fear, Math.sqrt(w) * (gentle ? .15 : 1));
      }

      if (pointer.active) {
        const pr = 130;
        const dx = f.x - pointer.x;
        const dy = f.y - pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < pr && d > 1e-3) {
          const w = (1 - d / pr) ** 2;
          ax += (dx / d) * FISH_FLEE_K * w;
          ay += (dy / d) * FISH_FLEE_K * w;
          fear = Math.max(fear, Math.sqrt(w) * 0.8);
        }
      }

      // Alarm: direct threat sets it, neighbours pass it along (slightly
      // weaker each hop), and it fades on its own.
      let alarm = Math.max(f.alarm * calmDecay, fear);
      const relayed = neighbourAlarm * 0.86;
      if (relayed > alarm) alarm += (relayed - alarm) * contagion;
      f.alarm = alarm;

      // Soft walls.
      const m = 36;
      if (f.x < m) ax += (m - f.x) * 7;
      else if (f.x > W - m) ax -= (f.x - (W - m)) * 7;
      if (f.y < m) ay += (m - f.y) * 7;
      else if (f.y > H - m) ay -= (f.y - (H - m)) * 7;

      // Ambient current and a little individual restlessness.
      current(f.x, f.y, time, cur);
      ax += cur.x * 0.5 + (Math.random() - 0.5) * sp.jitter;
      ay += cur.y * 0.5 + (Math.random() - 0.5) * sp.jitter;
      // Swim level, except when bolting from danger.
      ay -= f.vy * sp.verticalDrag * (1 - 0.7 * f.alarm);

      // Relax toward a preferred speed that rises with panic.
      const preferred = sp.cruise * (calmWater?.75:1) * (1 + 1.3 * f.alarm);
      ax += (preferred - speed) * hx * 1.6;
      ay += (preferred - speed) * hy * 1.6;

      const before = Math.atan2(f.vy, f.vx);
      f.vx += ax * dt;
      f.vy += ay * dt;
      const maxSpeed = sp.maxSpeed * (1 + 1.8 * f.alarm);
      const s = Math.hypot(f.vx, f.vy);
      if (s > maxSpeed) {
        f.vx *= maxSpeed / s;
        f.vy *= maxSpeed / s;
      } else if (s < sp.minSpeed && s > 1e-3) {
        f.vx *= sp.minSpeed / s;
        f.vy *= sp.minSpeed / s;
      }
      f.turn += (angleDiff(before, Math.atan2(f.vy, f.vx)) / dt - f.turn) * Math.min(1, dt * 8);
      f.phase += dt * (7 + Math.hypot(f.vx, f.vy) * 0.12);
      f.x = clamp(f.x + f.vx * dt, -60, W + 60);
      f.y = clamp(f.y + f.vy * dt, -60, H + 60);
    }
  }

  private stepSharks(dt: number) {
    const { sharks, width: W, height: H, time } = this;
    const minSide = Math.min(W, H);
    const cxW = W / 2;
    const cyW = H / 2;

    for (const sh of sharks) {
      const L = sh.length;
      const nodes = sh.nodes;
      // Rigid swimmers turn around the torso, not a stationary snout.
      const pivot=L*(sh.kind==='goldfish'?.24:sh.kind==='turtle'?.55:sh.kind==='ray'?.32:sh.kind==='whale'?.35:sh.kind==='jellyfish'?.18:0);
      const hx = nodes[0]-Math.cos(sh.heading)*pivot;
      const hy = nodes[1]-Math.sin(sh.heading)*pivot;

      const gentle=sh.kind === "goldfish" || sh.kind === "whale" || sh.kind === "turtle" || sh.kind === "ray" || sh.kind === "jellyfish";
      sh.hunger = gentle ? 0 : Math.min(1, sh.hunger + dt * 0.03);

      // Momentum.
      let dx = Math.cos(sh.heading);
      let dy = Math.sin(sh.heading);

      // Wander: a slowly drifting offset on a circle ahead of the snout.
      sh.wander = clamp(sh.wander + (Math.random() - 0.5) * dt * (sh.kind==='goldfish'?1.4:3.2), -1.1, 1.1);
      dx += Math.cos(sh.heading + sh.wander) * 0.45;
      dy += Math.sin(sh.heading + sh.wander) * 0.45;

      // Hunt.
      if (time >= sh.retargetAt) {
        sh.target = gentle ? null : this.findPrey(sh);
        if(gentle) {
          // Occasional detours; the existing turn limits ease into each new course.
          sh.orbitRadius=minSide*rand(.26,.4);
          sh.wander=rand(-.65,.65);
        }
        sh.retargetAt = time + (gentle?rand(12,24):0.45);
      }
      const t = sh.target;
      let hunting = false;
      let closing = 0;
      if (t && t.alive && sh.hunger > 0.3) {
        // Pursuit: aim at where the fish is about to be.
        const tx = t.x + t.vx * 0.35 - hx;
        const ty = t.y + t.vy * 0.35 - hy;
        const d = Math.hypot(tx, ty) || 1;
        const w = 1.4 + 2.6 * sh.hunger;
        dx += (tx / d) * w;
        dy += (ty / d) * w;
        hunting = true;
        closing = clamp(1 - d / (L * 0.9), 0, 1);
      } else {
        // Patrol: a lazy circuit around the headline.
        const rx = (hx - cxW) / (W / minSide);
        const ry = hy - cyW;
        const r = Math.hypot(rx, ry) || 1;
        const radius = sh.orbitRadius * (1 + 0.15 * Math.sin(time * 0.05 + sh.id));
        const radial = clamp((radius - r) / radius, -1, 1);
        dx += ((-ry / r) * sh.orbitDir + (rx / r) * radial * 0.9) * (sh.kind==='goldfish'?.33:.55);
        dy += ((rx / r) * sh.orbitDir + (ry / r) * radial * 0.9) * (sh.kind==='goldfish'?.33:.55);
      }

      // Give other sharks room.
      for (const other of sharks) {
        if (other === sh) continue;
        let closest=Infinity,awayX=0,awayY=0;
        for (let k = 0; k < SHARK_NODES; k += 2) {
          const lookAhead=pivot?sh.speed*3:L*.28;
          const ox = hx + Math.cos(sh.heading)*lookAhead - other.nodes[k * 2];
          const oy = hy + Math.sin(sh.heading)*lookAhead - other.nodes[k * 2 + 1];
          const d = Math.hypot(ox, oy);
          const ownRadius=sh.radii[pivot?Math.round(pivot/L*(SHARK_NODES-1)):0];
          const range = ownRadius+other.radii[k]+L*(pivot?.25:.32)+30;
          if (d < range && d > 1e-3) {
            const proximity=d/range;
            if(proximity<closest){closest=proximity;awayX=ox/d;awayY=oy/d;}
          }
        }
        if(closest<1){dx+=awayX*(1-closest)*3.5;dy+=awayY*(1-closest)*3.5;}
      }

      // Keep the headline mostly clear: a soft elliptical no-swim zone.
      const ex = (hx - cxW) / (W * 0.3);
      const ey = (hy - cyW) / (H * 0.16);
      const e2 = ex * ex + ey * ey;
      if (e2 < 1) {
        const e = Math.sqrt(e2) || 1e-3;
        const w = (1 - e) * (hunting ? 1 : 2.5);
        dx += (ex / e) * w;
        dy += (ey / e) * w;
      }

      // Begin the broad return arc before the edge; a pursuit must not pull it off-screen.
      const ahead=pivot?Math.min(L*1.1,minSide*.4):L*.55;
      const futureX=hx+Math.cos(sh.heading)*ahead,futureY=hy+Math.sin(sh.heading)*ahead;
      const edgePadding=sh.kind==='goldfish'?Math.min(L*.38,minSide*.22):0;
      const over = Math.max(edgePadding-futureX, futureX-(W-edgePadding), edgePadding-futureY, futureY-(H-edgePadding));
      if (over > -L * 0.05) {
        const w = clamp((over + L * 0.05) / (L * 0.35), 0, 1) * (pivot?8:6);
        const toX = cxW - hx;
        const toY = cyW - hy;
        const d = Math.hypot(toX, toY) || 1;
        dx += (toX / d) * w;
        dy += (toY / d) * w;
      }

      const desired = Math.atan2(dy, dx);
      // A wider shark arc prevents prey pursuit from winding into tiny local circles.
      const turnRadius=sh.kind==='goldfish'?Math.min(L*1.05,minSide*.34):pivot?Math.min(L*.85,minSide*.28):L*.55;
      const agility = Math.min(hunting ? 1.7 + closing : 0.8, sh.speed / turnRadius);
      const desiredTurn=clamp(angleDiff(sh.heading,desired)*1.6,-agility,agility);
      const acceleration=sh.kind==='goldfish'?.10:sh.kind==='jellyfish'?.07:sh.kind==='turtle'?.1:sh.kind==='whale'?.1:sh.kind==='ray'?.13:.8;
      sh.turn+=clamp(desiredTurn-sh.turn,-acceleration*dt,acceleration*dt);
      sh.heading+=sh.turn*dt;

      const cruise = sh.kind === "goldfish" ? L*.12 : sh.kind === "jellyfish" ? L*.07 : sh.kind === "turtle" ? L*.08 : sh.kind === "whale" ? 19 + L * 0.012 : sh.kind === "ray" ? L*.105 : 30 + L * 0.04;
      const strokeDriven=sh.kind==='goldfish'||sh.kind==='turtle'||sh.kind==='ray'||sh.kind==='jellyfish'||sh.kind==='whale';
      const beat=sh.phase-(sh.kind==='ray'?.45:sh.kind==='whale'||sh.kind==='turtle'?0:5.2);
      const propulsion=sh.kind==='goldfish'?goldfishStrokeSpeed(sh.phase):sh.kind==='jellyfish'?.55+1.6*jellyThrust(sh.phase):sh.kind==='turtle'?.7+.6*Math.abs(Math.cos(beat)):sh.kind==='ray'?.86+.3*Math.sin(mantaStroke(sh.phase))**2:sh.kind==='whale'?.84+.3*Math.cos(sh.phase)**2:.95+.1*Math.cos(beat)**2;
      const targetSpeed = hunting ? cruise * (1.45 + closing * 1.5) : cruise*propulsion*(sh.kind==='goldfish'?1-.25*Math.min(1,(sh.turn/.25)**2):1);
      const response=sh.kind==='jellyfish'?(targetSpeed>sh.speed?3.2:1.15):sh.kind==='whale'?2.8:strokeDriven?4:1.1;
      sh.speed += (targetSpeed - sh.speed) * (1-Math.exp(-dt*response));
      // A jellyfish's muscle rhythm continues during the glide, independently of its speed.
      sh.phase+=dt*(sh.kind==='goldfish'?TAU*2/GOLDFISH_PERIOD*clamp(sh.speed/(L*.12),.72,1.18):sh.kind==='jellyfish'?TAU/(6.8+sh.id*.35):gentle?sh.speed/(L*(sh.kind==='whale'?.075:.095)):2+sh.speed/24);

      nodes[0] = hx+Math.cos(sh.heading)*(sh.speed*dt+pivot);
      nodes[1] = hy+Math.sin(sh.heading)*(sh.speed*dt+pivot);

      // Follow-the-leader spine, with a stiffness limit per joint so the
      // body bends into a C at most and never folds back on itself.
      const seg = L / (SHARK_NODES - 1);
      const maxBend = sh.kind === "goldfish" ? .12 : sh.kind === "turtle" ? 0.04 : sh.kind === "whale" ? 0.07 : sh.kind === "ray" || sh.kind === "jellyfish" ? .09 : 0.16;
      let prevAngle = sh.heading + Math.PI;
      for (let k = 1; k < SHARK_NODES; k++) {
        const px = nodes[(k - 1) * 2];
        const py = nodes[(k - 1) * 2 + 1];
        let angle = sh.kind === "goldfish" || sh.kind === "turtle" || (sh.kind === "ray" && k <= 11) || (sh.kind === "jellyfish" && k <= 6) || (sh.kind === "whale" && k <= 10) ? sh.heading + Math.PI : Math.atan2(nodes[k * 2 + 1] - py, nodes[k * 2] - px);
        angle = prevAngle + clamp(angleDiff(prevAngle, angle), -maxBend, maxBend);
        nodes[k * 2] = px + Math.cos(angle) * seg;
        nodes[k * 2 + 1] = py + Math.sin(angle) * seg;
        prevAngle = angle;
      }

      // Feed.
      if (sh.hunger > 0.15) {
        const mouthR = L * 0.05 + 8;
        const mx = nodes[0];
        const my = nodes[1];
        for (const f of this.fish) {
          if (!f.alive) continue;
          if ((f.x - mx) ** 2 + (f.y - my) ** 2 < mouthR * mouthR) {
            f.alive = false;
            f.respawnAt = time + rand(3, 8);
            sh.hunger = Math.max(0, sh.hunger - 0.16);
            this.events.push({ kind: "eat", x: f.x, y: f.y });
          }
        }
      }
    }
  }

  private separateFishFromAnimals() {
    // Resolve after both animals move and fish respawn, including fins and tail.
    for(const fish of this.fish) {
      if(!fish.alive)continue;
      for(let pass=0;pass<16;pass++) {
        let moved=false;
        for(const animal of this.sharks) {
          let overlap=0,distance=0,bx=0,by=0,clearance=0;
          for(let k=0;k<SHARK_NODES;k++) {
            const x=animal.nodes[k*2],y=animal.nodes[k*2+1],d=Math.hypot(fish.x-x,fish.y-y);
            const radius=animal.radii[k]+8;
            if(radius-d>overlap){overlap=radius-d;distance=d;bx=x;by=y;clearance=radius;}
          }
          if(overlap<=.01)continue;
          const nx=distance>.001?(fish.x-bx)/distance:-Math.sin(animal.heading);
          const ny=distance>.001?(fish.y-by)/distance:Math.cos(animal.heading);
          fish.x=bx+nx*(clearance+.05);fish.y=by+ny*(clearance+.05);
          const inward=fish.vx*nx+fish.vy*ny;
          if(inward<0){fish.vx-=nx*inward;fish.vy-=ny*inward;}
          moved=true;
        }
        if(!moved)break;
      }
    }
  }

  private separateAnimals() {
    // Use each cross-section so a thin tail does not displace an entire school.
    for(let pass=0;pass<24;pass++) {
      let moved=false;
      for(let i=0;i<this.sharks.length;i++)for(let j=i+1;j<this.sharks.length;j++) {
        const a=this.sharks[i],b=this.sharks[j];
        let overlap=0,nx=0,ny=0;
        for(let k=0;k<SHARK_NODES;k++)for(let l=0;l<SHARK_NODES;l++) {
          const dx=a.nodes[k*2]-b.nodes[l*2],dy=a.nodes[k*2+1]-b.nodes[l*2+1];
          const d=Math.hypot(dx,dy),depth=a.radii[k]+b.radii[l]-d;
          if(depth>overlap){overlap=depth;nx=d>.001?dx/d:1;ny=d>.001?dy/d:0;}
        }
        if(overlap<=.01)continue;
        const shift=(overlap+.05)/2;
        for(let k=0;k<SHARK_NODES;k++) {
          a.nodes[k*2]+=nx*shift;a.nodes[k*2+1]+=ny*shift;
          b.nodes[k*2]-=nx*shift;b.nodes[k*2+1]-=ny*shift;
        }
        moved=true;
      }
      if(!moved)break;
    }
  }

  /**
   * Pick prey in the shark's forward cone, preferring close fish in sparse
   * buckets (stragglers) over fish buried in a dense school.
   */
  private findPrey(sh: Shark): Fish | null {
    const range = sh.length * 0.9 + 160;
    const hx = sh.nodes[0];
    const hy = sh.nodes[1];
    const fx = Math.cos(sh.heading);
    const fy = Math.sin(sh.heading);
    let best: Fish | null = null;
    let bestScore = Infinity;
    let currentScore = Infinity;

    for (const f of this.fish) {
      if (!f.alive) continue;
      const dx = f.x - hx;
      const dy = f.y - hy;
      const d = Math.hypot(dx, dy);
      if (d > range || d < 1e-3) continue;
      const cos = (dx * fx + dy * fy) / d;
      if (cos < 0.2) continue;
      const crowd = this.bucketCount[this.bucketOf(f.x, f.y)];
      const score = d * (1 + (1 - cos) * 0.8) * (1 + crowd * 0.07);
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
      if (f === sh.target) currentScore = score;
    }
    // Stick with the current target unless something is clearly better.
    if (sh.target && currentScore < bestScore * 1.3) return sh.target;
    return best;
  }

  private respawn() {
    const { time, width: W, height: H } = this;
    const due: Fish[] = [];
    for (const f of this.fish) if (!f.alive && f.respawnAt <= time) due.push(f);
    if (due.length === 0) return;
    if (due.length < 6 && time - this.lastSpawn < 9) return;
    this.lastSpawn = time;

    // A new school swims in from a random edge.
    const side = randInt(0, 3);
    const along = rand(0.15, 0.85);
    const x = side === 0 ? -20 : side === 1 ? W + 20 : along * W;
    const y = side === 2 ? -20 : side === 3 ? H + 20 : along * H;
    const inward = Math.atan2(H / 2 - y, W / 2 - x) + rand(-0.5, 0.5);
    const species = pickSpecies();
    const sp = SPECIES[species];
    const millDir: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    for (const f of due.slice(0, sp.schoolSize[1])) {
      f.alive = true;
      f.species = species;
      f.alarm = 0;
      f.turn = 0;
      f.millDir = millDir;
      f.x = x + rand(-1, 1) * this.perception;
      f.y = y + rand(-1, 1) * this.perception;
      f.vx = Math.cos(inward) * sp.cruise * 1.4;
      f.vy = Math.sin(inward) * sp.cruise * 1.4;
    }
  }
}
