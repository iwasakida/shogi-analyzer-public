"use client";
import {useEffect,useRef} from 'react';
import {startHomeWhale} from '../lib/home-whale';
export function WhaleScene({card=false}:{card?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{if(!canvas.current)return;const player=startHomeWhale(canvas.current,card);return()=>player?.destroy();},[card]);
  return <canvas ref={canvas} className={card?'home-card-points':'home-ocean-canvas'} aria-hidden="true"/>;
}
