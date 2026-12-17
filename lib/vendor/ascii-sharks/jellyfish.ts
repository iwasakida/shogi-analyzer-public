import {clamp,TAU} from './math';

/** A shorter contraction followed by a long, soft refill. */
export function jellyContraction(phase:number) {
  const cycle=((phase/TAU)%1+1)%1;
  const t=cycle<.35?cycle/.35:1-(cycle-.35)/.65;
  return t*t*t*(10-15*t+6*t*t);
}
export function jellyThrust(phase:number) {
  const cycle=((phase/TAU)%1+1)%1;
  const contraction=cycle<.35,t=contraction?cycle/.35:(cycle-.35)/.65;
  // Match the bell's contraction speed; recovery retains a much smaller push.
  return (contraction?1:.12)*16*t*t*(1-t)*(1-t);
}

export function jellyRim(phase:number) {
  return .19+.065*jellyContraction(phase-.14);
}

/** Four short ruffled oral arms and eight fine marginal filaments of a moon jelly. */
export function jellyStrand(s:number,index:number,phase:number):number|null {
  const arm=index<4,start=jellyRim(phase)-.012;
  const end=arm?.66+.055*Math.sin(index*1.7):.46+.11*(.5+.5*Math.sin(index*2.1));
  if(s<start||s>end)return null;
  const t=(s-start)/(end-start);
  const root=arm?(index-1.5)*.19:[-.96,-.71,-.43,-.15,.15,.43,.71,.96][index-4];
  const radius=.25*(1-.24*jellyContraction(phase-t*(arm?1.4:2.4)));
  const drift=.025*t*t*Math.sin(phase*.17+index*1.47-t*.8);
  const pulse=(arm?.038:.018)*Math.sin(phase-t*(1.8+index*.19)+index*.7)*Math.sin(t*Math.PI/2);
  const curl=arm?.025*t*t*Math.sin(t*8-phase*.27+index):.024*t*t*Math.sin(t*3+index-phase*.11);
  return root*radius*(1-(arm?.30:.08)*t)+drift+pulse+curl;
}

export function jellyStrandWidth(s:number,index:number,phase:number) {
  const start=jellyRim(phase)-.012,end=.66+.055*Math.sin(index*1.7),t=clamp((s-start)/(end-start),0,1);
  return index<4?.026*(1-.75*t)*(1+.35*Math.sin(t*19-phase*.35+index*1.3)):.0016;
}

export function jellyPart(s:number,v:number,phase=0):'bell'|'rim'|'rib'|'arm'|'thread'|null {
  if(s<0||s>1)return null;
  const height=jellyRim(phase)-.015,q=clamp((s-.015)/height,0,1);
  const radius=.25*(1-.24*jellyContraction(phase-q*.2)),width=radius*Math.sqrt(1-(1-q)**2);
  const bottom=.015+height+.009*Math.cos(v/radius*Math.PI*5);
  if(s>=.015&&s<=bottom&&Math.abs(v)<=width) {
    if(s>bottom-.015)return 'rim';
    if(q>.14&&Math.abs(Math.abs(v)-radius*.46*Math.sqrt(q))<.006)return 'rib';
    return 'bell';
  }
  for(let index=0;index<12;index++) {
    const strand=jellyStrand(s,index,phase);
    if(strand===null)continue;
    const width=jellyStrandWidth(s,index,phase);
    if(Math.abs(v-strand)<width)return index<4?'arm':'thread';
  }
  return null;
}
