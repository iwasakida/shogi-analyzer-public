import React from "react";
import { boardCandidateStyles, candidateArrowLayout } from "../lib/board-candidate-arrows";

export function CandidateArrows({ moves, flipped, dropOrigin, dropOrigins, focused, unranked = false }: { moves: (string | undefined)[]; flipped: boolean; dropOrigin: number[] | null; dropOrigins?: (number[] | null)[]; focused: number | null; unranked?: boolean }) {
  const arrows = candidateArrowLayout(moves, flipped, dropOrigin, dropOrigins).filter(a => focused === null || a.index === focused);
  return <svg className="best-move-arrow" viewBox="0 0 90 90" aria-label="AIの候補手の矢印" role="img">
    {arrows.map(({index, start, end, dropPiece, length}) => {
      const color = boardCandidateStyles[unranked ? 0 : index].color;
      const ux = start && length ? (end[0] - start[0]) / length : 0, uy = start && length ? (end[1] - start[1]) / length : 1;
      const x = end[0] - ux * 1.5, y = end[1] - uy * 1.5;
      const path = start ? `M ${start[0]} ${start[1]} L ${x} ${y} M ${x - ux * 2 - uy} ${y - uy * 2 + ux} L ${x} ${y} L ${x - ux * 2 + uy} ${y - uy * 2 - ux}` : undefined;
      return <g key={index} aria-label={unranked ? "ヒントの候補手" : `AIの${boardCandidateStyles[index].label}`}>
        {path ? <>
          <path d={path} fill="none" stroke="#fffdf6" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round"/>
          <path d={path} fill="none" stroke={color} strokeWidth=".85" strokeDasharray={!unranked && index ? "1.8 1" : undefined} strokeLinecap="round" strokeLinejoin="round"/>
        </> : <circle cx={end[0]} cy={end[1]} r="3.7" fill="none" stroke={color} strokeWidth=".85"/>}
        {dropPiece && (!start || unranked) && <text x={end[0]} y={end[1] + 4.5} textAnchor="middle" fill={color} stroke="#fffdf6" strokeWidth=".6" paintOrder="stroke" fontSize="2.7">{({ P:"歩", L:"香", N:"桂", S:"銀", G:"金", B:"角", R:"飛" } as Record<string,string>)[dropPiece]}打</text>}
      </g>;
    })}
    {!unranked && arrows.map((arrow) => {
      const {index, start, end, length} = arrow;
      const peers = arrows.filter(a => a.end[0] === end[0] && a.end[1] === end[1]);
      if (peers.length > 1) return null;
      const color = boardCandidateStyles[unranked ? 0 : index].color;
      const ux = start && length ? (end[0] - start[0]) / length : 0, uy = start && length ? (end[1] - start[1]) / length : 1;
      const bx = end[0] - ux * Math.min(4.5, length / 2), by = end[1] - uy * Math.min(4.5, length / 2);
      return <g key={`label-${index}`}>
        <rect x={bx - 1.7} y={by - 1.7} width="3.4" height="3.4" rx="1.7" fill={color} stroke="#fffdf6" strokeWidth=".3"/>
        <text x={bx} y={by} dy=".35em" textAnchor="middle" fill="white" fontSize="2.5" fontWeight="700">{index + 1}</text>
      </g>;
    })}

  </svg>;
}
