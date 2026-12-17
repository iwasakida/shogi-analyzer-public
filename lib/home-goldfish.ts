import {goldfishScale} from './goldfish-points.mjs';
import {createGoldfishSurfacePainter,goldfishSurfaceEnvelope,GOLDFISH_LOOP_SECONDS} from './goldfish-scene.mjs';
import {World,SHARK_NODES,type SharkSpec} from './vendor/ascii-sharks/world';

/** Gold ASCII membranes, continuous routes and lifecycle-safe rendering. */
export function startHomeGoldfish(canvas:HTMLCanvasElement,card=false){
  const ctx=canvas.getContext('2d');if(!ctx)return null;
  const scene=createGoldfishSurfacePainter(),models=scene.models,motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const host=card?canvas.closest('.mobile-home-card'):null;
  const route=card?canvas.closest<HTMLElement>('.home-card-animal-route'):null,previousRotation=route?.style.offsetRotate;
  if(route)route.style.offsetRotate='0deg';
  let previousCardCenter:{x:number;y:number}|null=null;
  const specs:SharkSpec[]=[{kind:'goldfish',size:1},{kind:'goldfish',size:1}];
  const world=card?null:new World(specs,0);
  let disposed=false,visible=true,hovered=false,focused=false,raf=0,last=0,time=0,width=0,height=0,dpr=1,lastFrame=-1,acc=0,simulationTime=0;
  const renderedFish:{length:number;phase:number;heading:number;poseHeading:number;turn:number;nodes:Float32Array}[]=[];
  let previousFish:{x:number;y:number;heading:number;phase:number;turn:number}[]=[];
  const poseHeadings:number[]=[];
  let previousPaintTime=0;
  const mini={id:2,nodes:new Float32Array(SHARK_NODES*2),length:0,phase:0,heading:Math.PI,turn:0};
  const active=()=>!card||hovered||focused;
  function draw(){
    if(!width||!height)return;
    const animation=route?.getAnimations?.().find(a=>(a as CSSAnimation).animationName==='home-animal-patrol');
    const clock=animation?.currentTime,paintTime=typeof clock==='number'?clock/1000:time;
    const paintDelta=Math.min(.1,Math.max(0,paintTime-previousPaintTime));previousPaintTime=paintTime;
    const frame=paintTime*60;if(frame===lastFrame)return;
    ctx!.setTransform(dpr,0,0,dpr,0,0);ctx!.clearRect(0,0,width,height);
    if(card){
      mini.phase=paintTime*Math.PI*4/GOLDFISH_LOOP_SECONDS;
      const rect=route?.getBoundingClientRect();
      if(rect){
        const center={x:rect.x+rect.width/2,y:rect.y+rect.height/2};
        if(previousCardCenter){const dx=center.x-previousCardCenter.x,dy=center.y-previousCardCenter.y;
          if(Math.hypot(dx,dy)>.02){const target=Math.atan2(dy,dx),delta=Math.atan2(Math.sin(target-mini.heading),Math.cos(target-mini.heading));mini.turn+=(1-Math.exp(-paintDelta*8))*(Math.max(-.28,Math.min(.28,delta*3))-mini.turn);mini.heading+=Math.max(-1.7*paintDelta,Math.min(1.7*paintDelta,delta));}}
        previousCardCenter=center;
      }
      mini.nodes[0]=width/2+Math.cos(mini.heading)*mini.length*.34;mini.nodes[1]=height/2+Math.sin(mini.heading)*mini.length*.34;
      scene.paint(ctx!,width,height,[mini]);
    }
    else{
      ctx!.fillStyle="#050607";ctx!.fillRect(0,0,width,height);
      const blend=acc*60;
      const swimmers=world!.sharks.map((fish,i)=>{
        const previous=previousFish[i];if(!previous)return fish;
        const nodes=fish.nodes.slice();nodes[0]=previous.x+(fish.nodes[0]-previous.x)*blend;nodes[1]=previous.y+(fish.nodes[1]-previous.y)*blend;
        const rendered={...fish,nodes,heading:previous.heading+(fish.heading-previous.heading)*blend,poseHeading:poseHeadings[i]??fish.heading,phase:previous.phase+(fish.phase-previous.phase)*blend,turn:previous.turn+(fish.turn-previous.turn)*blend};
        if(!renderedFish[i])renderedFish[i]=rendered;else Object.assign(renderedFish[i],rendered);return renderedFish[i];
      });
      scene.paint(ctx!,width,height,swimmers);
    }
    lastFrame=frame;canvas.dataset.goldfishFrame=String(frame);canvas.dataset.goldfishTime=paintTime.toFixed(3);
    if(world)canvas.dataset.goldfishPositions=world.sharks.map(f=>`${f.nodes[0].toFixed(1)},${f.nodes[1].toFixed(1)}`).join(';');
  }
  function tick(stamp:number){
    raf=0;if(disposed)return;
    const dt=last?Math.min(.1,(stamp-last)/1000):0;last=stamp;time+=dt;
    if(world){acc+=dt;while(acc>=1/60){previousFish=world.sharks.map(fish=>({x:fish.nodes[0],y:fish.nodes[1],heading:fish.heading,phase:fish.phase,turn:fish.turn}));world.step(1/60);simulationTime+=1/60;world.sharks.forEach((fish,i)=>{const dx=fish.nodes[0]-previousFish[i].x,dy=fish.nodes[1]-previousFish[i].y,target=Math.hypot(dx,dy)>.001?Math.atan2(dy,dx):fish.heading;const previous=poseHeadings[i]??target;poseHeadings[i]=previous+(1-Math.exp(-1/15))*Math.atan2(Math.sin(target-previous),Math.cos(target-previous));});acc-=1/60;}}
    draw();raf=requestAnimationFrame(tick);
  }
  function schedule(){
    cancelAnimationFrame(raf);raf=0;last=0;
    if(disposed||!width||!height||!visible||document.hidden||!active())return;
    if(motion.matches){lastFrame=-1;draw();}else raf=requestAnimationFrame(tick);
  }
  function resize(){
    const nextWidth=canvas.clientWidth,nextHeight=canvas.clientHeight,nextDpr=Math.min(window.devicePixelRatio||1,2);
    if(nextWidth===width&&nextHeight===height&&nextDpr===dpr&&lastFrame>=0)return;
    width=nextWidth;height=nextHeight;dpr=nextDpr;
    canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);lastFrame=-1;
    if(width&&height){
      if(world){
        const base=Math.max(170,Math.min(430,Math.min(width,height)*.44)),scale=goldfishScale(width,height);
        models.forEach((model,i)=>{specs[i].size=model.length*scale/base;});
        world.resize(width,height,8,8);
        for(const fish of world.sharks){
          const envelope=goldfishSurfaceEnvelope(SHARK_NODES,fish.id===1?'lower':'upper');
          fish.heading=fish.id===1?-.254:2.738;fish.turn=0;
          const x=width*(fish.id===1?.52:.5),y=height*(fish.id===1?.26:.77);
          for(let k=0;k<SHARK_NODES;k++){fish.nodes[k*2]=x-Math.cos(fish.heading)*fish.length*k/(SHARK_NODES-1);fish.nodes[k*2+1]=y-Math.sin(fish.heading)*fish.length*k/(SHARK_NODES-1);}
          for(let k=0;k<SHARK_NODES;k++)fish.radii[k]=envelope[k]*fish.length+6;
        }
        previousFish=[];poseHeadings.length=0;world.step(0);for(const fish of world.sharks)fish.phase=simulationTime*Math.PI*4/GOLDFISH_LOOP_SECONDS+(fish.id-1)*.9;acc=0;
      }else{
        mini.length=Math.min(width,height)/1.18*.92;
        const x=width*.12,y=height*.47;
        for(let k=0;k<SHARK_NODES;k++){mini.nodes[k*2]=x+k/(SHARK_NODES-1)*mini.length;mini.nodes[k*2+1]=y;}
      }
    }
    if(active())draw();schedule();
  }
  function enter(){hovered=true;schedule();}
  function leave(){hovered=false;schedule();}
  function focus(){focused=true;schedule();}
  function blur(){focused=false;schedule();}
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  const intersection=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;schedule();});intersection.observe(canvas);
  motion.addEventListener('change',schedule);document.addEventListener('visibilitychange',schedule);
  host?.addEventListener('pointerenter',enter);host?.addEventListener('pointerleave',leave);host?.addEventListener('focusin',focus);host?.addEventListener('focusout',blur);
  canvas.dataset.goldfishRenderer='ascii-goldfish-v16';canvas.dataset.goldfishState='ready';resize();
  return {destroy(){disposed=true;if(route)route.style.offsetRotate=previousRotation??'';cancelAnimationFrame(raf);observer.disconnect();intersection.disconnect();motion.removeEventListener('change',schedule);document.removeEventListener('visibilitychange',schedule);host?.removeEventListener('pointerenter',enter);host?.removeEventListener('pointerleave',leave);host?.removeEventListener('focusin',focus);host?.removeEventListener('focusout',blur);}};
}
