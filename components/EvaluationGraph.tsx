"use client";
import React from "react";

export type GraphPoint = { ply:number; score:number; evaluation:string; mate:boolean; label:string; sfen:string };

export function EvaluationGraph({ points, totalPly, activePly, onSelect, compact=false }: { compact?:boolean; points: GraphPoint[]; totalPly: number; activePly: number; onSelect: (point: GraphPoint) => void }) {
  if (!points.length) return <div className="graph-empty">棋譜解析を開始すると評価値グラフを表示します</div>;
  const width = compact?400:640, height = 240, padX = 38, padY = 26;
  const maxNormal = Math.max(0, ...points.filter((point) => !point.mate).map((point) => Math.abs(point.score)));
  const range = Math.min(3000, Math.max(500, Math.ceil(maxNormal / 500) * 500));
  const maxPly = Math.max(1, totalPly);
  const x = (ply: number) => padX + ply * (width - padX * 2) / maxPly;
  const yScore = (score:number) => padY + (range - Math.max(-range, Math.min(range, score))) * (height - padY * 2) / (range * 2);
  const y = (point: GraphPoint) => point.mate ? point.score >= 0 ? padY : height - padY : yScore(point.score);
  const segments = points.reduce<GraphPoint[][]>((all, point) => {
    const last = all.at(-1);
    if (!last || last.at(-1)!.ply + 1 !== point.ply) all.push([point]);
    else last.push(point);
    return all;
  }, []);
  const gridValues = Array.from({ length: range / 500 * 2 + 1 }, (_, index) => -range + index * 500).filter(Boolean);
  const xTicks = Array.from({ length: Math.floor(maxPly / 10) + 1 }, (_, index) => index * 10);
  const activePoint = points.find((point) => point.ply === activePly);
  return (
    <div className="graph-scroll">
      <svg className="eval-graph" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="棋譜の評価値推移" data-range={range}>
        <rect className="graph-black-side" x={padX} y={padY} width={width-padX*2} height={(height-padY*2)/2} />
        <rect className="graph-white-side" x={padX} y={height/2} width={width-padX*2} height={(height-padY*2)/2} />
        {gridValues.map((value)=><line key={value} className="graph-grid" x1={padX} y1={yScore(value)} x2={width-padX} y2={yScore(value)} />)}
        <line className="graph-zero" x1={padX} y1={height / 2} x2={width - padX} y2={height / 2} />
        <text x="2" y={padY + 4}>+{range}</text><text x="9" y={height / 2 + 4}>0</text><text x="2" y={height - padY + 4}>-{range}</text>
        {xTicks.map((tick)=><text key={tick} className={`graph-x-label ${tick%20?"mobile-hidden":""}`} x={x(tick)} y={height-5} textAnchor={tick===0?"start":"middle"}>{tick}手</text>)}
        {points.some((point)=>point.mate&&point.score>=0)&&<text className="graph-mate-label" x={width-padX} y={padY-7} textAnchor="end">後手玉に詰み</text>}
        {points.some((point)=>point.mate&&point.score<0)&&<text className="graph-mate-label" x={width-padX} y={height-padY+13} textAnchor="end">先手玉に詰み</text>}
        {activePoint&&<line className="graph-selection" x1={x(activePoint.ply)} y1={padY} x2={x(activePoint.ply)} y2={height-padY} />}
        {segments.map((segment) => {
          const line = segment.map((point) => `${x(point.ply)},${y(point)}`).join(" ");
          return <g key={segment[0].ply}><polyline className="graph-line" points={line} /><polyline className="graph-hit" points={line} onClick={(event)=>{const matrix=event.currentTarget.getScreenCTM();if(!matrix)return;const cursor=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse()).x;onSelect(segment.reduce((nearest,point)=>Math.abs(x(point.ply)-cursor)<Math.abs(x(nearest.ply)-cursor)?point:nearest));}} /></g>;
        })}
        {points.map((point) => <circle key={point.ply} data-ply={point.ply} className={`graph-point ${point.mate ? "mate" : ""} ${activePly === point.ply ? "active" : ""}`} cx={x(point.ply)} cy={y(point)} r={activePly === point.ply ? 8 : point.mate ? 6 : 5} onClick={() => onSelect(point)} role="button" tabIndex={0} aria-label={`${point.ply}手目 ${point.label} 評価値${point.evaluation}`} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onSelect(point); }}><title>{`${point.ply}手目 ${point.label}: ${point.evaluation}`}</title></circle>)}
      </svg>
    </div>
  );
}
