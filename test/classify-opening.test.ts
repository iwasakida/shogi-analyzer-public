import test from "node:test";
import assert from "node:assert/strict";
import { Record, exportKIF } from "tsshogi";
import { analyzeKifu, snapshotFromSFEN } from "../lib/analyze-kifu";
import { classifyOpening } from "../lib/classify-opening";
import { sanitizeOpening } from "../lib/opening-metadata.mjs";
function game(moves: string) {
 const r = new Record();
 for (const usi of moves.split(" ")) { const m = r.position.createMoveByUSI(usi); assert(m && r.position.isValidMove(m), usi); assert(r.append(m)); }
 return analyzeKifu(exportKIF(r));
}
test("未完成と特殊初期局面を推測しない",()=>{
 assert.deepEqual(classifyOpening(game("7g7f 3c3d")).sides.black.tags,["不明"]);
 assert.equal(classifyOpening([snapshotFromSFEN("9/9/9/9/4k4/9/9/9/4K4 b - 1")]).black,"不明");
});
test("四間飛車は相手の着手を安定回数に加えず、複数タグを保存",()=>{
 const p=game("7g7f 3c3d 6g6f 8c8d 2h6h 8d8e 5i4h 4a3b 4h3h 6a5b 3h2h 5a4b");
 assert.equal(classifyOpening(p.slice(0,7)).sides.black.base,"不明");
 const result=classifyOpening(p);
 assert(result.sides.black.tags.includes("振り飛車"));
 assert(result.sides.black.tags.includes("四間飛車"));
});
test("角換わりと一手損は実際の交換で認識する",()=>{
 const p=game("7g7f 3c3d 2g2f 8c8d 2f2e 2b3c 7i6h 7a6b 8h7g 3c7g+ 6h7g");
 assert.equal(classifyOpening(p).sides.black.tags.includes("角換わり"),true);
 const q=game("7g7f 3c3d 2g2f 2b8h+ 7i8h");
 assert.equal(classifyOpening(q).sides.white.tags.includes("一手損角換わり"),true);
});
test("横歩取り後の角交換でも横歩取りを維持",()=>{
 const p=game("7g7f 3c3d 2g2f 8c8d 2f2e 8d8e 6i7h 4a3b 2e2d 2c2d 2h2d 8e8f 8g8f 8b8f 2d3d 2b8h+ 7i8h");
 const result=classifyOpening(p);
 assert.deepEqual(result.sides.black.tags,["居飛車","横歩取り"]);
 assert.equal(result.sides.white.base,"居飛車");
});
test("石田流は浮き飛車が必要、片側だけに付ける",()=>{
 const p=game("7g7f 3c3d 7f7e 8c8d 2h7h 8d8e 7h7f 4a3b 5i4h 6a5b 4h3h 5a4b");
 assert(!classifyOpening(p.slice(0,7)).sides.black.tags.includes("石田流"));
 const result=classifyOpening(p);
 assert(result.sides.black.tags.includes("石田流"));
 assert(!result.sides.white.tags.includes("石田流"));
});
test("不正な着手と保存メタデータを拒否",()=>{
 const p=game("7g7f 3c3d"); p[1].moveUsi="7g7e";
 assert.throws(()=>classifyOpening(p));
 assert.equal(sanitizeOpening({version:"x",sides:{black:{base:"居飛車",tags:["振り飛車"]}}}),undefined);
});
test("後手側の座標も対称に四間飛車として判定",()=>{
 const p=game("7g7f 3c3d 2g2f 4c4d 2f2e 8b4b 6i5h 7a7b 5i6h 5a6b 6h7h 6b7a");
 assert(classifyOpening(p).sides.white.tags.includes("振り飛車"));
 assert(classifyOpening(p).sides.white.tags.includes("四間飛車"));
});
test("ゴキゲン中飛車は5五歩と安定3回を要求しない",()=>{
 const p=game("7g7f 3c3d 5g5f 8c8d 2h5h 8d8e 6i7h 4a3b 7i6h 5a4b 5i4h 7a6b 4h3h 9c9d");
 const r=classifyOpening(p);
 assert(r.sides.black.tags.includes("ゴキゲン中飛車"));
 assert.equal(r.sides.white.base,"居飛車");
});
test("右四間飛車を振り飛車へ集計しない",()=>{
 const p=game("7g7f 3c3d 6i7h 8c8d 7i6h 8d8e 4g4f 4a3b 5g5f 7a6b 3i4h 6c6d 4h5g 5a4b 2h4h 4b5a 5i6i 9c9d 9g9f 6b6c");
 const r=classifyOpening(p);
 assert.equal(r.sides.black.base,"居飛車");
 assert(r.sides.black.tags.includes("右四間飛車"));
});
test("相掛かり後の前線の飛車横移動は振り飛車でない",()=>{
 const p=game("2g2f 8c8d 2f2e 8d8e 6i7h 4a3b 2e2d 2c2d 2h2d 3c3d 2d2f 8e8f 8g8f 8b8f 2f7f");
 const r=classifyOpening(p);
 assert.deepEqual(r.sides.black.tags,["居飛車","相掛かり"]);
});
function solo(moves: string) {
 let flip=false;
 return game(moves.split(" ").flatMap(m => { flip=!flip; return [m,flip?"6a6b":"6b6a"]; }).join(" "));
}
test("雁木・矢倉は二枚銀と元の角の保持を確認",()=>{
 const gangi=classifyOpening(solo("7g7f 6g6f 7i6h 6h6g 6i7h 4g4f 3i4h 4h4g 4i5h 9g9f 1g1f"));
 assert(gangi.sides.black.tags.includes("雁木"));
 const incomplete=classifyOpening(solo("7g7f 6g6f 7i6h 6h6g 6i7h 9g9f 1g1f"));
 assert(!incomplete.sides.black.tags.includes("雁木"));
 const yagura=classifyOpening(solo("7g7f 6g6f 7i6h 6h7g 6i7h 9g9f 1g1f"));
 assert(yagura.sides.black.tags.includes("矢倉"));
});
test("腰掛け銀は右銀の経路と直後ろの5七歩が必要",()=>{
 const r=classifyOpening(solo("7g7f 6i7h 7i6h 4g4f 3i4h 4h4g 4g5f 9g9f 1g1f"));
 assert(r.sides.black.tags.includes("腰掛け銀"));
 const q=classifyOpening(solo("7g7f 6i7h 7i6h 4g4f 5g5f 5f5e 3i4h 4h4g 4g5f 9g9f 1g1f"));
 assert(!q.sides.black.tags.includes("腰掛け銀"));
});
test("美濃と穴熊は必要な金銀と香の配置で確認",()=>{
 const mino="7g7f 6g6f 2h6h 3i3h 6i5h 5i4h 4h3i 3i2h";
 assert(classifyOpening(solo(mino+" 9g9f 1g1f")).sides.black.tags.includes("美濃囲い"));
 const ana=classifyOpening(solo(mino+" 1i1h 2h1i 3g3f 2i3g 3h2i 2i2h 4i3i 3i2i 9g9f 1g1f"));
 assert(ana.sides.black.tags.includes("穴熊"));
});
test("棒銀・袖飛車・右玉を居飛車系の補助タグとして判定",()=>{
 const b=classifyOpening(solo("7g7f 6i7h 7i6h 2g2f 2f2e 3i3h 3h2g 2g2f 9g9f 1g1f"));
 assert(b.sides.black.tags.includes("棒銀"));
 const sleeve=classifyOpening(solo("7g7f 6i7h 7i6h 3g3f 2h3h 9g9f 1g1f"));
 assert(sleeve.sides.black.tags.includes("袖飛車"));
 const yu=classifyOpening(solo("3g3f 2i3g 3g4e 3i3h 3h3g 5i4h 2h2i 9g9f 1g1f"));
 assert.deepEqual(yu.sides.black.tags,["居飛車","右玉"]);
});
test("角交換から振っても角換わりを残さず、振り直しの経過を保存",()=>{
 const r=classifyOpening(game("7g7f 3c3d 2g2f 2b8h+ 7i8h 8c8d 6g6f 8d8e 2h6h 4a3b 5i4h 7a6b 4h3h 5a4b 8h7g 6b7a 6h8h 9c9d 9g9f 1c1d 1g1f 7a6b"));
 assert(r.sides.black.tags.includes("角交換振り飛車"));
 assert(r.sides.black.tags.includes("向かい飛車"));
 assert(!r.sides.black.tags.includes("一手損角換わり"));
 assert(r.sides.black.evidence.some(e=>e.tag === "四間飛車"));
});
test("変則・奇襲：嬉野流・鬼殺し・筋違い角・角頭歩・早石田",()=>{
 const ureshino=classifyOpening(solo("7i6h 5g5f 6h5g 9g9f 1g1f"));
 assert(ureshino.sides.black.tags.includes("嬉野流"));
 assert(!classifyOpening(solo("7g7f 6g6f 7i6h 6h7g 6i7h 9g9f 1g1f")).sides.black.tags.includes("嬉野流"));
 assert(classifyOpening(game("7g7f 3c3d 8i7g 8c8d")).sides.black.tags.includes("鬼殺し"));
 const sujichigai=classifyOpening(game("7g7f 3c3d 8h2b+ 3a2b B*4e"));
 assert(sujichigai.sides.black.tags.includes("筋違い角"));
 assert(!sujichigai.sides.white.tags.includes("筋違い角"));
 assert(classifyOpening(game("7g7f 3c3d 8g8f 8c8d")).sides.black.tags.includes("角頭歩"));
 const hayaishi=classifyOpening(game("7g7f 3c3d 7f7e 8c8d 2h7h 8d8e 7h7f 4a3b 5i4h 6a5b 4h3h 5a4b"));
 assert(hayaishi.sides.black.tags.includes("早石田"));
 assert(hayaishi.sides.black.tags.includes("石田流"));
});
test("囲い：アヒル・舟囲い・高美濃・銀冠と、穴熊の居飛車・振り飛車の区別",()=>{
 const ahiru=classifyOpening(solo("6i7h 7i6h 5i5h 3i4h 4i3h 9g9f 1g1f")).sides.black.tags;
 assert(ahiru.includes("アヒル囲い"));
 assert(ahiru.includes("アヒル戦法"));
 const funa=classifyOpening(game("5i6h 3c3d 6h7h 4c4d 4i5h 8b4b 9g9f 5a6b 1g1f 6b7b 3g3f 9c9d 2g2f 7a8b 1i1h"));
 assert.equal(funa.sides.white.base,"振り飛車");
 assert(funa.sides.black.tags.includes("舟囲い"));
 assert(!classifyOpening(solo("5i6h 6h7h 4i5h 9g9f 1g1f")).sides.black.tags.includes("舟囲い"));
 const mino="7g7f 6g6f 2h6h 3i3h 6i5h 5i4h 4h3i 3i2h";
 assert(!classifyOpening(solo(mino+" 9g9f 1g1f")).sides.black.tags.includes("片美濃囲い"));
 const takamino=classifyOpening(solo(mino+" 4g4f 5h4g 9g9f 1g1f")).sides.black.tags;
 assert(takamino.includes("高美濃囲い"));
 const ginkan=classifyOpening(solo(mino+" 4g4f 5h4g 2g2f 3h2g 4g4h 4h3h 9g9f 1g1f")).sides.black.tags;
 assert(ginkan.includes("銀冠"));
 const furiAna=classifyOpening(solo(mino+" 1i1h 2h1i 3g3f 2i3g 3h2i 2i2h 4i3i 3i2i 9g9f 1g1f")).sides.black.tags;
 assert(furiAna.includes("穴熊") && furiAna.includes("振り飛車穴熊"));
 const ibiAna=classifyOpening(solo("7g7f 8h7g 9i9h 5i6h 6h7h 7h8h 8h9i 7i8h 6i7h 1g1f 2g2f")).sides.black.tags;
 assert(ibiAna.includes("穴熊") && ibiAna.includes("居飛車穴熊"));
});
test("居玉は戦いが始まった時点の玉の位置で判定",()=>{
 const r=classifyOpening(game("2g2f 8c8d 2f2e 8d8e 2e2d 2c2d 2h2d 8e8f 8g8f 8b8f 2d2c+"));
 assert(r.sides.black.tags.includes("居玉"));
 assert(r.sides.white.tags.includes("居玉"));
 assert(!classifyOpening(solo("5i6h 6h7h 4i5h 9g9f 1g1f")).sides.black.tags.includes("居玉"));
});
