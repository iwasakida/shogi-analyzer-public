import test from "node:test";
import assert from "node:assert/strict";
import {matchReportGroups, matchReportStats, matchReportTagGroups} from "../components/MatchReport";

test("相手の戦型と自分の手番の4区分で集計し、不明を混ぜない", () => {
  const games = [
    {id:"1",side:"black",result:"win",strategy:"居飛車・角換わり",savedAt:0},
    {id:"2",side:"white",result:"loss",strategy:"居飛車",savedAt:0},
    {id:"3",side:"black",result:"draw",strategy:"四間飛車",savedAt:0},
    {id:"4",side:"white",result:"win",strategy:"中飛車",savedAt:0},
    {id:"5",side:"white",result:"loss",strategy:"不明",savedAt:0},
  ] as Parameters<typeof matchReportGroups>[0];
  const groups = matchReportGroups(games);
  assert.deepEqual(groups.map(group=>[group.name,group.games.map(game=>game.id)]), [
    ["対居飛車 · 先手",["1"]],["対居飛車 · 後手",["2"]],
    ["対振り飛車 · 先手",["3"]],["対振り飛車 · 後手",["4"]],
  ]);
  assert.deepEqual(groups.map(group=>matchReportStats(group.games).rate), [100,0,null,100]);
});

test("棋譜カードは相手の複数タグと先後の視点を表示", async()=>{
 const {createElement}=await import("react");
 const {renderToStaticMarkup}=await import("react-dom/server");
 const {ReportGameCard}=await import("../components/MatchReport");
 const sfen="lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
 const game={id:"test",side:"white",result:"win",strategy:"振り飛車",tags:["振り飛車","三間飛車","石田流"],savedAt:0,blackName:"相手",whiteName:"設定名",positions:[{sfen}]} as Parameters<typeof ReportGameCard>[0]["game"];
 const html=renderToStaticMarkup(createElement(ReportGameCard,{game,onOpen:()=>{}}));
 for(const text of ["#振り飛車","#三間飛車","#石田流","後手視点 · 反転"]) assert(html.includes(text),text);
 assert(!html.includes("が手前"));
 const cells=html.split('class="research-start-cell"').slice(1);
 assert(cells[10].includes('research-start-piece gote">飛'),"反転時は先手飛車が左上・逆向き");
 assert(cells[70].includes('research-start-piece">飛'),"後手飛車は右下・手前向き");
 assert(html.lastIndexOf("☖ 後手・設定名")>html.lastIndexOf("research-start-board"),"本人の持ち駒も手前");
 const blackHtml=renderToStaticMarkup(createElement(ReportGameCard,{game:{...game,side:"black"},onOpen:()=>{}}));
 assert(!blackHtml.includes("が手前"));
 assert(blackHtml.includes("先手視点"));
 assert(!blackHtml.includes("後手視点 · 反転"));
 assert(blackHtml.split('class="research-start-cell"').slice(1)[70].includes('research-start-piece">飛'));
});

test("除外一覧は戦型不明・勝率対象外・本人未特定を重複せず理由付きで表示",async()=>{
 const {matchReportExcluded}=await import("../components/MatchReport");
 const games=[
  {id:"ok",side:"black",result:"win",strategy:"居飛車",savedAt:0},
  {id:"both",side:"black",result:"unknown",strategy:"不明",savedAt:0},
  {id:"draw",side:"white",result:"draw",strategy:"振り飛車",savedAt:0},
  {id:"unmatched",side:null,result:"unknown",strategy:"不明",savedAt:0},
 ] as Parameters<typeof matchReportExcluded>[0];
 const excluded=matchReportExcluded(games);
 assert.deepEqual(excluded.map(game=>game.id),["both","draw","unmatched"]);
 assert.deepEqual(excluded[0].exclusionReasons,["相手の戦型が不明","結果不明（勝率から除外）"]);
 assert.deepEqual(excluded[2].exclusionReasons,["本人を特定できない"]);
 assert.equal(matchReportStats(games.filter(game=>game.side)).rate,100);
});

test("指定された期間と開いた区分を表示する",async()=>{
 const {createElement}=await import("react");
 const {renderToStaticMarkup}=await import("react-dom/server");
 const {MatchReport}=await import("../components/MatchReport");
 const games=[{id:"excluded",side:null,result:"unknown",strategy:"不明",savedAt:Date.now(),blackName:"テスト先手",whiteName:"テスト後手"}] as Parameters<typeof MatchReport>[0]["games"];
 const props={games,playerName:"オーナー",onOpenGame:()=>{},view:{period:"30",selectedGroup:"excluded"},onViewChange:()=>{}};
 const restored=renderToStaticMarkup(createElement(MatchReport,props));
 assert.match(restored,/value="30" selected/);
 assert.match(restored,/除外された棋譜の一覧/);
 assert.match(restored,/テスト先手/);
});

test("戦型タグの順序・格納形式によらず集計し、不明扱いをしない",async()=>{
 const {matchReportExcluded}=await import("../components/MatchReport");
 const games=[
  {id:"reverse",side:"white",result:"loss",strategy:"四間飛車・振り飛車",tags:["四間飛車","振り飛車"],savedAt:0},
  {id:"normal",side:"white",result:"loss",strategy:"振り飛車・四間飛車",tags:["振り飛車","四間飛車"],savedAt:0},
  {id:"legacy",side:"black",result:"win",strategy:"美濃囲い・三間飛車",savedAt:0},
  {id:"tags",side:"black",result:"win",strategy:"不明",tags:["角換わり","居飛車"],savedAt:0},
  {id:"draw",side:"black",result:"draw",strategy:"不明",tags:["石田流","三間飛車"],savedAt:0},
  {id:"conflict",side:"white",result:"win",strategy:"不明",tags:["振り飛車","居飛車"],savedAt:0},
 ] as Parameters<typeof matchReportGroups>[0];
 assert.deepEqual(matchReportGroups(games).map(group=>group.games.map(game=>game.id)),[["tags"],[],["legacy","draw"],["reverse","normal"]]);
 const excluded=matchReportExcluded(games);
 assert.deepEqual(excluded.map(game=>game.id),["draw","conflict"]);
 assert.deepEqual(excluded[0].exclusionReasons,["引き分け（勝率から除外）"]);
});
test("相手の戦法・囲いのタグごとに成績を集計し、変則戦法を種類で分ける",()=>{
 const g=(id:string,result:"win"|"loss",tags:string[])=>({id,side:"black" as const,result,strategy:tags.join("・"),tags,savedAt:0});
 const groups=matchReportTagGroups([g("a","loss",["居飛車","嬉野流","居玉"]),g("b","loss",["居飛車","嬉野流"]),g("c","win",["居飛車","嬉野流"]),g("d","win",["振り飛車","四間飛車","美濃囲い"])]);
 const ureshino=groups.find(group=>group.tag==="嬉野流");
 assert.equal(ureshino?.games.length,3);
 assert.equal(ureshino?.category,"変則・奇襲");
 assert.equal(groups[0].tag,"嬉野流");
 assert(!groups.some(group=>group.tag==="居飛車"));
 assert.equal(groups.find(group=>group.tag==="美濃囲い")?.category,"囲い");
});
