import test from "node:test";
import assert from "node:assert/strict";
import { kifuOutcome, resultForPlayer } from "../lib/kifu-result";
const sfen="l1k4rl/1g2g4/pp1P1s3/2pN4p/P2pSpP2/2P5P/3S1G1+l1/+r3S1g2/6K1L b 2BN6P2np 116";
test("文字化けした終局行でも保存済みの詰みと手番から勝敗を表示",()=>{
 const positions=[{sfen,move:"詰み"}];
 assert.equal(resultForPlayer("115 �����み","sampleOpponent","オーナー","オーナー",positions),"win");
 assert.equal(resultForPlayer("115 �����み","sampleOpponent","オーナー","sampleOpponent",positions),"loss");
 assert.equal(resultForPlayer("115 �����み","sampleOpponent","オーナー","別名",positions),undefined);
});
test("終局情報がない局面や不正な手番からは勝敗を推測しない",()=>{
 assert.equal(resultForPlayer("115 �����み","相手","オーナー","オーナー",[{sfen,move:"☖３八金"}]),"unknown");
 assert.equal(resultForPlayer("115 �����み","相手","オーナー","オーナー",[{sfen:"invalid",move:"詰み"}]),"unknown");
});
test("本文の勝敗と引き分けの判定を維持",()=>{
 assert.equal(resultForPlayer("まで114手で後手の勝ち","相手","オーナー"),"win");
 assert.equal(resultForPlayer("115 投了","相手","オーナー"),"win");
 assert.equal(resultForPlayer("千日手","相手","オーナー"),"draw");
 assert.equal(resultForPlayer("112 投了","相手","オーナー"),"loss");
});

test('複数の本人名を勝敗集計に使い、空欄は本人と判定しない',()=>{
 assert.equal(resultForPlayer('まで114手で後手の勝ち','相手','棋譜用の名前','SampleWarsName\n棋譜用の名前'),'win');
 assert.equal(resultForPlayer('まで114手で後手の勝ち','SampleWarsName','相手','SampleWarsName\n棋譜用の名前'),'loss');
 assert.equal(resultForPlayer('まで114手で後手の勝ち','相手','オーナー',''),undefined);
});

test("消費時間付きの棋譜本文だけで両方の手番の勝敗を判定する", () => {
 const blackResigns = "  131 投了         ( 0:00/00:00:00)\r\n# 出典 将棋DB2";
 const whiteResigns = "  142 投了         ( 0:00/00:00:00)\n# 出典 将棋DB2";
 assert.equal(resultForPlayer(blackResigns, "吉池隆真", "藤井聡太", "吉池隆真"), "loss");
 assert.equal(resultForPlayer(whiteResigns, "吉池隆真", "三枚堂達也", "吉池隆真"), "win");
 assert.equal(resultForPlayer(blackResigns, "佐藤慎一", "吉池隆真", "吉池隆真"), "win");
});

test("駒落ちの初手と、引き分け・変化の終局行を区別する", () => {
 assert.equal(kifuOutcome("手合割：香落ち\n103 投了 (0:00/00:00:00)"), "black");
 assert.equal(kifuOutcome("83 千日手 (0:00/00:00:00)"), "draw");
 assert.equal(kifuOutcome("25 投了 (0:00/00:00:00)\n変化：20手\n22 投了"), "white");
 assert.equal(kifuOutcome("* 千日手になりそう\n25 投了"), "white");
});
