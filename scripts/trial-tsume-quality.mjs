// Compare generation and publication checks against the same read-only SQLite snapshot.
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TsumeComposeIdle, runGenerateWorker } from "../lib/tsume-compose-idle.mjs";
import { pipelineState, PIPELINE_VERSION } from "../lib/tsume-compose-pipeline.mjs";
import { prizeFeatures } from "../lib/tsume-compose-prize.mjs";
import { problemFromSfen } from "../lib/tsume-compose.mjs";
import { verifyComposition } from "../lib/tsume-compose-verify.mjs";
import { composeEngineSolve } from "../lib/tsume-api.mjs";
import { MateEngine, mateEngineAvailable } from "../lib/tsume-mate-engine.mjs";

const args = process.argv.slice(2);
const mixedReplay = args.includes("--mixed");
const [secondsText = "30", database = ".data/tsume.sqlite", from, to, stageDir = ".data/tsume-compose/stages"] = args.filter(arg => arg !== "--mixed");
const seconds = Number(secondsText), ply = 9, seed = 20261130;
if (!Number.isSafeInteger(seconds) || seconds < 1 || !mateEngineAvailable()) throw new Error("A positive duration and mate engine are required.");
const replay = Boolean(from || to);
if (replay && !(Date.parse(from) < Date.parse(to))) throw new Error("Expected start and end times in ISO 8601 format.");
if (mixedReplay && !replay) throw new Error("--mixed requires a replay time range.");
const db = new DatabaseSync(database, { readOnly: true });
const records = db.prepare(`SELECT id, sfen, mate_ply AS matePly, verified_status AS verifiedStatus, conditions_json, solution_json
  FROM tsume_problems p WHERE source_type='composed'
  AND NOT EXISTS (SELECT 1 FROM tsume_compose_exclusions e WHERE e.problem_id=p.id)
  AND created_at < ? ORDER BY id`).all(replay ? new Date(from).toISOString() : "9999").map(({ conditions_json, solution_json, ...row }) => ({
  ...row, conditions: JSON.parse(conditions_json), solution: JSON.parse(solution_json),
}));
db.close();
const byId = new Map(records.map(row => [row.id, row]));
const store = { get: (id) => byId.get(id), list: ({ matePly, offset, limit }) => records.filter(r => !matePly || r.matePly === matePly).slice(offset, offset + limit) };
const dir = await mkdtemp(join(tmpdir(), "tsume-quality-"));
const composer = new TsumeComposeIdle({ stateFile: join(dir, "idle.json"), store });
await composer.loaded;
const sources = composer.sources(ply), sourceSet = new Set(sources);
const feature = (item) => prizeFeatures(problemFromSfen(item.sfen), item.solution).tags;
const inducement = "玉方の駒の誘導", finish = "鮮やかな収束";
const available = records.filter(r => r.matePly === ply - 2 && sourceSet.has(r.sfen)).map(r => ({ sfen: r.sfen, tags: feature(r) }));
const induced = available.filter(r => r.tags.includes(inducement)).map(r => r.sfen);
const secondary = available.filter(r => r.tags.includes("退路封鎖") && r.tags.includes(finish)).map(r => r.sfen);
const existing = composer.sourceTiers(ply);
const samples = [];
if (replay) {
  const count = mixedReplay ? 16 : 12, analysis = new Map(), scored = new Map();
  const outcomes = new Set(mixedReplay ? ["checked", "failed", "incomplete"] : ["checked"]);
  for (const file of (await readdir(stageDir)).filter(name => name.endsWith(".jsonl")).sort()) {
    for (const line of (await readFile(join(stageDir, file), "utf8")).split("\n").filter(Boolean)) {
      const event = JSON.parse(line), at = Date.parse(event.at);
      if (event.ply !== ply || at >= Date.parse(to)) continue;
      if (event.stage === "analysis" && event.solution?.length === ply) analysis.set(event.key, event);
      if (at >= Date.parse(from) && event.stage === "finalize" && outcomes.has(event.status) && analysis.has(event.key)) {
        scored.set(event.key, { ...analysis.get(event.key), outcome: event.status });
      }
    }
  }
  const groups = Map.groupBy(scored.values(), item => `${item.outcome}:${feature(item).includes("緩い手が多い")}`);
  for (const group of groups.values()) {
    const size = Math.min(count, group.length);
    for (let i = 0; i < size; i += 1) {
      const { key, sfen, solution, kind } = group[Math.floor((i + 0.5) * group.length / size)];
      samples.push({ item: { key, sfen, solution, backwardKind: kind } });
    }
  }
  if (!samples.length) throw new Error("No candidates with a recorded first analysis and a selected finalization outcome.");
}
console.log(JSON.stringify({ ply, secondsPerPhase: seconds, seed, sources: sources.length, induced: induced.length, secondary: secondary.length, replaySamples: samples.length }));
const engine = new MateEngine({ hashMb: 128 });
try {
  const arms = [["baseline", false, false], ["source-priority", true, false], ["tight-first", false, true], ["combined", true, true]];
  for (const [arm, preferSource, trialPreferTight] of arms.filter(([, source]) => !replay || !source)) {
    const started = performance.now();
    const prioritySources = preferSource ? [induced, secondary, existing] : existing;
    const work = pipelineState();
    if (replay) Object.assign(work, { pending: samples, nextPhase: "finalize" });
    const input = { ply, seconds, seed, sources, prioritySources, trialPreferTight, ...composer.workerFilters(ply),
      work: { version: PIPELINE_VERSION, shards: [work] } };
    const generated = replay ? null : await runGenerateWorker(input);
    const finished = await runGenerateWorker({ ...input, work: generated?.work ?? input.work });
    const eligible = await composer.usableCandidates([...(generated?.candidates ?? []), ...finished.candidates], ply);
    const verified = [];
    for (const item of eligible.slice(0, 5)) {
      const proof = await verifyComposition({ ...item, ply }, { engineSolve: composeEngineSolve(null, {}, engine) });
      verified.push({ id: item.key, status: proof.status, tags: feature(item) });
      if (!mixedReplay && proof.status === "checked") break;
    }
    const accepted = verified.filter(row => row.status === "checked"), elapsed = (performance.now() - started) / 1000;
    console.log(JSON.stringify({ arm, seconds: elapsed, generated: generated?.stats, finalized: finished.stats, eligible: eligible.length, verified,
      accepted: accepted.length, perHour: accepted.length * 3600 / elapsed,
      inducedShare: accepted.length ? accepted.filter(row => row.tags.includes(inducement)).length / accepted.length : null,
      finishShare: accepted.length ? accepted.filter(row => row.tags.includes(finish)).length / accepted.length : null }));
  }
} finally {
  engine.close();
}
