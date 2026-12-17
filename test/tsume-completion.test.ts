import assert from "node:assert/strict";
import test from "node:test";
import { tsumeCompletion } from "../components/tsume/TsumePractice";

test("詰みの結果文言は手数と挑戦状況に合わせる", () => {
  const longer = tsumeCompletion(false, false, 9, 5);
  assert.equal(longer.correct, false);
  assert.match(longer.message, /5手で詰む手順/);
  assert.doesNotMatch(longer.message, /詰みを逃した|正解です/);

  const assisted = tsumeCompletion(true, false, 5, 5);
  assert.equal(assisted.correct, false);
  assert.match(assisted.message, /ヒントまたはAI解析/);

  const previousMiss = tsumeCompletion(false, true, 5, 5);
  assert.equal(previousMiss.correct, false);
  assert.match(previousMiss.message, /先に不正解の手/);

  const correct = tsumeCompletion(false, false, 5, 5);
  assert.equal(correct.correct, true);
  assert.match(correct.message, /^正解です/);
});
