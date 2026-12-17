import assert from "node:assert/strict";
import test from "node:test";
import { analysisContextMatches, currentAnalysisError, pendingAnalysisForConnection, hasAnalysisOutput } from "../lib/research-analysis-transport.mjs";

const active = { researchId: "research-1", nodeId: "node-34", analysisSessionId: "request-2", requestId: "request-2", positionKey: "position-34" };

test("research analysis accepts only the selected request, research and node", () => {
  assert.equal(analysisContextMatches({ ...active }, active), true);
  assert.equal(analysisContextMatches({ ...active, nodeId: "node-old" }, active), false);
  assert.equal(analysisContextMatches({ ...active, researchId: "research-old" }, active), false);
});

test("a current engine error is actionable while a late prior error is ignored", () => {
  assert.equal(currentAnalysisError({ ...active }, active), true);
  assert.equal(currentAnalysisError({ ...active, requestId: "request-old", analysisSessionId: "request-old" }, active), false);
  assert.equal(currentAnalysisError({}, active), true);
});

test("a queued analysis is replayed only for the still-current active position", () => {
  const pending = { type: "analyze", sfen: "sfen-34", context: active, multiPv: 5 };
  assert.equal(pendingAnalysisForConnection(pending, active, "sfen-34", true), pending);
  assert.equal(pendingAnalysisForConnection(pending, { ...active, requestId: "new" }, "sfen-34", true), null);
  assert.equal(pendingAnalysisForConnection(pending, active, "sfen-other", true), null);
  assert.equal(pendingAnalysisForConnection(pending, active, "sfen-34", false), null);
});

test("a disconnected graph search resumes without enabling live analysis", () => {
  const context = { ...active, purpose: "kifu-graph" };
  const pending = { type: "analyze", sfen: "sfen-34", context, multiPv: 1 };
  assert.equal(pendingAnalysisForConnection(pending, context, "sfen-34", false), pending);
  assert.equal(pendingAnalysisForConnection(pending, { ...context, requestId: "new" }, "sfen-34", false), null);
});

test("analyze acknowledgement and score-only packets are not principal variation output",()=>{
  assert.equal(hasAnalysisOutput({type:"status",analyzing:true}),false);
  assert.equal(hasAnalysisOutput({score:{type:"cp",value:100},candidates:[]}),false);
  assert.equal(hasAnalysisOutput({candidates:[{pv:["7g7f"]}]}),true);
  assert.equal(hasAnalysisOutput({bestmove:"7g7f"}),true);
  assert.equal(hasAnalysisOutput({terminal:"checkmate"}),true);
});
