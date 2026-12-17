// 作成途中の局面と探索位置は出題データから分離する。条件版が変われば探索し直す。
import { TSUME_COMPOSE_LONG_VERSION, composeBackward, composeLongOnce, moveOrderWitness, rescoreLong, screenLong } from './tsume-compose-long.mjs';
import { canonicalKey, createRng, problemFromSfen } from './tsume-compose.mjs';
import { artistry } from './tsume-compose-artistry.mjs';
import { prizeFeatures } from './tsume-compose-prize.mjs';
import { sameContinuation, similarToAny } from './tsume-compose-records.mjs';
import { composeShaped } from './tsume-compose-shapes.mjs';
import { TSUME_SOLVER_VERSION } from './tsume-solver.mjs';

export const PIPELINE_VERSION = `1:${TSUME_COMPOSE_LONG_VERSION}:${TSUME_SOLVER_VERSION}`;
export const STRATEGY_VERSION = "proof-4";
// 一次解析が時間切れのまま持ち越した候補（解なし）の扱い。作成記録では、玉移動・合駒の逆算は解なしからの合格がほぼ無く
// （9〜13手で計18.4時間・合格2件）、捨て駒型も合格1件に25分以上かかっていた。前者は持ち越さず、後者は短い証明探索でふるう。
const UNSOLVED_DROP_KINDS = new Set(['king-escape', 'interposition']);
// 作成記録（2026-11-21〜22、15.6時間、ユーザー判断 2026-11-22）: 解なしの候補は、ふるいと最終確認に9手115分・11手220分・13手211分
// （4並列の合計）かけて最終確認の通過が8・5・6件（1件14〜44分）。手順の分かっている候補は1件0.7〜2.6分で、通過は出題数より多く余っていた。
// そこで11手以上は解なしの候補をすべて、9手は玉取り・捨て駒型も持ち越さない（9手の駒取り型は1件6分なので残す）。
const UNSOLVED_DROP_BY_PLY = { 9: new Set(['king-capture', 'sacrifice']) };
const dropsUnsolved = (ply, item) => UNSOLVED_DROP_KINDS.has(kindOf(item)) || ply >= 11 || Boolean(UNSOLVED_DROP_BY_PLY[ply]?.has(kindOf(item)));
// 過去に合格した解なし候補の所要時間: 9手は25件中24件が10秒以内、11手は10件すべてが12秒以内、13手は8件すべてが11秒以内。
const screenMs = ply => ply >= 11 ? 20_000 : 10_000, screenNodes = ply => ply >= 11 ? 1_200_000 : 600_000;
const isUnsolved = item => !item.prepared && !item.solution?.length;
// 詰みの最終確認を打ち切る回数（ユーザー判断 2026-11-21）。作成記録（11-18〜21）では、13手詰の5回目以降のやり直しに
// 4並列の合計509分かけて出題3問（平均の約7倍の時間）、9手詰の4回目以降は25分で1問だった。
// 11手詰も3回で打ち切る（2026-11-23、一晩のログ）: 3回以上時間切れになった14件に約120分かけて出題0問。2回時間切れの後に
// 3回目で詰みを確かめた11件からは4問出題されたので、3回目までは続ける。
// 13手詰も3回で打ち切る（2026-11-24、一晩のログ）: 3回目以降に約190分かけて出題3問（1問63分、平均は約22分）。
const FINALIZE_ATTEMPTS = { 9: 3, 11: 3, 13: 3 };
// 11・13手詰は 30秒 → 120秒 の2回にする（2026-11-27、11-25〜26の記録）。最終確認はやり直すたびに探索を最初から行うので、
// 60秒の回は30秒の回の繰り返しになっていた: 60秒で詰みを確かめた候補の所要は中央値32〜39秒、60秒の回の合計206分のうち
// 158分が時間切れだった。30秒で切れた候補を直接120秒で確かめると、確かめられる候補は同じ（所要120秒以内）まま、
// 2日分で約120分（長手数の最終確認の約2割）が浮く。値は段（30秒×2^(段-1)）で、探索の上限もその段に合わせる。
const FINALIZE_LEVELS = { 11: [1, 3], 13: [1, 3] };
const finalizeLevel = (ply, attempt) => FINALIZE_LEVELS[ply]?.[attempt - 1] ?? attempt;
const finalizeAttempts = ply => FINALIZE_LEVELS[ply]?.length ?? FINALIZE_ATTEMPTS[ply] ?? Infinity;
const kindOf = item => item.backwardKind || item.method || 'unknown';
// 趣向モード（ユーザー判断 2026-11-21）: 7・9手詰の候補づくりの時間のうち SHAPE_SHARE を、詰め上がりを設計してから
// 逆算で伸ばす作成（lib/tsume-compose-shapes.mjs）に使う。出来た候補は通常の候補と同じ最終確認・検証を受ける。
// 試験（1並列3分、7手詰）: 1つの詰め上がりに10秒・各段3件で候補39件（3手目以降が違うもの12件）、ほぼすべて一色詰か簡素な詰め上がり。
// 作成記録（11-21〜22）: 9手詰で最終確認29件中27件が通過（通常の候補は26%）、出題8問はすべて詰め上がりの形の加点つき。
// 9手詰の加点つきの割合は約6%から22%に上がったので、割合を0.2から0.4に上げた（ユーザー判断 2026-11-22）。
export const SHAPE_SHARE = 0.4;
const SHAPE_PLIES = new Set([7, 9]);
// 最終確認の順番: 手順が分かっている候補は、古典の傑作から抜き出した加点（手順の妙・詰め上がりの形）の高いものを先にする。
// 逆算の候補の並べ替えだけでは、先に見つかる候補に加点が付く割合はほぼ変わらなかった（5手詰40問から7手詰: 19件中1件、旧い並び16件中1件）。
const ART_POINTS = ['手順の妙', '詰め上がりの形'];
function artValue(entry) {
  if (entry.art === undefined) {
    try {
      const problem = problemFromSfen(entry.item.sfen);
      const { points } = artistry(problem, entry.item.solution);
      entry.art = ART_POINTS.reduce((n, name) => n + (points[name] || 0), 0);
      if (moveOrderWitness(problem, entry.item.solution)) entry.art += 1;
    }
    catch { entry.art = 0; }
  }
  return entry.art;
}
export function pipelineState(saved) {
  const state = saved?.version === PIPELINE_VERSION ? structuredClone(saved) : { version: PIPELINE_VERSION, cursors: {}, pending: [], materials: [], nextPhase: 'generate' };
  // 解条件は変えず探索方式だけ更新するので、素材・探索位置・候補を破棄しない。
  if (state.strategyVersion !== STRATEGY_VERSION) {
    state.pending = state.pending.map(({ item }) => ({ item, attempts: 0 }));
    // 逆算の型は候補列の末尾に足すので、探索位置は残したまま、尽きた元局面も末尾の新しい型から調べ直す。
    for (const progress of Object.values(state.cursors || {})) delete progress.done;
    state.strategyVersion = STRATEGY_VERSION;
  }
  return state;
}
export function runComposePipeline(input, checkpoint = () => {}, dependencies = {}) {
  const work = pipelineState(input.work), stats = {}, events = [], candidates = [];
  const drops = dependencies.dropsUnsolved || dropsUnsolved;
  const backward = dependencies.backward || composeBackward, rescore = dependencies.rescore || rescoreLong, screen = dependencies.screen || screenLong;
  const deadline = Date.now() + input.seconds * 1000, rng = createRng(input.seed);
  const bump = name => { stats[name] = (stats[name] || 0) + 1; };
  // 出題中の作品と似すぎた候補は、詰みの最終確認の前に落とす（作成記録 11-19〜21: 最終確認まで進んだ長手数の候補の約半分が
  // その時点で既に似た作品があり、最終確認の時間の48〜60%を使っていた）。素材づくり（種）の回は出題しないので落とさない。
  const similar = dependencies.similar || (input.similarTo?.length ? item => similarToAny(item, input.similarTo) : null);
  // 手順の分かっている候補は、解析の前に「3手目以降が出題中の作品と同じ」兄弟作を落とす（作成記録 11-21〜22: 似た作品で落ちた
  // 候補に約200分。逆算時の手順で照合すると、そのうち287/307件を事前に落とせ、通過する候補を落とすのは333件中6件）。
  // 盤面の類似は整える（駒の格下げ・削除）と変わるので、ここでは手順だけを見る。
  const continuation = dependencies.continuation || (input.similarTo?.length ? item => input.similarTo.some(problem => sameContinuation(item.solution, problem.solution)) : null);
  const event = value => events.push({ at: new Date().toISOString(), ply: input.ply, strategyVersion: STRATEGY_VERSION, ...value });
  const flush = () => checkpoint({ work, stats, candidates, events: events.splice(0) });
  const preferTight = input.trialPreferTight ?? (input.ply === 9);
  const looseness = new WeakMap();
  const loose = (entry) => {
    if (!entry.item.solution?.length) return 0;
    if (!looseness.has(entry)) {
      const { points } = prizeFeatures(problemFromSfen(entry.item.sfen), entry.item.solution);
      looseness.set(entry, Number(points.緩み < 0));
    }
    return looseness.get(entry);
  };
  const ready = work.pending.filter(entry => !(entry.retryAt > Date.now()) && (!entry.held || input.seconds > entry.heldSeconds))
    .sort((a, b) => Number(Boolean(b.item.prepared || b.item.solution?.length)) - Number(Boolean(a.item.prepared || a.item.solution?.length)) || (a.attempts || 0) - (b.attempts || 0)
      || (preferTight ? loose(a) - loose(b) : 0)
      || (b.item.solution?.length ? artValue(b) : 0) - (a.item.solution?.length ? artValue(a) : 0));
  const phase = ready.length && (work.nextPhase !== 'generate' || ready.length >= 20) ? 'finalize' : 'generate';
  event({ stage: 'round', phase, sources: input.sources.length, pending: work.pending.length, ...(phase === 'finalize' ? { preferTight } : {}) });
  if (phase === 'finalize') {
    // 一度の失敗で残り時間を使い切らず、他の候補にも順番を回す。
    for (const entry of ready) {
      if (Date.now() >= deadline) break;
      if (isUnsolved(entry.item) && !entry.screened) {
        const screenBudget = Math.min(screenMs(input.ply), deadline - Date.now());
        const checked = drops(input.ply, entry.item) ? { pass: false, reason: 'unsolved-kind', ms: 0, nodes: 0 }
          : screen(entry.item.sfen, input.ply, { timeoutMs: screenBudget, nodeLimit: screenNodes(input.ply) });
        // ラウンドの残り時間が足りずに切れた場合は判定せず、次回に持ち越す。
        if (!checked.pass && checked.reason === 'timeout' && screenBudget < screenMs(input.ply)) break;
        event({ stage: 'screen', key: entry.item.key, kind: kindOf(entry.item), status: checked.pass ? 'pass' : 'drop', reason: checked.reason, ms: checked.ms || 0, nodes: checked.nodes || 0 });
        if (!checked.pass) {
          work.pending = work.pending.filter(e => e.item.key !== entry.item.key);
          bump('screen-drop'); flush();
          continue;
        }
        entry.screened = true; bump('screen-pass');
      }
      // 手順が確定済み（前回の最終確認で整えた）の候補は、確認の前に照合する（持ち越し中に似た作品が保存されることがある）
      if (entry.item.prepared ? Boolean(similar?.(entry.item)) : Boolean(continuation && entry.item.solution?.length && continuation(entry.item))) {
        work.pending = work.pending.filter(e => e.item.key !== entry.item.key);
        bump('finalize-similar');
        event({ stage: 'finalize', key: entry.item.key, status: 'similar', ...(entry.item.prepared ? {} : { precheck: true }), attempt: entry.attempts || 0, ms: 0, sfen: entry.item.sfen });
        flush();
        continue;
      }
      const started = Date.now(), diagnostics = [], attempt = (entry.attempts || 0) + 1, level = finalizeLevel(input.ply, attempt);
      const budget = Math.min(600_000, 30_000 * 2 ** Math.min(level - 1, 5));
      const budgetKey = `${Math.min(input.seconds * 1000, budget)}:${Math.min(level, 5)}`;
      const fullBudget = deadline - started >= Math.min(input.seconds * 1000, budget) - 50;
      const item = rescore(entry.item, input.ply, { exact: true, allowPlain: true,
        deadline: Math.min(deadline, Date.now() + budget), nodeLimit: Math.min(4_800_000, 300_000 * 2 ** Math.min(level - 1, 4)),
        solverTimeoutMs: budget, solverNodeLimit: 20_000_000 * Math.min(level, 4), onDiagnostic: value => diagnostics.push(value),
        ...(similar ? { skip: similar } : {}),
        // 整える途中経過は候補に持たせ、時間切れで持ち越した時に続きから行う（tsume-compose-long.mjs の polishTools）
        ...(entry.item.prepared ? {} : { polishState: (entry.item.polish ||= { sfen: null, failed: [] }) }),
        onPrepared: ({ polish: _done, ...item }) => { entry.item = item; event({ stage: "prepared", key: item.key, sfen: item.sfen, solution: item.solution }); flush(); } });
      const isSimilar = diagnostics.some(d => d.stage === 'similar');
      // 不明が一つでも残れば不成立とは断定しない。
      const incomplete = !isSimilar && (diagnostics.some(d => d.status === 'unknown' || /timeout|node-limit/.test(d.reason || '')) || Date.now() >= deadline);
      const key = entry.item.key;
      work.pending = work.pending.filter(e => e.item.key !== key);
      const gaveUp = incomplete && attempt >= finalizeAttempts(input.ply);
      if (isSimilar) bump('finalize-similar');
      else if (gaveUp) bump('finalize-gave-up');
      else if (item) {
        const { polish: _polish, ...plain } = item, material = { ...plain, key: canonicalKey(problemFromSfen(item.sfen)), matePly: input.ply };
        if (!work.materials.some(m => m.key === material.key)) work.materials.push(material);
        candidates.push(material); bump('finalized');
      } else if (incomplete) {
        const held = fullBudget && attempt >= 5 && entry.lastBudget === budgetKey;
        work.pending.push({ ...entry, attempts: attempt, lastBudget: fullBudget ? budgetKey : undefined, held, heldSeconds: input.seconds,
          retryAt: held ? 0 : Date.now() + Math.min(3_600_000, 60_000 * attempt) });
        bump(held ? 'finalize-held' : 'finalize-incomplete');
      } else bump('finalize-failed');
      event({ stage: 'finalize', key, ...(entry.item.shape ? { shape: entry.item.shape } : {}), status: isSimilar ? 'similar' : gaveUp ? 'gave-up' : item ? 'checked' : incomplete ? 'incomplete' : 'failed', attempt, budgetKey, held: work.pending.find(e => e.item.key === key)?.held || false, ms: Date.now() - started, sfen: item?.sfen || entry.item.sfen, diagnostics });
      flush();
    }
    work.nextPhase = 'generate';
  } else {
    const enqueue = item => {
      if (isUnsolved(item) && drops(input.ply, item)) { bump('unsolved-skipped'); return; }
      if (!work.pending.some(e => e.item.key === item.key) && !work.materials.some(m => m.key === item.key)) {
        if (input.ply === 9 && item.solution?.length && continuation?.(item)) {
          bump('early-continuation');
          event({ stage: 'analysis', key: item.key, status: 'similar-continuation', kind: kindOf(item), sfen: item.sfen, solution: item.solution });
          return;
        }
        work.pending.push({ item, attempts: 0 }); bump('deferred');
        event({ stage: 'analysis', key: item.key, status: 'pending-finalization', kind: item.backwardKind || item.method, ...(item.shape ? { shape: item.shape } : {}), sfen: item.sfen, solution: item.solution });
      }
    };
    let lastCheckpoint = Date.now();
    if (SHAPE_PLIES.has(input.ply)) {
      const shapeEnd = Math.min(deadline, Date.now() + input.seconds * 1000 * SHAPE_SHARE), shape = dependencies.shape || composeShaped;
      while (Date.now() < shapeEnd && work.pending.length < 200) {
        shape(rng, input.ply, stats, { deadline: shapeEnd, finishMs: input.ply >= 9 ? 20_000 : 10_000, onDeferred: enqueue });
        if (Date.now() - lastCheckpoint > 1000) { flush(); lastCheckpoint = Date.now(); }
      }
    }
    for (const source of input.sources) {
      if (Date.now() >= deadline || work.pending.length >= 200) break;
      const key = canonicalKey(problemFromSfen(source));
      const progress = (work.cursors[key] ||= { cursor: 0 });
      if (progress.done) { bump('source-exhausted'); continue; }
      const started = Date.now(), from = progress.cursor;
      backward(problemFromSfen(source), input.ply, stats, { nodeLimit: 200_000, deadline: Math.min(deadline, Date.now() + 30_000), progress,
        deferFinalization: true, maxDeferred: 200 - work.pending.length, onDeferred: enqueue,
        onProgress: () => { if (Date.now() - lastCheckpoint > 1000) { flush(); lastCheckpoint = Date.now(); } } });
      event({ stage: 'source', key, from, cursor: progress.cursor, done: progress.done, ms: Date.now() - started });
      flush();
    }
    // 7・9手では逆算元が尽きても新しい形を供給する。
    while (input.ply <= 9 && Date.now() < deadline && work.pending.length < 200) {
      const item = composeLongOnce(rng, input.ply, stats, { nodeLimit: 60_000, deadline, deferFinalization: true });
      if (item) enqueue(item);
      if (Date.now() - lastCheckpoint > 1000) { flush(); lastCheckpoint = Date.now(); }
    }
    work.nextPhase = 'finalize';
  }
  event({ stage: 'phase-summary', phase, stats: { ...stats }, pending: work.pending.length, materials: work.materials.length });
  flush();
  return { candidates, stats, work, events: [] };
}
