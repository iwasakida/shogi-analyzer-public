"use client";
import {startHomeCardVisitor} from '../src/homeCardVisitor';
import {useEffect,useRef} from 'react';
import {startSeaAscii,type SeaScene} from '../src/seaAscii';
/** 「夜の海とクジラ」「夜の池と亀」「夜の浅瀬とマンタ」: the animals drawn as text on the home screen, or swimming into a hovered card. */
export function SeaText({scene,card=false}:{scene:SeaScene;card?:boolean}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{if(!canvas.current)return;const player=card?startHomeCardVisitor(canvas.current,scene):startSeaAscii(canvas.current,scene);return()=>player?.destroy();},[scene,card]);
  return <canvas ref={canvas} className={card?'home-card-points':'home-ocean-canvas fish-text-canvas'} aria-hidden="true"/>;
}
