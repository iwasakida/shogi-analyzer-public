import test from 'node:test';
import assert from 'node:assert/strict';
import { pipelineState, runComposePipeline, PIPELINE_VERSION } from '../lib/tsume-compose-pipeline.mjs';
import { analyzeLong, backwardCandidates, composeBackward, finalizeLong } from '../lib/tsume-compose-long.mjs';
import { buildPosition, canonicalKey, problemFromSfen } from '../lib/tsume-compose.mjs';
import { runGenerateWorker } from '../lib/tsume-compose-idle.mjs';
const source = '4k4/2Gb1r3/1G7/5N3/6N2/9/9/9/8K b Grbg4s2n4l18p 1';
const raw = { sfen: source, key: canonicalKey(problemFromSfen(source)), solution: [], matePly: 11 };
const input = { ply: 11, seconds: 1, seed: 1, sources: [source] };
// 解なし候補のふるい（実探索）は専用のテストで確かめる。ここでは常に通す（手数ごとの解なし候補の切り捨ても外す）。
const pass = { screen: () => ({ pass: true }), dropsUnsolved: () => false };
// 手数ごとの切り捨て（11手以上は解なし候補をすべて外す）より前の型だけの切り捨て。ふるいの仕組みのテストで使う。
const legacyDrop = { dropsUnsolved: (_ply, item) => ['king-escape', 'interposition'].includes(item.backwardKind) };

test('逆算の完了位置と一次候補を再起動後も引き継ぐ', () => {
  let calls = 0;
  const backward = (_problem, _ply, _stats, options) => { calls++; options.onDeferred(raw); options.progress.cursor = 7; options.progress.done = true; };
  const first = runComposePipeline(input, () => {}, { ...pass, backward });
  assert.equal(first.work.pending.length, 1);
  const saved = JSON.parse(JSON.stringify(first.work)); saved.nextPhase = 'generate';
  const second = runComposePipeline({ ...input, work: saved }, () => {}, { ...pass, backward });
  assert.equal(calls, 1); assert.equal(second.stats['source-exhausted'], 1);
});

test('9手詰の一次解析で兄弟作と分かった候補を最終確認待ちに入れない', () => {
  const sibling = { ...raw, key: 'sibling', solution: ['G*1a'] };
  const events = [];
  const result = runComposePipeline({ ...input, ply: 9 }, part => events.push(...part.events), {
    ...pass,
    continuation: (item) => item.key === sibling.key,
    shape: (_rng, _ply, _stats, { onDeferred }) => {
      onDeferred(sibling);
      for (let i = 0; i < 200; i += 1) onDeferred({ ...raw, key: `candidate-${i}` });
    },
  });
  assert.equal(result.stats['early-continuation'], 1);
  assert.equal(result.work.pending.length, 200);
  assert.ok(!result.work.pending.some(({ item }) => item.key === sibling.key));
  assert.ok(events.some(event => event.key === sibling.key && event.status === 'similar-continuation'));
});

test('独立検証の未完了を残し、次の試行では予算を増やす', () => {
  const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: raw }];
  const budgets = [];
  const rescore = (_item, _ply, options) => { budgets.push(options.solverTimeoutMs); options.onDiagnostic({ stage: 'solver', status: 'unknown', reason: 'shorter-timeout' }); return null; };
  const first = runComposePipeline({ ...input, ply: 9, work }, () => {}, { ...pass, rescore });
  assert.equal(first.stats['finalize-incomplete'], 1); assert.equal(first.work.materials.length, 0);
  first.work.nextPhase = 'finalize'; first.work.pending[0].retryAt = 0;
  const second = runComposePipeline({ ...input, ply: 9, work: first.work }, () => {}, { ...pass, rescore });
  assert.deepEqual(budgets, [30_000, 60_000]); assert.equal(second.work.pending[0].attempts, 2);
});

test('9手の最終確認では試行回数が同じ候補のうち緩い手の少ない方を先に調べる', () => {
  const loose = {
    key: 'loose',
    sfen: '7k1/7bg/7NG/6S2/6ss1/9/9/9/8K b GSP2rbg3n4l17p 1',
    solution: ['1c2b', '2a2b', 'B*3a', '2b2a', 'S*3b', '2a3b', 'P*3c', '3b2a', 'G*3b'],
  };
  const tight = {
    key: 'tight',
    sfen: '9/7pk/6+B2/3r5/8G/9/9/9/K8 b RLb3g4s4n3l17p 1',
    solution: ['L*1c', '1b1c', 'R*1d', '6d1d', '1e1d', '1c1b', '1d2c', '2b2c', 'R*1a'],
  };
  for (const [ply, tightAttempts, expected] of [[9, 0, ['tight', 'loose']], [9, 1, ['loose', 'tight']], [11, 0, ['loose', 'tight']]]) {
    const work = pipelineState();
    work.nextPhase = 'finalize';
    work.pending = [{ item: loose, art: 0 }, { item: tight, art: 0, attempts: tightAttempts }];
    const order = [];
    runComposePipeline({ ...input, ply, work }, () => {}, {
      ...pass,
      rescore: (item) => { order.push(item.key); return null; },
    });
    assert.deepEqual(order, expected, `${ply}手、再試行 ${tightAttempts}回`);
  }
});

test('確定した不成立と検証合格を区別し、合格だけを素材にする', () => {
  for (const success of [false, true]) {
    const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: raw }];
    const result = runComposePipeline({ ...input, work }, () => {}, { ...pass, rescore: (_item, _ply, options) => {
      options.onDiagnostic({ stage: 'solver', status: success ? 'mate' : 'nomate', reason: success ? 'mate' : 'nomate' });
      return success ? raw : null;
    } });
    assert.equal(result.work.pending.length, 0);
    assert.equal(result.work.materials.length, success ? 1 : 0);
  }
});

test('条件版の違う探索位置・素材は使わない', () => {
  assert.equal(pipelineState({ version: 'old', pending: [raw] }).pending.length, 0);
  assert.equal(pipelineState().version, PIPELINE_VERSION);
});

test('実際の逆算を指定位置から再開し、独立検証前に局面を返す', () => {
  const problem = problemFromSfen(source);
  const all = backwardCandidates(problem);
  const target = canonicalKey(problemFromSfen('3k5/3b1r3/1G7/5N3/6N2/9/9/9/8K b 2Grbg4s2n4l18p 1'));
  const cursor = all.findIndex(candidate => canonicalKey(candidate) === target);
  assert.ok(cursor >= 0);
  const progress = { cursor }, stats = {}, deferred = [];
  const made = composeBackward(problem, 5, stats, { progress, deferFinalization: true, maxDeferred: 1, onDeferred: item => deferred.push(item), nodeLimit: 60_000 });
  assert.equal(made.length, 1); assert.equal(deferred.length, 1);
  assert.equal(progress.cursor, cursor + 1);
  assert.equal(made[0].key, target); assert.equal(stats['solver-mismatch'], undefined);
});

test('最終照合の時間切れは診断でunknownとして残る', () => {
  const problem = problemFromSfen(source), result = analyzeLong(buildPosition(problem), 3), diagnostics = [];
  assert.equal(result.ok, true);
  assert.equal(finalizeLong(problem, 3, result, { solve: () => ({ status: 'unknown', reason: 'timeout', nodes: 100 }), onDiagnostic: event => diagnostics.push(event) }), null);
  assert.ok(diagnostics.some(event => event.status === 'unknown' && event.reason === 'timeout'));
});

test('実ワーカーのチェックポイントを集約し、空の素材でも正常終了する', async () => {
  const checkpoints = [];
  const result = await runGenerateWorker({ ply: 13, seconds: 0.01, seed: 1, sources: [] }, undefined, async part => { checkpoints.push(part); });
  assert.ok(checkpoints.length > 0);
  assert.equal(result.work.version, PIPELINE_VERSION);
  assert.ok(result.work.shards.every(shard => shard.version === PIPELINE_VERSION));
});

test('出題検証でも探索上限は不採択ではなく未完了にする', async () => {
  const { inspectComposition, verifyComposition } = await import('../lib/tsume-compose-verify.mjs');
  const checked = inspectComposition({ sfen: source, ply: 5, nodeLimit: 1 });
  assert.equal(checked.incomplete, true); assert.equal(checked.reason, 'node-limit');
  const result = await verifyComposition({ sfen: source, ply: 5 }, { inspect: async () => checked });
  assert.equal(result.status, 'incomplete'); assert.deepEqual(result.pending, ['node-limit']);
});

test('作成段階の集計で生成回数を重複計上せず、未完了理由と照合時間を残す', async () => {
  const { summarizeStage } = await import('../scripts/report-tsume-compose.mjs');
  const report = { groups: {} };
  summarizeStage(report, { ply: 11, stage: 'phase-summary', stats: { candidates: 10 } });
  summarizeStage(report, { ply: 11, stage: 'round-summary', generationStats: { candidates: 10 } });
  summarizeStage(report, { ply: 11, stage: 'finalize', status: 'incomplete', diagnostics: [{ stage: 'solver', reason: 'timeout', ms: 20, nodes: 100 }] });
  const row = report.groups['unknown:11'];
  assert.equal(row.generation.candidates, 10); assert.equal(row.solverMs, 20);
  assert.equal(row.reasons['solver:timeout'], 1); assert.equal(row.reasons['finalize:incomplete'], 1);
});

test('実ワーカーの中断は処理済みチェックポイントの保存を待って終了する', async () => {
  const controller = new AbortController(); let persisted = false;
  await assert.rejects(runGenerateWorker({ ply: 13, seconds: 1, seed: 1, sources: [] }, controller.signal, async () => {
    controller.abort();
    await new Promise(resolve => setTimeout(resolve, 10)); persisted = true;
  }), { name: 'AbortError' });
  assert.equal(persisted, true);
});

test('不要駒整理後の局面も保存し、未完了時の次回入力に使う', () => {
  const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: raw }];
  let saved;
  const result = runComposePipeline({ ...input, work }, part => { saved = structuredClone(part.work); }, { ...pass, rescore: (item, _ply, options) => {
    options.onPrepared({ ...item, prepared: true });
    options.onDiagnostic({ stage: 'solver', status: 'unknown', reason: 'node-limit' });
    return null;
  } });
  assert.equal(saved.pending[0].item.prepared, true);
  assert.equal(result.work.pending[0].item.prepared, true);
});

test('再起動前の呼び出し元には途中通知を送らず、従来の応答を返す', async () => {
  const { createMateWorker } = await import("../lib/tsume-mate-engine-sync.mjs");
  const worker = createMateWorker(new URL('../workers/tsume-compose-generate-worker.mjs', import.meta.url), { workerData: { ply: 13, seconds: 0.01, seed: 1, sources: [] } });
  try {
    const result = await new Promise((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject); });
    assert.equal(result.checkpoint, undefined); assert.deepEqual(result.candidates, []);
  } finally { await worker.terminate(); }
});

test('探索方式の更新でも候補・素材・探索位置を失わず再試行する', () => {
  const work = pipelineState(); work.strategyVersion = 'old';
  work.pending = [{ item: raw, attempts: 30, held: true, retryAt: Date.now() + 100000 }];
  work.materials = [raw]; work.cursors[raw.key] = { cursor: 10 };
  const migrated = pipelineState(work);
  assert.equal(migrated.pending[0].attempts, 0);
  assert.equal(migrated.pending[0].held, undefined);
  assert.equal(migrated.materials.length, 1); assert.equal(migrated.cursors[raw.key].cursor, 10);
});

test('検証待ちが多い回は生成せず、成立手順のある候補から検証する', () => {
  const work = pipelineState(); work.nextPhase = 'generate';
  work.pending = Array.from({ length: 20 }, (_, i) => ({ item: { ...raw, key: `k${i}`, solution: i === 19 ? ['G*1a'] : [] } }));
  const order = [];
  runComposePipeline({ ...input, work }, () => {}, { ...pass, backward: () => { throw new Error('生成しない'); }, rescore: item => { order.push(item.key); return null; } });
  assert.equal(order[0], 'k19'); assert.equal(order.length, 20);
});

test('同じ最大予算で繰り返す未完了は保持して休止し、時間枠拡大で再試行する（打ち切りのない7手詰）', () => {
  const work = pipelineState(); work.nextPhase = 'finalize';
  work.pending = [{ item: raw, attempts: 5, lastBudget: '1000:5' }];
  const rescore = (_item, _ply, options) => { options.onDiagnostic({ status: 'unknown', reason: 'timeout' }); return null; };
  const first = runComposePipeline({ ...input, ply: 7, work }, () => {}, { ...pass, rescore });
  assert.equal(first.work.pending[0].held, true);
  first.work.nextPhase = 'finalize';
  first.work.cursors[raw.key] = { done: true };
  const second = runComposePipeline({ ...input, ply: 7, work: first.work }, () => {}, { ...pass, rescore: () => { throw new Error('再試行しない'); } });
  second.work.nextPhase = 'finalize';
  const third = runComposePipeline({ ...input, ply: 7, seconds: 2, work: second.work }, () => {}, { ...pass, rescore });
  assert.equal(third.work.pending[0].attempts, 7); assert.equal(third.work.pending[0].held, false);
});

test('実測13手候補を証明モードの最終処理で確認する', async () => {
  const { readFileSync } = await import('node:fs');
  const { rescoreLong } = await import('../lib/tsume-compose-long.mjs');
  const evidence = JSON.parse(readFileSync(new URL('../docs/tsume-compose/evidence/2026-11-14-progress.json', import.meta.url)));
  const item = evidence.finalizationExperiment.item;
  const result = rescoreLong(item, 13, { deadline: Date.now() + 30_000, nodeLimit: 4_800_000 });
  assert.ok(result); assert.equal(result.solution.length, 13);
});

test('証明モードも短い詰みを識別し、探索上限を不詰と扱わない', async () => {
  const { readFileSync } = await import('node:fs');
  const { solveTsumeIterative } = await import('../lib/tsume-solver.mjs');
  const sfen = JSON.parse(readFileSync(new URL('../docs/tsume-compose/evidence/2026-11-14-progress.json', import.meta.url))).finalizationExperiment.item.sfen;
  const options = { proofOnly: true, timeoutMs: 10000, nodeLimit: 2000000 };
  assert.equal(solveTsumeIterative(sfen, { ...options, maxPly: 11 }).status, 'nomate');
  const shorter = solveTsumeIterative(sfen, { ...options, maxPly: 15 });
  assert.equal(shorter.status, 'mate'); assert.equal(shorter.distance, 13);
  assert.equal(solveTsumeIterative(sfen, { ...options, maxPly: 13, nodeLimit: 1 }).status, 'unknown');
  const before = solveTsumeIterative(source, { ...options, proofOnly: false, maxPly: 5 });
  const after = solveTsumeIterative(source, { ...options, maxPly: 5 });
  assert.equal(after.status, before.status); assert.equal(after.distance, before.distance);
});

test('解なしで持ち越した候補は、玉移動型を外し、捨て駒型は証明探索を通ったものだけ厳密解析に回す', () => {
  const work = pipelineState(); work.nextPhase = 'finalize';
  work.pending = [{ item: { ...raw, key: 'a', backwardKind: 'king-escape' } }, { item: { ...raw, key: 'b', backwardKind: 'sacrifice' } },
    { item: { ...raw, key: 'c', backwardKind: 'sacrifice' } }, { item: { ...raw, key: 'd', backwardKind: 'king-escape', solution: ['G*5b'] } }];
  const screened = [], rescored = [], events = [];
  const result = runComposePipeline({ ...input, seconds: 30, work }, part => events.push(...(part.events || [])), { ...legacyDrop,
    screen: (sfen, ply, options) => { screened.push(options.timeoutMs); return screened.length === 1 ? { pass: true, reason: 'mate', ms: 1 } : { pass: false, reason: 'no-mate', ms: 1 }; },
    rescore: item => { rescored.push(item.key); return null; } });
  // 解ありの候補（d）は型に関係なくふるいを通さない。解なしの玉移動型（a）は探索せずに外す。
  assert.deepEqual(rescored.sort(), ['b', 'd']); assert.deepEqual(screened, [20_000, 20_000]);
  assert.equal(result.stats['screen-pass'], 1); assert.equal(result.stats['screen-drop'], 2); assert.equal(result.work.pending.length, 0);
  assert.deepEqual(events.filter(e => e.stage === 'screen').map(e => `${e.key}:${e.status}:${e.reason}`).sort(), ['a:drop:unsolved-kind', 'b:pass:mate', 'c:drop:no-mate']);
});

test('ラウンドの残り時間で切れたふるいは判定せず、候補を残す', () => {
  const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: { ...raw, backwardKind: 'sacrifice' } }];
  const result = runComposePipeline({ ...input, seconds: 1, work }, () => {}, { ...legacyDrop, screen: () => ({ pass: false, reason: 'timeout' }), rescore: () => { throw new Error('呼ばれない'); } });
  assert.equal(result.work.pending.length, 1); assert.equal(result.stats['screen-drop'], undefined);
});

test('生成時も解なしの玉移動型は待ち行列に入れない', () => {
  const backward = (_problem, _ply, _stats, options) => { options.onDeferred({ ...raw, key: 'k', backwardKind: 'king-escape' }); options.onDeferred({ ...raw, key: 's', backwardKind: 'sacrifice' }); options.progress.done = true; };
  const result = runComposePipeline(input, () => {}, { ...legacyDrop, backward });
  assert.deepEqual(result.work.pending.map(entry => entry.item.key), ['s']); assert.equal(result.stats['unsolved-skipped'], 1);
});

test('解なしの候補は11手以上ですべて、9手は玉取り・捨て駒型も外し、9手の駒取り型と7手は残す', () => {
  const kinds = ['capture', 'king-capture', 'sacrifice', 'move-interposition'];
  const kept = ply => {
    const backward = (_problem, _ply, _stats, options) => { for (const kind of kinds) options.onDeferred({ ...raw, key: kind, backwardKind: kind, matePly: ply }); options.progress.done = true; };
    return runComposePipeline({ ...input, ply, seconds: 0.05 }, () => {}, { backward, shape: () => {} }).work.pending.map(entry => entry.item.key).filter(key => kinds.includes(key));
  };
  assert.deepEqual(kept(13), []); assert.deepEqual(kept(11), []);
  assert.deepEqual(kept(9), ['capture', 'move-interposition']);
  assert.deepEqual(kept(7), kinds);
  // 手順の分かっている候補は手数に関係なく残す
  const backward = (_problem, _ply, _stats, options) => { options.onDeferred({ ...raw, key: 'solved', backwardKind: 'king-capture', solution: ['G*5b'] }); options.progress.done = true; };
  assert.deepEqual(runComposePipeline(input, () => {}, { backward }).work.pending.map(entry => entry.item.key), ['solved']);
});

test('手順の分かっている候補は、3手目以降が出題中の作品と同じなら解析の前に落とす', () => {
  const work = pipelineState(); work.nextPhase = 'finalize';
  const tail = ['3a3b', '4b3b', '3c3b', 'R*4b', '3b2c', 'G*3d', '2c1c', '3d2d', '1c2d'];
  work.pending = [{ item: { ...raw, key: 'sib', solution: ['5d3b', '2a3a', ...tail] } }, { item: { ...raw, key: 'new', solution: ['5d3b', '2a3a', ...tail.slice().reverse()] } }];
  const rescored = [], events = [];
  runComposePipeline({ ...input, seconds: 5, work, similarTo: [{ sfen: source, solution: ['4e3b', '2a1a', ...tail] }] }, part => events.push(...(part.events || [])), { ...pass, rescore: item => { rescored.push(item.key); return null; } });
  assert.deepEqual(rescored, ['new']);
  assert.deepEqual(events.filter(e => e.stage === 'finalize' && e.status === 'similar').map(e => [e.key, e.precheck, e.ms]), [['sib', true, 0]]);
});

test('証明探索のふるいは指定手数ちょうどの詰みだけを通す', async () => {
  const { screenLong } = await import('../lib/tsume-compose-long.mjs');
  const nine = '5+R3/5g1k1/9/9/8r/8S/9/9/9 b BGb2g3s4n4l18p 1';
  const passed = screenLong(nine, 9);
  assert.equal(passed.pass, true); assert.equal(passed.reason, 'mate');
  const longer = screenLong(nine, 11);
  assert.deepEqual([longer.pass, longer.reason], [false, 'shorter-mate']);
  assert.equal(screenLong(nine, 9, { solve: () => ({ status: 'unknown', reason: 'timeout', nodes: 5 }) }).reason, 'timeout');
});

test('探索方式の更新で、尽きた元局面も探索位置を残したまま調べ直す', () => {
  const work = pipelineState(); work.strategyVersion = 'old'; work.cursors = { a: { cursor: 12, done: true } };
  assert.deepEqual(pipelineState(work).cursors.a, { cursor: 12 });
});

test('出題中の作品と似すぎた候補は、詰みの最終確認の前に落とす', () => {
  const work = pipelineState(); work.nextPhase = 'finalize';
  work.pending = [{ item: { ...raw, key: 'a' } }, { item: { ...raw, key: 'b', prepared: true, solution: ['x'] } }];
  let finalized = 0;
  const rescore = (item, _ply, options) => { if (options.skip?.({ ...item, prepared: true })) { options.onDiagnostic({ stage: 'similar', reason: 'similar' }); return null; } finalized++; return null; };
  const result = runComposePipeline({ ...input, seconds: 5, work }, () => {}, { ...pass, rescore, similar: () => true });
  assert.equal(finalized, 0); assert.equal(result.stats['finalize-similar'], 2); assert.equal(result.work.pending.length, 0);
  // 似た作品が無ければ従来どおり
  const plain = pipelineState(); plain.nextPhase = 'finalize'; plain.pending = [{ item: raw }];
  runComposePipeline({ ...input, work: plain }, () => {}, { ...pass, rescore });
  assert.equal(finalized, 1);
});

test('9手詰は3回、11・13手詰は2回の時間切れで最終確認を打ち切る。7手詰は続ける', () => {
  const timeout = (_item, _ply, options) => { options.onDiagnostic({ stage: 'solver', status: 'unknown', reason: 'timeout' }); return null; };
  for (const [ply, limit] of [[13, 2], [9, 3], [11, 2], [7, null]]) {
    const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: raw, attempts: (limit ?? 4) - 1 }];
    const result = runComposePipeline({ ...input, ply, work }, () => {}, { ...pass, rescore: timeout });
    if (limit) { assert.equal(result.stats['finalize-gave-up'], 1, `${ply}手`); assert.equal(result.work.pending.length, 0); }
    else { assert.equal(result.stats['finalize-incomplete'], 1); assert.equal(result.work.pending.length, 1); }
  }
});

test('最終確認が時間切れでも、整える途中経過を候補に残して次の回に渡す', () => {
  const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: { ...raw, key: 'a' } }];
  const seen = [];
  const rescore = (_item, _ply, options) => { seen.push(options.polishState?.sfen ?? null); options.polishState.sfen = 'partial'; options.polishState.failed.push('x');
    options.onDiagnostic({ stage: 'finalize', reason: 'timeout' }); return null; };
  const first = runComposePipeline({ ...input, ply: 13, work }, () => {}, { ...pass, rescore });
  assert.equal(first.stats['finalize-incomplete'], 1);
  assert.deepEqual(first.work.pending[0].item.polish, { sfen: 'partial', failed: ['x'] });
  const saved = JSON.parse(JSON.stringify(first.work)); saved.nextPhase = 'finalize'; saved.pending[0].retryAt = 0;
  runComposePipeline({ ...input, ply: 13, seconds: 300, work: saved }, () => {}, { ...pass, rescore });
  assert.deepEqual(seen, [null, 'partial']);
});

test('11・13手詰の2回目の最終確認は60秒を飛ばして120秒で行う', () => {
  for (const [ply, budget, nodes] of [[13, 120_000, 1_200_000], [11, 120_000, 1_200_000], [9, 60_000, 600_000]]) {
    const work = pipelineState(); work.nextPhase = 'finalize'; work.pending = [{ item: raw, attempts: 1 }];
    let seen;
    runComposePipeline({ ...input, ply, seconds: 300, work }, () => {}, { ...pass, rescore: (_item, _ply, options) => { seen = options; return null; } });
    assert.equal(seen.solverTimeoutMs, budget, `${ply}手`); assert.equal(seen.nodeLimit, nodes, `${ply}手`);
  }
});

test('手順の分かっている候補は、古典の加点（手順の妙・詰め上がりの形）の高いものから最終確認する', () => {
  const work = pipelineState(); work.nextPhase = 'finalize';
  work.pending = [{ item: { ...raw, key: 'plain', solution: ['x'] }, art: 0 }, { item: { ...raw, key: 'art', solution: ['x'] }, art: 3 }, { item: { ...raw, key: 'raw' } }];
  const order = [];
  const rescore = (item) => { order.push(item.key); return null; };
  runComposePipeline({ ...input, seconds: 5, work }, () => {}, { ...pass, rescore });
  assert.deepEqual(order, ['art', 'plain', 'raw']);
});
