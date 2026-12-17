import test from "node:test";
import assert from "node:assert/strict";
import { buildKifuProblems, buildProblem, buildResearchProblemTargets, buildResearchProblems, classifyKifuBlunder, classifyKifuBlunders, drawNextProblem, judgeAnswer, lossForSide, problemKey, selectUnprocessedGames, hasRequiredMateProof, NEXT_MOVE_RULE_VERSION } from "../lib/next-move.mjs";
import { Position } from "tsshogi";
import { solveTsume } from "../lib/tsume-solver.mjs";
import { NEXT_MOVE_PLAY_ANALYSIS_MS, nextMoveAnalysisSettingsForContext, parseNextMoveAnalysisSettings, nextMoveAnswerTiming } from "../lib/next-move-analysis-settings.mjs";
import { verifyKifuProblem } from "../lib/next-move-verification.mjs";

test("大きな形勢変化の境界と小さなゼロ跨ぎを区別する", () => {
  for (const [best, played, expected] of [
    [1500,100,["advantage-lost"]], [800,200,["advantage-lost"]], [799,200,[]], [1500,1000,[]],
    [100,-1000,["balanced-to-losing"]], [-200,-800,["balanced-to-losing"]], [-201,-1000,[]],
    [200,-300,["swing"]], [200,-299,[]], [300,-300,["swing"]], [44,-7,[]], [150,-150,[]], [-1000,-1500,[]],
  ]) assert.deepEqual(classifyKifuBlunders({type:"cp",value:best},{type:"cp",value:played}),expected);
  for(const best of [-35281,-1000,-201,-200,0,800]) {
    assert.deepEqual(classifyKifuBlunders({type:"cp",value:best},{type:"mate",value:-3}),best>=-200?["mated"]:[]);
  }
  assert.deepEqual(classifyKifuBlunders({type:"mate",value:-22},{type:"mate",value:-3}),[]);
  assert.deepEqual(classifyKifuBlunders({type:"cp",value:1500,bound:"lowerbound"},{type:"cp",value:100}),[]);
  for (const side of ["black","white"]) {
    const sign=side==="black"?1:-1;
    assert.equal(judgeAnswer({answer:"other",bestMove:"best",bestScore:44*sign,answerScore:-7*sign,side}).status,"alternative");
  }
});

test("候補を同じ時間で再解析し、条件から外れたものや不確定なものは保存しない", async () => {
  const sfen="lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
  const row={sfen,side:"black",playedMove:"7g7f",extractionReasons:["balanced-to-losing"]};
  const calls=[];
  const run=async (playedScore,bound)=>verifyKifuProblem(row,{durationMs:3000},async (position,settings)=>{
    calls.push(settings);
    return {bestmove:"2g2f",score:{type:"cp",value:position.includes("2P6")?playedScore:100,...(bound?{bound}: {})},pv:["2g2f"]};
  });
  const verified=await run(-1000);
  assert.equal(verified.problem.verified,true);
  assert.equal(verified.problem.loss,1100);
  assert.equal(calls.length,3);
  assert.ok(calls.every(settings=>settings.durationMs===15000&&settings.multiPv===1));
  assert.equal((await run(-7)).problem,null);
  assert.equal((await run(-1000,"upperbound")).insufficient,true);
  // Revalidation must reject a superficially eligible row if the best continuation is already losing.
  for(const best of [-35281,-201,-200]) {
    for(const side of ["black","white"]) {
      const sign=side==="black"?1:-1;
      const result=await verifyKifuProblem({...row,side,extractionReasons:["mated"]},{durationMs:3000},async position=>({bestmove:"2g2f",score:position.includes("2P6")?{type:"mate",value:-3*sign}:{type:"cp",value:best*sign},pv:["2g2f"]}));
      assert.equal(result.problem,null,"mate scores without checking-mate proof cannot be saved");
    }
  }
  assert.equal((await verifyKifuProblem({...row,sfen:"invalid"},{durationMs:3000},()=>{throw Error("must not analyze");})).problem,null);
});

test("通常解析の非王手の詰みを除外し、即詰みを全応手探索で検証する", async () => {
  const after=(sfen,usi)=>{const p=Position.newBySFEN(sfen);assert(p.doMove(p.createMoveByUSI(usi)));return p.sfen;};
  const quietSfen="l4r1nl/3kg1g2/p6p1/2pPp3p/1p1s2p2/P5P1P/1PS1PP1P1/2GK1G3/LN2r2NL w N2b2s3p 80";
  const quietRow={sfen:quietSfen,side:"white",playedMove:"5i2i+",extractionReasons:["mate-missed"]};
  const quietPlayed=after(quietSfen,quietRow.playedMove);
  assert.equal((await verifyKifuProblem(quietRow,{durationMs:3000},async sfen=>({bestmove:"5i8i+",score:sfen===quietPlayed?{type:"cp",value:-35281}:{type:"mate",value:-17}}),()=>{throw Error("quiet move must not enter tsume search");})).problem,null);
  const cases=[
    {sfen:"l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1Pn/P2P2P1K/B2S3gP/4G4/L1R5L w S3N5Pp 108",side:"white",bestMove:"4e3f",playedMove:"8b9b",reason:"mate-missed",bestScore:{type:"mate",value:-3},playedScore:{type:"cp",value:-100}},
    {sfen:"l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1PK/P2P2P2/B2S3gP/4G4/L1R5L b S4N5Pp 1",side:"black",bestMove:"1g1f",playedMove:"1e1f",reason:"mated",bestScore:{type:"cp",value:100},playedScore:{type:"mate",value:-3}},
  ];
  for(const row of cases) {
    const playedSfen=after(row.sfen,row.playedMove);
    const analyze=async sfen=>({bestmove:row.bestMove,score:sfen===playedSfen?row.playedScore:row.bestScore});
    const input={...row,extractionReasons:[row.reason]};
    const verified=await verifyKifuProblem(input,{durationMs:3000},analyze,async(sfen,options)=>solveTsume(sfen,options));
    assert.equal(verified.problem?.immediateMateVerified,true,row.reason);
    assert.equal(verified.problem.extractionVersion,NEXT_MOVE_RULE_VERSION);
    assert(hasRequiredMateProof(verified.problem));
    const unknown=await verifyKifuProblem(input,{durationMs:3000},analyze,async()=>({status:"unknown"}));
    assert.equal(unknown.problem,null);assert.equal(unknown.insufficient,true);
    assert(!hasRequiredMateProof({...verified.problem,extractionVersion:5}));
    assert(!hasRequiredMateProof({...verified.problem,immediateMateVerified:false}));
  }
  assert(hasRequiredMateProof({extractionCondition:"advantage-lost",extractionVersion:4}));
});

test("問題作成専用の解析設定は秒をミリ秒へ変換し、許可値以外を拒否する", () => {
  assert.deepEqual(parseNextMoveAnalysisSettings({ seconds: 1, multiPv: 1 }), { seconds: 1, multiPv: 1, durationMs: 1000 });
  assert.deepEqual(parseNextMoveAnalysisSettings({ seconds: 10, multiPv: 3 }), { seconds: 10, multiPv: 3, durationMs: 10000 });
  assert.equal(parseNextMoveAnalysisSettings({ seconds: 4, multiPv: 1 }), null);
  assert.equal(parseNextMoveAnalysisSettings({ seconds: 3, multiPv: 4 }), null);
  assert.deepEqual(nextMoveAnalysisSettingsForContext("next-move-question", null, null), { seconds: 3, multiPv: 3, durationMs: 3000 });
  assert.deepEqual(nextMoveAnalysisSettingsForContext("next-move-answer", 1000, null), { seconds: 1, multiPv: 1, durationMs: 1000 });
  assert.equal(nextMoveAnalysisSettingsForContext("normal", 60000, 5), null);
});

test("次の一手の再接続は問題種別ごとの解析条件を維持する", () => {
  assert.deepEqual(nextMoveAnalysisSettingsForContext("next-move-answer", undefined, undefined), { seconds: 3, multiPv: 1, durationMs: 3000 });
  assert.deepEqual(nextMoveAnalysisSettingsForContext("next-move-answer", 59_500, 1), { seconds: 59.5, multiPv: 1, durationMs: 59_500 });
});

test("次の一手は決定的な乱数でも一巡まで重複せず、周回境界で同じ問題を続けない", () => {
  const problems = [{ id: "a", sfen: "sfen-a" }, { id: "b", sfen: "sfen-b" }, { id: "c", sfen: "sfen-c" }];
  let state = {};
  const firstRound = [];
  for (let index = 0; index < problems.length; index += 1) {
    const draw = drawNextProblem(problems, state, () => 0);
    firstRound.push(draw.problem.id);
    state = draw.state;
  }
  assert.equal(new Set(firstRound).size, problems.length);
  const next = drawNextProblem(problems, state, () => 0);
  assert.notEqual(next.problem.id, firstRound.at(-1));
});

test("次の一手の0問・1問は黙って別問題へ差し替えない", () => {
  assert.equal(drawNextProblem([], {}, () => 0).problem, null);
  const only = [{ id: "only", sfen: "sfen-only" }];
  const first = drawNextProblem(only, {}, () => 0);
  const retry = drawNextProblem(only, first.state, () => 0);
  assert.equal(first.problem.id, "only");
  assert.equal(retry.problem.id, "only");
});

test("次の一手の回答判定と抽出条件を判定する", () => {
  assert.equal(lossForSide("black", 500, 150), 350);
  assert.equal(lossForSide("white", 500, 150), -350);
  assert.equal(buildProblem({ id:"one", sfen:"x", side:"black", ply:1, bestMove:"7g7f", playedMove:"2g2f", bestScore:500, playedScore:-200, legalMoveCount:2, analysisStatus:"complete" }).extractionCondition, "swing");
  assert.equal(buildProblem({ id:"only", sfen:"x", side:"black", bestMove:"7g7f", playedMove:"7g7f", bestScore:500, playedScore:0, legalMoveCount:1 }), null);
  assert.equal(classifyKifuBlunder({ type:"cp", value:-4000 }, { type:"cp", value:-3500 }), null);
  assert.equal(classifyKifuBlunder({ type:"cp", value:1 }, { type:"cp", value:-1 }), null);
  assert.equal(classifyKifuBlunder({ type:"mate", value:5 }, { type:"cp", value:200 }), "mate-missed");
  assert.equal(classifyKifuBlunder({ type:"cp", value:-200 }, { type:"mate", value:-3 }), "mated");
  assert.equal(judgeAnswer({ answer:"2g2f", bestMove:"7g7f", bestScore:500, answerScore:450, side:"black" }).status, "alternative");
  assert.equal(judgeAnswer({ answer:"2g2f", bestMove:"7g7f", bestScore:500, answerScore:100, side:"black" }).status, "incorrect");
  const screenshot=judgeAnswer({answer:"G*3c",bestMove:"P*8d",bestScore:{type:"cp",value:1526},answerScore:{type:"cp",value:-978},side:"black"});
  assert.equal(screenshot.status,"incorrect");assert.equal(screenshot.loss,2504);
  for(const [side,best,played] of [["black",{type:"cp",value:1526,bound:"lowerbound"},{type:"cp",value:-978,bound:"upperbound"}],["white",{type:"cp",value:-1526,bound:"upperbound"},{type:"cp",value:978,bound:"lowerbound"}]]) {
    assert.equal(judgeAnswer({answer:"other",bestMove:"best",bestScore:best,answerScore:played,side}).status,"incorrect");
    assert.equal(judgeAnswer({answer:"other",bestMove:"best",bestScore:{...best,bound:played.bound},answerScore:{...played,bound:best.bound},side}).status,"pending");
  }
  assert.equal(judgeAnswer({answer:"other",bestMove:"best",bestScore:{type:"cp",value:100,bound:"lowerbound"},answerScore:{type:"cp",value:0,bound:"upperbound"},side:"black"}).status,"pending");
  assert.equal(judgeAnswer({ answer:"5i5h", bestMove:"7g7f", bestScore:500, side:"black" }).status, "pending");
});

test("研究の分岐から重複しない問題を作り、別解を許容する", () => {
  const project = { id: "r1", rootNodeId: "root", nodes: {
    root: { id:"root", sfen:"startpos", ply:0, turn:"black", childIds:["a","b"], mainChildId:"a", isImportant:false, analysis:{ bestMoveUsi:"7g7f", evaluationCp:500, savedAt:"now", candidates:[{moveUsi:"2g2f"}] } },
    a: { id:"a", sfen:"after", ply:1, turn:"white", moveUsi:"2g2f", childIds:[], mainChildId:null, isImportant:false, analysis:{} },
    b: { id:"b", sfen:"after", ply:1, turn:"white", childIds:[], mainChildId:null, isImportant:false, analysis:{} },
  } };
  const problems = buildResearchProblems(project);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].bestMove, "7g7f");
  assert.equal(problemKey(problems[0]), "research:r1:0:startpos");
  assert.equal(judgeAnswer({ answer:"2g2f", bestMove:problems[0].bestMove, alternatives:problems[0].alternatives, bestScore:500, answerScore:460, side:"black" }).status, "alternative");
});

test("詰みと被詰みを手数の点差で比較せず、候補リストも無条件に正解にしない", () => {
  for (const side of ["black", "white"]) {
    const sign = side === "white" ? -1 : 1;
    const score = (type, value) => ({ type, value: value * sign });
    const base = { answer: "bad", bestMove: "best", alternatives: ["bad"], side, bestScore: score("mate", 7) };
    assert.equal(judgeAnswer({ ...base, answerScore: score("mate", -13) }).status, "incorrect");
    assert.equal(judgeAnswer({ ...base, answerScore: score("cp", 1637) }).status, "incorrect");
    assert.equal(judgeAnswer({ ...base, answerScore: score("mate", 13) }).status, "alternative");
    assert.equal(judgeAnswer({ ...base, answer: "best", answerScore: score("mate", 7) }).status, "correct");
    assert.equal(judgeAnswer({ ...base, answer: "best", answerScore: score("mate", -13) }).status, "incorrect");
    assert.equal(judgeAnswer({ ...base, bestScore: score("cp", 500), answerScore: score("mate", -13) }).status, "incorrect");
    assert.equal(judgeAnswer({ ...base, bestScore: score("cp", 500), answerScore: score("cp", 400) }).status, "alternative");
    assert.equal(judgeAnswer({ ...base, bestScore: score("cp", 500), answerScore: score("cp", 399) }).status, "incorrect");
    assert.equal(judgeAnswer({ ...base, bestScore: score("cp", 50), answerScore: score("cp", -10) }).status, "alternative");
    assert.equal(judgeAnswer({ ...base, answerScore: undefined }).status, "pending");
    assert.equal(judgeAnswer({ ...base, answer: "best", answerScore: undefined }).status, "pending");
    assert.equal(judgeAnswer({ ...base, answerScore: { ...score("mate", 7), bound: "lowerbound" } }).status, "pending");
  }
});

test("研究の出題対象は選択種別・手番に従い、末端局面を除外する", () => {
  const project = { id: "r2", name: "branch", rootNodeId: "root", nodes: {
    root: { id: "root", sfen: "root", ply: 0, turn: "black", childIds: ["main", "branch"], mainChildId: "main", isImportant: false, isMainLine: true },
    main: { id: "main", sfen: "main", ply: 1, turn: "white", moveUsi: "7g7f", parentId: "root", childIds: ["leaf"], mainChildId: "leaf", isImportant: false, isMainLine: true },
    branch: { id: "branch", sfen: "branch", ply: 1, turn: "white", moveUsi: "3c3d", parentId: "root", childIds: ["response"], mainChildId: "response", isImportant: false, isMainLine: false },
    response: { id: "response", sfen: "response", ply: 2, turn: "black", moveUsi: "2g2f", parentId: "branch", childIds: [], mainChildId: null, isImportant: false, isMainLine: false },
    leaf: { id: "leaf", sfen: "leaf", ply: 2, turn: "black", moveUsi: "8c8d", parentId: "main", childIds: [], mainChildId: null, isImportant: false, isMainLine: true },
  } };
  assert.deepEqual(buildResearchProblemTargets(project, { kinds: ["procedure"], side: "black" }).map((row) => row.researchNodeId), ["root"]);
  assert.deepEqual(buildResearchProblemTargets(project, { kinds: ["branch-response"], side: "white" }).map((row) => row.researchNodeId), ["main", "branch"]);
  assert.equal(buildResearchProblemTargets(project, { kinds: ["branch-response"], side: "black" }).length, 0);
  assert.equal(buildResearchProblemTargets(project, { kinds: ["important"] }).length, 0);
});

test("棋譜履歴は先後の手番視点で大きな転落だけを抽出する", () => {
  for(const side of ["black","white"]) {
    const sign=side==="black"?1:-1,turn=side==="black"?"b":"w",next=side==="black"?"w":"b";
    const history=[{id:side,blackName:side==="black"?"オーナー":"相手",whiteName:side==="white"?"オーナー":"相手",positions:[
      {sfen:`start ${turn} - 1`,analysis:{bestMove:"7g7f",score:{type:"cp",value:500*sign}}},
      {sfen:`after ${next} - 2`,moveUsi:"2g2f",analysis:{score:{type:"cp",value:-300*sign}}},
    ]},{id:"tiny",positions:[
      {sfen:`tiny ${turn} - 1`,analysis:{bestMove:"7g7f",score:side==="black"?{type:"cp",value:10}: -10}},
      {sfen:`tiny2 ${next} - 2`,moveUsi:"2g2f",analysis:{score:side==="black"?{type:"cp",value:-10}:10}},
    ]}];
    const problems=buildKifuProblems(history);
    assert.equal(problems.length,1);assert.equal(problems[0].side,side);
    assert.equal(problems[0].loss,800);assert.equal(problems[0].swing,true);
  }
});

test("オーナー側のみを未完了状態から重複なしで選ぶ", () => {
  const games = [{ id:"a", blackName:" オーナー ", whiteName:"相手" }, { id:"b", blackName:"相手", whiteName:"owner" }, { id:"c", blackName:"他", whiteName:"他" }, { id:"d", blackName:"オーナー", whiteName:"相手" }];
  const picked = selectUnprocessedGames(games, { a:{ status:"completed" } }, 2, () => 0);
  assert.deepEqual(picked.map((game) => game.id), ["b", "d"]);
  assert.deepEqual(selectUnprocessedGames(games, { a:{ status:"completed" }, b:{ status:"completed" } }, 20, () => 0).map((game) => game.id), ["d"]);
  assert.deepEqual(selectUnprocessedGames(games, { a:{ status:"interrupted" } }, 1, () => 0).map((game) => game.id), ["a"]);
});

test("詰み逃し・被詰みを抽出し、単純な差分は抽出しない", () => {
  const base = { id:"mate", blackName:"オーナー", whiteName:"相手", positions:[
    { sfen:"s b - 1", analysis:{ bestMove:"7g7f", score:{type:"mate", value:3} } },
    { sfen:"s2 w - 2", moveUsi:"7g7f", analysis:{ score:{type:"cp", value:-900} } },
    { sfen:"s3 b - 3", analysis:{ bestMove:"2g2f", score:-4000 } },
    { sfen:"s4 w - 4", moveUsi:"2g2f", analysis:{ score:-3500 } },
    { sfen:"s5 b - 5", analysis:{ bestMove:"3g3f", score:-200 } },
    { sfen:"s6 w - 6", moveUsi:"3g3f", analysis:{ score:{type:"mate", value:-3} } },
  ] };
  const rows = buildKifuProblems([base]);
  assert.deepEqual(rows.map((row) => row.extractionCondition), ["mate-missed", "mated"]);
});

test("棋譜の対象選択・手数範囲・既存問題除外を抽出へ渡す", () => {
  const history = [{ id:"g1", blackName:"オーナー", whiteName:"相手", positions:[
    { sfen:"a b - 1", analysis:{ bestMove:"7g7f", score:{type:"cp",value:500} } },
    { sfen:"b w - 2", moveUsi:"2g2f", analysis:{ score:{type:"cp",value:-200} } },
  ] }, { id:"g2", blackName:"オーナー", whiteName:"相手", positions:[] }];
  const rows = buildKifuProblems(history, { gameIds:["g1"], side:"black", plyStart:1, plyEnd:1 });
  assert.equal(rows.length, 0);
  const selected = buildKifuProblems(history, { gameIds:["g1"], side:"black", plyStart:0, plyEnd:0 });
  assert.equal(selected.length, 1);
  assert.deepEqual(classifyKifuBlunders({type:"cp",value:500}, {type:"cp",value:-200}), ["swing"]);
  assert.equal(buildKifuProblems(history, { excludeProblemIds:new Set([selected[0].id]) }).length, 0);
});

test("出題解析が終了した後に指しても、回答の解析時間を新しく確保する", () => {
  assert.deepEqual(nextMoveAnswerTiming(3000, 120000), { durationMs:3000, deadline:183000 });
  assert.deepEqual(nextMoveAnswerTiming(30000, 120000), { durationMs:30000, deadline:210000 });
  assert.deepEqual(nextMoveAnswerTiming(undefined, 120000), { durationMs:3000, deadline:183000 });
});

test("出題と回答は自由検討から独立した5秒の解析枠を使う", () => {
  assert.equal(NEXT_MOVE_PLAY_ANALYSIS_MS, 5000);
  assert.deepEqual(nextMoveAnswerTiming(NEXT_MOVE_PLAY_ANALYSIS_MS, 1000), {durationMs:5000,deadline:66000});
});

test("複数の対局名の棋譜を選び、空欄なら問題を抽出しない",()=>{
 const positions=[{sfen:'start b - 1',analysis:{bestMove:'7g7f',score:{type:'cp',value:500}}},{sfen:'after w - 2',moveUsi:'2g2f',analysis:{score:{type:'cp',value:-300}}}];
 const games=[{id:'wars',blackName:'SampleWarsName',whiteName:'相手',positions},{id:'kishou',blackName:'棋譜用の名前',whiteName:'相手',positions},{id:'other',blackName:'オーナー',whiteName:'相手',positions}];
 const playerName='SampleWarsName\n棋譜用の名前';
 assert.deepEqual(new Set(selectUnprocessedGames(games,{},5,()=>0,{playerName}).map(g=>g.id)),new Set(['wars','kishou']));
 assert.equal(buildKifuProblems(games,{playerName}).length,2);
 assert.deepEqual(selectUnprocessedGames(games,{},5,()=>0,{playerName:''}),[]);
 assert.deepEqual(buildKifuProblems(games,{playerName:''}),[]);
});

test('bounded next-move scores only decide when the entire possible range agrees',()=>{
  for(const side of ['black','white']) {
    const score=(value,bound)=>({type:'cp',value:side==='white'?-value:value,...(bound?{bound:side==='white'?(bound==='lowerbound'?'upperbound':'lowerbound'):bound}:{})});
    const judge=(best,played)=>judgeAnswer({answer:'other',bestMove:'best',bestScore:best,answerScore:played,side});
    assert.equal(judge(score(428),score(207,'lowerbound')).status,'pending');
    assert.equal(judge(score(428),score(328,'lowerbound')).status,'alternative');
    assert.equal(judge(score(428,'upperbound'),score(400)).status,'alternative');
    assert.equal(judge(score(428,'lowerbound'),score(400)).status,'pending');
    assert.equal(judge(score(428),score(327,'upperbound')).status,'incorrect');
    assert.equal(judge(score(428),score(327,'lowerbound')).status,'pending');
  }
});
