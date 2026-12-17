import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {EvaluationGraph} from "../components/EvaluationGraph";
import {recordMatchEvaluation,restoreMatchEvaluations,matchGraphPoints} from "../lib/pc-match-evaluation";

test("samples retain the deepest score, keep sente signs, and reject invalid values",()=>{
 const first=recordMatchEvaluation([],0,"start b - 1",{type:"cp",value:250},12);
 assert.equal(recordMatchEvaluation(first,0,"start b - 1",{type:"cp",value:10},8),first);
 assert.equal(recordMatchEvaluation(first,0,"start b - 1",{type:"cp",value:NaN},20),first);
 const second=recordMatchEvaluation(first,1,"next w - 2",{type:"cp",value:-150},14);
 assert.deepEqual(second.map(point=>point.score.value),[250,-150]);
 assert.deepEqual(matchGraphPoints(second,[{label:"▲７六歩"}]).map(point=>[point.ply,point.score,point.label]),[[0,250,"開始局面"],[1,-150,"▲７六歩"]]);
});
test("restore drops scores for another branch without discarding valid points",()=>{
 const points=[...recordMatchEvaluation([],0,"root",{type:"cp",value:100},8),...recordMatchEvaluation([],1,"other",{type:"cp",value:900},10),{ply:2,sfen:"end",score:{type:"bad",value:100},depth:10}];
 assert.deepEqual(restoreMatchEvaluations(points,["root","actual","end"]).map(point=>point.ply),[0]);
 assert.deepEqual(restoreMatchEvaluations(undefined,["root"]),[]);
});
test("mate scores select the correct edge, and missing positions are not joined",()=>{
 const points=matchGraphPoints([recordMatchEvaluation([],0,"root b - 1",{type:"mate",value:0},1)[0],recordMatchEvaluation([],2,"end w - 3",{type:"mate",value:3},12)[0]],[]);
 assert.equal(points[0].score,-1);assert.equal(points[0].evaluation,"詰み");
 const html=renderToStaticMarkup(<EvaluationGraph points={points} totalPly={2} activePly={2} onSelect={()=>{}}/>);
 assert.equal((html.match(/class="graph-line"/g)||[]).length,2);
 assert(html.includes("後手玉に詰み"));assert(html.includes("先手玉に詰み"));assert(html.includes('data-ply="2"'));
});
