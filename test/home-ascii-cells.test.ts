import test from 'node:test';
import assert from 'node:assert/strict';
import {asciiCell} from '../src/asciiCell';
import {createSeaFrame,drawSeaCells,PALETTES,jellyTrail} from '../src/seaAscii';
import {drawNightCells} from '../src/goldfishNight';
import {whaleWave} from '../lib/swim-cycle.mjs';

test('all five use tonal printable ASCII without opaque body tiles',()=>{
 for(const kind of ['goldfish','whale','manta','turtle','jelly'] as const){
  const letters:string[]=[],sizes:number[]=[],opacity:number[]=[];
  const ctx=new Proxy({font:'',globalAlpha:.4,fillText(g:string){opacity.push(this.globalAlpha);letters.push(g);sizes.push(Number(this.font.match(/([\d.]+)px/)?.[1]));}}, {get(t,k){if(k in t)return t[k as keyof typeof t];if(k==='roundRect'||k==='fillRect')return ()=>assert.fail('body tiles obscure the characters');return ()=>{};},set(t,k,v){Object.assign(t,{[k]:v});return true;}}) as unknown as CanvasRenderingContext2D;
  const layout={cell:7,cols:8,rows:8,mobile:true,unit:100};
  const light=new Float32Array(64);for(let i=10;i<54;i++)light[i]=.15+(i%8)/10;
  if(kind==='goldfish')drawNightCells(ctx,light,layout,0);
  else{const F=createSeaFrame(layout);F.light.set(light.map(v=>v*15));drawSeaCells(ctx,F,PALETTES[kind]);}
  assert.equal(ctx.globalAlpha,.4,'the caller retains control of selection fading');assert.ok(opacity.every(a=>a>0&&a<=.4));
  assert.ok(letters.length>20);assert.ok(letters.every(g=>/^[\x20-\x7e]$/.test(g)));
  assert.ok(new Set(letters).size>=5,'light is encoded in character density');assert.ok(sizes.every(s=>s<=7&&s>=4.5),'characters stay within their cell instead of dominating the shape');
 }
 assert.ok(!/[0-9|/\\-]/.test(Array.from({length:101},(_,i)=>asciiCell(i/100)).join('')));assert.equal(asciiCell(0),' ');
});

test('whale chest stays steady and caudal wave has a continuous analytic slope',()=>{
 for(let phase=0;phase<7;phase+=.23)for(let s=.05;s<.995;s+=.007){
  const p=whaleWave(phase,s),h=1e-6,d=(whaleWave(phase,s+h).offset-whaleWave(phase,s-h).offset)/(2*h);
  assert.ok(Math.abs(p.slope-d)<1e-5);if(s<.4)assert.equal(Math.abs(p.offset),0);
 }
 assert.ok(Math.abs(whaleWave(1,.9).offset)>.01);
});

test('passive jellyfish arms use continuous path history and keep their root attached',()=>{
 for(const w of [320,1280])for(const seed of [0,1,4]){
  let prior=jellyTrail(0,w,120,seed),range=0;
  for(let t=.05;t<180;t+=.05){const trail=jellyTrail(t,w,120,seed);
   assert.equal(Math.abs(trail[0]),0);assert.equal(trail.length,9);
   for(let k=0;k<9;k++){assert.ok(Number.isFinite(trail[k])&&Math.abs(trail[k])<=.24);assert.ok(Math.abs(trail[k]-prior[k])<.002);}
   range=Math.max(range,Math.abs(trail[8]));prior=trail;
  }
  assert.ok(range>.02,'arms respond to actual lateral travel');
 }
});
