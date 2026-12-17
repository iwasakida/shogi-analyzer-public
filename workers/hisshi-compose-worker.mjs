// 必死問題の作成ワーカー（未操作時の作成 lib/hisshi-compose-idle.mjs と、手動の scripts/compose-hisshi.mjs が使う）。
// 段階: T作成→T必死判定→一手戻しP→P全着手分類(速い予算)→修復→意味の条件→初形9手詰めなし→駒削減→最終検証(本予算)
// 採れた候補は親へ送り、重複判定と保存は親が行う。
import { parentPort, workerData } from 'node:worker_threads';
import { buildTacticalTarget, buildTarget, createRandom, initialMate, isTargetHisshi, meaningful, mutate, predecessors, reduceHisshi, HISSHI_FAST_BUDGET as FAST, HISSHI_FINAL_BUDGET as FINAL_BUDGET } from '../lib/hisshi-compose.mjs';
import { parsePosition, applyUsiMove } from '../lib/tsume-solver.mjs';
import { verifyHisshi, withRemainingDefenderHand } from '../lib/hisshi.mjs';
import { findHisshiSimilar } from '../lib/hisshi-similar.mjs';
import { setHisshiMateCheck } from '../lib/hisshi.mjs';
import { createSyncMateCheck } from '../lib/tsume-mate-engine-sync.mjs';

// 詰将棋専用エンジンで「7手以内に詰まない」を先に確定させる（無ければ今までどおり）。HISSHI_MATE_ENGINE=off で使わない。
const mateEngine = process.env.HISSHI_MATE_ENGINE !== 'off' ? createSyncMateCheck() : null;
setHisshiMateCheck(mateEngine);

  const { seed, deadline, known, tactical } = workerData, random = createRandom(seed);
const makeTarget = tactical ? buildTacticalTarget : buildTarget;
const times = {}, counts = {};
const timed = (stage, fn) => { const t = performance.now(); try { return fn(); } finally { times[stage] = (times[stage] || 0) + performance.now() - t; } };
const count = (key) => { counts[key] = (counts[key] || 0) + 1; };
parentPort.on('message', (message) => { if (message.accepted) known.push(message.accepted); });
let lastReport = Date.now();
const report = () => { parentPort.postMessage({ stats: { times, counts } }); lastReport = Date.now(); };
while (Date.now() < deadline) {
  if (Date.now() - lastReport > 5000) {
    report();
    await new Promise(setImmediate);
  }
  count('targets');
  const target = timed('build', () => makeTarget(random));
  if (!target) { count('illegal'); continue; }
  const status = timed('target', () => isTargetHisshi(target.sfen));
  if (status !== 'correct') { count(`target-${status}`); continue; }
  count('target-hisshi');
  if (process.env.HISSHI_DEBUG) console.log('T', target.castle, target.sfen);
  const groups = new Map();
  for (const pred of timed('predecessors', () => predecessors(target.sfen))) {
    const key = `${pred.piece}>${pred.to}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(pred);
  }
  for (const list of groups.values()) {
    // 駒打ちを先に、動かす手は近い出発点から。同じ駒・同じ行き先で1問採れたら残りは同型なので試さない。
    list.sort((a, b) => Number(Boolean(a.from)) - Number(Boolean(b.from)));
    for (const pred of list.slice(0, 4)) {
      if (Date.now() >= deadline) break;
      count('candidates');
      let sfen; try { sfen = withRemainingDefenderHand(pred.sfen); } catch { count('candidate-illegal'); continue; }
      let proof = timed('verify', () => verifyHisshi(sfen, FAST));
      if (proof.status === 'rejected' && (proof.reason === 'initial-mate' || proof.reason === 'answer-count')) {
        // 修復: 正解予定の手 pred.move を保ったまま、余分な攻め駒を減らす・受け駒を足す変異を試す。
        count(`repair-${proof.reason}`);
        let repaired = null;
        for (let i = 0; i < 24 && !repaired && Date.now() < deadline; i++) {
          const next = timed('mutate', () => mutate(sfen, pred.move, random));
          if (!next) continue;
          const after = timed('mutate', () => applyUsiMove(parsePosition(next), pred.move));
          if (!after || after.checked) continue;
          // 安い順: まだ1手で詰む変異は、重い必死判定の前に捨てる（ただし攻め駒を減らした変異は次の変異の土台にする）。
          if (timed('mutateMate', () => initialMate(next, { maxPly: 1, timeoutMs: 200 })) === 'mate') { count('mutate-still-mate'); continue; }
          if (timed('mutate', () => isTargetHisshi(after.sfen.replace(' w ', ' b '))) !== 'correct') continue;
          count('repair-try');
          const tried = timed('repair', () => verifyHisshi(next, FAST));
          if (tried.status === 'accepted') { repaired = next; proof = tried; count('repaired'); }
          else if (tried.status === 'rejected' && ['initial-mate', 'answer-count'].includes(tried.reason)) sfen = next; // 段階的に修復を続ける
        }
        if (repaired) sfen = repaired;
      }
      if (proof.status !== 'accepted') { count(`verify-${proof.status}:${proof.reason}`); continue; }
      const weak = meaningful(sfen, proof);
      if (weak) { count(`weak-${weak}`); if (process.env.HISSHI_DEBUG) console.log('W', weak, sfen, proof.correct[0]); continue; }
      if (findHisshiSimilar({ sfen, proof }, known)) { count('early-duplicate'); break; }
      const mate = timed('initialMate', () => initialMate(sfen));
      if (mate !== 'none') { count(`initial-${mate}`); continue; }
      const reduced = timed('reduce', () => reduceHisshi(sfen, proof, FAST));
      const final = timed('final', () => verifyHisshi(reduced.sfen, FINAL_BUDGET));
      if (final.status !== 'accepted' || final.correct[0] !== proof.correct[0] || meaningful(reduced.sfen, final)) { count('final-failed'); continue; }
      if (timed('initialMate', () => initialMate(reduced.sfen)) !== 'none') { count('final-initial-mate'); continue; }
      count('sent');
      delete final.stats;
      parentPort.postMessage({ candidate: { sfen: reduced.sfen, proof: final, removed: reduced.removed, castle: target.castle, target: target.sfen, seed, mateEngine: Boolean(mateEngine) } });
      break;
    }
  }
}
report();
parentPort.postMessage({ done: true });
