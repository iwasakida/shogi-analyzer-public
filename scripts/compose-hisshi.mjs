// 必死問題の並列量産。使い方: node scripts/compose-hisshi.mjs [出力JSON]
// 環境変数: HISSHI_SECONDS(既定600) HISSHI_COUNT(追加目標,既定40) HISSHI_WORKERS(既定 CPU数-2) HISSHI_SEED(既定 時刻)
// HISSHI_TACTICAL=1 で手筋を起点に配置を生成する。
// 段階: T作成→T必死判定→一手戻しP→P全着手分類(速い予算)→意味の条件→初形9手詰めなし→駒削減→最終検証(本予算)→重複判定→保存
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createMateWorker } from '../lib/tsume-mate-engine-sync.mjs';
import { HISSHI_COMPOSE_VERSION, HISSHI_FINAL_BUDGET as FINAL_BUDGET } from '../lib/hisshi-compose.mjs';
import { canonicalHisshi, HISSHI_VERSION } from '../lib/hisshi.mjs';
import { findHisshiSimilar, hisshiPattern } from '../lib/hisshi-similar.mjs';


const output = process.argv[2] || 'data/hisshi.json';
const logFile = output.replace(/\.json$/, '.compose-log.jsonl');
const seconds = Number(process.env.HISSHI_SECONDS || 600), target = Number(process.env.HISSHI_COUNT || 40);
const workers = Number(process.env.HISSHI_WORKERS || Math.max(1, os.cpus().length - 2));
const baseSeed = Number(process.env.HISSHI_SEED || Date.now() % 1e9);
const tactical = process.env.HISSHI_TACTICAL === '1';
const data = JSON.parse(fs.readFileSync(output));
const problems = data.problems, excluded = data.excluded || [];
const started = Date.now(), deadline = started + seconds * 1000;
let added = 0, duplicates = 0, finished = 0;
const stats = new Map(), pool = [];
const save = () => {
  const temp = `${output}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ ...data, problems, excluded }, null, 2) + '\n');
  fs.renameSync(temp, output);
};
const log = (record) => fs.appendFileSync(logFile, JSON.stringify({ at: new Date().toISOString(), version: HISSHI_COMPOSE_VERSION, ...record }) + '\n');
const summary = () => {
  const times = {}, counts = {};
  for (const { times: t, counts: c } of stats.values()) {
    for (const [k, v] of Object.entries(t)) times[k] = Math.round((times[k] || 0) + v);
    for (const [k, v] of Object.entries(c)) counts[k] = (counts[k] || 0) + v;
  }
  return { elapsedMs: Date.now() - started, workers, seed: baseSeed, tactical, added, duplicates, times, counts };
};
const finish = () => {
  for (const worker of pool) worker.terminate();
  const result = summary();
  log({ type: 'summary', ...result });
  console.log(JSON.stringify(result, null, 1));
  console.log(`追加 ${added}問（合計 ${problems.length}問）: ${output}`);
  process.exit(0);
};
const known = problems.map(({ sfen, proof, kind }) => ({ sfen, proof, kind }));
for (let i = 0; i < workers; i++) {
  const worker = createMateWorker(new URL('../workers/hisshi-compose-worker.mjs', import.meta.url), { workerData: { seed: baseSeed + i * 7919, deadline, known, tactical } });
  pool.push(worker);
  worker.on('message', (message) => {
    if (message.stats) stats.set(i, message.stats);
    if (message.done && ++finished === workers) finish();
    if (!message.candidate) return;
    const { sfen, proof, removed, castle, target: from, seed } = message.candidate;
    const key = canonicalHisshi(sfen);
    const problem = { id: `hisshi-${createHash('sha256').update(key).digest('hex').slice(0, 12)}`, sfen, kind: 'hisshi', hisshiPly: 1, handRule: 'remaining-all',
      source: '独自配置の逆算（必死形から一手戻す）', version: HISSHI_VERSION, budget: FINAL_BUDGET, proof,
      compose: { version: HISSHI_COMPOSE_VERSION, castle, removed, from, seed, composedAt: new Date().toISOString() } };
    const similar = findHisshiSimilar(problem, problems);
    if (similar) { duplicates++; log({ type: 'duplicate', sfen, answer: proof.correct[0], similarTo: similar.id }); return; }
    problems.push(problem); added++; save();
    log({ type: 'accepted', id: problem.id, sfen, answer: proof.correct[0], castle, removed, pattern: hisshiPattern(problem).answer, elapsedMs: Date.now() - started });
    console.log(`採択 ${added}: ${sfen} ${proof.correct[0]} (${castle}, ${Math.round((Date.now() - started) / 1000)}s)`);
    for (const other of pool) other.postMessage({ accepted: { sfen, proof } });
    if (added >= target) finish();
  });
  worker.on('error', (error) => { console.error(error); });
}
