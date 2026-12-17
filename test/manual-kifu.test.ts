import assert from "node:assert/strict";
import {test} from "node:test";
import {Color,InitialPositionSFEN} from "tsshogi";
import {manualDraftFromText,manualKifuText,manualRecord,restoreManualDraft,type ManualKifuDraft} from "../lib/manual-kifu";
import {analyzeKifu} from "../lib/analyze-kifu";
import {resultForPlayer} from "../lib/kifu-result";
const base:ManualKifuDraft={id:"manual:test",initialSfen:InitialPositionSFEN.STANDARD,moves:["7g7f","3c3d"],blackName:"オーナー",whiteName:"対面の相手",date:"2026-10-17",event:"練習会",place:"将棋会館",note:"対面対局",result:"unknown"};
test("手入力の棋譜はKIFとして保存・再読込でき、名前・日付・手順を保持する",()=>{
 const text=manualKifuText(base),positions=analyzeKifu(text),restored=manualDraftFromText(base.id,text);
 assert.equal(positions.length,3);assert.equal(positions[2].moveUsi,"3c3d");assert.equal(positions[0].blackName,base.blackName);
 assert.deepEqual(restored,base);assert.equal(restoreManualDraft(restored)?.id,base.id);
});
test("勝敗は明示した結果のみを使用し、途中と不明を勝敗にしない",()=>{
 for(const [result,expected] of [["black","win"],["white","loss"],["draw","draw"],["ongoing","unknown"],["unknown","unknown"]] as const) {
  const text=manualKifuText({...base,result,note:"引き分けになりそうだった局面"});assert.equal(resultForPlayer(text,base.blackName,base.whiteName,"オーナー",analyzeKifu(text)),expected);
  assert.equal(manualDraftFromText(base.id,text).result,result);
 }
});
test("不正手・不正な下書き・ヘッダーへの改行挿入は拒否する",()=>{
 assert.throws(()=>manualKifuText({...base,moves:["7g7e"]}));
 assert.throws(()=>manualKifuText({...base,blackName:"本人\n後手：別人"}));
 assert.equal(restoreManualDraft({...base,moves:["bad"]}),null);
 assert.equal(restoreManualDraft({...base,id:"bad"}),null);
 assert.throws(()=>manualRecord(base,-1));
});
test("駒落ちの開始手番を保持し、成り・駒打ちをKIFへ保存できる",()=>{
 const handicap={...base,initialSfen:InitialPositionSFEN.HANDICAP_BISHOP,moves:["3c3d"]};
 assert.equal(manualRecord(handicap,0).position.color,Color.WHITE);
 assert.equal(analyzeKifu(manualKifuText(handicap))[0].sfen,manualRecord(handicap,0).position.sfen);
 for(const move of ["5d5c+","R*4e"]) {
  const draft={...base,initialSfen:"4k4/9/4s4/4P4/9/9/9/9/4K4 b R 1",moves:[move]};
  assert.equal(analyzeKifu(manualKifuText(draft)).at(-1)!.sfen.split(" ").slice(0,3).join(" "),manualRecord(draft).position.sfen.split(" ").slice(0,3).join(" "));
 }
});

test("別名の保存名もKIFと下書きに保持する",()=>{
 const draft={...base,title:"大会の振り返り"};
 assert.equal(manualDraftFromText(draft.id,manualKifuText(draft)).title,draft.title);
 assert.equal(restoreManualDraft(draft)?.title,draft.title);
});

test("名前を訂正中の未完成の下書きでも指し手を失わない",()=>{
 const draft={...base,blackName:"",whiteName:" "};
 assert.deepEqual(restoreManualDraft(draft)?.moves,base.moves);
 assert.equal(restoreManualDraft(draft)?.blackName,"");
 assert.throws(()=>manualKifuText(draft));
});
