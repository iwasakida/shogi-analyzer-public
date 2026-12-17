import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { temporaryTsumeStore } from "./helpers/tsume-store.mjs";
import { importClassicTsume } from "../lib/tsume-classic.mjs";
import { rebuildTsumeSfen } from "../lib/tsume-analysis-snapshot.mjs";
import { composedMainLineResponse, getVerifiedTsumeSolution } from "../lib/tsume-playback.mjs";

test("古典詰将棋の掲載手順・長手数の出題・挑戦状況が他の出題元と共存する", (t) => {
  const store = temporaryTsumeStore(t);
  importClassicTsume(store);
  const stats = store.stats(), classicCount = stats.classic;
  const classics = Array.from({ length: Math.ceil(classicCount / 500) }, (_, page) =>
    store.list({ source: "classic", limit: 500, offset: page * 500 })).flat();
  assert.equal(classics.length, classicCount);
  const catalog = JSON.parse(readFileSync(new URL("../data/tsume-classics.json", import.meta.url), "utf8"));
  assert.equal(classicCount, catalog.length);
  const long = classics.filter((problem) => problem.matePly >= 13);
  assert.equal(stats.availability["13+"].classic.all, long.length);
  assert.equal(store.random({ source: "classic", minMatePly: 13 })?.total, long.length);
  assert(classics.some((problem) => problem.matePly > 31));
  for (const problem of classics) {
    assert(problem.sourceName);
    assert.match(problem.sourceId, /^https?:\/\//);
    assert(getVerifiedTsumeSolution(problem), `${problem.sourceName} ${problem.sourceNumber}`);
  }
  const problem = long.find((item) => item.sourceName === "象戯造物" && item.sourceNumber === 1);
  assert(problem);
  const moves = problem.solution.slice(0, 1);
  const sfen = rebuildTsumeSfen(problem, moves);
  assert.equal(composedMainLineResponse(problem, sfen, moves)?.move, problem.solution[1]);
  const practical = store.upsertProblem({ ...problem, sourceType: "history", verifiedStatus: "verified" });
  assert.notEqual(practical.id, problem.id);
  assert.deepEqual(store.list({ source: "practical" }).map((item) => item.id), [practical.id]);
  store.updateProgress(problem.id, { status: "correct", attempt: true });
  importClassicTsume(store);
  assert.equal(store.stats().classic, classicCount);
  assert.equal(store.stats().availability["13+"].classic.correct, 1);
  assert.equal(store.random({ source: "classic", minMatePly: 13, status: "correct" })?.id, problem.id);
  assert.equal(store.get(practical.id).status, "unattempted");
});
