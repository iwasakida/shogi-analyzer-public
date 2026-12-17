import React from "react";
import { Color } from "tsshogi";
import type { AnalyzedPosition } from "../lib/analyze-kifu";

const promotedLabels = ["と", "杏", "圭", "全", "馬", "龍", "竜"];
const ranks = ["一", "二", "三", "四", "五", "六", "七", "八", "九"];

export function PositionPreview({ position, flipped = false, label = "盤面プレビュー", blackName, whiteName, detailed = false }: {
  position: AnalyzedPosition;
  flipped?: boolean;
  label?: string;
  blackName?: string;
  whiteName?: string;
  detailed?: boolean;
}) {
  const topColor = flipped ? Color.BLACK : Color.WHITE;
  const hand = (color: Color) => {
    const black = color === Color.BLACK;
    const side = black ? "☗ 先手" : "☖ 後手";
    const name = black ? blackName : whiteName;
    const pieces = black ? position.blackHandPieces : position.whiteHandPieces;
    if (!detailed) return <span className="research-start-hand">{side}{name ? `・${name}` : ""}の持ち駒　{black ? position.blackHand : position.whiteHand}</span>;
    return <span className="research-start-hand">
      <strong>{side}の持ち駒</strong>
      <span className="preview-hand-items">
        {pieces.length ? pieces.map(piece => <span key={piece.type}>{piece.label}{piece.count > 1 && `×${piece.count}`}</span>) : "なし"}
      </span>
    </span>;
  };
  const board = <div className="research-start-board" role="img" aria-label={label}>
    {Array.from({ length: 81 }, (_, index) => {
      const piece = position.pieces[flipped ? `${1 + index % 9}${9 - Math.floor(index / 9)}` : `${9 - index % 9}${1 + Math.floor(index / 9)}`];
      const text = piece?.label === "成香" ? "杏" : piece?.label === "成桂" ? "圭" : piece?.label === "成銀" ? "全" : piece?.label;
      return <span className="research-start-cell" key={index}>
        {piece && <span className={`research-start-piece${detailed ? " piece" : ""}${piece.color === topColor ? " gote" : ""}${detailed && promotedLabels.includes(text ?? "") ? " promoted" : ""}`}>{text}</span>}
      </span>;
    })}
  </div>;

  return <>
    {hand(topColor)}
    {detailed ? <div className="preview-board-frame">
      <div className="preview-files" aria-hidden="true">
        {ranks.map((rank, index) => <span key={rank}>{flipped ? index + 1 : 9 - index}</span>)}
      </div>
      {board}
      <div className="preview-ranks" aria-hidden="true">
        {ranks.map((rank, index) => <span key={rank}>{flipped ? ranks[8 - index] : rank}</span>)}
      </div>
    </div> : board}
    {hand(flipped ? Color.WHITE : Color.BLACK)}
  </>;
}
