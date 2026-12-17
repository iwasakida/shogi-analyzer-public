import { Position } from "tsshogi";
import { displayMove, displayPv } from "../lib/shogi-notation";

const notation = (sfen: string, usi: string) => {
  const position = Position.newBySFEN(sfen);
  if (!position) throw new Error(`テスト局面を生成できません: ${sfen}`);
  const move = position.createMoveByUSI(usi);
  if (!move || !position.isValidMove(move)) throw new Error(`テスト指し手が合法ではありません: ${usi}`);
  return displayMove(position, move);
};

const standard = "lnsgkgsnl/1r5b1/ppppppppp/9/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1";
if (notation(standard, "7g7f") !== "▲７六歩") throw new Error("通常の歩の表記が不正です。");
if (displayPv(standard, ["7g7f", "3c3d"]).join(" ") !== "▲７六歩 △３四歩") throw new Error("読み筋の基本表記が不正です。");

// 2枚の金が同じ升へ動ける場合は移動方向で区別する。
const twoGolds = "4k4/9/9/9/9/9/3G1G3/9/4K4 b - 1";
const rightGold = notation(twoGolds, "6g5f");
const leftGold = notation(twoGolds, "4g5f");
if (!/[右左]/.test(rightGold) || !/[右左]/.test(leftGold) || rightGold === leftGold) throw new Error(`金の左右表記が不正です: ${rightGold} / ${leftGold}`);

// 飛車が成る手は「飛…成」、すでに成っている駒は「龍…」として区別する。
const rookPromotion = "k8/4R4/9/9/9/9/9/9/4K4 b - 1";
const promoted = notation(rookPromotion, "5b5a+");
if (!promoted.includes("飛") || !promoted.endsWith("成") || promoted.includes("龍")) throw new Error(`飛車成の表記が不正です: ${promoted}`);

// 横移動と前進の飛車が同じ升へ成れる局面では「寄成」「上成」で区別する。
const twoRooks = "k8/9/2R6/9/4R4/9/9/9/K8 b - 1";
const rookSidePromote = notation(twoRooks, "7c5c+");
const rookUpPromote = notation(twoRooks, "5e5c+");
if (!rookSidePromote.endsWith("飛寄成")) throw new Error(`飛車の寄成表記が不正です: ${rookSidePromote}`);
if (!rookUpPromote.endsWith("飛上成")) throw new Error(`飛車の上成表記が不正です: ${rookUpPromote}`);

// 玉を飛車の王手から遮っている金は、移動先へ利いていても合法には動けない。
// その駒を曖昧候補として「直・右・左」等を付けてはならない。
const pinnedGold = "k3r4/9/9/9/9/9/9/4GG3/4K4 b - 1";
const onlyLegalGold = notation(pinnedGold, "4h4g");
if (/[右左直寄引上]/.test(onlyLegalGold)) throw new Error(`ピン駒を候補に含めた不要な修飾があります: ${onlyLegalGold}`);

console.log("Shogi notation: basic moves, legal disambiguation, 寄成/上成, and promotion: OK");
