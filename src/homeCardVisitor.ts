import {swimClock} from '../lib/swim-cycle.mjs';
import {whaleMotion} from '../lib/whale-motion.mjs';
import {frameStep} from './frameStep';
import {createSeaCardPainter, type SeaScene} from './seaAscii';
import {createNightCardPainter} from './goldfishNight';

export type VisitorKind = SeaScene | 'goldfish';
const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export interface VisitorPose {x: number; y: number; length: number; heading: number; turn: number; phase: number; time: number; effort: number; speed: number; reveal: number}

/**
 * A small swimmer wanders across the card on a smooth figure-eight. It no longer runs a stadium loop around the card's
 * edges (which forced tight U-turns inside a ~17px radius and made the body bend double): the path is wide, turns are
 * made at roughly half a body length of radius, and the swimmer slows into each turn and speeds up out of it, like a
 * fish at a tank wall. Heading and bend come from the path's own derivative, so the head always follows the travel.
 */
export function homeCardPose(kind: VisitorKind, time: number, width: number, height: number, patrolTime = time): VisitorPose {
  const length=Math.max(1,Math.min(kind==='whale'?90:80,width*.23,height*.46));
  const clock=swimClock(time,kind.length*.71),whale=whaleMotion(time);
  const stroke=kind==='turtle'?5.4:kind==='jelly'?4.6:kind==='manta'?3.6:2.7;
  const ax=Math.max(8,width/2-length*.7-3),ay=Math.max(4,Math.min(height/2-length*.6-3,ax*.5)),cx=width/2,cy=height/2;
  // body lengths per second along the path; fish dart, turtles and jellyfish drift
  const target=length*(kind==='goldfish'?.29:kind==='manta'?.26:kind==='whale'?.2:kind==='turtle'?.16:.12);
  const omega=target/(ax*.8),theta0=Math.PI-Math.asin(clamp((width*.78-cx)/ax,-1,1));
  const at=(t:number)=>{const u=swimClock(t,kind.length*.71).time,th=theta0+omega*u,wob=.5*Math.sin(.05*u);
    return {x:cx+ax*Math.sin(th),y:cy+ay*Math.sin(2*th+wob)};};
  const e=.02,a0=at(patrolTime-e),a1=at(patrolTime),a2=at(patrolTime+e);
  const vx=(a2.x-a0.x)/(2*e),vy=(a2.y-a0.y)/(2*e),sp=Math.hypot(vx,vy)||1e-6;
  const h0=Math.atan2(a1.y-a0.y,a1.x-a0.x),h2=Math.atan2(a2.y-a1.y,a2.x-a1.x);
  const dh=Math.atan2(Math.sin(h2-h0),Math.cos(h2-h0))/e,heading=Math.atan2(vy,vx);
  // signed bend of the body: path curvature (rad per body length), eased so it never kinks
  const bend=1.2*Math.tanh(dh/sp*length/1.2);
  return {x:a1.x,y:a1.y,length,heading,turn:bend,speed:sp*clock.rate,
    phase:kind==='whale'?whale.phase:clock.time*TAU/stroke,time,effort:kind==='whale'?whale.effort:.65+.12*Math.sin(clock.time*.17)+.12*Math.min(1,Math.abs(bend)),reveal:1};
}

/** Hover, keyboard focus, exit and visibility all advance the same swimmer. */
export function startHomeCardVisitor(canvas: HTMLCanvasElement, kind: VisitorKind) {
  const ctx = canvas.getContext('2d'), host = canvas.closest<HTMLElement>('.mobile-home-card');
  const animal = canvas.closest<HTMLElement>('.home-card-animal');
  if (!ctx || !host || !animal) return null;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
  delete canvas.dataset.visitorTime; animal.dataset.visitorState = 'idle';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)'),phone=matchMedia('(max-width:720px)');
  let paint: ReturnType<typeof createSeaCardPainter> | null = null;
  let raf = 0, last = 0, time = Array.from(host.textContent ?? kind).reduce((v,c)=>v+c.charCodeAt(0),0)%31, alpha = 0, hover = false, focus = false, visible = true, disposed = false;
  let width = 0, height = 0, patrolTime = 0;
  const selected = () => hover || focus;
  function resize() {
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (alpha > 0 && !phone.matches) draw();
    schedule();
  }
  function draw(opacity=alpha) {
    if (!ctx || !width || !height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, width, height);
    const p = homeCardPose(kind, time, width, height, patrolTime);
    // Keep the pose when selection changes; only the light fades.
    ctx.globalAlpha = opacity;
    if (opacity > 0) {
      paint ??= kind === 'goldfish' ? createNightCardPainter() : createSeaCardPainter(kind);
      paint(ctx, width, height, p);
    }
    ctx.globalAlpha = 1;
    animal!.dataset.visitorState = selected() ? 'active' : alpha > 0 ? 'leaving' : 'idle';
    canvas.dataset.visitorTime = time.toFixed(3);
  }
  function tick(now: number) {
    raf = 0;
    if (disposed || document.hidden || !visible || !width || !height || phone.matches) { last = 0; return; }
    const dt = last ? frameStep((now - last) / 1000) : 1 / 60; last = now;
    if (reduced.matches) alpha = selected() ? 1 : 0;
    else {
      time += dt; patrolTime += dt;
      const target = selected() ? 1 : 0;
      alpha = clamp(alpha + (target - alpha) * (1 - Math.exp(-dt / (target ? .24 : .2))), 0, 1);
      if (Math.abs(alpha - target) < .005) alpha = target;
    }
    draw();
    if (!reduced.matches && (selected() || alpha > 0)) raf = requestAnimationFrame(tick);
    else last = 0;
  }
  function schedule() {
    if (disposed || document.hidden || !visible || !width || !height || raf) return;
    if(phone.matches){draw(0);return;}
    if (selected() && alpha === 0) patrolTime = 0;
    if (selected() || alpha > 0) raf = requestAnimationFrame(tick);
  }
  const enter = (e: PointerEvent) => { if (e.pointerType === 'touch' || !fine.matches) return; hover = true; schedule(); };
  const leave = () => { hover = false; schedule(); };
  const focusIn = () => { const next = host.matches(':focus-visible'); focus = next; schedule(); };
  const focusOut = () => { focus = false; schedule(); };
  const visibility = () => { cancelAnimationFrame(raf); raf = 0; last = 0; if(!phone.matches&&alpha===0){ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);animal.dataset.visitorState='idle';} schedule(); };
  host.addEventListener('pointerenter', enter); host.addEventListener('pointerleave', leave);
  host.addEventListener('focusin', focusIn); host.addEventListener('focusout', focusOut);
  const pointerMode = () => { if (!fine.matches) hover = false; schedule(); };
  document.addEventListener('visibilitychange', visibility); reduced.addEventListener('change', visibility); fine.addEventListener('change', pointerMode);phone.addEventListener('change',visibility);
  const observer = new ResizeObserver(resize); observer.observe(canvas); resize();
  const intersection = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([e]) => {
    visible = e.isIntersecting; visibility();
  }); intersection?.observe(host);
  // Mounting or changing theme under a stationary pointer must not require another pointerenter.
  hover = fine.matches && host.matches(':hover'); focus = host.matches(':focus-visible'); schedule();
  return {destroy() {
    disposed = true; cancelAnimationFrame(raf); observer.disconnect(); intersection?.disconnect();
    host.removeEventListener('pointerenter', enter); host.removeEventListener('pointerleave', leave);
    host.removeEventListener('focusin', focusIn); host.removeEventListener('focusout', focusOut);
    document.removeEventListener('visibilitychange', visibility); reduced.removeEventListener('change', visibility); fine.removeEventListener('change', pointerMode);phone.removeEventListener('change',visibility);
    delete animal.dataset.visitorState;
  }};
}
