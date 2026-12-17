import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KoushuGenerator } from "../lib/koushu-runner.mjs";
import { KoushuComposeIdle } from "../lib/koushu-compose-idle.mjs";

import { KOUSHU_VERSION } from "../lib/koushu.mjs";
import { blackKingEscape, lessonEngine, whiteKingEscape } from "./fixtures/koushu-lesson.mjs";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
const MIDDLE = whiteKingEscape.sfen;
const cp = (value) => ({ type: "cp", value });

// 30手の棋譜。26手目の局面だけが好手の局面になるよう、偽の将棋ソフトが答える
function game(id) {
  const positions = Array.from({ length: 31 }, (_, ply) => ({ sfen: ply === 25 ? MIDDLE : START, moveUsi: ply === 26 ? "B*5e" : ply ? "7g7f" : undefined }));
  return { id, blackName: "A", whiteName: "B", date: "2026-11-25", text: "", positions };
}
function fakeEngine() {
  const engine = lessonEngine(whiteKingEscape);
  return {
    ...engine, calls: 0, killed: false, kill() { this.killed = true; },
    async go(request) {
      this.calls += 1;
      if (request.sfen === MIDDLE) return engine.go(request);
      return { lines: [{ score: cp(100), pv: ["7g7f"] }, { score: cp(90), pv: ["2g2f"] }] };
    },
  };
}
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "koushu-runner-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = { problemsFile: join(dir, "problems.json"), stateFile: join(dir, "state.json"), logFile: join(dir, "log.jsonl"), proFile: join(dir, "pro.json") };
  await writeFile(files.proFile, JSON.stringify([game("g1")]));
  return { dir, files };
}

test("KoushuGenerator walks pro games, saves problems and resumes from saved progress", async (t) => {
  const { files } = await setup(t);
  const generator = new KoushuGenerator(files);
  const first = await generator.run(fakeEngine());
  assert.equal(first.added, 1);
  assert.equal(first.finished, true);
  const saved = JSON.parse(await readFile(files.problemsFile, "utf8")).problems;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].ply, 26);
  const state = JSON.parse(await readFile(files.stateFile, "utf8"));
  assert.equal(state.games.g1.done, true);
  // 調べ終わった棋譜は、次の実行では調べない
  const engine = fakeEngine();
  const second = await generator.run(engine);
  assert.equal(second.examined, 0);
  assert.equal(engine.calls, 0);
});

test("KoushuGenerator stops on abort without skipping the interrupted position", async (t) => {
  const { files } = await setup(t);
  const generator = new KoushuGenerator(files);
  const controller = new AbortController();
  const engine = fakeEngine(), go = engine.go.bind(engine);
  // 好手の局面（26手目）を調べている最中に利用者が操作を始め、将棋ソフトが止められる
  engine.go = async (request) => {
    if (request.sfen === MIDDLE) { controller.abort(); throw Object.assign(new Error("killed"), { name: "AbortError" }); }
    return go(request);
  };
  const result = await generator.run(engine, { signal: controller.signal });
  assert.equal(result.finished, false);
  assert.equal(result.added, 0);
  const state = JSON.parse(await readFile(files.stateFile, "utf8"));
  assert.equal(state.games.g1.ply, 25, "the interrupted position is examined again next time");
  const resumed = await generator.run(fakeEngine());
  assert.equal(resumed.added, 1);
});

test("only one generator holds the lock at a time", async (t) => {
  const { files } = await setup(t);
  const first = new KoushuGenerator(files), second = new KoushuGenerator(files);
  assert.equal(await first.lock(), true);
  // 同じプロセスが持つロックは生きているとみなされないよう、別のプロセスのPIDを書いたロックで確かめる
  await writeFile(`${files.stateFile}.lock`, String(process.ppid));
  assert.equal(await second.lock(), false);
  // 終了したプロセスのロックは取り直せる
  await writeFile(`${files.stateFile}.lock`, "999999");
  assert.equal(await second.lock(), true);
  await second.unlock();
});

test("KoushuComposeIdle runs a round with its own engine and respects the enabled switch", async (t) => {
  const { files } = await setup(t);
  let enabled = false;
  const engine = fakeEngine();
  const idle = new KoushuComposeIdle({ ...files, enabled: () => enabled, createEngine: async () => engine });
  assert.equal(await idle.step(new AbortController().signal), false, "disabled: does nothing");
  enabled = true;
  assert.equal(await idle.step(new AbortController().signal), true);
  assert.equal(idle.getState().added, 1);
  assert.equal(idle.getState().finished, true);
  // 調べる棋譜が残っていなければ、次の回は何もしない（1時間たつと新しい棋譜を確かめる）
  assert.equal(await idle.step(new AbortController().signal), false);
  idle.recheckMs = 0;
  assert.equal(await idle.step(new AbortController().signal), false, "no new games: examines nothing");
  assert.equal(idle.getState().rounds, 2);
});

test("KoushuComposeIdle kills its engine when the user becomes active", async (t) => {
  const { files } = await setup(t);
  const engine = fakeEngine();
  const controller = new AbortController();
  engine.go = async () => { controller.abort(); throw Object.assign(new Error("killed"), { name: "AbortError" }); };
  const idle = new KoushuComposeIdle({ ...files, createEngine: async () => engine });
  assert.equal(await idle.step(controller.signal), false);
  assert.equal(engine.killed, true);
  assert.equal(await new KoushuGenerator(files).lock(), true, "the lock is released after the round");
});

test("KoushuComposeIdle retries a position when the round ends during the main search", async (t) => {
  const { files } = await setup(t);
  const engine = fakeEngine(), resumeEngine = fakeEngine(), go = engine.go.bind(engine);
  let interruptSearch;
  engine.kill = () => { interruptSearch?.(new DOMException("Round ended", "AbortError")); };
  engine.go = (request) => request.sfen === MIDDLE && request.multiPv === 3
    ? new Promise((_, reject) => { interruptSearch = reject; })
    : go(request);
  const idle = new KoushuComposeIdle({ ...files, roundSeconds: 1, createEngine: async () => engine });
  await idle.step();
  assert.ok(interruptSearch, "the round reached the main search");
  const state = JSON.parse(await readFile(files.stateFile, "utf8"));
  assert.equal(state.games.g1.ply, 25);
  assert.equal(idle.getState().added, 0);
  assert.equal(idle.getState().finished, false);
  idle.roundSeconds = 5;
  idle.createEngine = async () => resumeEngine;
  await idle.step();
  assert.equal(idle.getState().added, 1);
});

test("KoushuGenerator rescans finished games when the scan version changes, replacing old-version problems", async (t) => {
  const { files } = await setup(t);
  // 調べ直しの版がない（2026-11-28 より前の）進み具合：g1 は調べ終えていて、26手目の局面は古い版の問題として残っている
  await writeFile(files.stateFile, JSON.stringify({ games: { g1: { ply: 30, done: true } }, examined: 5, accepted: 1, reasons: {} }));
  const generator = new KoushuGenerator(files);
  const first = await generator.run(fakeEngine());
  assert.equal(first.added, 1);
  const saved = JSON.parse(await readFile(files.problemsFile, "utf8")).problems;
  const oldId = saved[0].id;
  // 古い版の同じ局面を置き、もう一度調べ直しの版を消して実行すると、今の版で置き換わる
  await writeFile(files.problemsFile, JSON.stringify({ problems: [{ ...saved[0], version: 2 }] }));
  const state = JSON.parse(await readFile(files.stateFile, "utf8"));
  assert.ok(state.scanVersion);
  assert.equal(state.rescans.length, 1);
  delete state.scanVersion;
  await writeFile(files.stateFile, JSON.stringify(state));
  const again = await generator.run(fakeEngine());
  assert.equal(again.added, 1);
  const replaced = JSON.parse(await readFile(files.problemsFile, "utf8")).problems;
  assert.equal(replaced.length, 1);
  assert.equal(replaced[0].id, oldId);
  assert.equal(replaced[0].version, KOUSHU_VERSION);
  // 同じ版では置き換えない
  const engine = fakeEngine();
  assert.equal((await generator.run(engine)).examined, 0);
});

test("a rescan upgrades the saved lesson and leaves space around it", async (t) => {
  const { files } = await setup(t);
  await writeFile(files.problemsFile, JSON.stringify({ problems: [
    { ...whiteKingEscape, ply: 24, source: { ...whiteKingEscape.source, id: "g1" } },
    { ...blackKingEscape, pv: [blackKingEscape.bestMove], source: { ...blackKingEscape.source, id: "g1" } },
  ] }));
  const result = await new KoushuGenerator(files).run(fakeEngine());
  assert.equal(result.added, 0, "the candidate on move 26 is too near the saved problem");
  const { problems } = JSON.parse(await readFile(files.problemsFile, "utf8"));
  assert.equal(problems[0].version, KOUSHU_VERSION);
  assert.equal(problems[1].version, blackKingEscape.version, "excluded history is still stored");
});

test("好手の再解析は未操作時に開始し、操作再開で探索を止める", async t => {
  const {dir,files}=await setup(t);
  await new KoushuGenerator(files).run(fakeEngine());
  let idleMs=0, searches=0, killed=false, rejectSearch;
  const engine={async init(){},async clear(){},async quit(){},
    go({movetime}) {
      assert.equal(movetime,60000);
      searches++;
      idleMs=0;
      return new Promise((_,reject)=>{rejectSearch=reject});
    },
    kill(){killed=true;rejectSearch?.(new Error("stopped"))}
  };
  const idle=new KoushuComposeIdle({...files,dataRoot:dir,reviewEnabled:()=>true,
    idle:async()=>idleMs,createEngine:async()=>engine});
  idle.stats.finished=true;
  idle.stats.finishedAt=Date.now();
  await idle.step();
  assert.equal(searches,0);
  idleMs=300001;
  await idle.step();
  assert.equal(searches,1);
  assert.ok(killed);
  assert.equal(idle.getState().review.ready,0);
  assert.equal(idle.getState().lastError,"");
});
