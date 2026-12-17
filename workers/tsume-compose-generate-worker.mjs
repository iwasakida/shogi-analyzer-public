// 未操作時の作品作成: 決められた時間だけ候補を作り、点数の高い順に返す（検証は呼び出し側で行う）。
import { parentPort, workerData } from "node:worker_threads";
import { composeOnce, createRng, problemFromSfen } from "../lib/tsume-compose.mjs";
import { mixedCandidate, onePlyCandidate } from "../lib/tsume-compose-motifs.mjs";
import { ONE_PLY_HARD_SCORE, onePlyKind, onePlyQuality, onePlyStrayPieces } from "../lib/tsume-compose-techniques.mjs";
import { composedTooSimilar, sameContinuation } from "../lib/tsume-compose-records.mjs";
import { composeBackward, composeFromSource, composeLongOnce } from "../lib/tsume-compose-long.mjs";

import { PIPELINE_VERSION, runComposePipeline } from "../lib/tsume-compose-pipeline.mjs";
import { setMateCheck } from "../lib/tsume-compose-long.mjs";
import { createSyncMateCheck } from "../lib/tsume-mate-engine-sync.mjs";

// 詰将棋専用エンジンで、確定した不合格（不詰・短い詰み）を重い探索の前に落とす（docs/tsume-compose/mate-engine.md）
setMateCheck(createSyncMateCheck());

try {
  if (workerData.ply >= 7 && workerData.pipelineVersion === PIPELINE_VERSION) {
    const result = runComposePipeline(workerData, part => parentPort.postMessage({ checkpoint: true, ...part }));
    parentPort.postMessage(result);
  } else {
  const { ply, seconds, seed, sources = [], practicalSeeds = [], orderedSources = false, limit = 20, similarTo = [], knownKeys = [], skipKinds = [] } = workerData;
  const rng = createRng(seed), deadline = Date.now() + seconds * 1000, stats = {}, found = new Map();
  const remaining = [...new Set(sources)];
  const seedPool = [...new Set(practicalSeeds)];
  for (let i = seedPool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [seedPool[i], seedPool[j]] = [seedPool[j], seedPool[i]];
  }
  if (!orderedSources) for (let i = remaining.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  const seen = new Set();
  // 作る段階で落とす（2026-11-25）: 既存作品と同じ局面（knownKeys）・似すぎた形（similarTo）、1手詰で上限に達した種類（skipKinds）。
  // 候補どうしで似すぎていれば採点の高い方だけ残す。検証の前に外れる候補で上限（found）が埋まり、作成時間が無駄になっていた。
  const known = new Set(knownKeys), skip = new Set(skipKinds), kindCounts = new Map();
  const tooSimilar = (a, b) => composedTooSimilar(a, b) || sameContinuation(a.solution, b.solution);
  // 1手詰は1種類が候補の上限の1/4を超えないようにして、持駒を打つ詰みばかりになるのを防ぐ
  const perKind = ply === 1 ? Math.ceil(limit / 4) : Infinity;
  const add = (item) => {
    if (!item || found.has(item.key) || known.has(item.key)) { if (item) stats["early-duplicate"] = (stats["early-duplicate"] || 0) + 1; return; }
    let entry = { ...item, matePly: ply };
    if (ply === 1) { // 1手詰は難しい形だけ残す
      const quality = onePlyQuality(item.sfen, item.solution);
      if (quality.score < ONE_PLY_HARD_SCORE || onePlyStrayPieces(item.sfen, item.solution) > 0) return;
      const kind = onePlyKind(item.sfen, item.solution);
      if (skip.has(kind)) { stats["early-kind-full"] = (stats["early-kind-full"] || 0) + 1; return; }
      entry = { ...entry, score: quality.score, kind };
    }
    if (similarTo.some((problem) => tooSimilar(entry, problem))) { stats["early-similar"] = (stats["early-similar"] || 0) + 1; return; }
    const twin = [...found.values()].find((other) => tooSimilar(entry, other));
    if (twin) {
      stats["early-twin"] = (stats["early-twin"] || 0) + 1;
      if (Number(entry.score || 0) <= Number(twin.score || 0)) return;
      found.delete(twin.key); if (twin.kind) kindCounts.set(twin.kind, kindCounts.get(twin.kind) - 1);
    }
    if (entry.kind && (kindCounts.get(entry.kind) || 0) >= perKind * 3) return; // 同じ種類は候補の手持ちを増やしすぎない
    found.set(entry.key, entry); if (entry.kind) kindCounts.set(entry.kind, (kindCounts.get(entry.kind) || 0) + 1);
  };
  while (Date.now() < deadline && !(ply >= 11 && !remaining.length) && found.size < (ply === 3 ? 1200 : ply === 1 ? limit * 2 : 200)) {
    if ((ply === 3 || ply === 5) && seedPool.length && rng() < 0.2) {
      const seedSfen = seedPool.pop();
      add(composeFromSource(seedSfen, ply, stats, { nodeLimit: 60_000, deadline, radius: 3 }));
    } else if (ply === 3) add(composeOnce(rng, stats, { candidate: mixedCandidate }));
    else if (remaining.length && (ply >= 11 || rng() < 0.8)) {
      const source = remaining.pop();
      for (const item of composeBackward(problemFromSfen(source), ply, stats, { nodeLimit: ply >= 11 ? 200_000 : 60_000, deadline, seen, seenLimit: 50_000 })) add(item);
    } else add(composeLongOnce(rng, ply, stats, { nodeLimit: 60_000, deadline, ...(ply === 1 ? { candidate: onePlyCandidate } : {}) }));
  }
  const ranked = [...found.values()].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  let candidates = ranked.slice(0, limit);
  if (ply === 1) { // 種類ごとに perKind 件までを採点の高い順に選び、余りを採点順で埋める
    const taken = new Map();
    candidates = ranked.filter((item) => { const n = taken.get(item.kind) || 0; if (n >= perKind) return false; taken.set(item.kind, n + 1); return true; }).slice(0, limit);
    for (const item of ranked) if (candidates.length < limit && !candidates.includes(item)) candidates.push(item);
  }
  parentPort.postMessage({ candidates, stats });
  }
} catch (error) { parentPort.postMessage({ candidates: [], error: error.message }); }
