import {swimClock} from '../lib/swim-cycle.mjs';
import {whaleMotion} from '../lib/whale-motion.mjs';
import {whaleAxialRoll} from '../lib/whale-model.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {whaleSwimPose,makeWhaleRaster,rasterWhale} from '../lib/whale-scene.mjs';

const point=(s,y=0,part=0,u=0,side=0)=>new Float32Array([s-.5,y,0,0,0,1,s,u,part,80,120,150,0,side]);

test('whales keep moving while leaving room on phone screens',()=>{
 for(const [w,h] of [[390,780],[1280,720]])for(const id of [0,1])for(let t=0;t<600;t+=.5){
  const a=whaleSwimPose(t,id,w,h),b=whaleSwimPose(t+.01,id,w,h);
  const speed=Math.hypot(b.x-a.x,b.y-a.y)/.01/a.length;
  assert.ok(speed>.05&&speed<.2,`speed ${speed} at ${t}`);
  if(w<768)assert.ok(a.length<=w*.38);
 }
});

test('turning around reveals the opposite flank instead of rotating a flat image',()=>{
 const model=new Float32Array([
  0,.08,0,0,1,0,.18,0,0,40,70,90,0,1,
  0,-.08,0,0,-1,0,.18,0,0,210,220,225,0,-1,
 ]);
 const visible=heading=>{
  const raster=makeWhaleRaster(400,400,1);raster.depth.fill(-1e9);
  rasterWhale(model,{x:200,y:200,length:150,heading,id:0},0,raster);
  const colours=[];for(let i=0;i<raster.owner.length;i++)if(raster.owner[i])colours.push(raster.rgb[i*3]);return colours;
 };
 assert(visible(0).some(value=>value<100),'one side is visible facing left');
 assert(visible(Math.PI).some(value=>value>150),'the opposite side is visible facing right');
});

test('turning in screen space keeps the dorsal surface above the belly in all four directions',()=>{
 const model=new Float32Array([
  0,0,.12,0,0,1,.18,0,0,40,70,90,0,0,
  0,0,-.12,0,0,1,.18,0,0,210,220,225,0,0,
 ]);
 for(const heading of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
  const raster=makeWhaleRaster(400,400,1);raster.depth.fill(-1e9);
  rasterWhale(model,{x:200,y:200,length:150,heading,id:0},0,raster);
  let dorsal=-1,belly=-1;
  for(let i=0;i<raster.owner.length;i++)if(raster.owner[i]){
   if(raster.rgb[i*3]<100)dorsal=Math.floor(i/raster.cols);
   if(raster.rgb[i*3]>150)belly=Math.floor(i/raster.cols);
  }
  assert(dorsal>=0&&belly>=0&&dorsal<belly,`back stays above belly at ${heading}`);
 }
});

test('a turning whale keeps its head on the projected direction without a jump at vertical headings',()=>{
 const model=new Float32Array([
  -.35,0,0,0,0,1,.18,0,0,210,220,225,0,0,
  .35,0,0,0,0,1,.18,0,0,40,70,90,0,0,
 ]);
 function positions(heading){
  const raster=makeWhaleRaster(400,400,1);raster.depth.fill(-1e9);
  rasterWhale(model,{x:200,y:200,length:150,heading,id:0},0,raster);
  let head,tail;
  for(let i=0;i<raster.owner.length;i++)if(raster.owner[i]){
   const p=[i%raster.cols,Math.floor(i/raster.cols)];
   if(raster.rgb[i*3]>150)head=p;else tail=p;
  }
  assert(head&&tail,'head and tail remain visible');return {head,tail};
 }
 for(const heading of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
  const {head,tail}=positions(heading),dx=head[0]-tail[0],dy=head[1]-tail[1];
  assert((dx*Math.cos(heading)+dy*Math.sin(heading))/Math.hypot(dx,dy)<-.999,'the head leads along the projected course');
  const a=positions(heading-.001),b=positions(heading+.001);
  assert(Math.hypot(a.head[0]-b.head[0],a.head[1]-b.head[1])<2,'no frame jump at a cardinal direction');
 }
});

test('an ascending or descending whale stays recognizable instead of collapsing into an end-on dot',()=>{
 const model=new Float32Array([
  -.35,0,0,0,0,1,.18,0,0,210,220,225,0,0,
  .35,0,0,0,0,1,.18,0,0,40,70,90,0,0,
 ]);
 for(let heading=0;heading<Math.PI*2;heading+=Math.PI/4){
  const raster=makeWhaleRaster(400,400,1);raster.depth.fill(-1e9);
  rasterWhale(model,{x:200,y:200,length:150,heading,id:0},0,raster);
  let head,tail;
  for(let i=0;i<raster.owner.length;i++)if(raster.owner[i]){
   const p=[i%raster.cols,Math.floor(i/raster.cols)];
   if(raster.rgb[i*3]>150)head=p;else tail=p;
  }
  assert(head&&tail,'both ends remain visible');
  assert(Math.hypot(head[0]-tail[0],head[1]-tail[1])>0,`both ends remain distinct at heading ${heading}`);
 }
});

test('very small positive viewports still produce finite poses during resize',()=>{
 for(const [w,h] of [[1,1],[40,100],[320,180]])for(const id of [0,1])for(const t of [0,15,60,173]){
  const pose=whaleSwimPose(t,id,w,h);
  for(const key of ['x','y','length','heading','turn','bank'])assert(Number.isFinite(pose[key]),`${key} at ${w}×${h}`);
 }
});


test('organic stroke clocks stay continuous and whale travel follows its actual changing pace',()=>{
 for(const id of [0,1])for(let t=0;t<600;t+=.37){
  const h=.001,c=swimClock(t,id);
  assert(c.rate>.89&&c.rate<1.11);
  assert(Math.abs((swimClock(t+h,id).time-swimClock(t-h,id).time)/(2*h)-c.rate)<1e-6);
  const m=whaleMotion(t,id),v=(whaleMotion(t+h,id).travel-whaleMotion(t-h,id).travel)/(2*h);
  assert(Math.abs(v-m.speed)<1e-5,'the tail and path share the changing clock');
  assert(Math.abs(whaleAxialRoll(t,id))<.20,'trim never becomes a scheduled barrel roll');
 }
});
