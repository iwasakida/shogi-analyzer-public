"use client";
// 手順の再生を ← → キーで1手ずつ動かす（2026-11-28 ユーザー依頼）。好手問題・必死問題で使う。
// 詰将棋（components/tsume/TsumePractice.tsx）と棋譜からの問題（app/page.tsx）は同じ動きを各画面で持っている。
// 入力欄・ダイアログにいるときと、修飾キーを押しているときは動かさない。
import { useEffect } from "react";

export function useArrowSteps(enabled: boolean, step: (delta: -1 | 1) => void) {
  useEffect(() => {
    if (!enabled) return;
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (target?.isContentEditable || target?.closest("input,textarea,select,[role=dialog],[role=radiogroup]")) return;
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [enabled, step]);
}

/**
 * 結果のダイアログのボタンに、画面を動かさずにフォーカスを移す（2026-11-28）。autoFocus はフォーカスした要素を見せるために
 * 後ろの画面をスクロールさせることがあり、答えた前後で盤の位置がずれる一因になる。ref に渡す（関数を作り直さないので、表示したときだけ呼ばれる）。
 */
export const focusWithoutScroll = (element: HTMLElement | null) => { element?.focus({ preventScroll: true }); };
