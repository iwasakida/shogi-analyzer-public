import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Position} from "tsshogi";
import {listLegalMoves} from "../lib/tsume-solver.mjs";
import {reviewDB,reviewOne} from "../lib/koushu-review.mjs";

test("好手の再解析は中断した探索を保存せず、再開時に同銀と同角を両方調べる",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"review-"));
  let db=reviewDB(dir);
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  const p={id:"test",sfen:"l5knl/3r1g3/3Pp1Pp1/4g3p/Pnp2PpN1/1BPG3RP/1P1pP4/1K2+s4/LNS5L w B4Pg2s 1",bestMove:"S*6h"};
  let controller=new AbortController(),calls=0;
  const engine={clear:async()=>{},go:async({movetime,sfen})=>{
    calls++;
    if(calls===2)controller.abort();
    const moves=movetime===60000?["S*6h","6b8b","S*7h"]:sfen.includes(" b ")?["6f6g"]:listLegalMoves(Position.newBySFEN(sfen)).some(m=>m.usi==="6g6h+")?["6g6h+"]:[listLegalMoves(Position.newBySFEN(sfen))[0].usi];
    return {bestmove:moves[0],lines:moves.map((m,i)=>({pv:[m],score:{type:"cp",value:1200-i*500}}))};
  }};
  const run=()=>reviewOne(p,db,engine,{signal:controller.signal,deadline:Infinity});
  await assert.rejects(run(),{name:"AbortError"});
  db.close();db=reviewDB(dir);
  assert.ok(db.get(p).root);assert.equal(db.get(p).reply,undefined);
  controller=new AbortController();
  assert.equal(await run(),true);
  const r=db.get(p);
  assert.equal(r.take_7i6h.threat.status,"mate");
  assert.ok(r.take_8f6h);
  assert.ok(r.defense_6f6g);
  assert.equal(r.threat.status,"mate");
  assert.equal(await run(),false);
  assert.equal(db.get({...p,bestMove:"6b8b"}).ready,undefined);
});

test("単一正解の出題には長時間の確認が必要で、優勢を保つ別手が見つかれば外す", async () => {
  const { hasVerifiedSingleAnswer } = await import("../lib/koushu-review.mjs");
  const problem = { id: "test", bestMove: "B*5g", bestScore: 1243, secondScore: 299 };
  const line = (move, value) => ({ pv: [move], score: { type: "cp", value } });
  const root = { movetime: 60000, bestmove: "B*5g", lines: [
    line("B*5g", 1243), line("2f1h+", 299), line("B*5i", 250),
  ] };
  assert.equal(hasVerifiedSingleAnswer(problem, {}), false);
  assert.equal(hasVerifiedSingleAnswer(problem, { root }), true);
  assert.equal(hasVerifiedSingleAnswer(problem, { root: { ...root, lines: [
    line("B*5g", 1137), line("2f1h+", 1120), line("B*5i", 868),
  ] } }), false);
  assert.equal(hasVerifiedSingleAnswer(problem, { root, other: { lines: [line("2g1h", -300)] } }), false);
  assert.equal(hasVerifiedSingleAnswer({ ...problem, id: "koushu-5ca2b4277f74" }, { root }), false);
});
