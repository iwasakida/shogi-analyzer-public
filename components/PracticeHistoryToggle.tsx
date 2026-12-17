"use client";

export function PracticeHistoryToggle({ label, count, open, controls, onToggle }: { label: string; count: number; open: boolean; controls: string; onToggle: () => void }) {
  return <button type="button" className="practice-history-toggle" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    {label} <small>{count.toLocaleString("ja-JP")}件</small><span aria-hidden="true">{open ? "−" : "＋"}</span>
  </button>;
}
