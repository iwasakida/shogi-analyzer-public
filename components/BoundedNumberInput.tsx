"use client";
import { useId, useState } from "react";

export function BoundedNumberInput({label, min, max, value, onCommit, disabled, onInvalidChange}: {
  label: string; min: number; max: number; value: number; onCommit: (value: number) => void; disabled?: boolean; onInvalidChange?: (invalid: boolean) => void;
}) {
  const rangeId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  return <span className="bounded-number">
    <input type="number" aria-label={label} aria-describedby={rangeId} min={min} max={max} step={1}
      aria-invalid={invalid} disabled={disabled} value={draft ?? value} onChange={event=>{const raw=event.target.value;const bad=!raw.trim()||!Number.isInteger(Number(raw))||Number(raw)<min||Number(raw)>max;setInvalid(bad);setDraft(raw);onInvalidChange?.(bad);}}
      onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();event.currentTarget.blur();}}}
      onBlur={()=>{
        if(draft!==null && draft.trim() && Number.isInteger(Number(draft)) && Number(draft)>=min && Number(draft)<=max) {
          const next=Number(draft);
          if(next!==value)onCommit(next);
          setInvalid(false);
          onInvalidChange?.(false);
        } else if(draft!==null) { setInvalid(true); onInvalidChange?.(true); }
        setDraft(null);
      }}/>
    <small id={rangeId}>{min}〜{max}</small>
    {invalid&&<small role="alert">{min}〜{max}の整数を入力してください。{draft===null&&"変更前の値に戻しました。"}</small>}
  </span>;
}
