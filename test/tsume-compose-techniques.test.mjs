import assert from "node:assert/strict";
import test from "node:test";
import { Position } from "tsshogi";
import { analyzeTechniques, rankByTechniques, TECHNIQUE_POINTS } from "../lib/tsume-compose-techniques.mjs";
import { composeThemes, defenderReplies } from "../lib/tsume-compose.mjs";

const legalLine = (sfen, solution) => {
  const position = Position.newBySFEN(sfen);
  assert.ok(position);
  for (const usi of solution) {
    const move = position.createMoveByUSI(usi);
    assert.ok(move && position.isValidMove(move), usi);
    position.doMove(move, { ignoreValidation: true });
  }
};

const chuai = { sfen: "7SR/5n1p1/7k1/9/5G3/4B4/9/9/K8 b Srb3g2s3n4l17p 1", solution: ["4e3e", "2c3c", "S*4d"] };
const limited = { sfen: "4B1k2/4b4/8N/6G2/6L2/9/9/9/K8 b S2r3g3s3n4l18p 1", solution: ["3d2c", "G*3c", "3e3c"] };

test("作意にない中合は数えず、作意の中合だけを数える", () => {
  const result = analyzeTechniques(chuai.sfen, chuai.solution);
  assert.ok(!result.tags.includes("中合")); assert.ok(result.tags.includes("空き王手"));
  assert.ok(analyzeTechniques(chuai.sfen, ["4e3e", "B*4e", "5f4e"]).tags.includes("中合"));
});

test("限定合（合駒の駒種で詰ませ方が変わる）を見つける", () => {
  assert.ok(analyzeTechniques(limited.sfen, limited.solution).tags.includes("限定合"));
  assert.ok(!analyzeTechniques(chuai.sfen, chuai.solution).tags.includes("限定合"));
  assert.ok(!analyzeTechniques(limited.sfen, ["3d2c", "3a4a", "S*4b"]).tags.includes("限定合"));
});

test("打歩詰めになる局面を、不成・捨て駒で打開すると高く、そうでなければ低く評価する", () => {
  const banned = "8k/6G2/9/9/5B3/9/9/9/K8 b P 1";
  assert.deepEqual(analyzeTechniques(banned, ["4e1b"]).tags.sort(), ["打歩詰め打開"]);
  assert.deepEqual(analyzeTechniques(banned, ["4e3d"]).tags, ["打歩詰め回避"]);
  assert.ok(!analyzeTechniques("8k/6G2/9/9/5B3/9/9/9/K8 b - 1", ["4e1b"]).tags.some((tag) => tag.startsWith("打歩詰め")), "歩を持たなければ対象外");
});

test("手筋の点が高い候補を先に並べ、同点は元の順を保つ", () => {
  const plain = { sfen: "8k/6G2/9/9/5B3/9/9/9/K8 b - 1", solution: ["4e3d"], score: 9 };
  const ranked = rankByTechniques([plain, { ...chuai, score: 1 }, { ...limited, score: 2 }]);
  assert.deepEqual(ranked.map((item) => item.techniqueScore > 0), [true, true, false]);
  assert.equal(ranked[0].sfen, limited.sfen);
});

test("成ると王手にならない不成は自明なので手筋として評価しない（問題 #6ba141）", () => {
  const sfen = "4G2kb/9/6B2/7N1/7N1/9/9/9/K8 b L2r3g4s2n3l18p 1";
  const result = analyzeTechniques(sfen, ["2e1c", "2a3a", "L*3b"]);
  assert.ok(!result.tags.includes("不成"));
  assert.equal(result.score, 0);
});

test("駒を取る手を取り返されるだけの交換は捨て駒として評価しない（問題 #4efbfa）", () => {
  const sfen = "8k/5SBgl/7Lg/8B/9/9/9/9/K8 b 2r2g3s4n2l18p 1";
  const result = analyzeTechniques(sfen, ["2c2b+", "1a2b", "G*2a"]);
  assert.ok(!result.tags.includes("捨て駒"));
  assert.equal(result.score, 0);
});

test("打歩詰めの局面でも、駒取りを取り返されるだけなら打開ではない", () => {
  const sfen = "7pk/6G2/9/9/5B3/9/9/9/K8 b P 1";
  const solution = ["3b2a", "1a2a"];
  legalLine(sfen, solution);
  assert.deepEqual(analyzeTechniques(sfen, solution).tags, ["打歩詰め回避"]);
});

test("打歩詰めの禁じ手は後の別局面へ持ち越さない", () => {
  const sfen = "6r1k/6G2/9/9/5B3/9/9/9/K8 b P 1";
  const solution = ["4e3d", "3a3b", "3d1b"];
  legalLine(sfen, solution);
  assert.deepEqual(analyzeTechniques(sfen, solution).tags, ["打歩詰め回避"]);
});

test("成っても同手数以内に詰む不成は手筋に数えない", () => {
  const sfen = "8k/6G2/6B2/9/9/9/9/9/K8 b G 1";
  const solution = ["3c2b", "1a1b", "G*1a"];
  legalLine(sfen, solution);
  assert.ok(composeThemes(sfen, solution).includes("不成"));
  assert.ok(!analyzeTechniques(sfen, solution).tags.includes("不成"));
});

test("飛び駒を外しても同手数で詰む空き王手は手筋に数えない", () => {
  const sfen = "8k/6G2/8G/9/9/9/8R/K8/9 b - 1";
  const solution = ["1c2c"];
  legalLine(sfen, solution);
  assert.ok(composeThemes(sfen, solution).includes("空き王手"));
  assert.ok(!analyzeTechniques(sfen, solution).tags.includes("空き王手"));
});

test("両王手の作意では玉方の合法応手が玉の移動だけ", () => {
  const sfen = "7kg/8r/4G1pG1/9/7L1/9/9/9/K8 b Gr2b4s4n3l17p 1";
  const solution = ["2c3b", "2a3b", "G*4b"];
  legalLine(sfen, solution);
  const position = Position.newBySFEN(sfen);
  position.doMove(position.createMoveByUSI(solution[0]), { ignoreValidation: true });
  assert.ok(defenderReplies(position).every((reply) => position.board.at(reply.from)?.type === "king"));
  assert.ok(analyzeTechniques(sfen, solution).tags.includes("両王手"));
});

test("1手詰の難しさ: 持駒を打つだけは易しく、駒の移動・成りは難しい", async () => {
  const { onePlyDifficulty, ONE_PLY_HARD_SCORE } = await import("../lib/tsume-compose-techniques.mjs");
  const drop = onePlyDifficulty("6g1+B/6k2/5R1s1/9/6N2/9/9/9/K8 b Srb3g2s3n4l18p 1", ["S*3c"]);
  assert.ok(drop < ONE_PLY_HARD_SCORE);
  assert.equal(onePlyDifficulty("9/9/9/9/9/9/9/9/9 b - 1", ["1a1b"]), 0);
});

test("1手詰の採点: 両王手・駒の少ない盤面は減点し、空き王手の紛れ（不正解の空き王手があり正解は別の筋）は加点する", async () => {
  const { onePlyQuality, ONE_PLY_HARD_SCORE } = await import("../lib/tsume-compose-techniques.mjs");
  const double = onePlyQuality("9/8s/6G1k/7R1/6B2/9/9/9/K8 b rb3g3s4n4l18p 1", ["2d2c+"]);
  assert.equal(double.kind, "double");
  assert.ok(double.tags.includes("両王手") && double.tags.includes("玉方の駒が少ない"));
  assert.ok(double.score < ONE_PLY_HARD_SCORE);
  const decoy = onePlyQuality("9/4PkSR1/3G2p2/9/9/9/9/9/K8 b Nr2b3g3s3n4l16p 1", ["N*5d"]);
  assert.equal(decoy.kind, "drop-N");
  assert.ok(decoy.tags.includes("空き王手の紛れ"));
  assert.ok(decoy.score > double.score + 3);
});

test("1手詰の種類の比率の上限: 少ないうちは最低数まで作れ、多くなると割合で止める", async () => {
  const { onePlyKindFull, ONE_PLY_KIND_MIN } = await import("../lib/tsume-compose-techniques.mjs");
  assert.equal(onePlyKindFull("double", { double: ONE_PLY_KIND_MIN - 1 }, 20), false);
  assert.equal(onePlyKindFull("double", { double: ONE_PLY_KIND_MIN }, 20), true);
  assert.equal(onePlyKindFull("double", { double: 15 }, 300), false);
  assert.equal(onePlyKindFull("double", { double: 30 }, 300), true);
  assert.equal(onePlyKindFull("move", { move: 1000 }, 1000), false);
});

test("1手詰: 玉から遠く詰みに関わらない駒は数える（王手をかける駒は除く）", async () => {
  const { onePlyStrayPieces } = await import("../lib/tsume-compose-techniques.mjs");
  assert.equal(onePlyStrayPieces("3sk4/5n3/3+BS4/9/4L4/9/9/9/K8 b 2rb4g2s3n3l18p 1", ["5c6b+"]) >= 0, true);
  assert.equal(onePlyStrayPieces("6g1+B/6k2/5R1s1/9/6N2/9/9/9/K8 b Srb3g2s3n4l18p 1", ["S*3c"]), 0);
  assert.ok(onePlyStrayPieces("8k/9/9/9/9/9/9/4r4/K8 b G 1", ["G*1b"]) >= 1);
});

test("3手詰以上の採点: 王手できる升が少なく駒も少ない作品は易しく、金銀の打ち分けは別の紛れに数えない", async () => {
  const { multiPlyQuality, MULTI_PLY_EASY_SCORE } = await import("../lib/tsume-compose-techniques.mjs");
  // ▲2二銀打・△同歩・▲2一金打。王手は7通りあるが、升は2一・2二・4二の3か所だけ
  const easy = multiPlyQuality("5pkp1/6p1G/5P3/9/9/9/9/9/K8 b GS2r2b2g3s4n4l14p 1", ["S*2b", "2a2b", "G*2a"]);
  assert.equal(easy.firstSquares, 3);
  assert.ok(easy.tags.includes("王手の升が少ない") && easy.tags.includes("盤上の駒が少ない"));
  assert.ok(easy.kinds.includes("finish-G"));
  assert.ok(easy.score < MULTI_PLY_EASY_SCORE);
});

test("3手詰以上の種類の比率の上限: どれか1つの種類が上限を超えれば作らない", async () => {
  const { multiPlyKindFull, MULTI_PLY_KIND_MIN } = await import("../lib/tsume-compose-techniques.mjs");
  assert.equal(multiPlyKindFull(["finish-G"], { "finish-G": MULTI_PLY_KIND_MIN - 1 }, 20), false);
  assert.equal(multiPlyKindFull(["finish-S", "double"], { double: 30 }, 300), true);
  assert.equal(multiPlyKindFull(["finish-G"], { "finish-G": 70 }, 300), false);
  assert.equal(multiPlyKindFull([], {}, 0), false);
});

test("１手詰は玉の周囲の駒と、異なる受けで逃れる紛れを数える", async () => {
  const { onePlyQuality, ONE_PLY_HARD_SCORE, onePlyStrayPieces } = await import("../lib/tsume-compose-techniques.mjs");
  const quality = onePlyQuality("9/9/1Ppp5/1G1k1G3/2l6/2PNG4/9/9/8K b 2r2bg4s3n3l14p 1", ["4d5d"]);
  assert.equal(quality.nearby, 9);
  assert.equal(quality.plausible, 3);
  assert.equal(quality.distinctReplies, 2);
  assert.ok(quality.score >= ONE_PLY_HARD_SCORE);
  // ２筋の遠い飛車が２二を押さえる。
  assert.equal(onePlyStrayPieces("8k/9/9/9/9/9/9/7R1/K8 b G 1", ["G*1b"]), 0);
});
