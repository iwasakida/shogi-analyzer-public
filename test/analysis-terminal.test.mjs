import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { Position } from "tsshogi";
import { UsiReadyGate } from "../lib/usi-ready-gate.mjs";
import { concurrentEngineProfile } from "../lib/user-engines.mjs";
import { listLegalMoves } from "../lib/tsume-solver.mjs";

const source = readFileSync(new URL("../server.mjs", import.meta.url), "utf8");
const Engine = vm.runInNewContext(`${source.slice(source.indexOf("class UsiEngine"), source.indexOf("await app.prepare();"))}\nUsiEngine`, {
  process, Position, UsiReadyGate, concurrentEngineProfile, seatProfile: (profile) => concurrentEngineProfile(profile), initialEngineProfile:{id:"current",path:"",args:[],options:{}}, analysisLimitMs:60000, configuredEvaluationModel:() => null,
  listTsumeLegalMoves:listLegalMoves, clearTimeout, console,
});
function finish(sfen, bestmove, stopReason = null) {
  const messages = [], engine = new Engine((_id, message) => messages.push(message));
  engine.activeRootPosition = Position.newBySFEN(sfen);
  engine.activeSFEN = sfen; engine.activeSessionId = "review";
  engine.activeContext = { purpose:"normal", requestId:"review-request" };
  engine.activeDurationMs = 1000; engine.commandReady = true; engine.analyzing = true;
  engine.stopReason = stopReason;
  engine.onLine(`bestmove ${bestmove}`);
  return messages;
}
test("a mated review position finishes with no legal candidates instead of waiting forever", () => {
  const messages = finish("4k4/4G4/4K4/9/9/9/9/9/9 w - 1", "resign");
  assert.equal(messages.find(m => m.type === "bestmove").terminal, "checkmate");
  assert.equal(messages.at(-1).finished, true);
  assert.equal(messages.at(-1).analyzing, false);
});
test("resign is not called checkmate when legal moves still exist", () => {
  const messages = finish(Position.newBySFEN("lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1").sfen, "resign");
  assert.equal(messages.find(m => m.type === "bestmove").terminal, undefined);
  assert.equal(messages.at(-1).finished, true);
});
test("an intentional stop remains distinguishable from natural search completion", () => {
  const messages = finish("4k4/4G4/4K4/9/9/9/9/9/9 w - 1", "resign", "manual");
  assert.equal(messages.at(-1).finished, false);
});
