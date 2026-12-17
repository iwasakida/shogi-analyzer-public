import {TAU} from './math';

/** Downstroke, slightly longer upstroke, then a short glide at the top. */
export function mantaStroke(phase:number) {
  const p=(((phase-.45)/TAU+.21)%1+1)%1;
  if(p>=.88)return TAU;
  const t=p<.42?p/.42:(p-.42)/.46;
  // Zero speed and acceleration at reversal/glide boundaries keep the wings soft.
  return Math.PI*((p<.42?0:1)+t*t*t*(10-15*t+6*t*t));
}

/** Top view: manta-like cephalic lobes and wings foreshortened by their vertical beat. */
export function rayPart(s:number,v:number,phase=0):'body'|'wing'|'tail'|null {
  if(s<0||s>1)return null;
  if(((s-.32)/.25)**2+(v/.145)**2<=1||((s-.155)/.075)**2+(v/.13)**2<=1)return 'body';
  if(((s-.06)/.055)**2+((Math.abs(v)-.09)/.027)**2<=1)return 'body';
  const beat=mantaStroke(phase);
  const r=Math.abs(v)/(.55*Math.cos(.9*Math.cos(beat)));
  const sweep=.012*Math.sin(beat-.3*r)*r*r;
  const front=.12+.18*r+.02*r*r+sweep;
  const back=.63-.31*r+.05*Math.sin(Math.PI*r)+sweep;
  if(r<=1&&s>=front&&s<=back)return 'wing';
  if(s>.52&&Math.abs(v)<.018*(1-s)/.48)return 'tail';
  return null;
}
