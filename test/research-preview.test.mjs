import assert from 'node:assert/strict';
import test from 'node:test';
import {InitialPositionSFEN, Position} from 'tsshogi';
import {researchPreview} from '../lib/research-preview.mjs';

test('research preview chooses the first branch of a standard starting position', () => {
  const pos = Position.newBySFEN(InitialPositionSFEN.STANDARD);
  pos.doMove(pos.createMoveByUSI('7g7f'));
  const first = pos.sfen;
  const project = {startSfen: InitialPositionSFEN.STANDARD, rootNodeId: 'root', nodes: {
    root: {id:'root', sfen:InitialPositionSFEN.STANDARD, ply:0, childIds:['first']},
    first: {id:'first', sfen:first, ply:1, childIds:['a','b']},
    a: {id:'a', childIds:[]}, b: {id:'b', childIds:[]},
  }};
  assert.deepEqual(researchPreview(project), {sfen:first, ply:1});
  assert.equal(researchPreview({...project, startSfen:first}), null);
  assert.equal(researchPreview({...project, nodes:{...project.nodes, first:{...project.nodes.first, childIds:['a']}}}), null);
});
