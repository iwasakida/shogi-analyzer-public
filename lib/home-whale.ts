import {createWhalePainter} from './whale-scene.mjs';
import {whaleMotion} from './whale-motion.mjs';

export function whaleCardEntry(travel:number,duration:number,distance:number,side:number){
  const t=Math.max(0,Math.min(1,travel/duration));
  const offset=side*distance*(1-t*t*(3-2*t));
  const u=Math.max(0,Math.min(1,(t-.75)*4));
  const patrol=duration*.25*(u*u*u-.5*u*u*u*u)+Math.max(0,travel-duration);
  return {offset,patrol};
}

export function startHomeWhale(canvas:HTMLCanvasElement,card=false){
  const ctx=canvas.getContext('2d');if(!ctx)return null;
  const paint=createWhalePainter(),motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const host=card?canvas.closest('.mobile-home-card'):null;
  const route=card?canvas.closest<HTMLElement>('.home-card-animal-route'):null;
  let disposed=false,visible=true,hovered=false,focused=false,raf=0,last=0,drawn=0,time=card?0:6,width=0,height=0,dpr=1;
  let heading=0,headingReady=false,previousPosition:{x:number;y:number;time:number}|null=null;
  let entryStart:number|null=null,entrySide=1,entryDuration=7,entryDistance=96,phaseOffset=0;
  const active=()=>!card||hovered||focused;
  function draw(){
    if(!width||!height)return;
    ctx!.setTransform(dpr,0,0,dpr,0,0);
    const animation=route?.getAnimations?.().find(a=>(a as CSSAnimation).animationName==='home-animal-patrol');
    const clock=animation?.currentTime,visibleTime=motion.matches?(card?0:6):typeof clock==='number'?clock/1000:time;
    const swimTime=visibleTime+(card&&!motion.matches?phaseOffset:0);
    const duration=animation?.effect?.getTiming().duration;
    if(route&&typeof duration==='number'&&duration>0&&!motion.matches){
      const travel=whaleMotion(swimTime).travel-whaleMotion(phaseOffset).travel;
      if(entryStart===null)entryStart=travel;
      const entry=whaleCardEntry(travel-entryStart,entryDuration,entryDistance,entrySide);
      const progress=((entry.patrol/(duration/1000)+(entrySide<0?.5:0))%1+1)%1*100;
      const a=route.getBoundingClientRect(),b=route.parentElement?.getBoundingClientRect();
      const current={x:a.left-(b?.left||0),y:a.top-(b?.top||0),time:visibleTime};
      if(previousPosition){
        const dx=current.x-previousPosition.x,dy=current.y-previousPosition.y,dt=visibleTime-previousPosition.time;
        if(Math.hypot(dx,dy)>.001&&dt>0&&dt<.25){
          const target=Math.atan2(dy,dx)-Math.PI,difference=Math.atan2(Math.sin(target-heading),Math.cos(target-heading));
          heading=headingReady?heading+difference*(1-Math.exp(-dt/.12)):target;headingReady=true;
        }
      }
      previousPosition=current;
      route.style.setProperty('offset-distance',`${progress}%`,'important');
      route.style.setProperty('translate',`${entry.offset}px 0`);
    }else {route?.style.removeProperty('offset-distance');route?.style.removeProperty('translate');previousPosition=null;}
    const result=paint(ctx!,width,height,swimTime,{card,heading});
    canvas.dataset.whaleTime=visibleTime.toFixed(3);
    canvas.dataset.whaleRoll=result.roll.toFixed(3);
    if(card)canvas.dataset.whaleHeading=heading.toFixed(4);
  }
  function tick(stamp:number){
    raf=0;if(disposed)return;
    if(last)time+=Math.min(.25,(stamp-last)/1000);last=stamp;
    const interval=1000/60;
    if(!drawn||stamp-drawn>=interval-.25){draw();drawn=drawn?drawn+Math.floor((stamp-drawn+.25)/interval)*interval:stamp;}
    raf=requestAnimationFrame(tick);
  }
  function schedule(){
    cancelAnimationFrame(raf);raf=0;last=0;drawn=0;previousPosition=null;headingReady=false;
    if(disposed||!visible||document.hidden||!active()||!width||!height)return;
    if(motion.matches)draw();else raf=requestAnimationFrame(tick);
  }
  function resize(){
    // CSS motion paths rotate the card's canvas; layout dimensions stay unchanged.
    width=canvas.clientWidth;height=canvas.clientHeight;dpr=Math.min(window.devicePixelRatio||1,2);
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
    if(active())draw();schedule();
  }
  function beginEntry(){
    entryStart=null;
    entrySide=Math.random()<.5?1:-1;
    entryDuration=10+Math.random()*2;
    phaseOffset=Math.random()*6.4;
    entryDistance=Math.max(0,(route?.parentElement?.clientWidth||200)*.5+width*.5-8);
    heading=entrySide>0?0:Math.PI;
    const animation=route?.getAnimations?.().find(a=>(a as CSSAnimation).animationName==='home-animal-patrol');
    if(animation)animation.currentTime=0;
    if(!motion.matches){route?.style.setProperty('offset-distance',entrySide>0?'0%':'50%','important');route?.style.setProperty('translate',`${entrySide*entryDistance}px 0`);}
  }
  function enter(){if(!active())beginEntry();hovered=true;schedule();}
  function leave(){hovered=false;schedule();}
  function focus(){if(!active())beginEntry();focused=true;schedule();}
  function blur(){focused=false;schedule();}
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;schedule();});intersection.observe(canvas);
  motion.addEventListener('change',schedule);document.addEventListener('visibilitychange',schedule);
  host?.addEventListener('pointerenter',enter);host?.addEventListener('pointerleave',leave);
  host?.addEventListener('focusin',focus);host?.addEventListener('focusout',blur);
  resize();
  return {destroy(){disposed=true;cancelAnimationFrame(raf);route?.style.removeProperty('offset-distance');route?.style.removeProperty('translate');observer.disconnect();intersection.disconnect();motion.removeEventListener('change',schedule);document.removeEventListener('visibilitychange',schedule);host?.removeEventListener('pointerenter',enter);host?.removeEventListener('pointerleave',leave);host?.removeEventListener('focusin',focus);host?.removeEventListener('focusout',blur);}};
}
