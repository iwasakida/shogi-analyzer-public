import test from 'node:test';
import assert from 'node:assert/strict';
import {startHomeWhale,whaleCardEntry} from '../lib/home-whale';

test('whales pause when hidden, reduced-motion, or an idle card; destroy removes all work',async()=>{
 const originalRandom=Math.random;Math.random=()=>.25;
 const globals=globalThis as unknown as Record<string,unknown>;
 const keys=['window','document','fetch','ResizeObserver','IntersectionObserver','requestAnimationFrame','cancelAnimationFrame'];
 const before=Object.fromEntries(keys.map(key=>[key,globals[key]]));
 const callbacks=new Map<number,FrameRequestCallback>();let serial=0,disconnected=0;
 let intersect:(entries:{isIntersecting:boolean}[])=>void=()=>{};
 const media=Object.assign(new EventTarget(),{matches:false});
 const properties=new Map<string,string>();
 let cardClock=3200;
 const animation={animationName:'home-animal-patrol',get currentTime(){return cardClock;},set currentTime(value:number){cardClock=value;},effect:{getTiming:()=>({duration:51200})}};
 const host=new EventTarget(),route={style:{setProperty:(key:string,value:string)=>properties.set(key,value),removeProperty:(key:string)=>properties.delete(key)},getAnimations:()=>[animation],getBoundingClientRect:()=>{const x=parseFloat(properties.get('offset-distance')||'0');return {left:x+parseFloat(properties.get('translate')||'0'),top:x*.5};},parentElement:null};
 const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(target,key)=>key in target?Reflect.get(target,key):()=>{}});
 const canvas=(card=false)=>({getContext:()=>context,clientWidth:card?116:1280,clientHeight:card?93:800,closest:(selector:string)=>selector==='.mobile-home-card'?host:route,dataset:{},width:0,height:0}) as unknown as HTMLCanvasElement;
 const doc=Object.assign(new EventTarget(),{hidden:false,createElement:()=>canvas()});
 try{
  globals.window={matchMedia:()=>media,devicePixelRatio:1};globals.document=doc;
  globals.ResizeObserver=class{observe(){}disconnect(){disconnected++;}};
  globals.IntersectionObserver=class{constructor(fn:typeof intersect){intersect=fn;}observe(){}disconnect(){disconnected++;}};
  globals.requestAnimationFrame=(fn:FrameRequestCallback)=>{callbacks.set(++serial,fn);return serial;};
  globals.cancelAnimationFrame=(id:number)=>{callbacks.delete(id);};
  const mainCanvas=canvas(),main=startHomeWhale(mainCanvas)!;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(callbacks.size,1);
  for(const stamp of [100,200]){const [id,fn]=callbacks.entries().next().value!;callbacks.delete(id);fn(stamp);}
  assert(Number(mainCanvas.dataset.whaleTime)>6);
  let draws=0,previous=mainCanvas.dataset.whaleTime;
  for(let i=1;i<=60;i++){
    const [id,fn]=callbacks.entries().next().value!;callbacks.delete(id);fn(200+i*1000/60);
    if(mainCanvas.dataset.whaleTime!==previous){draws++;previous=mainCanvas.dataset.whaleTime;}
  }
  assert(draws>=59&&draws<=60,`the canvas should update on each frame of a 60Hz display, got ${draws}`);
  draws=0;
  for(let i=1;i<=120;i++){
    const [id,fn]=callbacks.entries().next().value!;callbacks.delete(id);fn(1200+i*1000/120);
    if(mainCanvas.dataset.whaleTime!==previous){draws++;previous=mainCanvas.dataset.whaleTime;}
  }
  assert(draws>=59&&draws<=61,`a 120Hz display should not cause twice the drawing work, got ${draws}`);
  const beforeDelay=Number(mainCanvas.dataset.whaleTime);
  {const [id,fn]=callbacks.entries().next().value!;callbacks.delete(id);fn(2400);}
  assert(Number(mainCanvas.dataset.whaleTime)-beforeDelay>.16,'a brief 200ms delay does not make the swim clock fall behind');
  intersect([{isIntersecting:false}]);assert.equal(callbacks.size,0);
  intersect([{isIntersecting:true}]);assert.equal(callbacks.size,1);
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(callbacks.size,0);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(callbacks.size,1);
  media.matches=true;media.dispatchEvent(new Event('change'));assert.equal(callbacks.size,0);
  media.matches=false;media.dispatchEvent(new Event('change'));main.destroy();assert.equal(callbacks.size,0);
  const cardCanvas=canvas(true),visitor=startHomeWhale(cardCanvas,true)!;
  await new Promise(resolve=>setImmediate(resolve));assert.equal(callbacks.size,0);
  host.dispatchEvent(new Event('pointerenter'));assert.equal(callbacks.size,1);
  assert.equal(cardClock,0);const startOffset=parseFloat(properties.get('translate')!);assert(startOffset>=0);
  const [id,fn]=callbacks.entries().next().value!;callbacks.delete(id);fn(300);assert.equal(cardCanvas.dataset.whaleTime,'0.000');
  cardClock=3200;{const [id,next]=callbacks.entries().next().value!;callbacks.delete(id);next(3500);}
  const middle=parseFloat(properties.get('translate')!);assert(middle>0&&middle<startOffset,'the entry advances gradually');
  cardClock=16000;{const [id,next]=callbacks.entries().next().value!;callbacks.delete(id);next(16300);}
  assert.equal(parseFloat(properties.get('translate')!),0,'the entrance joins the patrol without a remaining offset');
  for(let i=1;i<=40;i++){cardClock=16000+i*20;const [id,next]=callbacks.entries().next().value!;callbacks.delete(id);next(16300+i*20);}
  assert(Math.cos(Number(cardCanvas.dataset.whaleHeading)-(Math.atan2(.5,1)-Math.PI))>.999,'the card whale faces along its travel');
  host.dispatchEvent(new Event('pointerleave'));assert.equal(callbacks.size,0);
  host.dispatchEvent(new Event('focusin'));assert.equal(callbacks.size,1);
  visitor.destroy();assert.equal(callbacks.size,0);assert.equal(disconnected,4);
  assert.equal(properties.has('offset-distance'),false);
  assert.equal(properties.has('translate'),false);
  host.dispatchEvent(new Event('pointerenter'));doc.dispatchEvent(new Event('visibilitychange'));assert.equal(callbacks.size,0);
  Math.random=()=>.75;
  const opposite=startHomeWhale(canvas(true),true)!;host.dispatchEvent(new Event('pointerenter'));
  assert(parseFloat(properties.get('translate')!)<0,'the other random choice enters from the left');
  assert.equal(properties.get('offset-distance'),'50%');opposite.destroy();
 }finally{Math.random=originalRandom;for(const key of keys){if(before[key]===undefined)delete globals[key];else globals[key]=before[key];}}
});

test('both entrance directions start horizontally and join patrol without a velocity discontinuity',()=>{
 for(const side of [-1,1]){
  const duration=7,distance=200,h=.00001;
  const start=whaleCardEntry(0,duration,distance,side),middle=whaleCardEntry(duration*.6,duration,distance,side),end=whaleCardEntry(duration,duration,distance,side);
  assert.equal(start.offset,side*distance);assert.equal(start.patrol,0);assert.equal(middle.patrol,0);assert(Math.abs(end.offset)<1e-10);
  const before=whaleCardEntry(duration-h,duration,distance,side),after=whaleCardEntry(duration+h,duration,distance,side);
  assert(Math.abs(before.offset-end.offset)<.001&&Math.abs(after.patrol-end.patrol)<.001,'entrance and patrol meet without a jump');
 }
});
