import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoldfishReference, goldfishReferenceTime} from '../lib/goldfish-reference.mjs';
import {goldfishReferenceData} from '../lib/goldfish-reference-data.mjs';
import {goldfishLowerReferenceData} from '../lib/goldfish-lower-reference-data.mjs';
import {goldfishFacingLayers, goldfishPoseHeading} from '../lib/goldfish-scene.mjs';
import {goldfishStrokeSpeed} from '../lib/swim-cycle.mjs';

test('both fish sweep smoothly out and back through the distinct source frames', () => {
  for (const data of [goldfishReferenceData, goldfishLowerReferenceData]) {
    const ref = createGoldfishReference(data);
    for (let frame = 7; frame <= 32; frame++) assert.notEqual(data.frames[frame], data.frames[frame - 1], 'the swim loop must not contain a frozen source frame');
    assert.equal(ref.time(0),6);
    assert.equal(ref.time(Math.PI*2),32);
    assert(Math.abs(ref.time(Math.PI*4)-6)<1e-10);
    let previous = ref.time(0),maxDelta=0;
    for (let step = 1; step <= 360; step++) {
      const current = ref.time(step / 360 * Math.PI * 4);
      if(step<=180)assert(current>previous,`outward sweep stopped at step ${step}`);
      else assert(current<previous,`return sweep stopped at step ${step}`);
      maxDelta=Math.max(maxDelta,Math.abs(current-previous));
      previous = current;
    }
    assert(maxDelta<.46,'reference time must not jump across a seam');
    const points = ref.points(Math.PI * 4 / 32 * 4.5, 0, data.length);
    assert(points.some((p) => Math.abs((p[0] - (data.origin[0] - data.head[0])) / data.step - Math.round((p[0] - (data.origin[0] - data.head[0])) / data.step)) > .01), 'points must move between source cells');
    assert(ref.points(0, 0, data.length, 0, 0, true, 69).length > 0, 'turn reference frame remains drawable');
  }
  assert(goldfishStrokeSpeed(0)<goldfishStrokeSpeed(Math.PI));
  assert(goldfishStrokeSpeed(Math.PI*2)<goldfishStrokeSpeed(Math.PI*3));
  assert(Math.abs(goldfishReferenceTime(Math.PI*4-.001)-goldfishReferenceTime(0))<.001);
});

test('the side pose follows shallow travel headings while turn layers stay intact', () => {
  for (const heading of [0, .3, 2.9, Math.PI]) assert(Math.abs(goldfishPoseHeading(heading) - heading) < 1e-9);
  assert(Math.abs(goldfishPoseHeading(2.2) - (Math.PI - .55)) < 1e-9, 'steep travel keeps the back upright');
  assert.deepEqual(goldfishFacingLayers(Math.PI / 2), [[1, 1, true]]);
});
