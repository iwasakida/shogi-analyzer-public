import test from "node:test";
import assert from "node:assert/strict";
import { buildPosition, canonicalKey, problemFromSfen, toSfen } from "../lib/tsume-compose.mjs";
import { analyzeLong, backwardCandidates, captureBackwardCandidates, composeBackward, moveBackwardCandidates, quietBackwardCandidates, scoreLong } from "../lib/tsume-compose-long.mjs";
import { analyzeTechniques } from "../lib/tsume-compose-techniques.mjs";

const seed = problemFromSfen("4k4/2Gb1r3/1G7/5N3/6N2/9/9/9/8K b Grbg4s2n4l18p 1");
const original = problemFromSfen("3k5/3b1r3/1G7/5N3/6N2/9/9/9/8K b 2Grbg4s2n4l18p 1");
const blockSeed = { board: new Map([["1,1", "k"], ["1,2", "g"], ["1,4", "R"], ["3,2", "G"]]), hand: [] };
const state = (sfen) => sfen.split(" ").slice(0, 3).join(" ");

test("玉を逃がす逆算で既存の5手詰を再構成し、唯一解を確認する", () => {
  const candidates = quietBackwardCandidates(seed);
  const candidate = candidates.find(item => canonicalKey(item) === canonicalKey(original));
  assert.ok(candidate);
  assert.equal(candidate.backwardKind, "king-escape");
  assert.deepEqual(candidate.prefix, ["G*7b", "6a5a"]);
  const result = analyzeLong(buildPosition(candidate), 5);
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(result.pv, ["G*7b", "6a5a", "3e4c", "4b4c", "G*5b"]);
});

test("新しい逆算は合法な王手と玉の移動・合駒で元の盤面と持駒に戻る", () => {
  const kinds = new Set();
  for (const problem of [seed, blockSeed]) {
    const candidates = quietBackwardCandidates(problem);
    assert.ok(candidates.length > 0 && candidates.length <= 64);
    assert.equal(new Set(candidates.map(canonicalKey)).size, candidates.length);
    for (const candidate of candidates) {
      kinds.add(candidate.backwardKind);
      const position = buildPosition(candidate);
      const first = position.createMoveByUSI(candidate.prefix[0]);
      assert.ok(position.isValidMove(first));
      position.doMove(first);
      assert.equal(position.checked, true);
      const reply = position.createMoveByUSI(candidate.prefix[1]);
      assert.ok(position.isValidMove(reply));
      assert.ok(!reply.capturedPieceType);
      position.doMove(reply);
      assert.equal(state(position.sfen), state(toSfen(problem)));
    }
  }
  assert.deepEqual([...kinds].sort(), ["interposition", "king-escape"]);
});

test("時間制限と候補上限を守り、従来型の直後にも新しい型を探索する", () => {
  assert.deepEqual(quietBackwardCandidates(seed, { deadline: Date.now() - 1 }), []);
  assert.ok(quietBackwardCandidates(seed, { limit: 2 }).length <= 2);
  const all = backwardCandidates(seed);
  assert.equal(all[0].prefix, undefined);
  assert.ok(all[1].prefix);
});

// 他の候補は既探索扱いにし、最終照合までの経路を固定入力で検証する。
test("新しい逆算も不要駒除去と独立解図器の照合を経て候補になる", () => {
  const key = canonicalKey(original), stats = {};
  const seen = new Set(backwardCandidates(seed).map(canonicalKey).filter(value => value !== key));
  const made = composeBackward(seed, 5, stats, { seen, nodeLimit: 60_000 });
  assert.ok(made.length > 0, JSON.stringify(stats));
  assert.equal(made[0].backwardKind, "king-escape");
  assert.equal(made[0].solution.length, 5);
  assert.ok(stats["accepted-king-escape"] > 0);
});

// 2三飛不成（歩を取る空き王手）、同桂（3三の角を取る）、1二歩、同玉、1三桂成、1一玉、2二成桂まで7手詰。
const captureWork = "7nk/7R1/6Bp1/9/7N1/9/9/9/9 b rb4g4s2n4l17p 1";
const captureSource = problemFromSfen("8k/9/6nR1/9/7N1/9/9/9/9 b Prb4g4s2n4l16p 1");

test("駒取り型の逆算は、玉以外の駒が攻方の駒を取って元の局面に戻る", () => {
  const candidates = captureBackwardCandidates(captureSource);
  assert.ok(candidates.length > 0 && candidates.length <= 48);
  for (const candidate of candidates) {
    assert.equal(candidate.backwardKind, "capture");
    const position = buildPosition(candidate);
    position.doMove(position.createMoveByUSI(candidate.prefix[0]));
    assert.equal(position.checked, true);
    const reply = position.createMoveByUSI(candidate.prefix[1]);
    assert.ok(position.isValidMove(reply) && reply.capturedPieceType);
    assert.notEqual(position.board.at(reply.from).type, "king");
    position.doMove(reply);
    assert.equal(state(position.sfen), state(toSfen(captureSource)));
  }
  const hit = candidates.find((item) => canonicalKey(item) === canonicalKey(problemFromSfen(captureWork)));
  assert.deepEqual(hit?.prefix, ["2b2c", "2a3c"]);
  // 既存の探索位置の番号を変えないよう、駒取り型は候補列の末尾に並ぶ
  const all = backwardCandidates(captureSource), after = moveBackwardCandidates(captureSource).length;
  assert.deepEqual(all.slice(all.length - after - candidates.length, all.length - after).map(canonicalKey), candidates.map(canonicalKey));
});

test("移動合・玉の駒取り型の逆算は、玉方が取らずに動くか、玉が駒を取って元の局面に戻り、候補列の末尾に並ぶ", () => {
  // 5手詰の元から、3三馬が1一の飛を取って王手し、玉が取る（駒を取りながら捨てる）7手詰ができる。
  const source = problemFromSfen("7lk/9/9/9/7+R1/9/9/9/K8 b R2P2b4g4s4n3l16p 1");
  const candidates = moveBackwardCandidates(source);
  assert.ok(candidates.length > 0 && candidates.length <= 48);
  for (const candidate of candidates) {
    assert.ok(["move-interposition", "king-capture"].includes(candidate.backwardKind));
    const position = buildPosition(candidate);
    position.doMove(position.createMoveByUSI(candidate.prefix[0]));
    assert.equal(position.checked, true);
    const reply = position.createMoveByUSI(candidate.prefix[1]);
    assert.ok(position.isValidMove(reply));
    const king = position.board.at(reply.from).type === "king";
    assert.equal(king, candidate.backwardKind === "king-capture");
    assert.equal(Boolean(reply.capturedPieceType), king);
    position.doMove(reply);
    assert.equal(state(position.sfen), state(toSfen(source)));
  }
  const hit = candidates.find((item) => canonicalKey(item) === canonicalKey(problemFromSfen("7lr/8k/6+B2/9/7+R1/9/9/9/9 b 2Pb4g4s4n3l16p 1")));
  assert.deepEqual(hit?.prefix, ["3c1a", "1b1a"]);
  assert.ok(hit);
  assert.equal(analyzeLong(buildPosition(hit), 7).ok, true);
  const all = backwardCandidates(source);
  assert.deepEqual(all.slice(-candidates.length).map(canonicalKey), candidates.map(canonicalKey));
});

test("駒取り型の逆算から、打歩詰めを不成で避ける7手詰を作り、手筋と採点で評価する", () => {
  const all = backwardCandidates(captureSource), key = canonicalKey(problemFromSfen(captureWork)), stats = {};
  const made = composeBackward(captureSource, 7, stats, { progress: { cursor: all.findIndex((item) => canonicalKey(item) === key) }, maxDeferred: 1, deferFinalization: true, nodeLimit: 200_000 });
  assert.equal(made[0]?.key, key, JSON.stringify(stats));
  assert.deepEqual(made[0].solution.slice(0, 6), ["2b2c", "2a3c", "P*1b", "1a1b", "2e1c+", "1b1a"]);
  const result = analyzeLong(buildPosition(problemFromSfen(captureWork)), 7), score = scoreLong(problemFromSfen(captureWork), result);
  assert.ok(score.tags.includes("取った駒を打つ") && !score.tags.includes("初手駒取り"));
  assert.equal(score.points["盤面の密度"], 0);
  // 手筋の判定は保存形式と同じく攻方玉を置いた局面で行う
  assert.ok(analyzeTechniques(captureWork.replace("/9 b", "/K8 b"), result.pv).tags.includes("打歩詰め回避の不成"));
});
