"use client";
import type { ReactNode } from "react";

export function ChoiceCard({ selected, disabled = false, radio = false, label, onClick, className = "", children }: { selected: boolean; disabled?: boolean; radio?: boolean; label: string; onClick: () => void; className?: string; children: ReactNode }) {
  return <button type="button" className={`tsume-choice-card ${selected ? "selected" : ""} ${className}`} disabled={disabled} role={radio ? "radio" : undefined} tabIndex={radio ? selected ? 0 : -1 : undefined} aria-checked={radio ? selected : undefined} aria-pressed={radio ? undefined : selected} aria-label={label} onClick={onClick} onKeyDown={event=>{
    if(!radio||!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key))return;
    event.preventDefault();
    const buttons=Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const index=buttons.indexOf(event.currentTarget),delta=["ArrowLeft","ArrowUp"].includes(event.key)?-1:1;
    const next=buttons[event.key==="Home"?0:event.key==="End"?buttons.length-1:(index+delta+buttons.length)%buttons.length];
    next?.focus();next?.click();
  }}>
    <span aria-hidden="true" className="choice-check">✓</span>{children}
  </button>;
}
