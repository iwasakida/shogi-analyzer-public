import test from 'node:test';
import assert from 'node:assert/strict';
import {preferMateCandidate} from '../lib/prefer-mate-candidate.mjs';
const sfen='3lkl3/3p1p3/4GG3/9/9/9/9/9/4K4 b R 1';
const candidate=(multipv,move,value=1)=>({multipv,pv:[move],score:{type:'mate',value}});
test('equal mates prefer consuming the attacking hand, without mutating engine candidates',()=>{
 const input={candidates:[candidate(1,'5c5b'),candidate(2,'R*5b')]};
 const result=preferMateCandidate(sfen,input);
 assert.equal(result.bestmove,'R*5b');assert.equal(result.candidates[0].multipv,1);assert.equal(input.candidates[0].pv[0],'5c5b');
});
test('different mate distances and incomplete lines retain engine order',()=>{
 for(const candidates of [[candidate(1,'5c5b'),candidate(2,'R*5b',3)],[candidate(1,'5c5b'),candidate(2,'7g7f')]]){
 const input={candidates};assert.equal(preferMateCandidate(sfen,input),input);
 }
});
