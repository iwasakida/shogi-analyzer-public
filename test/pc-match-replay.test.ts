import assert from "node:assert/strict";
import { test } from "node:test";
import { Color, InitialPositionSFEN, Position } from "tsshogi";
import { replayPcMatch, restorePcMatch, restorePcMatchSettings, pcInitialPositionError, takeBackPcMatch } from "../components/PcMatch";

test("投了後に選んだ手までの局面と手番を再現する", () => {
  const moves = [{ usi: "7g7f", label: "▲７六歩" }, { usi: "3c3d", label: "△３四歩" }];
  const start = replayPcMatch(InitialPositionSFEN.STANDARD, moves, 0);
  const first = replayPcMatch(InitialPositionSFEN.STANDARD, moves, 1);
  const second = replayPcMatch(InitialPositionSFEN.STANDARD, moves, 2);
  assert.equal(start?.sfen, InitialPositionSFEN.STANDARD);
  assert.equal(start?.last, undefined);
  assert.equal(first?.last, "76");
  assert.equal(Position.newBySFEN(first!.sfen)?.color, Color.WHITE);
  assert.equal(second?.last, "34");
  assert.equal(Position.newBySFEN(second!.sfen)?.color, Color.BLACK);
  assert.equal(replayPcMatch(InitialPositionSFEN.STANDARD, moves, 3), null);
  assert.equal(replayPcMatch(InitialPositionSFEN.STANDARD, [{ usi: "bogus", label: "" }], 1), null);
});

test("保存した対局は合法手を再生して復元し、破損した棋譜は拒否する", () => {
  const moves = [{ usi:"7g7f",label:"改ざんされた表示" },{ usi:"3c3d",label:"△３四歩" }];
  const final = replayPcMatch(InitialPositionSFEN.STANDARD,moves,2)!;
  const saved = { id:"saved",initialSfen:InitialPositionSFEN.STANDARD,sfen:final.sfen,player:Color.BLACK,seconds:3,moves,result:"あなたの負け（投了）" };
  const restored = restorePcMatch(saved);
  assert.equal(restored?.sfen,final.sfen);
  assert.equal(restored?.moves[0].label,"▲７六歩");
  assert.equal(restorePcMatch({...saved,sfen:InitialPositionSFEN.STANDARD}),null);
  assert.equal(restorePcMatch({...saved,moves:[...moves,{usi:"7g7f"}]}),null);
});


test("PC対局設定は有効な駒落ち・手番・思考時間を復元し、不正な値は既定値に戻す", () => {
  assert.deepEqual(restorePcMatchSettings({initialSfen:InitialPositionSFEN.HANDICAP_BISHOP,playerSide:Color.WHITE,seconds:30}),
    {initialSfen:InitialPositionSFEN.HANDICAP_BISHOP,customSfen:InitialPositionSFEN.STANDARD,playerSide:Color.WHITE,seconds:30,blunder:0});
  assert.deepEqual(restorePcMatchSettings({initialSfen:"invalid",playerSide:"invalid",seconds:NaN}),
    {initialSfen:InitialPositionSFEN.STANDARD,customSfen:InitialPositionSFEN.STANDARD,playerSide:Color.BLACK,seconds:3,blunder:0});
  assert.equal(restorePcMatchSettings({blunder:2}).blunder,2);
  assert.equal(restorePcMatchSettings({blunder:9}).blunder,0);
  for (const seconds of [1,2,3,5,10,30,60]) {
    assert.equal(restorePcMatchSettings({seconds}).seconds,seconds);
    assert.equal(restorePcMatch({id:"time",initialSfen:InitialPositionSFEN.STANDARD,sfen:InitialPositionSFEN.STANDARD,player:Color.BLACK,seconds,moves:[]})?.seconds,seconds);
  }
  assert.equal(restorePcMatchSettings(null).seconds,3);
  assert.equal(restorePcMatchSettings({seconds:"30"}).seconds,3);
});


test("自由設定の局面を検証し、後手での対局も保存から復元する",()=>{
  const position=Position.newBySFEN(InitialPositionSFEN.STANDARD)!;
  const move=position.createMoveByUSI("7g7f")!;position.doMove(move);
  assert.equal(pcInitialPositionError(position.sfen),"");
  const game={id:"custom",initialSfen:position.sfen,sfen:position.sfen,player:Color.WHITE,seconds:3,moves:[]};
  assert.equal(restorePcMatch(game)?.player,Color.WHITE);
  assert.equal(restorePcMatch({...game,initialSfen:InitialPositionSFEN.HANDICAP_BISHOP,sfen:InitialPositionSFEN.HANDICAP_BISHOP})?.player,Color.WHITE);
  assert.equal(restorePcMatchSettings({initialSfen:"custom",customSfen:position.sfen}).customSfen,position.sfen);
  assert.match(pcInitialPositionError("9/9/9/9/9/9/9/9/9 b - 1"),/玉/);
  assert.match(pcInitialPositionError("invalid"),/形式/);
  assert.match(pcInitialPositionError(InitialPositionSFEN.STANDARD.replace(" b - "," b 19P ")),/枚数/);
});

test("対局日時を復元し、古い棋譜や不正な日時でも対局を失わない",()=>{
  const saved={id:"date",initialSfen:InitialPositionSFEN.STANDARD,sfen:InitialPositionSFEN.STANDARD,player:Color.BLACK,seconds:3,moves:[],startedAt:"2026-10-16T15:15:00.000Z"};
  assert.equal(restorePcMatch(saved)?.startedAt,saved.startedAt);
  assert.equal(restorePcMatch({...saved,startedAt:undefined})?.startedAt,undefined);
  assert.equal(restorePcMatch({...saved,startedAt:"invalid"})?.startedAt,undefined);
  assert.equal(restorePcMatch({...saved,startedAt:"invalid"})?.id,"date");
});

test("dojo public source metadata survives restore and malformed metadata does not discard a game", () => {
 const game={id:"source-test",initialSfen:InitialPositionSFEN.STANDARD,sfen:InitialPositionSFEN.STANDARD,player:Color.BLACK,seconds:3,moves:[],dojoId:"dojo-test"};
 const dojoSource={event:"竜王戦",blackName:"先手棋士",whiteName:"後手棋士"};
 assert.deepEqual(restorePcMatch({...game,dojoSource})?.dojoSource,dojoSource);
 for(const invalid of [null,{...dojoSource,blackName:5},{...dojoSource,event:"x".repeat(201)}]) {
  const restored=restorePcMatch({...game,dojoSource:invalid});
  assert(restored);assert.equal(restored.dojoSource,undefined);
 }
});

test("待ったは応手後に2手、思考中に1手戻し、先後とPCの初手を守る", () => {
 const moves=["7g7f","3c3d","2g2f","8c8d"].map(usi=>({usi,label:usi}));
 const expected=[
  InitialPositionSFEN.STANDARD,
  'lnsgkgsnl/1r5b1/ppppppppp/9/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL w - 1',
  'lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P6/PP1PPPPPP/1B5R1/LNSGKGSNL b - 1',
  'lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1',
 ];
 for(const player of [Color.BLACK,Color.WHITE]) {
  for(let count=0;count<=moves.length;count++) {
   const current=replayPcMatch(InitialPositionSFEN.STANDARD,moves,count)!;
   const game={id:"undo",initialSfen:InitialPositionSFEN.STANDARD,...current,player,seconds:3,moves:moves.slice(0,count)};
   const restored=takeBackPcMatch(game);
   const firstOwn=player===Color.BLACK?0:1;
   if(count<=firstOwn){assert.equal(restored,null);continue;}
   const target=count-(Position.newBySFEN(current.sfen)!.color===player?2:1);
   assert(restored);assert.equal(restored.moves.length,target);
   assert.equal(restored.sfen,expected[target]);
   assert.equal(restored.last,[undefined,"76","34","26"][target]);
   assert.equal(Position.newBySFEN(restored.sfen)!.color,player);
   assert(restorePcMatch(restored));
   assert.equal(takeBackPcMatch({...game,result:"あなたの負け（投了）"}),null);
  }
 }
});

test("待ったは駒取り・成り・駒打ちと持ち駒も元に戻す", () => {
 const initialSfen="4k4/9/4s4/4P4/9/9/9/9/4K4 b R 1";
 for(const sequence of [["5d5c+","5a6a"],["R*4e","5a6a"]]) {
  const moves=sequence.map(usi=>({usi,label:usi})),current=replayPcMatch(initialSfen,moves,2);
  assert(current);
  const restored=takeBackPcMatch({id:"undo-pieces",initialSfen,...current,player:Color.BLACK,seconds:3,moves});
  assert(restored);assert.equal(restored.sfen,initialSfen);assert.equal(restored.moves.length,0);assert.equal(restored.last,undefined);
 }
});

test("対局の評価値を保存・復元し、待ったでは戻した先より後の記録を除く",()=>{
 const moves=[{usi:"7g7f",label:"▲７六歩"},{usi:"3c3d",label:"△３四歩"}];
 const start=InitialPositionSFEN.STANDARD,first=replayPcMatch(start,moves,1)!,end=replayPcMatch(start,moves,2)!;
 const saved={id:"evaluation-game",initialSfen:start,sfen:end.sfen,player:Color.BLACK,seconds:3,moves,evaluations:[{ply:0,sfen:start,score:{type:"cp",value:50},depth:8},{ply:1,sfen:first.sfen,score:{type:"cp",value:-120},depth:10},{ply:2,sfen:end.sfen,score:{type:"mate",value:3},depth:12}]};
 const restored=restorePcMatch(saved)!;
 assert.deepEqual(restored.evaluations,saved.evaluations);
 assert.deepEqual(takeBackPcMatch(restored)?.evaluations?.map(point=>point.ply),[0]);
 assert.equal(restorePcMatch({...saved,evaluations:[{...saved.evaluations[0],sfen:"another-branch"}]})?.evaluations?.length,0);
});
