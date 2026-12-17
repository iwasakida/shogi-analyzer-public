"use client";
import {useEffect,useRef} from 'react';
import {startGoldfishNight} from '../src/goldfishNight';
import {startHomeCardVisitor} from '../src/homeCardVisitor';
/** The goldfish drawn as text (the ASCII sharks' style), on the home screen or inside a hovered card. */
export function GoldfishText({card=false}:{card?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{if(!canvas.current)return;const player=card?startHomeCardVisitor(canvas.current,'goldfish'):startGoldfishNight(canvas.current);return()=>player?.destroy();},[card]);
  return <canvas ref={canvas} className={card?'home-card-points':'home-ocean-canvas fish-text-canvas'} aria-hidden="true"/>;
}
