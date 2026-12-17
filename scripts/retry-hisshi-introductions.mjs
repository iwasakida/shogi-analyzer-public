// Read-only replay of a time-stratified sample of unfinished introduction candidates.
import { readFile } from "node:fs/promises";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { HISSHI_FINAL_BUDGET, initialMate } from "../lib/hisshi-compose.mjs";
import { setHisshiMateCheck, verifyHisshiIntroduction } from "../lib/hisshi.mjs";
import { loadHisshiProblems } from "../lib/hisshi-compose-idle.mjs";
import { hisshiAcceptable, scoreHisshiIntroduction } from "../lib/hisshi-score.mjs";
import { findHisshiSimilar } from "../lib/hisshi-similar.mjs";
import { createMateWorker, createSyncMateCheck } from "../lib/tsume-mate-engine-sync.mjs";

if (isMainThread) {
  const [from, to, sample = "6", dataRoot = ".data"] = process.argv.slice(2);
  if (!(Date.parse(from) < Date.parse(to)) || !/^[1-9]\d*$/.test(sample)) {
    throw new Error("Usage: node scripts/retry-hisshi-introductions.mjs FROM TO [SAMPLE_PER_REASON] [DATA_DIR]");
  }
  const log = await readFile(`${dataRoot}/hisshi-composed.compose-log.jsonl`, "utf8");
  const unique = new Map();
  for (const line of log.split("\n").filter(Boolean)) {
    const row = JSON.parse(line), at = Date.parse(row.at);
    if (row.type !== "introduction-pending" || at < Date.parse(from) || at >= Date.parse(to)) continue;
    unique.set(`${row.sfen} ${row.move}`, row);
  }
  const groups = Map.groupBy(unique.values(), (row) => row.reason);
  const groupsToTest = [...groups.values()].map((rows) => {
    const size = Math.min(rows.length, Number(sample));
    return Array.from({ length: size }, (_, i) => rows[Math.floor((i + 0.5) * rows.length / size)]);
  });
  console.log(JSON.stringify({ population: Object.fromEntries([...groups].map(([reason, rows]) => [reason, rows.length])),
    samples: groupsToTest.reduce((sum, group) => sum + group.length, 0) }));
  for (const group of groupsToTest) {
    for (const [i, row] of group.entries()) {
      const started = performance.now();
      const details = await new Promise((resolve, reject) => {
        const worker = createMateWorker(new URL(import.meta.url), { workerData: { row, dataRoot, forceLong: i === 0 } });
        let screen = {}, result;
        const timer = setTimeout(() => {
          result = { ...screen, verification: "watchdog", result: screen.initialMate === "mate" ? "initial-mate:mate" : "unresolved" };
          void worker.terminate().catch(reject);
        }, 140_000);
        worker.on("message", ({ phase, ...data }) => { if (phase === "screen") screen = data; else result = { ...screen, ...data }; });
        worker.once("error", reject);
        worker.once("exit", (code) => {
          clearTimeout(timer);
          if (result) resolve(result);
          else reject(new Error(`Worker exited without a result (code ${code})`));
        });
      });
      console.log(JSON.stringify({ at: row.at, source: row.from, sfen: row.sfen, move: row.move, reason: row.reason,
        ...details, seconds: (performance.now() - started) / 1000 }));
    }
  }
} else {
  const { row, dataRoot, forceLong } = workerData;
  const engine = createSyncMateCheck();
  if (!engine) throw new Error("Mate engine required for production-equivalent replay.");
  setHisshiMateCheck(engine);
  try {
    const started = performance.now(), mate = initialMate(row.sfen);
    parentPort.postMessage({ phase: "screen", initialMate: mate, initialMateSeconds: (performance.now() - started) / 1000 });
    if (mate === "mate" && !forceLong) {
      parentPort.postMessage({ verification: "screened", result: "initial-mate:mate" });
    } else {
      const proof = verifyHisshiIntroduction(row.sfen, { ...HISSHI_FINAL_BUDGET, introductionMs: 120_000 });
      let result = mate === "mate" ? "initial-mate:mate" : proof.status === "accepted" ? "different-move" : proof.reason, tags;
      if (mate !== "mate" && proof.status === "accepted" && proof.correct[0] === row.move) {
        result = `initial-mate:${mate}`;
        if (mate === "none") {
          const { problems } = await loadHisshiProblems({ baseFile: new URL("../data/hisshi.json", import.meta.url), composedFile: `${dataRoot}/hisshi-composed.json` });
          const source = problems.find(problem => problem.id === row.from) || { sfen: row.sourceSfen };
          const score = scoreHisshiIntroduction(row.sfen, proof, { ...source, score: source.proof ? null : source.score });
          const candidate = { sfen: row.sfen, proof, kind: "hisshi-introduction" };
          result = !hisshiAcceptable(score) ? "low-score" : findHisshiSimilar(candidate, problems) ? "duplicate" : "publishable";
          tags = score.tags;
        }
      }
      parentPort.postMessage({ verification: proof.status, result, tags });
    }
  } finally {
    engine.close();
  }
}
