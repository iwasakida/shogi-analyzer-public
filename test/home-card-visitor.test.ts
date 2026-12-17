import test from 'node:test';
import assert from 'node:assert/strict';
import {homeCardPose, startHomeCardVisitor, type VisitorKind} from '../src/homeCardVisitor';
import {createSeaCardPainter} from '../src/seaAscii';
import {createNightCardPainter} from '../src/goldfishNight';
const kinds: VisitorKind[] = ['goldfish','whale','manta','turtle','jelly'];

test('all five smaller visitors patrol the card with tangent turns and stay inside its edges', () => {
 for(const kind of kinds)for(const [w,h]of [[575,116],[370,116],[270,108],[174,116],[140,132]]){
  let previous=homeCardPose(kind,0,w,h),lo=Infinity,hi=-Infinity;
  for(let frame=1;frame<=120*60;frame++){
   const p=homeCardPose(kind,frame/60,w,h);
   assert.ok(Object.values(p).every(Number.isFinite));assert.equal(p.reveal,1);
   assert.ok(p.x-p.length*.7>0&&p.x+p.length*.7<w&&p.y-p.length*.6>0&&p.y+p.length*.6<h);
   const headingStep=Math.atan2(Math.sin(p.heading-previous.heading),Math.cos(p.heading-previous.heading));
   assert.ok(Math.abs(headingStep)<.04,'turns stay gradual');
   assert.ok(Math.abs(p.turn-previous.turn)<.08,'body bend eases into the turn');
   if(frame>1){const dx=p.x-previous.x,dy=p.y-previous.y;assert.ok(dx*Math.cos(p.heading)+dy*Math.sin(p.heading)>0,'head follows travel');}
   assert.ok(Math.hypot(p.x-previous.x,p.y-previous.y)<p.length*.01);
   lo=Math.min(lo,p.x);hi=Math.max(hi,p.x);previous=p;
  }
  assert.ok(hi-lo>w*.25,'the animal explores the card instead of staying in one corner');
  assert.ok(previous.length<=h*.46+1e-9,'smaller than the old fixed close view');
 }
});

function context() {
  const dots: number[][]=[];
  return {dots,ctx:{setTransform(){},clearRect(){dots.length=0;},beginPath(){},roundRect(){},fillText(_g:string,x:number,y:number){dots.push([x,y,1]);},moveTo(){},arc(x:number,y:number,r:number){dots.push([x,y,r]);},fill(){},globalAlpha:1} as unknown as CanvasRenderingContext2D};
}
test('the actual five card models retain visible bodies and fit at every sampled turn', () => {
  for(const kind of kinds) {
    const paint=kind==='goldfish'?createNightCardPainter():createSeaCardPainter(kind);
    for(const [w,h] of [[370,116],[174,116],[140,132]]) for(let t=6;t<40;t+=1.5) {
      const {ctx,dots}=context(),p=homeCardPose(kind,t,w,h);paint(ctx,w,h,p);
      assert.ok(dots.length>(p.length>60?25:8),`${kind} disappears at ${t}`);
      assert.ok(dots.every(([,y,r])=>y-r>=-1&&y+r<=h+1),`${kind} clips a fin vertically at ${t}`);
      if(p.x>p.length*.8&&p.x+p.length*.8<w) assert.ok(dots.every(([x,,r])=>x-r>=-1&&x+r<=w+1),`${kind} clips inside the card at ${t}`);
    }
  }
});

test('visitor lifecycle: idle, hover, exit, re-entry, hidden tab, keyboard, touch and reduced motion', () => {
  const originals=new Map<string,unknown>();
  const put=(key:string,value:unknown)=>{originals.set(key,(globalThis as Record<string,unknown>)[key]);Object.assign(globalThis,{[key]:value});};
  try {
    for(const kind of kinds) {
      let now=0,next=1,focusVisible=false,hovered=false;
      const frames=new Map<number,FrameRequestCallback>();
      const media=new Map<string,EventTarget & {matches:boolean}>();
      put('matchMedia',(query:string)=>{const m=Object.assign(new EventTarget(),{matches:query.includes('pointer')});media.set(query,m);return m;});
      put('requestAnimationFrame',(cb:FrameRequestCallback)=>{const id=next++;frames.set(id,cb);return id;});
      put('cancelAnimationFrame',(id:number)=>frames.delete(id));
      const doc=Object.assign(new EventTarget(),{hidden:false});put('document',doc);
      let resize:()=>void=()=>{};
      put('ResizeObserver',class {constructor(cb:()=>void){resize=cb;}observe(){}disconnect(){}});
      put('IntersectionObserver',undefined);put('devicePixelRatio',1);
      const host=Object.assign(new EventTarget(),{matches:(selector:string)=>selector===':hover'?hovered:focusVisible});
      const animal={dataset:{} as Record<string,string>};const {ctx,dots}=context();
      const canvas={clientWidth:370,clientHeight:116,width:0,height:0,dataset:{} as Record<string,string>,getContext:()=>ctx,closest:(s:string)=>s==='.mobile-home-card'?host:animal};
      const player=startHomeCardVisitor(canvas as unknown as HTMLCanvasElement,kind)!;
      const advance=(seconds:number)=>{for(let n=0;n<seconds*60;n++){now+=1000/60;const callbacks=Array.from(frames.values());frames.clear();callbacks.forEach(cb=>cb(now));}};
      const pointer=(type:string,pointerType='mouse')=>host.dispatchEvent(Object.assign(new Event(type),{pointerType}));
      assert.equal(frames.size,0,'idle cards allocate no animation frames');
      hovered=true;pointer('pointerenter');advance(.1);assert.ok(dots.every(([x])=>x>canvas.clientWidth/2),'first appearance stays in the right half');advance(1.5);assert.ok(dots.length>25);assert.equal(animal.dataset.visitorState,'active');
      const moving=Number(canvas.dataset.visitorTime);
      hovered=false;pointer('pointerleave');advance(.1);assert.equal(animal.dataset.visitorState,'leaving');
      hovered=true;pointer('pointerenter');advance(.1);assert.ok(Number(canvas.dataset.visitorTime)>moving,'re-entry keeps the clock');
      doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));const stopped=canvas.dataset.visitorTime;advance(2);assert.equal(frames.size,0);assert.equal(canvas.dataset.visitorTime,stopped);
      doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));advance(.1);assert.ok(Number(canvas.dataset.visitorTime)-Number(stopped)<.2,'no catch-up jump');
      hovered=false;pointer('pointerleave');advance(2);assert.equal(frames.size,0);assert.equal(animal.dataset.visitorState,'idle');
      const oldTime=Number(canvas.dataset.visitorTime);hovered=true;pointer('pointerenter');advance(.1);assert.ok(Number(canvas.dataset.visitorTime)>oldTime,'lighting does not reset the body clock');assert.ok(dots.every(([x])=>x>canvas.clientWidth/2),'a fresh appearance starts on the right again');
      hovered=false;pointer('pointerleave');advance(2);
      pointer('pointerenter','touch');advance(.1);assert.equal(frames.size,0,'touch creates no sticky hover');
      host.dispatchEvent(new Event('focusin'));assert.equal(frames.size,0,'mouse focus alone is idle');
      focusVisible=true;host.dispatchEvent(new Event('focusin'));advance(.1);assert.equal(animal.dataset.visitorState,'active');
      canvas.clientWidth=0;resize();advance(.1);assert.equal(frames.size,0,'hidden narrow cards stop');
      canvas.clientWidth=370;resize();advance(.1);assert.ok(frames.size>0,'resize restores focused swimmer');
      const frozenDots=dots.map(dot=>dot.slice());
      const reduce=Array.from(media.values())[0];reduce.matches=true;reduce.dispatchEvent(new Event('change'));advance(.1);assert.equal(frames.size,0,'reduced motion renders only once');
      assert.deepEqual(dots,frozenDots,'reducing motion freezes the current pose without jumping to the beginning');
      focusVisible=false;host.dispatchEvent(new Event('focusout'));advance(.1);assert.equal(animal.dataset.visitorState,'idle');
      const phone=media.get('(max-width:720px)')!;phone.matches=true;phone.dispatchEvent(new Event('change'));
      canvas.clientWidth=174;canvas.clientHeight=116;resize();advance(.1);
      assert.equal(frames.size,0,'mobile cards do not animate');assert.equal(animal.dataset.visitorState,'idle');assert.equal(dots.length,0,'unselected mobile cards stay empty');
      phone.matches=false;phone.dispatchEvent(new Event('change'));assert.equal(animal.dataset.visitorState,'idle');assert.equal(dots.length,0,'static mobile art is cleared on returning to an idle desktop');
      player.destroy();pointer('pointerenter');assert.equal(frames.size,0);assert.equal(animal.dataset.visitorState,undefined);
      dots.push([100,50,5]); canvas.dataset.visitorTime='99';
      const replacement=startHomeCardVisitor(canvas as unknown as HTMLCanvasElement,kind)!;
      assert.equal(dots.length,0,'changing theme clears the previous animal immediately');
      assert.equal(canvas.dataset.visitorTime,undefined); replacement.destroy();
    }
  } finally {for(const [key,value] of Array.from(originals)) {if(value===undefined)delete (globalThis as Record<string,unknown>)[key];else Object.assign(globalThis,{[key]:value});}}
});

test('fresh patrols start on the right independently of the retained body clock',()=>{
 for(const kind of kinds)for(const [w,h] of [[270,108],[370,116],[575,116]])for(const time of [0,7,25,90,300]){
  for(const elapsed of [0,.1,.3]){const p=homeCardPose(kind,time,w,h,elapsed);assert.ok(p.x-p.length*.7>w/2,`${kind} starts behind labels`);}
 }
});
