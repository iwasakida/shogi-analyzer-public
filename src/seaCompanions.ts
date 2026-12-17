/**
 * The water around the big animals of the sea scenes, in the same glyphs as their bodies (the ramp of the goldfish design
 * set on the same character grid, in the palette's edge colour) so nothing in the picture is drawn in another style:
 * marine snow carried by a slow current, a swirl of plankton drawn into a manta's mouth, and a wake of `~` behind each
 * swimmer. Small fish were tried (`><>`) and taken out: an outline drawing next to bodies made of dots reads as a sticker.
 * No glow, no light shafts.
 */
export interface Sprite { x: number; y: number; text: string; a: number }
/** An animal the companions react to. `past(dt)` gives where it was dt seconds ago. */
export interface Anchor { x: number; y: number; heading: number; length: number; past: (dt: number) => { x: number; y: number; heading: number; length: number } }
export type CompanionScene = 'whale' | 'turtle' | 'manta' | 'jelly';

const TAU = Math.PI * 2;
const hs = (a: number, b = 0) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };
const SNOW = ["'", '`', ':', ':', ';', "'"];

/** Integral of the shared current, so its speed remains bounded after hours of playback. */
export const currentTravel = (t: number) => 4*t + 6/.021*(1-Math.cos(t*.021));

/** Marine snow: it sinks slowly and is carried along by one current shared by all of it, near flakes faster than far ones. */
function snow(out: Sprite[], t: number, w: number, h: number, count: number, up: boolean) {
  const travel = currentTravel(t), W = w + 40, H = h + 40;
  for (let i = 0; i < count; i++) {
    const near = hs(i, 2), speed = (3 + 8 * near) * (up ? -.5 : 1);
    const run = (hs(i, 5) * H + t * speed) % H, x = (((hs(i, 3) * W + travel * (.4 + near) + Math.sin(t * .3 * (.5 + hs(i, 4)) + i * 2) * 8) % W) + W) % W - 20;
    out.push({ x, y: (run + H) % H - 20, text: SNOW[Math.floor(hs(i, 6) * SNOW.length)], a: .16 + .3 * near });
  }
}

/** Plankton drawn in toward a point on a spiral, each particle fading in as it leaves the water and vanishing at the mouth. */
function swirl(out: Sprite[], t: number, mx: number, my: number, reach: number, count: number, seed: number) {
  for (let j = 0; j < count; j++) {
    const life = (t * (.16 + .1 * hs(j, seed)) + hs(j, seed + 1)) % 1, r = reach * (1 - life) ** 1.2, a = hs(j, seed + 2) * TAU + life * 3.2 + t * .1;
    out.push({ x: mx + Math.cos(a) * r, y: my + Math.sin(a) * r * .8, text: j % 3 ? ':' : ';', a: .75 * Math.sin(Math.PI * Math.min(1, life * 1.15)) ** .8 });
  }
}

/** A line of `~` where the animal has been: they spread sideways as they age and fade. */
function wake(out: Sprite[], an: Anchor, count: number, step: number, id: number) {
  for (let k = 1; k <= count; k++) {
    const p = an.past(k * step), dir = p.heading, nx = -Math.sin(dir), ny = Math.cos(dir), age = k / count;
    const tail = p.length * .46, side = Math.sin(k * 1.9 + id * 2.3) * (4 + age * p.length * .14);
    out.push({ x: p.x - Math.cos(dir) * tail + nx * side, y: p.y - Math.sin(dir) * tail + ny * side, text: k % 3 === 0 ? '~' : k % 3 === 1 ? '-' : ':', a: .6 * (1 - age) });
  }
}

/** Everything that lives in the water around the animals of `scene` at time t on a w x h screen. */
export function companions(scene: CompanionScene, t: number, w: number, h: number, mobile: boolean, anchors: Anchor[]): Sprite[] {
  const out: Sprite[] = [], m = mobile ? .55 : 1;
  snow(out, t, w, h, Math.round((scene === 'jelly' ? 30 : 56) * m), scene === 'jelly');
  if (scene === 'whale') anchors.forEach((an, i) => wake(out, an, mobile ? 6 : 10, .55, i));
  else if (scene === 'manta') anchors.forEach((an, i) => {
    wake(out, an, mobile ? 5 : 8, .6, i);
    swirl(out, t, an.x + Math.cos(an.heading) * an.length * .4, an.y + Math.sin(an.heading) * an.length * .4, an.length * (i ? .55 : .7), Math.round(60 * m), 5 + i * 7);
  });
  else if (scene === 'jelly') for (let i = 0; i < Math.round(14 * m); i++) {
    const a = Math.max(0, Math.sin(t * (.4 + .5 * hs(i, 13)) + hs(i, 14) * TAU));
    out.push({ x: hs(i, 11) * w, y: hs(i, 12) * h, text: a > .7 ? ';' : "'", a: .6 * a * a });
  }
  return out;
}
