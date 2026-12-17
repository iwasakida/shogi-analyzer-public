import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Color,Square} from 'tsshogi';
import {findHisshiSimilar,hisshiSolution} from '../lib/hisshi-similar.mjs';
import {withRemainingDefenderHand} from '../lib/hisshi.mjs';
import {parsePosition} from '../lib/tsume-solver.mjs';
import {boardSimilarity,solutionSimilarity} from '../lib/tsume-compose-records.mjs';
const data=JSON.parse(fs.readFileSync(new URL('../data/hisshi.json',import.meta.url)));
const [original,introduction]=data.problems;
const variant={...original,id:'lance-variant',sfen:withRemainingDefenderHand('5+B1nl/7k1/6lp1/8p/9/9/9/9/9 b S 1')};

test('unrelated lance/knight replacements are rejected using the existing tsume thresholds',()=>{
 assert.equal(boardSimilarity(original.sfen,variant.sfen),0.75);
 assert.equal(solutionSimilarity(original.sfen,hisshiSolution(original.proof),variant.sfen,hisshiSolution(variant.proof)),1);
 assert.equal(findHisshiSimilar(variant,[original]),original);
 const knight={...variant,sfen:withRemainingDefenderHand('5+B1nl/7k1/6np1/8p/9/9/9/9/9 b S 1')};
 assert.equal(findHisshiSimilar(knight,[original]),original);
});
test('comparison includes the mating threat and distinguishes the checking introduction',()=>{
 assert.deepEqual(hisshiSolution(original.proof),['S*3b','3b2c+']);
 assert.deepEqual(hisshiSolution(introduction.proof),['G*2b','1b2b','S*3b','3b2c+']);
 assert.equal(findHisshiSimilar(introduction,[original]),null);
 // 金と銀の違いだけで、同じ升へ打って同じ詰めろ（3二→2三）を作る手筋は同じ問題とみなす（2026-11-18 量産時の基準）。
 const other={...variant,proof:{correct:['G*3b'],answers:{'G*3b':{threat:['3b2c']}}}};
 assert.equal(findHisshiSimilar(other,[original]),original);
 const elsewhere={...variant,proof:{correct:['G*1b'],answers:{'G*1b':{threat:['1b1a']}}}};
 assert.equal(findHisshiSimilar(elsewhere,[original]),null);
});
test('mirroring a similar layout and its solution is still rejected',()=>{
 const p=parsePosition(variant.sfen),mirror=p.clone();
 for(const square of Square.all)mirror.board.remove(square);
 for(const square of Square.all){const piece=p.board.at(square);if(piece)mirror.board.set(new Square(10-square.file,square.rank),piece);}
 const reflected={...variant,sfen:mirror.sfen,proof:{correct:['S*7b'],answers:{'S*7b':{threat:['7b8c+']}}}};
 assert.equal(findHisshiSimilar(reflected,[original]),original);
 assert.equal(p.color,Color.BLACK);
});
test('published problems contain no similar pair and removed variants remain recorded',()=>{
 for(let i=0;i<data.problems.length;i++)assert.equal(findHisshiSimilar(data.problems[i],data.problems.slice(0,i)),null);
 assert.ok(data.problems.length>=2);assert.ok(data.excluded.filter(p=>p.reason==='similar').length>=2);
});

test('changing several irrelevant pieces cannot bypass identical relative solution detection',()=>{
 const changed={...original,sfen:withRemainingDefenderHand('5+B1ns/7k1/6lp1/8p/9/9/9/9/9 b S 1')};
 assert.ok(boardSimilarity(changed.sfen,original.sfen)<0.7);
 assert.equal(findHisshiSimilar(changed,[original]),original);
});
