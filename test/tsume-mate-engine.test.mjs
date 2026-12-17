import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout } from "node:timers/promises";
import { createMateWorker } from "../lib/tsume-mate-engine-sync.mjs";
import { MateEngine, mateEngineAvailable, parseCheckmate } from "../lib/tsume-mate-engine.mjs";
import { engineVerdict, withoutDefenderHand } from "../lib/tsume-compose-long.mjs";
import { composeEngineSolve } from "../lib/tsume-api.mjs";

const skip = !mateEngineAvailable() && "詰将棋専用エンジン（engines/KomoringHeights/bin）が無い";

test("checkmate の行を結果にする", () => {
  assert.deepEqual(parseCheckmate("checkmate nomate"), { status: "nomate", pv: [] });
  assert.deepEqual(parseCheckmate("checkmate timeout"), { status: "timeout", pv: [] });
  assert.deepEqual(parseCheckmate("checkmate G*2b 3a2a"), { status: "mate", pv: ["G*2b", "3a2a"] });
});

test("玉方の持駒をなくした SFEN", () => {
  assert.equal(withoutDefenderHand("9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1"), "9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN 1");
  assert.equal(withoutDefenderHand("9/9/9/9/4k4/9/9/9/9 b 2r2b 1"), "9/9/9/9/4k4/9/9/9/9 b - 1");
});

test("エンジンの答えから確定した不合格だけを決める", () => {
  const sfen = "9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1";
  const calls = [];
  const fake = (answers) => (input, options) => { calls.push([input, options.maxLen]); return answers.shift(); };
  // 持駒なしでも上限以内に詰まない → 詰まない
  assert.equal(engineVerdict(sfen, 7, 7, fake([{ status: "nomate", pv: [] }])), "no-mate");
  assert.equal(calls[0][0].includes(" RGN "), true);
  assert.equal(calls[0][1], 7);
  // 持駒なしで詰み、持駒ありで基準より短く詰む → 短い詰み
  calls.length = 0;
  assert.equal(engineVerdict(sfen, 7, 7, fake([{ status: "mate", pv: ["a", "b", "c"] }, { status: "mate", pv: ["a", "b", "c", "d", "e"] }])), "shorter-mate");
  assert.equal(calls[1][1], 5);
  // 時間切れ・上限内に短い詰みなし → 決めない（通常の探索に任せる）
  assert.equal(engineVerdict(sfen, 7, 7, fake([{ status: "timeout", pv: [] }, { status: "nomate", pv: [] }])), null);
  assert.equal(engineVerdict(sfen, 7, 7, null), null);
});

test("専用エンジンで上限つきの詰みを解く", { skip }, async () => {
  const engine = new MateEngine({ hashMb: 64 });
  try {
    // 平成28年度看寿賞短編賞 上谷直希作。エンジンは合駒をすべて数えるので9手（アプリの解図器は無駄合を数えず7手）
    const award = "2l6/3RS4/B1nSp4/3k1+p3/9/1s2P4/9/9/K8 b RSb4g3n3l15p 1";
    assert.equal((await engine.mate(award, { timeoutMs: 5000, maxLen: 7 })).status, "nomate");
    const nine = await engine.mate(award, { timeoutMs: 5000, maxLen: 9 });
    assert.equal(nine.status, "mate");
    assert.equal(nine.pv.length, 9);
    const five = "9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1";
    assert.equal((await engine.mate(five, { timeoutMs: 3000, maxLen: 3 })).status, "nomate");
    assert.deepEqual((await engine.mate(five, { timeoutMs: 3000, maxLen: 5 })).pv, ["N*1d", "2b3a", "R*2a", "3a2a", "G*2b"]);
    // 攻方の玉が無い局面も解ける
    assert.equal((await engine.mate("9/9/9/9/4k4/9/9/9/9 b P 1", { timeoutMs: 1000 })).status, "nomate");
    const solve = composeEngineSolve(null, {}, engine);
    const probe = await solve({ sfen: five, maxPly: 5, timeoutMs: 2000 });
    assert.equal(probe.engineName, "KomoringHeights");
    assert.equal(probe.pv.length, 5);
  } finally { await engine.close(); }
});

test("作業スレッドから同期で専用エンジンを使える", { skip }, async () => {
  const code = `
    const { parentPort } = require("node:worker_threads");
    import(${JSON.stringify(new URL("../lib/tsume-mate-engine-sync.mjs", import.meta.url).href)}).then(({ createSyncMateCheck }) => {
      const check = createSyncMateCheck({ hashMb: 64 });
      // 最初の要求まで時間が空いても答える
      const start = Date.now(); while (Date.now() - start < 300) {}
      const a = check("9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1", { timeoutMs: 3000, maxLen: 5 });
      const b = check("9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1", { timeoutMs: 3000, maxLen: 3 });
      check.close(); parentPort.postMessage([a.status, a.pv.length, b.status]);
    });`;
  const result = await new Promise((resolve, reject) => { const worker = createMateWorker(code, { eval: true }); worker.once("message", resolve); worker.once("error", reject); });
  assert.deepEqual(result, ["mate", 5, "nomate"]);
});

test("terminating mate workers reaps every KomoringHeights child on macOS", { skip: skip || process.platform !== "darwin" }, async () => {
  const code = `
    const { parentPort } = require("node:worker_threads");
    import(${JSON.stringify(new URL("../lib/tsume-mate-engine-sync.mjs", import.meta.url).href)}).then(({ createSyncMateCheck }) => {
      const check = createSyncMateCheck({ hashMb: 64 });
      const result = check("9/4n1pk1/5s3/7G1/9/9/4R4/9/K8 b RGN2b2g3s2n4l17p 1", { timeoutMs: 2000, maxLen: 5 });
      parentPort.postMessage(result.status);
      setInterval(() => {}, 1000);
    });`;
  const children = () => execFileSync("/bin/ps", ["-axo", "pid=,ppid=,stat=,ucomm="], { encoding: "utf8" })
    .trim().split("\n").map(line => line.trim().split(/\s+/))
    .filter(([, ppid, , name]) => Number(ppid) === process.pid && name === "KomoringHeights");
  const before = new Set(children().map(([pid]) => pid));
  for (let i = 0; i < 8; i += 1) {
    const worker = createMateWorker(code, { eval: true });
    try {
      assert.deepEqual(await once(worker, "message"), ["mate"]);
      assert.ok(children().some(([pid, , state]) => !before.has(pid) && !state.startsWith("Z")));
    } finally {
      await worker.terminate();
    }
  }
  const remaining = () => children().filter(([pid]) => !before.has(pid));
  for (let i = 0; i < 30 && remaining().length; i += 1) await setTimeout(100);
  assert.deepEqual(remaining(), []);
});
