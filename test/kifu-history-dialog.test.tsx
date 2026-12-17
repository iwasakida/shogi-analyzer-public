import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { KifuHistoryDialog } from "../components/KifuHistoryDialog";
const render=(blackName:string,whiteName:string)=>renderToStaticMarkup(<KifuHistoryDialog playerName="オーナー" initialEditId="test" items={[{id:"test",blackName,whiteName,moves:30,savedAt:1,blackStrategy:"居飛車・角換わり",whiteStrategy:"振り飛車・三間飛車・石田流",tags:[]}]} onClose={()=>{}} onOpen={()=>{}} onSave={async()=>{}} onDelete={async()=>{}}/>);
test("本人が先手なら相手のタグを1か所に表示する",()=>{
 const html=render("オーナー","相手");
 assert.match(html,/石田流を削除/); assert.doesNotMatch(html,/角換わりを削除/);
 assert.equal((html.match(/aria-label="タグを追加"/g)||[]).length,1);
});
test("本人が後手なら先手のタグを表示する",()=>{
 const html=render("相手","オーナー");
 assert.match(html,/角換わりを削除/);assert.doesNotMatch(html,/石田流を削除/);
});
test("本人未特定なら編集対象を選択できる",()=>{
 assert.match(render("先手","後手"),/<select/);
});

test("本人の対局名が未設定でも棋譜の勝者を表示する", () => {
 const html = renderToStaticMarkup(<KifuHistoryDialog playerName="" items={[{id:"pro",blackName:"吉池隆真",whiteName:"藤井聡太",text:"131 投了 ( 0:00/00:00:00)",moves:130,savedAt:1,tags:[]}]} onClose={()=>{}} onOpen={()=>{}} onSave={async()=>{}} onDelete={async()=>{}}/>);
 assert.match(html, /後手の勝ち/);
 assert.doesNotMatch(html, /結果不明/);
});

test("お気に入りも同じ対局者・タグ入力で保存し、削除対象を明示する",()=>{
 const html=renderToStaticMarkup(<KifuHistoryDialog collection="favorites" playerName="オーナー" initialEditId="favorite" items={[{id:"favorite",blackName:"相手",whiteName:"オーナー",moves:0,savedAt:123,tags:[],metadataOverride:{blackName:"相手",whiteName:"オーナー",blackTags:["右玉"],whiteTags:["居飛車"]}}]} onClose={()=>{}} onOpen={()=>{}} onSave={async()=>{}} onDelete={async()=>{}}/>);
 assert.match(html,/先手の対局者名/);assert.match(html,/後手の対局者名/);
 assert.match(html,/右玉を削除/);assert.doesNotMatch(html,/居飛車を削除/);
 assert.match(html,/お気に入りから削除/);assert.doesNotMatch(html,/履歴から削除/);
});
