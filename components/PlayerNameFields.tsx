"use client";
import { useState } from "react";
// @ts-expect-error Shared ESM helper.
import { normalizePlayerName } from "../lib/next-move.mjs";

export function PlayerNameFields({value, onChange}: {value:string;onChange:(value:string)=>void}) {
  const [draft,setDraft]=useState<{index:number;text:string}|null>(null);
  const [error,setError]=useState<{index:number;message:string}|null>(null);
  const entries=value.split("\n");
  function commit(index:number,text:string) {
    const name=text.trim();
    if(name.length>100) { setError({index,message:"対局名は100文字以内で入力してください。"}); return; }
    if(text && !name) {
      setError({index,message:"対局名を空白だけで登録することはできません。"});
      return;
    }
    if(name && entries.some((entry,i)=>i!==index && normalizePlayerName(entry)===normalizePlayerName(name))) {
      setError({index,message:"同じ対局名がすでに登録されています。"});
      return;
    }
    while(entries.length<=index)entries.push("");
    entries[index]=name;
    setDraft(null);setError(null);
    onChange(entries.join("\n").replace(/\n+$/,""));
  }
  return <>
    <div className="player-name-fields" role="group" aria-label="本人の対局名" aria-describedby="player-names-help">
      {Array.from({length:Math.max(4,entries.length)},(_,index)=><input key={index} type="text"
        aria-label={`本人の対局名 ${index+1}`} aria-describedby={error?.index===index?"player-name-error":undefined}
        placeholder={index===0?"例：将棋ウォーズの名前":index===1?"例：棋桜の名前":"ほかの対局名（任意）"}
        value={draft?.index===index?draft.text:entries[index]||""}
        onChange={event=>{setError(null);setDraft({index,text:event.target.value});}}
        onBlur={()=>{if(draft?.index===index)commit(index,draft.text);}}
        onKeyDown={event=>{if(event.key==="Enter"&&!event.nativeEvent.isComposing){event.preventDefault();event.currentTarget.blur();}}}/>)}
    </div>
    {error&&<p id="player-name-error" role="alert">{error.message}</p>}
  </>;
}
