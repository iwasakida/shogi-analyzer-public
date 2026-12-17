import test from 'node:test';
import assert from 'node:assert/strict';
import {startFishFrameScene} from '../src/fishFrameScene';

test('the goldfish draws immediately from its body model (no image to load) and one fish on a phone', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const keys = ['Image', 'window', 'document', 'matchMedia', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'devicePixelRatio'];
  const before = Object.fromEntries(keys.map(k => [k, g[k]]));
  let images = 0, stamps = 0, draws = 0, litPixels = 0;
  const ctx = {setTransform() {}, fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {}, beginPath() {}, moveTo() {}, arcTo() {}, arc() {}, fill() {},
    createRadialGradient: () => ({addColorStop() {}}), createPattern: () => ({}), drawImage() { draws++; }, fillStyle: '', globalAlpha: 1, globalCompositeOperation: '',
    createImageData: (w: number, h: number) => ({width: w, height: h, data: new Uint8ClampedArray(w * h * 4)}),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({data: new Uint8ClampedArray(w * h * 4).fill(200)}),
    putImageData(img: {data: Uint8ClampedArray}) { litPixels = 0; for (let i = 3; i < img.data.length; i += 4) if (img.data[i]) litPixels++; }};
  const canvas = {clientWidth: 390, clientHeight: 265, width: 0, height: 0, dataset: {} as Record<string, string>, getContext: () => ctx} as unknown as HTMLCanvasElement;
  const media = Object.assign(new EventTarget(), {matches: true});
  try {
    g.Image = class { constructor() { images++; } };
    g.document = Object.assign(new EventTarget(), {hidden: false, createElement: () => { stamps++; return {width: 0, height: 0, getContext: () => ctx}; }});
    g.window = {}; g.matchMedia = () => media; g.ResizeObserver = class { observe() {} disconnect() {} };
    g.requestAnimationFrame = () => 1; g.cancelAnimationFrame = () => {}; g.devicePixelRatio = 1;
    const scene = startFishFrameScene(canvas, {seed: .3})!;
    assert.equal(images, 0, 'no image is requested');
    assert(draws >= 1, 'the fish image is drawn'); assert(stamps > 0);
    assert(litPixels > 0, "the first frame contains visible fish pixels");
    scene.destroy();
  } finally { for (const key of keys) { if (before[key] === undefined) delete g[key]; else g[key] = before[key]; } }
});
