import {jellyPart,jellyStrand} from './vendor/ascii-sharks/jellyfish';

export function cardJellyStrand(s:number,index:number,phase:number) {
  // Blend adjacent cycles so travelling waves loop without reversing direction.
  const turn=Math.PI*2;
  phase=((phase%turn)+turn)%turn;
  const a=jellyStrand(s,index,phase),b=jellyStrand(s,index,phase-turn);
  if(a===null||b===null)return null;
  const t=phase/turn,blend=t*t*(3-2*t);
  return a*(1-blend)+b*blend;
}

export function cardJellyFrame(phase:number) {
  phase=((phase%(Math.PI*2))+Math.PI*2)%(Math.PI*2);
  const blocks:string[]=[],glyphs:string[]=[];
  for(let row=0;row<27;row++) {
    const s=row/26,block:string[]=[],glyph:string[]=[];
    for(let col=0;col<17;col++) {
      const part=jellyPart(s,(col-8)*.0375,phase);
      const bell=part==='bell'||part==='rib'||part==='rim';
      block.push(bell?'█':' ');
      glyph.push(part==='bell'||part==='rib'?':':part==='rim'?'·':' ');
    }
    for(let strand=0;strand<8;strand++) {
      const v=cardJellyStrand(s,strand,phase);
      if(v===null)continue;
      const col=Math.round(v/.0375)+8;
      if(col>=0&&col<17&&block[col]===' ') {
        const next=cardJellyStrand(Math.min(s+.02,.96),strand,phase)??v;
        if(strand<2){block[col]='█';glyph[col]=';';}
        else glyph[col]=Math.abs(next-v)<.005?'|':next>v?'\\':'/';
      }
    }
    blocks.push(block.join(''));glyphs.push(glyph.join(''));
  }
  return {blocks,glyphs};
}

export const cardJellyFrames=Array.from({length:8},(_,i)=>cardJellyFrame(i*Math.PI/4));
