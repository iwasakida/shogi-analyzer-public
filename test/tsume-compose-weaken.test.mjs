import test from "node:test";
import assert from "node:assert/strict";
import { analyzeThreePly, buildPosition, problemFromSfen, simplifyPieces, solutionRoute, threePlyScore, toSfen, weakerPieces } from "../lib/tsume-compose.mjs";
import { analyzeLong } from "../lib/tsume-compose-long.mjs";
import { inspectComposition } from "../lib/tsume-compose-verify.mjs";

test("より弱い駒は 歩<香<桂<銀<金<角<飛 の弱い順に並び、成駒は金・角・飛と同じ強さ以上として扱う", () => {
  assert.deepEqual(weakerPieces("G"), ["P", "L", "N", "S"]);
  assert.deepEqual(weakerPieces("g"), ["p", "l", "n", "s"]);
  assert.deepEqual(weakerPieces("+P"), ["P", "L", "N", "S", "G"]);
  assert.deepEqual(weakerPieces("+r"), ["p", "l", "n", "s", "g", "b", "r"]);
  assert.deepEqual(weakerPieces("P"), []);
  assert.deepEqual(weakerPieces("k"), []);
});

test("詰み筋は各手の移動元・移動先（打つ手は升）で比べ、駒の種類と成・不成は問わない", () => {
  assert.equal(solutionRoute(["G*1b", "2a1b", "3c2b+"]), solutionRoute(["P*1b", "2a1b", "3c2b"]));
  assert.notEqual(solutionRoute(["G*1b"]), solutionRoute(["G*2b"]));
});

// 実際の作品（自動作成）で確かめる。
test("3手詰: 玉方の桂・銀を歩にしても同じ詰み筋なら歩にする", () => {
  const problem = problemFromSfen("3nk4/3g1s3/4NS3/9/9/4L4/9/9/K8 b S2r2b3gs2n3l18p 1");
  const analyze = (position) => analyzeThreePly(position, { details: false });
  const base = analyze(buildPosition(problem));
  const result = simplifyPieces(problem, analyze, base);
  assert.equal(toSfen(result.problem), "3pk4/3g1p3/4NS3/9/9/4L4/9/9/9 b S2r2b3g2s3n3l16p 1");
  assert.deepEqual(result.result.pv, base.pv);
});

test("5手詰: 持駒の飛・銀も、同じ升に打って同じ手順で詰むなら香・歩にする", () => {
  const problem = problemFromSfen("7sr/7k1/7l1/9/8+B/9/9/9/K8 b RSNb4g2s3n3l18p 1");
  const analyze = (position) => analyzeLong(position, 5);
  const base = analyze(buildPosition(problem));
  assert.deepEqual(base.pv, ["N*3d", "2b1b", "S*1c", "1b1c", "R*1d"]);
  const result = simplifyPieces(problem, analyze, base);
  assert.equal(toSfen(result.problem), "7pp/7k1/7l1/9/8+B/9/9/9/9 b NLP2rb4g4s3n2l15p 1");
  assert.deepEqual(result.result.pv, ["N*3d", "2b1b", "P*1c", "1b1c", "L*1d"]);
  assert.equal(solutionRoute(result.result.pv), solutionRoute(base.pv));
});

test("今の解析結果が無いときは、より弱い駒への置き換えをしない（成駒→金などの従来の格下げだけ）", () => {
  const problem = problemFromSfen("3nk4/3g1s3/4NS3/9/9/4L4/9/9/K8 b S2r2b3gs2n3l18p 1");
  const result = simplifyPieces(problem, (position) => analyzeThreePly(position, { details: false }));
  assert.equal(result.changed, false);
});

test("検証は、弱い駒でも同じ詰み筋で成り立つ駒を格下げできる駒として挙げ、格下げ後の局面は挙げない", () => {
  const before = inspectComposition({ sfen: "3nk4/3g1s3/4NS3/9/9/4L4/9/9/K8 b S2r2b3gs2n3l18p 1", ply: 3 });
  assert.equal(before.ok, true);
  assert.deepEqual(before.degradable.map((item) => [item.name, item.piece, item.to]).sort(), [["4二", "s", "p"], ["6一", "n", "p"]]);
  assert.equal(before.degradeChecked, true);
  const after = inspectComposition({ sfen: "3pk4/3g1p3/4NS3/9/9/4L4/9/9/K8 b S2r2b3g2s3n3l16p 1", ply: 3 });
  assert.equal(after.ok, true);
  assert.deepEqual(after.degradable, []);
});

test("採点が下がる格下げはしない: 大駒の捨て駒になる持駒の角は、銀でも詰むが角のまま残す", () => {
  const problem = problemFromSfen("9/5G3/3gk4/4Nr3/3P5/5N3/9/9/K8 b BSrb2g3s2n4l17p 1");
  const analyze = (position) => analyzeThreePly(position, { details: false });
  const base = analyze(buildPosition(problem));
  // 採点を見なければ、角も銀にして最も弱い駒にする
  assert.equal(toSfen(simplifyPieces(problem, analyze, base).problem), "9/5G3/3gk4/4Np3/3P5/5N3/9/9/9 b 2S2r2b2g2s2n4l16p 1");
  // 採点を見ると、大駒の捨て駒（加点）が消える角→銀はしない。玉方の飛→歩は採点が下がらないので替える
  const kept = simplifyPieces(problem, analyze, base, { score: threePlyScore });
  assert.equal(toSfen(kept.problem), "9/5G3/3gk4/4Np3/3P5/5N3/9/9/9 b BS2rb2g3s2n4l16p 1");
  assert.ok(threePlyScore(kept.problem) > threePlyScore(simplifyPieces(problem, analyze, base).problem));
});
