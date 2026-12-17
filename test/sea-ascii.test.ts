import assert from "node:assert/strict";
import { test } from "node:test";
import {createSeaFrame, paintSeaFrame, planformPoses, seaLayout, type SeaScene} from "../src/seaAscii";

const scenes: SeaScene[] = ["whale", "turtle", "manta", "jelly"];
function frame(scene: SeaScene, t: number, w: number, h: number) { const F = createSeaFrame(seaLayout(w, h)); paintSeaFrame(scene, t, w, h, F); return F; }

test("each animal is drawn, inside the brightness range, and moves with time", () => {
  for (const s of scenes) for (const [w, h] of [[1440, 800], [390, 265]] as const) {
    const a = frame(s, 10, w, h), b = frame(s, 16, w, h);
    let body = 0, moved = 0, eyes = 0;
    for (let i = 0; i < a.light.length; i++) {
      assert.ok(a.light[i] >= 0 && a.light[i] <= 15.0001);
      if (a.light[i] > 3) body++;
      if (Math.abs(a.light[i] - b.light[i]) > 1) moved++;
      eyes += a.eye[i];
    }
    assert.ok(body > 0, `${s} ${w}: ${body} body cells`);
    assert.ok(moved > 0, `${s} ${w}: ${moved} changed cells`);
    if (s !== "jelly") assert.ok(eyes > 0, `${s} ${w}: eyes are drawn`);
  }
});

test("each animal swims a course of its own instead of following the others round one loop", () => {
  for (const s of ["turtle", "manta"] as const) {
    // the gap between two animals on one shared loop stays nearly constant; on separate courses it opens and closes
    const n = s === "manta" ? 4 : 2; let visibleAll = 0, visibleSome = 0, samples = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      let min = Infinity, max = 0;
      for (let t = 0; t < 400; t += 2) { const p = planformPoses(s, t, 1440, 800, false); const d = Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y); min = Math.min(min, d); max = Math.max(max, d); }
      assert.ok(max > min * 3, `${s} ${i}/${j}: gap ${min.toFixed(0)}..${max.toFixed(0)}`);
    }
    for (let t = 0; t < 400; t += 1) { const p = planformPoses(s, t, 1440, 800, false), seen = p.filter((q) => q.x > 0 && q.x < 1440 && q.y > 0 && q.y < 800).length; samples++; if (seen === n) visibleAll++; if (seen) visibleSome++; }
    assert.equal(visibleSome, samples, `${s}: the screen is never empty`);
    assert.ok(visibleAll < samples, `${s}: some swim out of view and return`);
  }
});
