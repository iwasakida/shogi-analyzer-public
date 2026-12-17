// Entry of the animal lab bundle (built twice by scripts/animal-lab.mjs: once from the working tree, once from a base git ref).
import { startSeaAscii, planformPoses, jellyPoses } from '../../src/seaAscii';
import { startGoldfishNight, createTank, stepTank, nightLayout } from '../../src/goldfishNight';
import { whaleSwimPose } from '../../lib/whale-scene.mjs';

export interface Track { name: string; length: number; half: number; at: (t: number) => { x: number; y: number; heading?: number; visible?: boolean } }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** The animals of a scene as functions of time: where each is, how long it is, and how far it reaches from its centre. */
export function tracks(scene: string, w: number, h: number, seed: number): Track[] {
  const mobile = w < 768;
  if (scene === 'turtle' || scene === 'manta') {
    return planformPoses(scene as 'turtle', 0, w, h, mobile).map((_,i) => {
      const length = planformPoses(scene as 'turtle', 0, w, h, mobile)[i].length;
      return { name: `${scene}${i}`, length, half: length * (scene === 'manta' ? .62 : .5), at: (t) => { const p = planformPoses(scene as 'turtle', t + 8, w, h, mobile)[i]; return { x: p.x, y: p.y, heading: p.heading }; } };
    });
  }
  if (scene === 'jelly') {
    return jellyPoses(8, w, h, mobile).map((p0, i) => ({ name: `jelly${i}`, length: p0.length, half: p0.length * .62, at: (t) => { const p = jellyPoses(t + 8, w, h, mobile)[i]; return { x: p.x, y: p.y + p.length * .16, heading: p.heading }; } }));
  }
  if (scene === 'whale') {
    return [0, 1].map((id) => { const length = whaleSwimPose(8, id, w, h).length * (mobile ? 1.15 : 1.12); return { name: `whale${id}`, length, half: length * .5, at: (t) => { const p = whaleSwimPose(t + 8, id, w, h); return { x: p.x, y: p.y, heading: p.heading }; } }; });
  }
  const L = nightLayout(w, h);
  return [0, 1].map((i) => {
    let tank = createTank(w, h, L.unit, seed);
    return {name: `goldfish${i}`, length: L.unit * 1.85 * (i ? .8 : 1), half: L.unit, at: (t: number) => {
      if (tank.time > t + 5) tank = createTank(w, h, L.unit, seed);
      while (tank.time + 1 / 120 <= t + 5) stepTank(tank, 1 / 120);
      const f = tank.fish[i]; return {x: f.j[0] * L.unit, y: f.j[1] * L.unit, heading: f.yaw};
    }};
  });
}

/** Continuity and clipping numbers for one scene: per-frame step, turn and acceleration, and how often the body is cut by the screen edge. */
export function analyze(scene: string, w: number, h: number, seed: number, seconds = 120, fps = 30) {
  const dt = 1 / fps, out: Record<string, unknown>[] = [];
  for (const tr of tracks(scene, w, h, seed)) {
    let prev = tr.at(0), prevStep = 0, maxStep = 0, maxTurn = 0, maxAccel = 0, jumps = 0, frames = 0, visibleFrames = 0, clipped = 0, worstClip = 0;
    for (let t = dt; t < seconds; t += dt) {
      const p = tr.at(t); frames++;
      const near = (q: { x: number; y: number }) => q.x + tr.half > 0 && q.x - tr.half < w && q.y + tr.half > 0 && q.y - tr.half < h;
      if (p.visible === false || prev.visible === false || (!near(p) && !near(prev))) { prev = p; prevStep = 0; continue; }   // off the screen: re-entry jumps are not seen
      visibleFrames++;
      const step = Math.hypot(p.x - prev.x, p.y - prev.y) / tr.length;
      if (step > .08) jumps++;                                   // more than 8 % of its length in 1/30 s: a jump, not swimming
      maxStep = Math.max(maxStep, step); maxAccel = Math.max(maxAccel, Math.abs(step - prevStep));
      if (p.heading !== undefined && prev.heading !== undefined) maxTurn = Math.max(maxTurn, Math.abs(wrap(p.heading - prev.heading)));
      const inside = p.x > 0 && p.x < w && p.y > 0 && p.y < h;
      const cut = Math.max(0, tr.half - p.x, p.x + tr.half - w, tr.half - p.y, p.y + tr.half - h) / tr.length;
      if (inside && cut > 0) { clipped++; worstClip = Math.max(worstClip, cut); }
      prevStep = step; prev = p;
    }
    out.push({ name: tr.name, maxStep: +maxStep.toFixed(4), maxTurn: +maxTurn.toFixed(4), maxAccel: +maxAccel.toFixed(4), jumps, clippedFrames: clipped, clippedShare: +(clipped / Math.max(1, visibleFrames)).toFixed(3), worstClip: +worstClip.toFixed(2) });
  }
  return out;
}

export const api = {
  start(scene: string, canvas: HTMLCanvasElement, seed: number) {
    return scene === 'goldfish' ? startGoldfishNight(canvas, { seed, manual: true } as never) : startSeaAscii(canvas, scene as never, { manual: true } as never);
  },
  /** A player on its own clock, as on the home screen (for checking what a resize does while it runs). */
  live(scene: string, canvas: HTMLCanvasElement, seed: number) {
    return scene === 'goldfish' ? startGoldfishNight(canvas, { seed } as never) : startSeaAscii(canvas, scene as never);
  },
  analyze,
};
