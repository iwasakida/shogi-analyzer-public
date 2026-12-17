"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PositionPreview } from "./PositionPreview";
import { snapshotFromSFEN } from "../lib/analyze-kifu";

export function PositionHoverPreview({ title, sfen, anchor, flipped, positionLabel = "開始局面", detailed = false, onClose }: { title:string; sfen:string; anchor:HTMLButtonElement; flipped:boolean; positionLabel?:string; detailed?:boolean; onClose?:()=>void }) {
  const previewRef = useRef<HTMLElement>(null);
  const [placement, setPlacement] = useState<{left: number; top: number} | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      if (!previewRef.current || !anchor.isConnected) return;
      const rect = anchor.getBoundingClientRect();
      const { width, height } = previewRef.current.getBoundingClientRect();
      const left = rect.right + 12 + width <= window.innerWidth - 12
        ? rect.right + 12
        : rect.left - width - 12 >= 12 ? rect.left - width - 12 : (detailed ? window.innerWidth - 12 : rect.right) - width;
      setPlacement({ left: Math.max(12, Math.min(window.innerWidth - width - 12, left)),
        top: Math.max(12, Math.min(window.innerHeight - height - 12, rect.top)) });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(previewRef.current!);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { observer.disconnect(); window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor, detailed]);
  const position = useMemo(() => {
    try { return snapshotFromSFEN(sfen); }
    catch { return null; }
  }, [sfen]);
  const turn = sfen.split(/\s+/)[1] === "w" ? "後手番" : "先手番";
  return createPortal(<aside ref={previewRef} className={`research-start-preview${detailed ? " research-start-preview--detailed" : ""}`} style={{ ...placement, visibility: placement ? "visible" : "hidden" }} aria-label={`${title}の${positionLabel}`}>
    {onClose && <button type="button" onClick={onClose}>プレビューを閉じる</button>}
    <strong title={title}>{title}</strong>
    <small>{positionLabel}{detailed ? <b className="preview-turn">{turn}</b> : `・${turn}`}</small>
    {position ? <PositionPreview position={position} flipped={flipped} label={`${positionLabel}の盤面`} detailed={detailed} /> : <span className="research-start-unavailable">局面を表示できません</span>}
  </aside>, document.body);
}
