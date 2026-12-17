import test from "node:test";
import assert from "node:assert/strict";
import { NORMAL_KIFU_STATE_KEY, parseNormalKifuState, shouldPersistNormalKifuState } from "../lib/normal-kifu-state.mjs";

test("通常検討の復元状態は手順列・変化局面・現在indexを保持する", () => {
  const state = parseNormalKifuState(JSON.stringify({ version: 1, text: "先手：A", blackName: "A", whiteName: "B", index: 1, isVariation: true,
    mainline: [{ sfen: "start", move: "開始局面" }, { sfen: "main", move: "▲７六歩", moveUsi: "7g7f" }],
    positions: [{ sfen: "start", move: "開始局面" }, { sfen: "branch", move: "▲２六歩", moveUsi: "2g2f", last: "26" }] }));
  assert.equal(NORMAL_KIFU_STATE_KEY, "shogi-normal-kifu-state-v1");
  assert.equal(state.index, 1); assert.equal(state.isVariation, true); assert.equal(state.blackName, "A");
  assert.deepEqual(state.positions[1], { sfen: "branch", move: "▲２六歩", moveUsi: "2g2f", last: "26" });
});

test("壊れた通常検討復元データは無視する", () => {
  assert.equal(parseNormalKifuState("not-json"), null);
  assert.equal(parseNormalKifuState(JSON.stringify({ version: 1, text: "", mainline: [], positions: [], index: 0 })), null);
  assert.equal(parseNormalKifuState(JSON.stringify({ version: 1, text: "x", mainline: [{ sfen: "s", move: "開始局面" }], positions: [{ sfen: "s", move: "開始局面" }], index: 2 })), null);
});

test("復元完了前と自由検討中は通常検討の保存を実行しない", () => {
  assert.equal(shouldPersistNormalKifuState({ restored: false, mode: "normal", investigation: false }), false);
  assert.equal(shouldPersistNormalKifuState({ restored: true, mode: "normal", investigation: false }), true);
  assert.equal(shouldPersistNormalKifuState({ restored: true, mode: "normal", investigation: true }), false);
});
