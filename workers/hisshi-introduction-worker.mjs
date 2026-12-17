// 3手必至（送りの手筋）の作成ワーカー。1手必死の問題から逆算した局面を検証し、成立した候補を親へ送る。
// 段階: 逆算（introductionCandidates）→ 速い予算で検証 → 初形9手以内の詰みなし → 本予算で最終検証
import { parentPort, workerData } from 'node:worker_threads';
import { introductionCandidates, initialMate, HISSHI_FAST_BUDGET, HISSHI_FINAL_BUDGET } from '../lib/hisshi-compose.mjs';
import { setHisshiMateCheck, verifyHisshiIntroduction } from '../lib/hisshi.mjs';
import { createSyncMateCheck } from '../lib/tsume-mate-engine-sync.mjs';

const mateEngine = process.env.HISSHI_MATE_ENGINE !== 'off' ? createSyncMateCheck() : null;
setHisshiMateCheck(mateEngine);
const { sources, deadline } = workerData;
// 速い検証の上限。20秒では候補の4割が時間切れになり、検証の時間の3分の2を占めていた。採用済みの3手必至32問を
// 8秒で確かめ直すと27問が通る（20秒では30問）。1問あたりの時間で約1.5倍の効率になる（2026-11-28、docs/reports/compose-overnight-2026-11-28.md）。
const FAST_INTRODUCTION_MS = 8_000;
const INITIAL_MATE_SCREEN_MS = 200;
const times = {}, counts = {};
const timed = (stage, fn) => { const t = performance.now(); try { return fn(); } finally { times[stage] = (times[stage] || 0) + performance.now() - t; } };
const count = (key) => { counts[key] = (counts[key] || 0) + 1; };
for (const source of sources) {
  if (Date.now() >= deadline) break;
  for (const candidate of timed('candidates', () => introductionCandidates(source.sfen))) {
    if (Date.now() >= deadline) break;
    count('candidates');
    // 短い探索で初形の詰みが確定した候補は、全応手を調べる前に落とす。未確定なら通常の検証に回す。
    const initial = timed('initialMateScreen', () => initialMate(candidate.sfen, { timeoutMs: INITIAL_MATE_SCREEN_MS }));
    if (initial === 'mate') { count('initial-mate-screen'); continue; }
    const fast = timed('verify', () => verifyHisshiIntroduction(candidate.sfen, { ...HISSHI_FAST_BUDGET, introductionMs: FAST_INTRODUCTION_MS }));
    if (fast.status !== 'accepted' || fast.correct[0] !== candidate.move) {
      count(`verify-${fast.status}:${fast.reason}`);
      if (fast.status === 'pending') parentPort.postMessage({ pending: {
        at: new Date().toISOString(), from: source.id, sourceSfen: source.sfen, sfen: candidate.sfen,
        move: candidate.move, origin: candidate.origin, reason: fast.reason, introductionMs: FAST_INTRODUCTION_MS,
      } });
      continue;
    }
    if (initial !== 'none' && timed('initialMate', () => initialMate(candidate.sfen)) !== 'none') { count('initial-mate'); continue; }
    const final = timed('final', () => verifyHisshiIntroduction(candidate.sfen, { ...HISSHI_FINAL_BUDGET, introductionMs: 120_000 }));
    if (final.status !== 'accepted' || final.correct[0] !== candidate.move) { count('final-failed'); continue; }
    count('sent');
    parentPort.postMessage({ candidate: { sfen: candidate.sfen, proof: final, kind: 'hisshi-introduction', from: source.id, move: candidate.move, origin: candidate.origin, mateEngine: Boolean(mateEngine) } });
  }
  parentPort.postMessage({ tried: source.id });
}
parentPort.postMessage({ stats: { times, counts } });
parentPort.postMessage({ done: true });
