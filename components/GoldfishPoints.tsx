"use client";
import {useEffect,useRef} from 'react';
import {startFishCard,startFishFrameScene} from '../src/fishFrameScene';
export function GoldfishPoints({card=false}:{card?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{if(!canvas.current)return;const player=card?startFishCard(canvas.current):startFishFrameScene(canvas.current);return()=>player?.destroy();},[card]);
  return <canvas ref={canvas} className={card?'home-card-points':'home-ocean-canvas fish-led-canvas'} aria-hidden="true"/>;
}
