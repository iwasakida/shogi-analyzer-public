"use client";
import {useEffect, useRef} from 'react';
import {startHomeCardVisitor, type VisitorKind} from '../src/homeCardVisitor';

export function HomeCardVisitor({kind}: {kind: VisitorKind}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const player = startHomeCardVisitor(canvas.current, kind);
    return () => player?.destroy();
  }, [kind]);
  return <span className="home-card-animal home-card-visitor" data-animal={`${kind}-ascii`} aria-hidden="true"><canvas ref={canvas}/></span>;
}
