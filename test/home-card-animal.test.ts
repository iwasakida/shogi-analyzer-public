import test from 'node:test';
import assert from 'node:assert/strict';
import {cardAnimalFrame,cardSwimProgress} from '../lib/home-card-animal';

test('current menu visitors animate inside a stable nonempty grid',()=>{
 for(const theme of ['ocean','pond','shallows','jellyfish'] as const) {
  const first=cardAnimalFrame(theme,0),next=cardAnimalFrame(theme,Math.PI/2);
  for(const frame of [first,next]) {
   assert(frame.blocks.join('').trim(),theme+' is drawn');
   assert(frame.blocks.every(row=>row.length===first.blocks[0].length));
   assert.equal(frame.blocks.length,first.blocks.length);
  }
  assert.notDeepEqual(first,next,theme+' animates');
  assert.deepEqual(first,cardAnimalFrame(theme,Math.PI*2),theme+' loops');
 }
});
test('card travel keeps moving forward over a complete lap',()=>{
 for(const theme of ['ocean','pond','shallows','jellyfish'] as const) {
  const progress=cardSwimProgress(theme);assert.equal(progress[0],0);assert.equal(progress.at(-1),1);
  assert(progress.every((value,i)=>Number.isFinite(value)&&(!i||value>progress[i-1])));
 }
});
