"use client";
import {useEffect,useRef} from 'react';
import {GoldfishPoints} from './GoldfishPoints';
import {GoldfishText} from './GoldfishText';
import {WhaleScene} from './WhaleScene';
import {SeaText} from './SeaText';
import {startHomeOcean} from '../lib/home-ocean';
export function HomeOcean({variant="ocean"}:{variant?:"ocean"|"whales"|"pond"|"shallows"|"jellyfish"|"goldfish"|"goldfish-ascii"|"whale-ascii"|"turtle-ascii"|"manta-ascii"|"jellyfish-ascii"}) {
  const canvas=useRef<HTMLCanvasElement>(null),engine=useRef<ReturnType<typeof startHomeOcean>>(null);
  useEffect(()=>{if(canvas.current&&variant!=="goldfish"&&variant!=="goldfish-ascii"&&variant!=="whale-ascii"&&variant!=="turtle-ascii"&&variant!=="manta-ascii"&&variant!=="jellyfish-ascii"&&variant!=="whales")engine.current=startHomeOcean(canvas.current,variant);return()=>{engine.current?.destroy();engine.current=null;};},[variant]);
  if(variant.endsWith('-ascii')) {
    const art=variant==='goldfish-ascii'?<GoldfishText/>:<SeaText scene={variant==='whale-ascii'?'whale':variant==='turtle-ascii'?'turtle':variant==='manta-ascii'?'manta':'jelly'}/>;
    return art;
  }
  if(variant==="goldfish")return <GoldfishPoints/>;
  if(variant==="whales")return <WhaleScene/>;
  return <canvas ref={canvas} className="home-ocean-canvas" aria-hidden="true"/>;
}
