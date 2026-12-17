import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Color } from 'tsshogi';
import { buildTacticalTarget, buildTarget, createRandom, initialMate, meaningful, mutate, predecessors } from '../lib/hisshi-compose.mjs';
import { findHisshiSimilar, hisshiPattern, samePattern } from '../lib/hisshi-similar.mjs';
import { verifyHisshi, withRemainingDefenderHand } from '../lib/hisshi.mjs';
import { parsePosition, applyUsiMove } from '../lib/tsume-solver.mjs';

const data = JSON.parse(fs.readFileSync(new URL('../data/hisshi.json', import.meta.url)));
const original = data.problems.find((problem) => problem.kind === 'hisshi' && problem.source === 'ユーザー作成');

test('target builder is deterministic for a seed and always gives a legal single-king position', () => {
  const a = createRandom(5), b = createRandom(5);
  for (let i = 0; i < 50; i++) {
    const x = buildTarget(a), y = buildTarget(b);
    assert.deepEqual(x?.sfen, y?.sfen);
    if (x) { const p = parsePosition(x.sfen); assert.ok(!p.board.findKing(Color.BLACK)); assert.ok(p.board.findKing(Color.WHITE)); }
  }
});

test('tactical targets cover each motif and deeper kings with the remaining-all hand', () => {
  const random = createRandom(20261120);
  const motifs = new Set();
  let hasDeeperKing = false;
  for (let i = 0; i < 200; i++) {
    const target = buildTacticalTarget(random);
    if (!target) continue;
    motifs.add(target.castle);
    hasDeeperKing ||= target.king.rank >= 3;
    assert.equal(target.sfen, withRemainingDefenderHand(target.sfen));
  }
  assert.deepEqual(motifs, new Set(['pinned-dragon', 'pinned-horse', 'pincer']));
  assert.ok(hasDeeperKing);
});

test('predecessors undo exactly one attacker move: replaying it returns the target board', () => {
  const target = withRemainingDefenderHand('5+B1nl/6Sk1/6pp1/8p/9/9/9/9/9 b - 1');
  const list = predecessors(target);
  assert.ok(list.some((pred) => pred.move === 'S*3b'));
  for (const pred of list) {
    const after = applyUsiMove(parsePosition(pred.sfen), pred.move);
    assert.equal(after.sfen.split(' ')[0], target.split(' ')[0], pred.move);
  }
});

test('mutation never touches the answer piece or its destination', () => {
  const random = createRandom(9);
  for (let i = 0; i < 80; i++) {
    const next = mutate(original.sfen, 'S*3b', random);
    if (!next) continue;
    const p = parsePosition(next);
    assert.ok(p.hand(Color.BLACK).count('silver') >= 1);
    assert.equal(p.board.at(parsePosition(original.sfen).board.findKing(Color.WHITE)).type, 'king');
    assert.ok(applyUsiMove(p, 'S*3b'), 'answer stays legal');
  }
});

test('initial position of every composed problem has no mate within 9 plies and is meaningful', () => {
  for (const problem of data.problems.filter((p) => p.compose)) {
    assert.equal(initialMate(problem.sfen, { timeoutMs: 5000, nodeLimit: 1000000 }), 'none', problem.id);
    assert.equal(meaningful(problem.sfen, problem.proof), null, problem.id);
  }
});

test('pattern duplicate: same answer shape and same castle around the king, even with a far piece moved', () => {
  const far = { ...original, sfen: withRemainingDefenderHand('5+B1nl/7k1/6pp1/8p/9/9/9/9/1G7 b S 1') };
  assert.equal(samePattern(far, original), true);
  assert.equal(findHisshiSimilar(far, [original]), original);
  const other = { sfen: original.sfen, proof: { correct: ['S*1a'], answers: { 'S*1a': { threat: [] } } } };
  assert.notEqual(hisshiPattern(other).answer, hisshiPattern(original).answer);
});

test('composed problems are pairwise distinct by every duplicate rule', () => {
  const composed = data.problems;
  for (let i = 0; i < composed.length; i++) assert.equal(findHisshiSimilar(composed[i], composed.slice(0, i)), null, composed[i].id);
});

test('a reduced problem keeps every remaining piece necessary for the unique answer (spot check)', () => {
  const problem = data.problems.find((p) => p.compose);
  if (!problem) return;
  const proof = verifyHisshi(problem.sfen, problem.budget);
  assert.equal(proof.status, 'accepted');
  assert.deepEqual(proof.correct, problem.proof.correct);
});

test('same attack and same answer with only the defender remnants changed is a duplicate', () => {
  const remnant = { sfen: withRemainingDefenderHand('5+B2l/7k1/6spp/6p2/9/9/9/9/9 b S 1'), proof: { correct: ['S*3b'], answers: { 'S*3b': { threat: ['4a3a'] } } } };
  assert.equal(samePattern(remnant, original), true);
});

test('a long-range answer piece starting from another square is the same attack', () => {
  const a = { sfen: withRemainingDefenderHand('6+Rnl/1+R5gk/6s1p/6g2/9/9/9/9/9 b - 1'), proof: { correct: ['8b3b'], answers: { '8b3b': { threat: ['3a2a'] } } } };
  const b = { sfen: withRemainingDefenderHand('6+R1l/+R6gk/8s/9/9/9/9/9/9 b - 1'), proof: { correct: ['9b3b'], answers: { '9b3b': { threat: ['3a2a'] } } } };
  assert.equal(samePattern(b, a), true);
});
