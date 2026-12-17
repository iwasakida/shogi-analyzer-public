import test from "node:test";
import assert from "node:assert/strict";
import { artistry, boardShape, moveArt } from "../lib/tsume-compose-artistry.mjs";
import { problemFromSfen } from "../lib/tsume-compose.mjs";

// 手本の古典（docs/tsume-compose/classics-2026-11-20.md）。手順は解析ソフトの読み筋。
const classics = {
  精選: ["4k4/9/PPPPPPPPP/9/9/9/9/9/9 b B4L2rb4g4s4n9p 1", "L*5b 5a6a B*7b 6a7a 7b8a+ 7a8a L*8b 8a7a L*7b 7a6a L*6b"],
  懐中: ["3sks3/9/4+P4/9/9/B8/9/9/9 b Srb4gs4n4l17p 1", "9f5b+ 4a5b S*4b"],
  桂: ["k8/9/nnn6/1N1R5/9/9/9/9/9 b r2b4g4s4l18p 1", ""],
  綱目: ["4r4/3rkB3/4B4/9/9/9/9/9/9 b G3g4s4n4l18p 1", "4b5a+ 5b5c 5a6b 5c6b R*6d 6b5a R*5c P*5b G*6b 5a4b 6b5b 4b3b 6d3d 3b2a P*2b 2a1b 3d1d 1b2b 1d2d B*2c 5c2c+ 2b1a 2c2a"],
};
const run = (name) => { const [sfen, pv] = classics[name]; return artistry(problemFromSfen(sfen), pv ? pv.split(" ") : []); };

test("古典の盤面の形: 歩9枚の一列・左右対称・同じ持駒・玉方は玉だけ（精選）、桂3枚の一列、大駒4枚（綱目）", () => {
  assert.deepEqual(run("精選").tags.filter((tag) => ["駒の並び", "左右対称", "同じ持駒が3枚以上", "玉方は玉だけ"].includes(tag)), ["駒の並び", "左右対称", "同じ持駒が3枚以上", "玉方は玉だけ"]);
  assert.equal(run("精選").points.盤面の形, 3);
  assert.ok(run("懐中").tags.includes("玉の周りが左右対称"));
  assert.deepEqual(boardShape(problemFromSfen(classics.桂[0])).tags, ["駒の並び"]);
  // 持駒なしは7手以上の手順のときだけ数える
  assert.ok(artistry(problemFromSfen(classics.桂[0]), Array(9).fill("x")).tags.includes("持駒なし"));
  assert.ok(run("綱目").tags.includes("大駒4枚"));
});

test("古典の手順の妙: 香の連打・玉の追い回し・空成り（精選）、空成りともっともらしい王手（懐中）、玉の大移動（綱目）", () => {
  assert.deepEqual(run("精選").tags.slice(-3), ["同じ駒の連打", "玉の追い回し", "空成りの捨て駒"]);
  // 懐中: ▲5二と・▲4二銀打などの王手は応手が1通りで決まりそうに見えるが詰まない。正解は角のままでは王手にならない▲5二角成
  assert.deepEqual(run("懐中").tags.slice(-2), ["空成りの捨て駒", "もっともらしい王手"]);
  assert.deepEqual(run("懐中").points, { 盤面の形: 1, 手順の妙: 2, 紛れ: 1, 詰め上がりの形: 0 });
  assert.ok(run("綱目").tags.includes("玉の大移動"));
});

test("空成りは、成らなければ王手にならず、駒を取らずに成ってすぐ取られる手だけを数える", () => {
  // 懐中の角を5二でなく取られない升に成る手順は無いので、駒を取る成り（綱目の▲5一角成）は数えない
  assert.equal(run("綱目").tags.includes("空成りの捨て駒"), false);
});

test("普通の作品には盤面の形・手順の妙の加点がつかない", () => {
  const art = artistry(problemFromSfen("6skl/6p2/7B1/6N2/7N1/9/9/9/9 b S2rb4g2s2n3l17p 1"), ["2e1c", "1a1c", "S*1b"]);
  assert.equal(art.points.盤面の形, 0); assert.equal(art.points.手順の妙, 0);
  assert.equal(moveArt(problemFromSfen("6skl/6p2/7B1/6N2/7N1/9/9/9/9 b S2rb4g2s2n3l17p 1"), []).score, 0);
});

// 2026-11-21 追加（docs/tsume-compose/classics-2026-11-21.md）
test("限定打・中合・単騎詰: 飛を離して打ち、玉方が離れた升に合駒し、詰め上がりの攻方の駒が1枚", () => {
  const art = artistry(problemFromSfen("8k/9/9/9/9/9/9/9/K8 b R r2b4g4s4n4l18p 1"), ["R*1e", "P*1c"]);
  assert.ok(art.tags.includes("限定打")); assert.ok(art.tags.includes("中合"));
  assert.ok(art.tags.includes("単騎詰")); assert.equal(art.points.詰め上がりの形, 2);
  // 3手詰の初手の離し打ちは「初手の意外性」で数えるので、手順の妙には重ねない
  assert.equal(artistry(problemFromSfen("8k/9/9/9/9/9/9/9/K8 b R r2b4g4s4n4l18p 1"), ["R*1e"], undefined, { firstFar: false }).tags.includes("限定打"), false);
  // 綱目の▲6四飛（玉から2升）も限定打。玉に接して打つ手（精選の香）は数えない
  assert.ok(run("綱目").tags.includes("限定打")); assert.equal(run("精選").tags.includes("限定打"), false);
});

test("移動合・同じ駒で追う・一色詰", () => {
  // 2三の金を1三へ動かして飛の王手を受ける（移動合）
  assert.ok(artistry(problemFromSfen("8k/9/7g1/9/9/9/9/9/K8 b R r2b3g4s4n4l18p 1"), ["R*1e", "2c1c"]).tags.includes("移動合"));
  // 同じ飛が3回動く
  assert.ok(artistry(problemFromSfen("8k/9/9/9/9/9/9/9/K4R3 b r2b4g4s4n4l18p 1"), ["4i4h", "1a2a", "4h4g", "2a1a", "4g4f"]).tags.includes("同じ駒で追う"));
  // 詰め上がりの攻方の駒が金3枚
  assert.ok(artistry(problemFromSfen("8k/9/6GGG/9/9/9/9/9/K8 b r2bg4s4n4l18p 1"), ["3c3b"]).tags.includes("一色詰"));
});
