import test from "node:test";
import assert from "node:assert/strict";
import { buildPosition, createRng } from "../lib/tsume-compose.mjs";
import { BACKWARD_ORDER, analyzeLong, backwardArtScore, composeBackward } from "../lib/tsume-compose-long.mjs";
import { designFinish, openNeighbours, seedsFromFinish } from "../lib/tsume-compose-shapes.mjs";
import { runComposePipeline } from "../lib/tsume-compose-pipeline.mjs";
import { TsumeComposeIdle, prioritizeSources } from "../lib/tsume-compose-idle.mjs";
import { PIPELINE_VERSION } from "../lib/tsume-compose-pipeline.mjs";

test("設計した詰め上がりは攻方の駒が狙いの枚数以内で、戻した1手詰は唯一の詰み手がその手になる", () => {
  const rng = createRng(3), limits = { lone: 1, simple: 2, mono: 4 };
  let seeds = 0;
  for (let i = 0; i < 400 && seeds < 5; i += 1) {
    const finish = designFinish(rng);
    if (!finish) continue;
    const attackers = [...finish.board.values()].filter((piece) => piece !== "k" && piece === piece.toUpperCase());
    assert.ok(attackers.length <= limits[finish.kind]);
    if (finish.kind === "mono") assert.equal(new Set(attackers).size, 1);
    for (const seed of seedsFromFinish(finish)) {
      const result = analyzeLong(buildPosition(seed), 1, { exact: true, minPly: 1 });
      assert.ok(result.ok);
      assert.deepEqual(result.pv, seed.solution);
      seeds += 1;
    }
  }
  assert.ok(seeds >= 5, `種が少ない（${seeds}）`);
});

test("玉の隣の空き升を数える", () => {
  assert.equal(openNeighbours({ board: new Map([["1,1", "k"], ["1,2", "g"]]), hand: [] }), 2);
  assert.equal(openNeighbours({ board: new Map([["5,5", "k"]]), hand: [] }), 8);
});

test("逆算の候補の加点の見込み: 限定打・引き手・同じ駒で追う・中合・駒が消える", () => {
  const problem = { board: new Map([["1,1", "k"], ["2,3", "G"]]), hand: [] };
  const board = new Map([["1,1", "k"], ["2,3", "G"]]);
  assert.equal(backwardArtScore(problem, { board, hand: ["r"], prefix: ["R*1e", "1a2a"], backwardKind: "king-escape" }), 3);
  assert.equal(backwardArtScore(problem, { board, hand: ["g"], prefix: ["G*1b", "1a2a"], backwardKind: "king-escape" }), 0);
  // 引き・離れ手（2b→2c は玉1aから離れつつ後ろ引き +3）
  assert.equal(backwardArtScore(problem, { board, hand: [], prefix: ["2b2c", "1a2a"], backwardKind: "king-escape" }), 3);
  // 足した王手で 3c→2c と動いた駒が、元の作品の初手（2c2b）でまた動く
  assert.equal(backwardArtScore(problem, { board, hand: [], prefix: ["3c2c", "1a2a"], backwardKind: "king-escape" }, "2c2b"), 2);
  assert.equal(backwardArtScore(problem, { board, hand: [], prefix: ["3c2c", "1a2a"], backwardKind: "king-escape" }, "G*2b"), 0);
  assert.equal(backwardArtScore(problem, { board, hand: [], prefix: ["R*1i", "P*1e"], backwardKind: "interposition" }), 6);
  const grown = new Map([...board, ["3,1", "s"]]);
  assert.equal(backwardArtScore(problem, { board: grown, hand: [], prefix: ["2c2b", "3a2b"], backwardKind: "capture" }), 3);
});

test("逆算は加点の見込み順に調べ、旧い並びで途中まで調べた元の作品は旧い並びのまま続ける", () => {
  const source = { board: new Map([["1,1", "k"], ["1,3", "S"], ["2,3", "G"]]), hand: [] };
  const fresh = { cursor: 0 };
  composeBackward(source, 3, {}, { progress: fresh, nodeLimit: 2000, deadline: Date.now() + 2000, deferFinalization: true, maxDeferred: 1 });
  assert.equal(fresh.order, BACKWARD_ORDER);
  const legacy = { cursor: 1 };
  composeBackward(source, 3, {}, { progress: legacy, nodeLimit: 2000, deadline: Date.now() + 2000, deferFinalization: true, maxDeferred: 1 });
  assert.equal(legacy.order, undefined);
});

test("7・9手詰の候補づくりは時間の一部を詰め上がりの設計に使い、出来た候補を最終確認の待ちに入れる", () => {
  const calls = [];
  const shape = (rng, ply, stats, { onDeferred }) => {
    calls.push(ply);
    onDeferred({ key: `shape-${calls.length}`, sfen: "8k/9/9/9/9/9/9/9/9 b - 1", solution: ["G*1b"], matePly: ply, method: "shape", shape: "mono", backwardKind: "sacrifice" });
    if (calls.length >= 3) throw Object.assign(new Error("stop"), { stop: true });
  };
  assert.throws(() => runComposePipeline({ ply: 7, seconds: 5, seed: 1, sources: [] }, () => {}, { shape }), /stop/);
  assert.deepEqual(calls, [7, 7, 7]);
  const none = [];
  runComposePipeline({ ply: 11, seconds: 0.05, seed: 1, sources: [] }, () => {}, { shape: () => none.push(1) });
  assert.equal(none.length, 0);
});

test("詰め上がりの形の加点がある作品を元にした逆算を先に回す（並びは保つ）", () => {
  assert.deepEqual(prioritizeSources(["a", "b", "c", "d"], ["d", "b"]), ["b", "d", "a", "c"]);
  assert.deepEqual(prioritizeSources(["a", "b"]), ["a", "b"]);
  // 段に分けると、先の段から順に（各段の中は元の並び）
  assert.deepEqual(prioritizeSources(["a", "b", "c", "d", "e"], [["d"], ["e", "b", "d"]]), ["d", "b", "e", "a", "c"]);
  assert.deepEqual(prioritizeSources(["a", "b"], [[], []]), ["a", "b"]);
});

test("同じ手順の作品が出題中の逆算元は外し、11手以上は形のタグ付き→出題中の作品→素材の順に回す", () => {
  const problem = (sfen, matePly, solution, tags = []) => ({ sfen, matePly, solution, verifiedStatus: "verified", conditions: { tags } });
  const problems = [
    problem("S1", 9, ["a", "b", "c", "d", "e", "f", "g", "h", "i"]),
    problem("S2", 9, ["j", "k", "l", "m", "n", "o", "p", "q", "r"], ["一色詰"]),
    problem("S3", 9, ["7a8b", "x", "y", "z", "w", "v", "u", "t", "s"]),
    // S1 の手順を3手目以降に持つ11手詰と、S3 の鏡像の手順を持つ11手詰が出題中
    problem("C1", 11, ["1", "2", "a", "b", "c", "d", "e", "f", "g", "h", "i"]),
    problem("C3", 11, ["1", "2", "3a2b", "x", "y", "z", "w", "v", "u", "t", "s"]),
  ];
  const store = { list: ({ matePly, offset = 0 }) => offset ? [] : problems.filter((item) => matePly === undefined || item.matePly === matePly) };
  const idle = new TsumeComposeIdle({ stateFile: "/nonexistent/idle.json", store, verify: async () => ({}) });
  idle.state.generationWork = { 9: { version: PIPELINE_VERSION, shards: [{ materials: [{ sfen: "M1", solution: ["m"] }, { sfen: "M2", solution: ["a", "b", "c", "d", "e", "f", "g", "h", "i"] }] }] } };
  assert.deepEqual(idle.sources(11), ["S2", "M1"]);
  assert.deepEqual(idle.sourceTiers(11), [["S2"], ["S1", "S2", "S3"]]);
  assert.deepEqual(prioritizeSources(["M1", "S2"].reverse(), idle.sourceTiers(11)), ["S2", "M1"]);
  assert.deepEqual(idle.sourceTiers(9), []);
});
