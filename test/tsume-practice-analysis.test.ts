import assert from "node:assert/strict";
import test from "node:test";
import { tsumeAnalysisKey, tsumeHintNotice, tsumeHintFromLine, hasReusableTsumeAnswer } from "../lib/tsume-practice-analysis";
import { createTsumeSolveSnapshot, rebuildTsumeSfen } from "../lib/tsume-analysis-snapshot.mjs";
import type { TsumeProblem } from "../lib/tsume-types";
import { readFileSync } from "node:fs";

const fixture=JSON.parse(readFileSync(new URL("./fixtures/tsume-positions.json",import.meta.url),"utf8")).threePly;
const problem={id:"repeat",sfen:fixture.sfen,attacker:"white",matePly:3} as TsumeProblem;

test("same question and position reuse results after restart/undo, different problems and policies do not",()=>{
  const initial=createTsumeSolveSnapshot(problem,problem.sfen,[]);
  const after=createTsumeSolveSnapshot(problem,rebuildTsumeSfen(problem,fixture.pv.slice(0,1)),fixture.pv.slice(0,1));
  const cache=new Map([[tsumeAnalysisKey(after,"defense:false:2"),"prepared reply"]]);
  const replay=createTsumeSolveSnapshot({...problem},rebuildTsumeSfen(problem,fixture.pv.slice(0,1)),fixture.pv.slice(0,1));
  assert.equal(cache.get(tsumeAnalysisKey(replay,"defense:false:2")),"prepared reply");
  assert.notEqual(tsumeAnalysisKey(initial,"hint"),tsumeAnalysisKey(after,"hint"));
  for(const changed of [{...after,problemId:"other"},{...after,targetPly:5},{...after,attacker:"black" as const},{...after,initialSfen:"other"}])
    assert.equal(cache.get(tsumeAnalysisKey(changed,"defense:false:2")),undefined);
  assert.equal(cache.get(tsumeAnalysisKey(after,"defense:true:2")),undefined);
});

test("hint diagnoses only the current position and never blames the player at the initial position",()=>{
  const snapshot=createTsumeSolveSnapshot(problem,problem.sfen,[]);
  assert.match(tsumeHintNotice(snapshot,{generation:"test",status:"mate",pv:[],distance:5,complete:true,exact:true,distanceExact:true,allRepliesComplete:true,selection:"shortest-mate"}),/初期局面.*5手詰.*一致しません/);
  assert.match(tsumeHintNotice(snapshot,{generation:"test",status:"nomate",pv:[],complete:true}),/初期局面で3手以内の詰みを確認できません/);
  assert.doesNotMatch(tsumeHintNotice(snapshot,{generation:"test",status:"unknown",pv:[]}),/詰みません|外れ/);
  assert.equal(tsumeHintNotice(snapshot,{generation:"test",status:"mate",pv:[],distance:3}),"");
  const played={...snapshot,playedPly:2,remainingTargetPly:1};
  assert.match(tsumeHintNotice(played,{generation:"test",status:"mate",pv:[],distance:3}),/3手を超え/);
  assert.match(tsumeHintNotice(played,{generation:"test",status:"nomate",pv:[],complete:true}),/1手以内に詰みません/);
  assert.equal(tsumeHintNotice(played,{generation:"test",status:"mate",pv:[],distance:1}),"");
  assert.match(tsumeHintNotice(played,{generation:"test",status:"mate",pv:[],distance:3,complete:true,exact:true,distanceExact:true,allRepliesComplete:true,selection:"shortest-mate"}),/最短手順から外れ/);
  assert.doesNotMatch(tsumeHintNotice(snapshot,{generation:"test",status:"mate",pv:[],distance:5}),/不正解|以前の手|外れています/);
});


test("hint reuses the next move along a cached line, but never a different branch or problem",()=>{
  const source=createTsumeSolveSnapshot(problem,problem.sfen,[]);
  const moves=fixture.pv.slice(0,2);
  const current=createTsumeSolveSnapshot(problem,rebuildTsumeSfen(problem,moves),moves);
  const result={generation:"test",status:"mate" as const,pv:fixture.pv,distance:3};
  const hint=tsumeHintFromLine(source,result,current);
  assert.deepEqual(hint?.pv,fixture.pv.slice(2));assert.equal(hint?.distance,1);
  assert.equal(hint?.playedPly,2);assert.equal(hint?.currentSfen,current.currentSfen);
  assert.equal(hint?.complete,false);
  assert.equal(tsumeHintFromLine(source,result,{...current,moves:["other",moves[1]]}),null);
  assert.equal(tsumeHintFromLine(source,result,{...current,problemId:"other"}),null);
  assert.equal(tsumeHintFromLine(source,{...result,status:"unknown"},current),null);
});

test("finished incomplete answers can be retried instead of permanently reusing an unknown result",()=>{
  const result={generation:"test",status:"mate" as const,pv:fixture.pv,complete:false};
  assert.equal(hasReusableTsumeAnswer(result),true);
  assert.equal(hasReusableTsumeAnswer({...result,status:"unknown"}),false);
  assert.equal(hasReusableTsumeAnswer({...result,pv:[]}),false);
  assert.equal(hasReusableTsumeAnswer(null),false);
});
