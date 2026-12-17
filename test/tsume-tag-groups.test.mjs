import test from "node:test";
import assert from "node:assert/strict";
import { groupTsumeTags, tsumeTagGroup } from "../lib/tsume-tag-groups.mjs";

test("タグを採点の加点項目ごとにまとめ、分類にないタグは「その他」にする", () => {
  assert.equal(tsumeTagGroup("簡素な詰め上がり"), "finish");
  assert.equal(tsumeTagGroup("限定打"), "sequence");
  assert.equal(tsumeTagGroup("新しいタグ"), "other");
  const groups = groupTsumeTags({ 一色詰: 2, 捨て駒: 5, 新しいタグ: 1 });
  assert.deepEqual(groups.map((group) => [group.label, group.tags.map((t) => t.tag)]), [["詰め上がりの形", ["一色詰"]], ["手筋・意外性", ["捨て駒"]], ["その他", ["新しいタグ"]]]);
});
