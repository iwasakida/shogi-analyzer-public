// @ts-expect-error Existing ESM helper is shared with browser and node tests.
import { formatEngineScore } from "./score-display.mjs";
import type { GraphPoint } from "../components/EvaluationGraph";
export type MatchEvaluation = {ply:number;sfen:string;score:{type:"cp"|"mate";value:number};depth:number};
export function recordMatchEvaluation(points:MatchEvaluation[],ply:number,sfen:string,score:unknown,depth:unknown):MatchEvaluation[] {
  const value=score as MatchEvaluation["score"]|undefined;
  if(!value||!["cp","mate"].includes(value.type)||!Number.isFinite(value.value)||!Number.isInteger(ply)||ply<0||ply>1000)return points;
  const level=typeof depth==="number"&&Number.isFinite(depth)&&depth>=0?depth:0;
  const previous=points.find(point=>point.ply===ply);
  if(previous?.sfen===sfen&&previous.depth>level)return points;
  const point={ply,sfen,score:{type:value.type,value:value.value},depth:level};
  return [...points.filter(item=>item.ply!==ply),point].sort((a,b)=>a.ply-b.ply);
}
export function restoreMatchEvaluations(value:unknown,sfens:string[]):MatchEvaluation[] {
  if(!Array.isArray(value))return [];
  return value.slice(0,1001).reduce<MatchEvaluation[]>((points,item)=>{
    if(!item||typeof item!=="object"||sfens[item.ply]!==item.sfen)return points;
    return recordMatchEvaluation(points,item.ply,item.sfen,item.score,item.depth);
  },[]);
}
export function matchGraphPoints(points:MatchEvaluation[],moves:{label:string}[]):GraphPoint[] {
  return points.map(point=>{
    const mate=point.score.type==="mate"||Math.abs(point.score.value)>=30000;
    const score=point.score.type==="mate"&&point.score.value===0?(point.sfen.split(" ")[1]==="b"?-1:1):point.score.value;
    return {ply:point.ply,sfen:point.sfen,score,mate,evaluation:point.score.type==="mate"&&point.score.value===0?"詰み":formatEngineScore(point.score),label:point.ply===0?"開始局面":moves[point.ply-1]?.label||`${point.ply}手目`};
  });
}
