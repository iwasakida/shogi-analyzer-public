import test from "node:test";
import assert from "node:assert/strict";
import { buildPosition, composeOnce, createRng } from "../lib/tsume-compose.mjs";
import { mixedCandidate, motifCandidate } from "../lib/tsume-compose-motifs.mjs";
import { backwardCandidates } from "../lib/tsume-compose-long.mjs";

test("手筋から作る候補は玉を1枚含み、ほとんどが合法な局面になる", () => {
  const rng = createRng(5);
  let legal = 0;
  for (let i = 0; i < 200; i += 1) {
    const candidate = motifCandidate(rng);
    assert.equal([...candidate.board.values()].filter((piece) => piece === "k").length, 1);
    if (buildPosition(candidate)) legal += 1;
  }
  assert.ok(legal >= 190, `合法な形が少なすぎる: ${legal}/200`);
});

test("手筋の候補でも composeOnce は従来どおり3手詰の作品を返す", () => {
  const rng = createRng(7), started = Date.now();
  let found = null;
  while (!found && Date.now() - started < 20_000) found = composeOnce(rng, {}, { candidate: mixedCandidate });
  assert.ok(found, "20秒で1問も作れなかった");
  assert.equal(found.solution.length, 3);
});

test("逆算の駒移動は王手地点に届く位置から作る", () => {
  const problem = { board: new Map([["5,3", "k"]]), hand: ["g"] };
  const ordered = backwardCandidates(problem);
  assert.ok(ordered.some((item) => item.moveFrom === "5,4" && item.piece === "G" && item.dropAt === "5,3"));
  assert.ok(ordered.some((item) => item.moveFrom === "4,5" && item.piece === "N" && item.dropAt === "5,3"));
  assert.ok(ordered.some((item) => item.moveFrom === "5,7" && item.piece === "R" && item.dropAt === "5,3"));
  assert.ok(!ordered.some((item) => item.moveFrom === "1,1" && item.piece === "G"));
  assert.equal(ordered[0].type, "g");
});
