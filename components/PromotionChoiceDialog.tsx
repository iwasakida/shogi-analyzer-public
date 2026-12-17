"use client";

import React, { useEffect } from "react";
import { PieceType, promotedPieceType, standardPieceName } from "tsshogi";

export function PromotionChoiceDialog({ pieceType, onUnpromoted, onPromoted, onCancel }: {
  pieceType: PieceType;
  onUnpromoted: () => void;
  onPromoted: () => void;
  onCancel: () => void;
}) {
  const plainName = standardPieceName(pieceType);
  const promotedName = standardPieceName(promotedPieceType(pieceType));
  const glyphs: Record<string,string> = { 成香:"杏", 成桂:"圭", 成銀:"全", 竜:"龍" };
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onCancel]);

  return <div className="promotion-backdrop" role="presentation" onMouseDown={(event) => {
    if (event.target === event.currentTarget) onCancel();
  }}>
    <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="成り方を選択">
      <h2>成りますか？</h2>
      <button type="button" aria-label={`${plainName}のまま指す（不成り）`} onClick={onUnpromoted}><span className="piece promotion-piece" aria-hidden="true">{plainName}</span><span>不成り</span></button>
      <button type="button" className="promote" aria-label={`${promotedName}に成る`} autoFocus onClick={onPromoted}><span className="piece promotion-piece promoted" aria-hidden="true">{glyphs[promotedName] || promotedName}</span><span>成り</span></button>
    </div>
  </div>;
}
