import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMove, isQuietMove, screenPosition, judgeCandidate, discoveryDepth, distractorCandidates,
  judgeKoushuAnswer, themeTags, difficultyOf, firstImpression, koushuMotifs, decorateKoushu, KOUSHU_RULES, KOUSHU_VERSION, isDefensivePawn, createsMateThreat,
} from "../lib/koushu.mjs";
import { parseInfoLine } from "../lib/koushu-usi.mjs";
import { examinePosition, playableKoushu, recheckKoushuProblem, KOUSHU_BUDGET } from "../lib/koushu-generate.mjs";

import { assessKoushuLesson } from "../lib/koushu-lesson.mjs";
import { blackKingEscape, lessonEngine, whiteKingEscape } from "./fixtures/koushu-lesson.mjs";

const START = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
// 角交換後の局面（先手の手番、角を持ち合う）
const MIDDLE = "lnsgkg1nl/1r5s1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/7R1/LNSGKGSNL b Bb 5";
const cp = (value, extra = {}) => ({ type: "cp", value, ...extra });

test("classifyMove distinguishes quiet moves from captures, checks and promotions", () => {
  const push = classifyMove(START, "7g7f");
  assert.equal(push.capture, false);
  assert.equal(push.check, false);
  assert.equal(isQuietMove(push), true);
  const capture = classifyMove("lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 3", "8h2b+");
  assert.equal(capture.capture, true);
  assert.equal(capture.promote, true);
  assert.equal(isQuietMove(capture), false);
  const drop = classifyMove(MIDDLE, "B*5e");
  assert.equal(drop.drop, true);
  assert.equal(classifyMove(START, "1a1b"), null, "illegal moves are rejected");
});

test("screenPosition requires a quiet best move with a gap", () => {
  const sfen = MIDDLE;
  const ply = 40;
  const ok = screenPosition({ sfen, ply, lines: [{ score: cp(900), pv: ["2g2f"] }, { score: cp(500), pv: ["4i5h"] }] });
  assert.equal(ok.ok, true);
  assert.equal(screenPosition({ sfen, ply: 10, lines: [{ score: cp(900), pv: ["2g2f"] }, { score: cp(500), pv: ["4i5h"] }] }).reason, "opening");
  assert.equal(screenPosition({ sfen, ply, lines: [{ score: cp(900), pv: ["2g2f"] }, { score: cp(850), pv: ["4i5h"] }] }).reason, "gap");
  // 版3：優勢に届かない局面（形勢を保つだけの手）は一次選別で落とす
  assert.equal(screenPosition({ sfen, ply, lines: [{ score: cp(300), pv: ["2g2f"] }, { score: cp(100), pv: ["4i5h"] }] }).reason, "balance");
  assert.equal(screenPosition({ sfen, ply, lines: [{ score: { type: "mate", value: 5 }, pv: ["2g2f"] }, { score: cp(250), pv: ["4i5h"] }] }).reason, "score-type");
  assert.equal(screenPosition({ sfen, ply, lines: [{ score: cp(3000), pv: ["2g2f"] }, { score: cp(250), pv: ["4i5h"] }] }).ok, true);
});

test("judgeCandidate enforces gap, win-rate gap and hidden-ness", () => {
  const lines = [{ score: cp(1000), pv: ["2g2f"] }, { score: cp(299), pv: ["4i5h"] }, { score: cp(250), pv: ["6i7h"] }];
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines, discoveryDepth: 7 }).ok, true);
  // 版3：正解で優勢（+800）に届かなければ採らない
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines: [{ score: cp(600), pv: ["2g2f"] }, { score: cp(100), pv: ["4i5h"] }], discoveryDepth: 7 }).reason, "balance");
  // 版3：次善手でも優勢のままなら、正解だけが優勢を確保する手ではない
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines: [{ score: cp(1900), pv: ["2g2f"] }, { score: cp(850), pv: ["4i5h"] }], discoveryDepth: 7 }).reason, "alternative-score");
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines, discoveryDepth: 2 }).reason, "obvious");
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines: [lines[0], { score: cp(300), pv: ["4i5h"] }], discoveryDepth: 7 }).reason, "alternative-score");
  assert.equal(judgeCandidate({ sfen: MIDDLE, lines: [{ ...lines[0], score: cp(2100) }, ...lines.slice(1)], discoveryDepth: 7 }).ok, true);
});

test("discoveryDepth finds the first depth from which the best move stays the same", () => {
  assert.equal(discoveryDepth({ 1: "a", 2: "b", 3: "c", 4: "c", 5: "c" }, "c"), 3);
  assert.equal(discoveryDepth({ 1: "c", 2: "b", 3: "c" }, "c"), 3);
  assert.equal(discoveryDepth({ 1: "c", 2: "c" }, "c"), 1);
  assert.equal(discoveryDepth({ 1: "a", 2: "b" }, "c"), null, "the final best move must match");
});

test("distractorCandidates puts the shallow-search move first and skips the answer", () => {
  const items = distractorCandidates({ sfen: MIDDLE, bestMove: "2g2f", shallowMoves: ["4i5h", "6i7h"], playedMove: "3i4h", lines: [{ pv: ["2g2f"] }, { pv: ["9g9f"] }] });
  assert.deepEqual(items.slice(0, 2).map((item) => item.role), ["trap", "played"]);
  assert.ok(!items.some((item) => item.move === "2g2f"));
  assert.ok(items.some((item) => item.move === "6i7h" && item.role === "trap"), "remaining shallow moves come last");
});

test("judgeKoushuAnswer uses stored evaluations only", () => {
  const problem = { bestMove: "2g2f", bestScore: 400, gap: 300, pv: ["2g2f", "8c8d"], evaluated: { "4i5h": { score: 100, pv: ["4i5h", "8c8d"], role: "trap" } } };
  assert.equal(judgeKoushuAnswer(problem, "2g2f").status, "correct");
  const trap = judgeKoushuAnswer(problem, "4i5h");
  assert.equal(trap.status, "incorrect");
  assert.equal(trap.loss, 300);
  const unknown = judgeKoushuAnswer(problem, "9g9f");
  assert.equal(unknown.status, "incorrect");
  assert.equal(unknown.lowerBound, true);
  assert.equal(judgeKoushuAnswer(problem, "").status, "unanswered");
});

test("themeTags names pawn drops and king moves", () => {
  // 先手が 2四に歩を打つと、2三の後手の歩の前に打つ＝叩きの歩ではなく、相手の駒の前
  const sfen = "lnsgkgsnl/1r5b1/ppppppp1p/9/9/9/PPPPPPP1P/1B5R1/LNSGKGSNL b P 1";
  const tags = themeTags(sfen, "P*2d", {});
  assert.ok(tags.some((tag) => /歩/.test(tag)), tags.join());
  assert.ok(themeTags(START, "5i5h", { best: 0 }).includes("玉の早逃げ"));
  assert.ok(themeTags(START, "7g7f", { best: 0, mateThreat: true }).includes("詰めろ"));
});

test("difficultyOf grows with discovery depth and small gaps", () => {
  assert.equal(difficultyOf({ discoveryDepth: 5, gap: 900 }), "easy");
  assert.equal(difficultyOf({ discoveryDepth: 7, gap: 500 }), "normal");
  assert.equal(difficultyOf({ discoveryDepth: 11, gap: 300 }), "hard");
});

test("parseInfoLine reads multipv, bounds and pv", () => {
  const info = parseInfoLine("info depth 12 seldepth 18 score cp -35 upperbound multipv 2 nodes 100 nps 10 time 5 pv 7g7f 3c3d");
  assert.equal(info.depth, 12);
  assert.equal(info.multipv, 2);
  assert.deepEqual(info.score, { type: "cp", value: -35, bound: "upperbound" });
  assert.deepEqual(info.pv, ["7g7f", "3c3d"]);
  assert.equal(parseInfoLine("info string hello"), null);
  assert.equal(parseInfoLine("info depth 3 score mate + pv 2b8h+").score.value, 1);
});

test("examinePosition saves the lesson and two worse distractors", async () => {
  const { sfen, ply, source } = whiteKingEscape;
  const result = await examinePosition(lessonEngine(whiteKingEscape), { sfen, ply, source });
  assert.ok(result.problem, JSON.stringify(result));
  const problem = result.problem;
  assert.equal(problem.bestMove, whiteKingEscape.bestMove);
  assert.equal(problem.discoveryDepth, 5);
  assert.deepEqual(problem.choices, whiteKingEscape.choices);
  assert.ok(problem.choices.every((move) => problem.bestScore - problem.evaluated[move].score >= KOUSHU_RULES.minDistractorLoss));
  assert.equal(problem.source.playedBest, false);
  assert.deepEqual(problem.lesson, { kind: "king-escape", alternative: "G*6a" });
  assert.equal(playableKoushu([problem, { ...problem, version: 0 }]).length, 1);
  assert.ok(KOUSHU_BUDGET.mainMs > KOUSHU_BUDGET.screenMs);
});

test("examinePosition requires all three principal variations from the main search", async () => {
  const engine = lessonEngine(whiteKingEscape);
  const go = engine.go.bind(engine);
  engine.go = async (request) => {
    const result = await go(request);
    return request.movetime === KOUSHU_BUDGET.mainMs ? { ...result, lines: result.lines.slice(0, 2) } : result;
  };
  assert.deepEqual(await examinePosition(engine, whiteKingEscape), { reason: "lines", stage: "main" });
});

test("mate threat search finds the nine-ply threat in Noda–Fukaura", () => {
  const sfen = "l5knl/3r1g3/3Pp1Pp1/4g3p/Pnp2PpN1/1BPG3RP/1P1pP4/1K2+s4/LNS5L w B4Pg2s 1";
  assert.equal(createsMateThreat(sfen, "S*6h", { maxPly: 7 }), false);
  assert.equal(createsMateThreat(sfen, "S*6h"), true);
});

test("firstImpression flags amateur-natural moves: escapes and plain threats", () => {
  // 歩に狙われた銀を、取られない所へ引く＝逃げる手（引いても第一感）
  const escape = firstImpression("4k4/9/9/9/4p4/4S4/9/9/4K4 b - 1", "5f4g");
  assert.ok(escape.natural.includes("狙われた駒を逃げる"));
  assert.equal(escape.looksNatural, true);
  // 飛車を打って金に当たりをかける（取られない所）＝第一感
  const threat = firstImpression("4k4/9/9/9/2g6/9/9/9/4K4 b R 1", "R*3e");
  assert.deepEqual(threat.natural, ["駒に当たりをかける"]);
  assert.equal(threat.looksNatural, true);
  // 同じ当たりでも自陣に打つ手は第一感に逆らう
  assert.equal(firstImpression("4k4/9/9/9/2g6/9/9/9/4K4 b R 1", "R*7h").looksNatural, false);
  // 歩の突き捨ては取られる所へ行く手
  const sacrifice = firstImpression("4k4/9/9/4p4/9/4P4/9/9/4K4 b - 1", "5f5e");
  assert.ok(sacrifice.counter.includes("取られる所へ行く"));
  assert.equal(sacrifice.looksNatural, false);
});

test("judgeCandidate rejects answers an amateur would play on first instinct", () => {
  const sfen = "4k4/9/9/9/2g6/9/9/9/4K4 b R 1";
  const lines = [{ score: cp(1000), pv: ["R*3e"] }, { score: cp(250), pv: ["R*7h"] }];
  assert.equal(judgeCandidate({ sfen, lines, discoveryDepth: 8 }, { ...KOUSHU_RULES, minPly: 0, minLegalMoves: 0 }).reason, "first-instinct");
});

test("saved positions keep only verifiable lessons, including both king escapes", () => {
  const rows = [whiteKingEscape, blackKingEscape];
  for (const row of rows) {
    const result = recheckKoushuProblem(row);
    assert.equal(result.upgraded, true);
    assert.equal(result.problem.version, KOUSHU_VERSION);
    assert.equal(result.problem.lesson.kind, "king-escape");
    assert.equal(result.problem.id, row.id);
  }
  assert.equal(playableKoushu(rows).length, 2);
  assert.equal(recheckKoushuProblem({ ...whiteKingEscape, version: 2 }).upgraded, false);
  const corrupt = { ...whiteKingEscape, pv: [whiteKingEscape.bestMove, "9z9a", "B*5e"] };
  assert.equal(recheckKoushuProblem(corrupt).reason, "lesson-line");
  assert.equal(playableKoushu([corrupt]).length, 0);
});

test("a large score gap and a quiet PV alone do not make a lesson", async () => {
  const problem = {
    id: "quiet", version: 3, sfen: MIDDLE, ply: 40, bestMove: "2g2f", bestScore: 1800,
    pv: ["2g2f", "8c8d", "2f2e"], shallowMoves: ["4i5h"], choices: ["4i5h", "6i7h"],
    evaluated: { "4i5h": { score: 0, pv: ["4i5h", "8c8d", "2g2f"], role: "trap" },
      "6i7h": { score: -300, pv: ["6i7h", "8c8d", "2g2f"], role: "played" } },
    source: { playedMove: "6i7h" },
  };
  assert.equal(assessKoushuLesson(problem).reason, "lesson-theme");
  assert.equal(recheckKoushuProblem(problem).upgraded, false);
  assert.equal(playableKoushu([problem]).length, 0);
  const result = await examinePosition(lessonEngine(problem), problem);
  assert.equal(result.stage, "lesson");
  assert.equal(result.reason, "lesson-theme");
});

test("a pawn sacrifice needs both the capture and a payoff in the continuation", () => {
  const problem = {
    sfen: "6g1l/1r3sk2/1p1sgp1p1/l1pp2p1p/PP1PPP3/1S4n1P/3b2KP1/6S2/1+l2RG1NL w B2N3Pgp 1",
    bestMove: "P*5h", bestScore: 1037, choices: ["6g4e+"], shallowMoves: ["6g4e+"],
    pv: ["P*5h", "4i5h", "6g7f+", "2g2f", "G*6i"],
    evaluated: { "6g4e+": { score: 357, pv: ["6g4e+", "P*4f", "4e6g", "P*3c", "3b3c"] } },
  };
  assert.deepEqual(assessKoushuLesson(problem).lesson, { kind: "sacrifice", alternative: "6g4e+" });
  assert.equal(assessKoushuLesson({ ...problem, pv: ["P*5h", "4i5h", "8b8a"] }).reason, "lesson-theme");
});

test("koushuMotifs finds pawn tesuji and joining an existing fight", () => {
  // 後手の金に先手の銀が利いている所（4四）へ、さらに飛車を打って利かせる＝駒をぶつける
  const fight = "4k4/9/9/5g3/4S4/9/9/9/4K4 b R 1";
  const piled = koushuMotifs(fight, "R*4h");
  assert.equal(piled.tension, true);
  assert.equal(piled.collide, true);
  assert.deepEqual(piled.themes, ["collide"]);
  // 歩の突き捨て（相手の歩とぶつかる所へ突く）
  const push = koushuMotifs("4k4/9/9/4p4/9/4P4/9/9/4K4 b - 1", "5f5e");
  assert.equal(push.pawn, "歩の突き捨て");
  // 叩きの歩（相手の駒の頭に打ち、取られる所）
  assert.equal(koushuMotifs("4k4/9/4g4/9/9/9/9/9/4K4 b P 1", "P*5d").pawn, "叩きの歩");
  // 合わせの歩（相手の歩と向かい合う所に打つ）
  assert.equal(koushuMotifs("4k4/9/9/4p4/9/9/9/9/4K4 b P 1", "P*5e").pawn, "合わせの歩");
  // 垂れ歩（敵陣の手前、前に何もない所に打つ）
  assert.equal(koushuMotifs("4k4/9/9/9/9/9/9/9/4K4 b P 1", "P*3d").pawn, "垂れ歩");
  // 底歩
  assert.equal(koushuMotifs("4k4/9/9/9/9/9/9/9/K8 b P 1", "P*5i").pawn, "底歩");
  // 控えの歩：相手の駒（5三の金）の一つ手前を空けて5五に打ち、次に突くと当たる。取られない所
  assert.equal(koushuMotifs("4k4/9/4g4/9/9/9/9/9/4K4 b P 1", "P*5e").pawn, "控えの歩");
  // 前に何もなく、2つ先にも相手の駒がない歩は控えの歩ではない
  assert.equal(koushuMotifs("4k4/9/9/9/9/9/9/9/4K4 b P 1", "P*5f").pawn, null);
  // 相手の飛車の筋に打って飛車先を受けるだけの歩（▲8六歩、△8四飛）は控えの歩ではなく受けの歩
  const block = "4k4/9/9/1r7/9/9/1p7/9/4K4 b P 1";
  assert.equal(koushuMotifs(block, "P*8f").pawn, null);
  assert.ok(themeTags(block, "P*8f", {}).includes("受けの歩"), themeTags(block, "P*8f", {}).join());
});

test("decorateKoushu recomputes tags and themes from the position", () => {
  const problem = { sfen: "4k4/9/9/4p4/9/4P4/9/9/4K4 b - 1", bestMove: "5f5e", bestScore: 300, tags: ["詰めろ"] };
  const decorated = decorateKoushu(problem);
  assert.ok(decorated.tags.includes("歩の突き捨て"));
  assert.ok(decorated.tags.includes("詰めろ"), "the stored mate-threat result is kept");
  assert.ok(decorated.themes.includes("pawn"));
});

test("飛車切り・角切り（大駒で小さい駒を取り、取り返される手）は正解にでき、ただの駒取りは正解にしない", () => {
  // 先手の飛車が2五から2三の金を取ると、後手の銀（3二）に取り返される。王手にはならない
  const rook = "4k4/6s2/7g1/9/7R1/9/9/9/4K4 b - 1";
  const sacrifice = classifyMove(rook, "2e2c");
  assert.equal(sacrifice.check, false);
  assert.equal(sacrifice.bigSacrifice, true);
  assert.equal(sacrifice.sacrificeName, "飛車を切る");
  assert.equal(isQuietMove(sacrifice), true);
  assert.ok(themeTags(rook, "2e2c", {}).includes("飛車を切る"));
  assert.ok(!themeTags(rook, "2e2c", {}).includes("捨て駒"), "飛車切りと捨て駒の二重表示はしない");
  // 取り返されない駒取りは、ただの駒得なので正解にしない
  const free = "4k4/9/7g1/9/7R1/9/9/9/4K4 b - 1";
  assert.equal(classifyMove(free, "2e2c").bigSacrifice, false);
  assert.equal(isQuietMove(classifyMove(free, "2e2c")), false);
  // 角で銀を取り、取り返される＝角切り
  const bishop = "4k4/3g5/4s4/9/9/9/8B/9/4K4 b - 1";
  assert.equal(classifyMove(bishop, "1g5c").sacrificeName, "角を切る");
  // 王手になる駒取り（5三の金を取ると5一の玉に王手）は、派手でも正解にしない
  const check = classifyMove("4k4/3s5/4g4/9/4R4/9/9/9/4K4 b - 1", "5e5c");
  assert.equal(check.check, true);
  assert.equal(isQuietMove(check), false);
});

test("受けるだけの歩は正解にせず、保存済みの問題も出題しない", () => {
  const block = "4k4/9/9/1r7/9/9/1p7/9/4K4 b P 1";
  assert.equal(isDefensivePawn(block, "P*8f"), true);
  assert.equal(isDefensivePawn("4k4/9/9/9/9/9/9/9/4K4 b P 1", "P*5g"), true, "自陣に打つ歩");
  assert.equal(isDefensivePawn("4k4/9/4g4/9/9/9/9/9/4K4 b P 1", "P*5d"), false, "叩きの歩は手筋");
  assert.equal(isDefensivePawn("4k4/9/9/9/9/9/9/9/K8 b P 1", "P*5i"), false, "底歩は手筋");
  const lines = [{ score: cp(1000), pv: ["P*8f"] }, { score: cp(250), pv: ["5i4h"] }];
  assert.equal(judgeCandidate({ sfen: block, lines, discoveryDepth: 9 }, { ...KOUSHU_RULES, minPly: 0, minLegalMoves: 0 }).reason, "defensive-pawn");
  const base = { id: "x", version: KOUSHU_VERSION, bestMove: "P*8f", sfen: block,
    choices: ["5i4h", "5i5h"], lesson: { alternative: "5i4h" } };
  assert.equal(playableKoushu([base]).length, 0);
});
