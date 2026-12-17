import test from "node:test";
import {validateHistoryMetadata,applyHistoryMetadata} from '../lib/kifu-history-edit.mjs';
import assert from "node:assert/strict";
import { mergeKifuHistory } from "../lib/kifu-history.mjs";

test("同じ棋譜IDの再送は1件を更新し、別の履歴を失わない", () => {
  const old = [
    { id: "game:a", fingerprint: "a", text: "A", savedAt: 1, moves: 1 },
    { id: "game:b", fingerprint: "b", text: "B", savedAt: 2, moves: 2 },
  ];
  const updated = mergeKifuHistory(old, { id: "game:a", fingerprint: "a", text: "A", savedAt: 3, moves: 3 });
  assert.equal(updated.length, 2);
  assert.deepEqual(updated.map((item) => item.id), ["game:a", "game:b"]);
  assert.equal(updated[0].moves, 3);
  assert.equal(mergeKifuHistory(updated, updated[0]).filter((item) => item.id === "game:a").length, 1);
});

test("旧画面から保存しても新しい複数戦型タグを保持する",()=>{
 const opening={version:"2026-10-10.1",sides:{black:{base:"振り飛車",tags:["振り飛車","三間飛車","石田流"]}}};
 const saved=[{id:"x",text:"same",savedAt:1,opening,blackStrategy:"振り飛車・三間飛車・石田流"}];
 const merged=mergeKifuHistory(saved,{id:"x",text:"same",savedAt:2,blackStrategy:"三間飛車",positions:[{sfen:"analysis"}]});
 assert.deepEqual(merged[0].opening,opening);
 assert.equal(merged[0].blackStrategy,"振り飛車・三間飛車・石田流");
 assert.deepEqual(merged[0].positions,[{sfen:"analysis"}]);
});

const metadata={blackName:'新しい先手',whiteName:'新しい後手',blackTags:['振り飛車','三間飛車','石田流'],whiteTags:['居飛車','穴熊']};
const opening={version:'test',black:'居飛車',white:'振り飛車',sides:{black:{base:'居飛車',tags:['居飛車'],evidence:[]},white:{base:'振り飛車',tags:['振り飛車'],evidence:[]}}};
const game={id:'test',text:'棋譜原文',fingerprint:'original',savedAt:100,moves:80,positions:[{sfen:'position',analysis:{cp:1}}],opening};
test('名前と複数タグのみ編集し、棋譜・手数・保存日・解析を保つ',()=>{
 const edited=applyHistoryMetadata(game,validateHistoryMetadata(metadata));
 assert.equal(edited.blackName,'新しい先手');assert.deepEqual(edited.opening.sides.black.tags,metadata.blackTags);assert.equal(edited.opening.sides.black.base,'振り飛車');
 for(const key of ['text','fingerprint','savedAt','moves','positions'])assert.deepEqual(edited[key],game[key]);
 assert.equal(game.opening.sides.black.base,'居飛車');
});
test('古いタブの保存や再読込でも手動の名前とタグを優先',()=>{
 const edited=applyHistoryMetadata(game,metadata);
 const merged=mergeKifuHistory([edited],{...game,blackName:'旧名',opening});
 assert.equal(merged.length,1);assert.equal(merged[0].blackName,metadata.blackName);assert.deepEqual(merged[0].opening.sides.white.tags,metadata.whiteTags);
});
test('空タグを保存でき、重複は除去、不正な名前や過剰タグは拒否',()=>{
 assert.deepEqual(validateHistoryMetadata({...metadata,blackTags:[]}).blackTags,[]);
 assert.deepEqual(validateHistoryMetadata({...metadata,blackTags:['居飛車','居飛車']}).blackTags,['居飛車']);
 for(const patch of [{blackName:''},{blackName:'a\nb'},{blackTags:['a'.repeat(31)]},{whiteTags:Array(13).fill('tag')}])assert.throws(()=>validateHistoryMetadata({...metadata,...patch}));
});
test('削除履歴は古い端末の同期で復活せず、新規保存でも削除情報を保持',()=>{
 const deleted={...game,deletedAt:200};
 assert.deepEqual(mergeKifuHistory([deleted],game),[deleted]);
 const saved=mergeKifuHistory([deleted],{id:'other',text:'別の棋譜',savedAt:300});
 assert.equal(saved.find(item=>item.id==='test').deletedAt,200);
 const restored=mergeKifuHistory([deleted],{...game,savedAt:301});
 assert.equal(restored.length,1);assert.equal(restored[0].deletedAt,undefined);
});
