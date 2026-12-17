import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PieceType } from "tsshogi";
import { PromotionChoiceDialog } from "../components/PromotionChoiceDialog";

test("成り選択は対象の駒と成った駒を表示する", () => {
  for (const [pieceType, plain, promoted] of [
    [PieceType.PAWN,"歩","と"], [PieceType.LANCE,"香","杏"],
    [PieceType.KNIGHT,"桂","圭"], [PieceType.SILVER,"銀","全"],
    [PieceType.ROOK,"飛","龍"],
  ] as const) {
    const html=renderToStaticMarkup(<PromotionChoiceDialog pieceType={pieceType} onUnpromoted={()=>{}} onPromoted={()=>{}} onCancel={()=>{}}/>);
    assert.match(html,new RegExp(`promotion-piece" aria-hidden="true">${plain}</span>`));
    assert.match(html,new RegExp(`promotion-piece promoted" aria-hidden="true">${promoted}</span>`));
    assert.match(html,/aria-label="成り方を選択"/);
    assert.equal((html.match(/<button /g)||[]).length,2);
  }
});
