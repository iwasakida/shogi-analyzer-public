import { createHash } from 'node:crypto';
import { Record, RecordMetadataKey, exportKIF } from 'tsshogi';

// GSDB comments and variations are not part of the played main line.
function mainline(text) {
  let result='', stack=[];
  for (const char of text) {
    if (char==='{' || (char==='(' && !stack.includes('{'))) { stack.push(char); result+=' '; }
    else if (char==='}' && stack.at(-1)==='{') stack.pop();
    else if (char===')' && stack.at(-1)==='(') stack.pop();
    else if (!stack.length) result+=char;
  }
  if (stack.length) throw new Error('Unclosed comment or variation');
  return result;
}

export function importGsdb(text) {
  const games=[], rejected=[];
  for (const block of text.split(/(?=^\[Name\s)/m).filter(block=>block.trim())) {
    const metadata=Object.fromEntries([...block.matchAll(/\[(\w+)\s+"([\s\S]*?)"\]/g)].map(match=>[match[1],match[2]]));
    if (metadata.Proam!=='Professional') continue;
    try {
      if (!metadata.Sente || !metadata.Gote) throw new Error('Missing players');
      const record=new Record(), moves=[];
      const notation=mainline(block.replace(/\[\w+\s+"[\s\S]*?"\]/g,''));
      for (const token of notation.trim().split(/\s+/)) {
        if (/^(?:\d+\.{1,3}|1-0|0-1|1\/2-1\/2|\*)$/.test(token)) continue;
        const moveToken=token.replace(/^\d+\./,'');
        const normal=moveToken.match(/^\+?[PLNSGBRK]([1-9][a-i])[-x]([1-9][a-i])([+=])?$/);
        const drop=moveToken.match(/^([PLNSGBR])['*]([1-9][a-i])$/);
        if (!normal && !drop) throw new Error('Unsupported move: '+token);
        const usi=normal?normal[1]+normal[2]+(normal[3]==='+'?'+':''):drop[1]+'*'+drop[2];
        const move=record.position.createMoveByUSI(usi);
        if (!move || !record.position.isValidMove(move) || !record.append(move)) throw new Error('Illegal move: '+token);
        moves.push(usi);
      }
      if (!moves.length) throw new Error('No moves');
      for (const [key,value] of [[RecordMetadataKey.BLACK_NAME,metadata.Sente],[RecordMetadataKey.WHITE_NAME,metadata.Gote],[RecordMetadataKey.TOURNAMENT,metadata.Event]]) if(value)record.metadata.setStandardMetadata(key,value);
      const rawDate=metadata.Date||'';
      const formatted=/^\d{8}$/.test(rawDate)?`${rawDate.slice(0,4)}-${rawDate.slice(4,6)}-${rawDate.slice(6,8)}`:'';
      const parsedDate=formatted?new Date(formatted+'T00:00:00Z'):null;
      const date=rawDate!=='19700101'&&Number(rawDate.slice(0,4))>=1600&&parsedDate&&Number.isFinite(parsedDate.getTime())&&parsedDate.toISOString().slice(0,10)===formatted?formatted:'';
      if(date)record.metadata.setStandardMetadata(RecordMetadataKey.DATE,date);
      const id='gsdb:'+createHash('sha256').update(moves.join(' ')).digest('hex');
      games.push({id,blackName:metadata.Sente,whiteName:metadata.Gote,date,event:metadata.Event||'',result:metadata.Result||'',moves:moves.length,text:exportKIF(record),source:'GSDB',sourceUrl:'https://japanesechess.net/gsdb/',originalSource:metadata.Source||''});
    } catch(error) { rejected.push({blackName:metadata.Sente,whiteName:metadata.Gote,reason:error.message}); }
  }
  return {games,rejected};
}
