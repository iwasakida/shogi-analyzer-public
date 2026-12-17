import test from 'node:test';
import assert from 'node:assert/strict';
import {goldfishModels,rasterGoldfish} from '../src/goldfishBody';

test('both current goldfish models remain drawable from the side and during a turn',()=>{
 for(const model of Object.values(goldfishModels()))for(const yaw of [0,Math.PI/2,Math.PI]) {
  const grid=rasterGoldfish(model,{x:400,y:300,length:200,yaw,yawTail:yaw*.6,time:1,effort:1,bend:0});
  const visible=Array.from(grid.depth).filter(value=>value!==-1e9);
  assert(visible.length>0,'the fish must not disappear during a turn');
  assert(visible.every(Number.isFinite));
 }
});
