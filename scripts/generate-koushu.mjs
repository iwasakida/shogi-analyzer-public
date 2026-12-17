// 好手問題（次の一手）をプロ棋士の棋譜から作る（2026-11-28）。docs/specs/next-move-koushu.md
// 使い方: node scripts/generate-koushu.mjs [--count 30] [--minutes 60] [--threads 4] [--recheck]
// 進み具合は .data/koushu-generate-state.json に残し、次回は続きから調べる。問題は .data/koushu-problems.json。
// Macの未操作時の作成（lib/koushu-compose-idle.mjs）と進み具合を共有する。どちらかが動いている間は、もう一方は動かない（ロックファイル）。
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createKoushuEngine, KoushuGenerator } from "../lib/koushu-runner.mjs";
import { reviewSavedKoushuProblems } from "../lib/koushu-generate.mjs";

const projectDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : fallback; };
const target = Number(arg("count", 30)), minutes = Number(arg("minutes", 60)), threads = Number(arg("threads", 4));
const perGame = Number(arg("per-game", 2));
const dataRoot = process.env.USER_DATA_DIR || join(projectDir, ".data");
const problemsFile = process.env.KOUSHU_PROBLEMS_FILE || join(dataRoot, "koushu-problems.json");
const stateFile = process.env.KOUSHU_STATE_FILE || join(dataRoot, "koushu-generate-state.json");
const logFile = process.env.KOUSHU_LOG_FILE || join(dataRoot, "koushu-generate.log.jsonl");

const env = { ...process.env };
if (existsSync(join(projectDir, ".env.local"))) for (const line of readFileSync(join(projectDir, ".env.local"), "utf8").split("\n")) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match && env[match[1]] === undefined) env[match[1]] = match[2];
}

const generator = new KoushuGenerator({ problemsFile, stateFile, logFile, proFile: join(dataRoot, "pro-kifu.json"), perGame });
if (!await generator.lock()) {
  console.error("[koushu] 別の作成（未操作時の作成か、このスクリプト）が動いています。終わってから実行してください。");
  process.exit(1);
}
let engine;
const controller = new AbortController();
const stop = () => { controller.abort(); engine?.kill(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
try {
  if (process.argv.includes("--recheck")) {
    const { upgraded, excluded, total } = await reviewSavedKoushuProblems(problemsFile);
    console.log(`[koushu] recheck upgraded=${upgraded} excluded=${excluded} total=${total}`);
  } else {
    engine = await createKoushuEngine({ dataRoot, projectDir, env, threads });
    await engine.init();
    console.log(`[koushu] engine=${engine.name} threads=${threads} target=${target} minutes=${minutes}`);
    const result = await generator.run(engine, { deadline: Date.now() + minutes * 60_000, target, signal: controller.signal,
      onAccepted: (problem, game) => console.log(`[koushu] +1 ${problem.id} ${game.blackName} 対 ${game.whiteName} ${problem.ply}手目 gap=${problem.gap} depth=${problem.discoveryDepth} tags=${problem.tags.join("・")}`) });
    const state = await generator.readState();
    console.log(`[koushu] done added=${result.added} examined=${result.examined} reasons=${JSON.stringify(state.reasons)}`);
  }
} finally {
  try {
    if (!controller.signal.aborted) await engine?.quit();
  } finally { await generator.unlock(); }
}
