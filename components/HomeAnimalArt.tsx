import React, {useCallback,useEffect,useRef,useState} from 'react';
import {homeArtLayout,HOME_PIECE_SIZE,resolveHomeAnimalId,type HomeArtwork} from '../lib/home-art-layout';
import {HOME_ANIMAL_BY_ID,HOME_ANIMAL_CYCLE_MS,HOME_ANIMAL_STYLES} from './home-animals-data';

const LONG_ANTICIPATION_IDS = new Set(['cat','owl','chameleon']);

export function HomeAnimalArt({artwork}:{artwork:HomeArtwork}) {
  const artRef=useRef<SVGSVGElement>(null);
  const [animating,setAnimating]=useState(false);
  const animatingRef=useRef(false);
  const hoveredRef=useRef(false);
  const startRef=useRef(0);
  const stopTimerRef=useRef(0);

  const scheduleCycleEnd=useCallback(()=>{
    window.clearTimeout(stopTimerRef.current);
    const now=performance.now();
    const elapsed=(now-startRef.current)%HOME_ANIMAL_CYCLE_MS;
    const remain=HOME_ANIMAL_CYCLE_MS-elapsed;
    stopTimerRef.current=window.setTimeout(()=>{
      if(hoveredRef.current){
        scheduleCycleEnd();
      }else{
        animatingRef.current=false;
        setAnimating(false);
      }
    },Math.max(40,remain));
  },[]);

  const startMotion=useCallback(()=>{
    if(typeof window==='undefined')return;
    if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
    if(!animatingRef.current){
      startRef.current=performance.now();
      animatingRef.current=true;
      setAnimating(true);
    }
    scheduleCycleEnd();
  },[scheduleCycleEnd]);

  useEffect(()=>()=>{window.clearTimeout(stopTimerRef.current);},[]);

  useEffect(()=>{
    const art=artRef.current;
    if(!art)return;
    const accountBar=document.querySelector('.account-bar');
    const viewport=window.visualViewport;
    let frame=0;
    const update=()=>{
      frame=0;
      const top=Math.max(viewport?.offsetTop ?? 0,accountBar?.getBoundingClientRect().bottom ?? 0);
      art.toggleAttribute('data-near-header',art.getBoundingClientRect().top<top+12);
    };
    const scheduleUpdate=()=>{
      if(!frame)frame=window.requestAnimationFrame(update);
    };
    const observer=new ResizeObserver(scheduleUpdate);
    observer.observe(art);
    if(accountBar)observer.observe(accountBar);
    window.addEventListener('scroll',scheduleUpdate,{passive:true});
    window.addEventListener('resize',scheduleUpdate);
    viewport?.addEventListener('scroll',scheduleUpdate);
    viewport?.addEventListener('resize',scheduleUpdate);
    update();
    return ()=>{
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll',scheduleUpdate);
      window.removeEventListener('resize',scheduleUpdate);
      viewport?.removeEventListener('scroll',scheduleUpdate);
      viewport?.removeEventListener('resize',scheduleUpdate);
    };
  },[]);

  const {x,y,width,height,anchorX,anchorY,pieceX,pieceY}=homeArtLayout(artwork);
  const glyphs=Array.from(artwork.piece);
  const animalId=resolveHomeAnimalId(artwork);
  const spec=HOME_ANIMAL_BY_ID[animalId];
  const frames=artwork.frames&&artwork.frames.length===3
    ? artwork.frames
    : spec
      ? [`/home-art/animated-v6/${spec.id}-1.webp`,`/home-art/animated-v6/${spec.id}-2.webp`,`/home-art/animated-v6/${spec.id}-3.webp`]
      : [artwork.src];
  const timingClass=LONG_ANTICIPATION_IDS.has(animalId)?'ha-frames-long2':'ha-frames-std';

  return (
    <div
      className="home-animal-art"
      onPointerEnter={(event)=>{
        if(event.pointerType==='mouse'&&window.matchMedia?.('(hover: hover)').matches){
          hoveredRef.current=true;
          startMotion();
        }
      }}
      onPointerLeave={(event)=>{
        if(event.pointerType==='mouse'){
          hoveredRef.current=false;
          if(animatingRef.current)scheduleCycleEnd();
        }
      }}
      onClick={()=>{startMotion();}}
    >
      <svg
        ref={artRef}
        className="ha-scene"
        viewBox="0 0 300 230"
        width="300"
        height="230"
        role="img"
        aria-label={artwork.alt}
        data-animal-id={animalId||undefined}
        data-animating={animating?'':undefined}
        data-piece-react={spec?.pieceReaction}
      >
        <style>{HOME_ANIMAL_STYLES}</style>
        <g data-home-piece="" data-piece-width={HOME_PIECE_SIZE.width} data-piece-height={HOME_PIECE_SIZE.height} transform={`translate(${pieceX} ${pieceY})`} aria-hidden="true">
          <g transform="translate(33 74.5)">
            <g className="ha-piece-inner">
              <g transform="translate(-33 -74.5)">
                <path d="M33 1.5 55.5 14 64.5 74.5H1.5L10.5 14Z" fill="#f5e4ca" stroke="#795033" strokeWidth="3" strokeLinejoin="round"/>
                <text x="33" fill="#795033" textAnchor="middle" fontFamily="'Hiragino Mincho ProN','Yu Mincho',serif" fontWeight="600" fontSize={glyphs.length===1?40:24}>{glyphs.map((glyph,index)=><tspan key={index} x="33" y={glyphs.length===1?58:38+index*25}>{glyph}</tspan>)}</text>
              </g>
            </g>
          </g>
        </g>
        <g className={`ha-rig ha-${animalId||'custom'} ${frames.length===3?timingClass:''}`} aria-hidden="true">
          <g transform={`translate(${anchorX} ${anchorY})`}>
            <g className="ha-actor">
              <g transform={`translate(${-anchorX} ${-anchorY})`}>
                {frames.length===3 ? (
                  <>
                    <image className="ha-f1" href={frames[0]} x={x} y={y} width={width} height={height} preserveAspectRatio="xMidYMid meet"/>
                    <image className="ha-f2" href={frames[1]} x={x} y={y} width={width} height={height} preserveAspectRatio="xMidYMid meet"/>
                    <image className="ha-f3" href={frames[2]} x={x} y={y} width={width} height={height} preserveAspectRatio="xMidYMid meet"/>
                  </>
                ) : (
                  <image href={artwork.src} x={x} y={y} width={width} height={height} preserveAspectRatio="xMidYMid meet"/>
                )}
              </g>
            </g>
          </g>
        </g>
      </svg>
    </div>
  );
}
