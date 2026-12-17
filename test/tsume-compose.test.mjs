import test from "node:test";
import assert from "node:assert/strict";
import { Position } from "tsshogi";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { analyzeThreePly, canonicalKey, composeOnce, condition7Approved, condition15Approved, createRng, finalizeProblem, isPlainCompose, needsComposeReview, problemFromSfen, rescore, scoreProblem, simplifyPieces, toSfen } from "../lib/tsume-compose.mjs";
import { analyzeLong, backwardCandidates, composeBackward, composeLongOnce, finalizeLong, rescoreLong } from "../lib/tsume-compose-long.mjs";
import { runGenerateWorker, TsumeComposeIdle } from "../lib/tsume-compose-idle.mjs";
import { mixedCandidate, onePlyCandidate } from "../lib/tsume-compose-motifs.mjs";
import { validateMatePv } from "../lib/tsume-solver.mjs";

const problem = (rows, hand) => ({ board: new Map(Object.entries(rows)), hand });

// 2026-11-20: 最低限の効き駒（格下げ）と盤面の形・手順の妙の加点で、1・3手詰の局面と採点が変わったため期待値を更新
test("固定 seed の候補は基準どおりの局面・手順・採点を返す", () => {
  for (const [ply, count, seed, expected] of [
    // 2026-11-27: 無駄合を手数に数えない・変化の駒余りの許容・紛れを作る玉方の駒を残す変更で、1・5手詰の結果が変わった。
    // 新しい結果はすべて解図器 2.0.0 で指定手数ちょうどの詰みを確認した（5手詰の1問は詰め上がりに無駄合だけが残る型）。
    // 2026-12-01: １手詰は玉の周囲に駒が集まる候補を作り、１手専用の難しさで整える。
    [1, 1500, 4121, "5091e092291e1957c00ec46167ac35762ee0dac85c1edc6894bb04a8d2067eaa"],
    // 2026-12-13: 3手・5手詰にパズル構造テンプレートと新採点（盤上駒移動収束・引き離れ手・非単純紛れ・初手駒取り厳格化等）を導入。
    [3, 1500, 4123, "462ce84e9f7e53a2d0753f7d1af201f605a190a51b5a3e75fa273b7edd6da058"],
    [5, 200, 4125, "1bbcc146e28fcafd4c6db4d53d68bebcaa09a15eeafa6f3505beb32b1843bd31"],
  ]) {
    const rng = createRng(seed), stats = {}, outcomes = [];
    for (let i = 0; i < count; i += 1) {
      const item = ply === 3 ? composeOnce(rng, stats, { candidate: mixedCandidate })
        : composeLongOnce(rng, ply, stats, { nodeLimit: 60_000, ...(ply === 1 ? { candidate: onePlyCandidate } : {}) });
      if (ply === 5 && item) assert.equal(validateMatePv(item.sfen, item.solution, { maxPly: ply }).distance, ply);
      outcomes.push(item ? [item.key, item.sfen, item.solution, item.score] : null);
    }
    assert.equal(createHash("sha256").update(JSON.stringify(outcomes)).digest("hex"), expected, `${ply}手詰`);
    assert.equal(stats.candidates, count);
  }
});

test("並列生成は候補を統合し、停止要求で中断する", async () => {
  const result = await runGenerateWorker({ ply: 3, seconds: 1, seed: 9003, sources: [], limit: 20 });
  assert.ok(result.stats.candidates > 0);
  assert.ok(result.candidates.length <= 20);
  assert.equal(new Set(result.candidates.map((item) => item.key)).size, result.candidates.length);
  const controller = new AbortController();
  const running = runGenerateWorker({ ply: 5, seconds: 10, seed: 9005, sources: [], limit: 20 }, controller.signal);
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(running, { name: "AbortError" });
});

test("3手詰を必須条件つきで判定する", () => {
  // 収録第1問を、攻方の玉なし（詰将棋の正式な形）に戻して判定し直す
  const item = JSON.parse(readFileSync(new URL("../data/tsume-composed-3.json", import.meta.url), "utf8")).problems[0];
  const p = problemFromSfen(item.sfen);
  const result = analyzeThreePly(Position.newBySFEN(toSfen(p)));
  assert.equal(result.ok, true);
  assert.deepEqual(result.pv, item.solution);
  // 攻方の玉を隅に置いても、アプリの解図器と同じ結論になる
  const final = finalizeProblem(p, result);
  assert.ok(final);
  assert.match(final.sfen.split(" ")[0], /K/);
});

test("打つだけで捨て駒のない手順は人が確認する", () => {
  // ▲１三金打 △２一玉 ▲３一金打 は打つだけで詰む
  const p = problem({ "1,1": "g", "4,2": "+S", "2,2": "k", "2,3": "b", "2,4": "G" }, ["g", "g"]);
  const result = analyzeThreePly(Position.newBySFEN(toSfen(p)));
  assert.equal(result.ok, true);
  assert.equal(needsComposeReview([result.first, result.reply, result.final]), true);
  const candidate = { sfen: toSfen(p), solution: result.pv, condition15Review: true };
  assert.equal(condition15Approved(candidate), false);
  candidate.condition15Approval = { sfen: candidate.sfen, solution: [...candidate.solution] };
  assert.equal(condition15Approved(candidate), true);
  assert.equal(condition15Approved({ ...candidate, solution: ["changed"] }), false);
});

test("初手の持駒を捨て、3手目に持駒を打って詰ます手順は許容する", () => {
  const sfen = "6k2/5n1+p1/6S2/3N4+P/9/9/9/9/9 b GN2r2b3g3sn4l16p 1";
  const result = analyzeThreePly(Position.newBySFEN(sfen));
  assert.equal(result.ok, true);
  assert.deepEqual(result.pv, ["N*2c", "2b2c", "G*3b"]);
  assert.equal(needsComposeReview([result.first, result.reply, result.final]), false);
});

test("5手詰でも駒打ちだけの捨て駒を許容する", () => {
  const sfen = "5k3/5n1+p1/6S2/3N4+P/9/9/9/9/9 b GSN2r2b3g2sn4l16p 1";
  const result = analyzeLong(Position.newBySFEN(sfen), 5);
  assert.equal(result.ok, true);
  assert.deepEqual(result.pv, ["S*5b", "4a3a", "N*2c", "2b2c", "G*3b"]);
  assert.equal(needsComposeReview(result.moves), false);
});

test("単調な近接王手と駒打ちは除外し、捨て駒は除外しない", () => {
  const item = { sfen: "9/5S1k1/7s1/7NG/8R/9/9/9/K8 b Gr2b2g2s3n4l18p 1", solution: ["1d1c", "2b1a", "G*2b"] };
  assert.equal(isPlainCompose(item.sfen, item.solution), true);
  assert.equal(rescore(item), null);
  const sacrifice = "6k2/5n1+p1/6S2/3N4+P/9/9/9/9/9 b GN2r2b3g3sn4l16p 1";
  assert.equal(isPlainCompose(sacrifice, ["N*2c", "2b2c", "G*3b"]), false);
});

test("5手詰の選定でも単調な近接王手と駒打ちを除外する", () => {
  const item = { sfen: "9/9/6k1g/9/7G1/5L3/9/9/K8 b B2G2rb4s4n3l18p 1", solution: ["B*4b", "3c2b", "G*3c", "2b1a", "G*2b"] };
  assert.equal(isPlainCompose(item.sfen, item.solution), true);
  assert.equal(rescoreLong(item, 5), null);
});

test("5手詰の選定前に局面を再判定する", () => {
  const item = JSON.parse(readFileSync(new URL("../data/tsume-composed-5.json", import.meta.url), "utf8")).problems[0];
  const p = problemFromSfen(item.sfen);
  const analysis = analyzeLong(Position.newBySFEN(toSfen(p)), 5);
  assert.equal(analysis.ok, true);
  assert.deepEqual(analysis.pv, item.solution);
  const checked = rescoreLong({ ...item, solution: ["bad"], pieces: 100 }, 5);
  assert.ok(checked);
  assert.deepEqual(checked.solution, item.solution);
  assert.notEqual(checked.pieces, 100);
  assert.equal(rescoreLong(item, 3), null);
});

test("整える途中経過を残し、次の回はその局面と確定した失敗から続けても同じ作品になる", () => {
  const item = JSON.parse(readFileSync(new URL("../data/tsume-composed-5.json", import.meta.url), "utf8")).problems[0];
  const problem = problemFromSfen(item.sfen);
  problem.board.set("9,7", "P"); // 詰みに関係しない駒を足し、整える段で取り除かせる
  const padded = { sfen: toSfen(problem) };
  const fresh = rescoreLong(padded, 5);
  assert.ok(fresh);
  const state = { sfen: null, failed: [] };
  const first = rescoreLong(padded, 5, { polishState: state });
  assert.equal(first.sfen, fresh.sfen);
  assert.ok(state.sfen, "整えた局面を残す");
  assert.ok(!problemFromSfen(state.sfen).board.has("9,7"), "足した駒は取り除かれている");
  // 続きから行う: 残した局面と失敗の一覧を使い、同じ作品になる
  const resumed = rescoreLong(padded, 5, { polishState: { sfen: state.sfen, failed: [...state.failed] } });
  assert.equal(resumed.sfen, fresh.sfen);
  assert.deepEqual(resumed.solution, fresh.solution);
});

test("成駒は金で足りるなら金にし、さらに同じ詰み筋で成り立つ弱い駒にする（格下げ）", () => {
  const p = problemFromSfen('7kg/8r/4+S1pG1/9/7L1/9/9/9/9 b Gr2bg3s4n3l17p 1');
  const analyze = position => analyzeThreePly(position, {details:false});
  const simplified = simplifyPieces(p, analyze);
  // 成銀→金（従来の格下げ）のあと、金→銀でも同じ詰み筋なので銀にする（最低限の効き駒、2026-11-20）
  assert.equal(simplified.problem.board.get('5,3'), 'S');
  assert.equal(analyze(Position.newBySFEN(toSfen(simplified.problem))).ok, true);
  const invalid = problem({ '4,2':'+S', '2,2':'k', '2,3':'b', '2,4':'G' }, ['g']);
  assert.equal(simplifyPieces(invalid, analyze).problem.board.get('4,2'), '+S');
});

test("1手詰がある局面は不採用", () => {
  const result = analyzeThreePly(Position.newBySFEN(toSfen(problem({ "5,1": "k", "5,3": "P" }, ["g"]))));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "mate-in-1");
});

test("玉方は残りの駒をすべて持駒にする", () => {
  assert.equal(toSfen(problem({ "5,1": "k", "5,3": "P" }, ["g"])), "4k4/9/4P4/9/9/9/9/9/9 b G2r2b3g4s4n4l17p 1");
});

test("左右反転した局面は同じ問題として扱う", () => {
  assert.equal(canonicalKey(problem({ "2,1": "k", "2,3": "G" }, ["s"])), canonicalKey(problem({ "8,1": "k", "8,3": "G" }, ["s"])));
});

test("逆算候補は解析前に鏡像込みで重複除去する", () => {
  const base = problemFromSfen(JSON.parse(readFileSync(new URL("../data/tsume-composed-5.json", import.meta.url), "utf8")).problems[0].sfen);
  const keys = new Set(backwardCandidates(base).map(canonicalKey));
  const stats = {};
  assert.deepEqual(composeBackward(base, 7, stats, { seen: keys }), []);
  assert.equal(stats.duplicate, stats.candidates);
  assert.ok(stats.duplicate > 0);
  const capped = {};
  assert.deepEqual(composeBackward(base, 7, capped, { seen: keys, seenLimit: keys.size }), []);
  assert.equal(capped.candidates, undefined);
});

test("生成の期限を過ぎた候補は重い確定処理を始めない", () => {
  const base = problemFromSfen(JSON.parse(readFileSync(new URL("../data/tsume-composed-5.json", import.meta.url), "utf8")).problems[0].sfen);
  assert.equal(finalizeLong(base, 5, { pv: [] }, { deadline: Date.now() - 1 }), null);
});

test("長手数への逆算には検証済みの短手数作品だけを使う", () => {
  const rows = [{ sfen: "verified", verifiedStatus: "verified", matePly: 5 }, { sfen: "rejected", verifiedStatus: "rejected", matePly: 5 }];
  const store = { list: () => rows };
  const idle = new TsumeComposeIdle({ stateFile: "/private/tmp/tsume-compose-test-nonexistent.json", store, verify: () => {} });
  assert.deepEqual(idle.sources(7), ["verified"]);
});

test("自動作成した問題は唯一解・駒余りなしで、アプリの解図器とも一致する", () => {
  const rng = createRng(7), made = [];
  for (let i = 0; i < 6000 && made.length < 1; i += 1) { const item = composeOnce(rng); if (item) made.push(item); }
  assert.ok(made.length >= 1);
  for (const item of made) {
    const checked = validateMatePv(item.sfen, item.solution, { maxPly: 3 });
    assert.equal(checked.valid, true);
    assert.doesNotMatch(checked.finalSfen.split(" ")[2], /[A-Z]/, "攻方の持駒が余らない");
    assert.equal(item.labels.length, 3);
  }
});

// 2026-11-27 ユーザー判断: 変化の駒余りは詰将棋の慣習どおり許容し、キズとして −1（3手詰 1.7.0・長手数 1.6.0）
test("変化で駒余りの詰みしかない応手がある局面は、キズ（−1）として採用（合駒を取らずに詰む例）", () => {
  // 第160問の旧版: ▲４一飛打に△３一合なら▲１二馬で香が余って詰む
  const p = problem({ "2,1": "k", "1,3": "s", "3,4": "+B", "2,4": "N" }, ["r", "l"]);
  const result = analyzeThreePly(Position.newBySFEN(toSfen(p)));
  assert.equal(result.ok, true);
  assert.equal(result.leftoverVariation, true);
  assert.equal(result.condition7Review, false);
  const scored = scoreProblem(p, result);
  assert.equal(scored.points["変化の駒余り"], -1);
  assert.ok(scored.tags.includes("変化の駒余り"));
});

test("駒余りの合駒の例外は確認不要になった（旧来の承認記録も引き続き照合できる）", () => {
  const sfen = "7k1/7B1/5gsR1/9/8B/9/9/9/9 b r3g3s4n4l18p 1";
  const result = analyzeThreePly(Position.newBySFEN(sfen));
  assert.equal(result.ok, true);
  assert.equal(result.condition7Review, false);
  const candidate = { sfen, solution: result.pv, condition7Review: true };
  assert.equal(condition7Approved(candidate), false);
  candidate.condition7Approval = { sfen, solution: [...result.pv] };
  assert.equal(condition7Approved(candidate), true);
  assert.equal(condition7Approved({ ...candidate, sfen: "changed" }), false);
});

test("作品は本手順どおりに指すと、玉方も保存済みの本手順で応じる", async () => {
  const { composedMainLineResponse } = await import("../lib/tsume-playback.mjs");
  const sfen = "8g/5+S1k1/7b1/7G1/9/9/9/9/K8 b 2G2rb3s4n4l18p 1";
  const problem = { id: "c", sfen, attacker: "black", matePly: 3, solution: ["G*1c", "2b2a", "G*3a"], verifiedStatus: "verified", conditions: { composed: true } };
  const position = Position.newBySFEN(sfen);
  position.doMove(position.createMoveByUSI("G*1c"));
  assert.equal(composedMainLineResponse(problem, position.sfen, ["G*1c"])?.move, "2b2a");
  assert.equal(composedMainLineResponse({ ...problem, conditions: {} }, position.sfen, ["G*1c"]), null);
  assert.equal(composedMainLineResponse(problem, position.sfen, ["G*3c"]), null);
});
