const TAU=Math.PI*2;
const clamp=v=>Math.max(0,Math.min(1,v));
export const WHALE_PERIOD=6.4,GOLDFISH_PERIOD=6.4;
const WHALE_LAG=1.35*(.92-.18)/.78;
export function whaleWave(phase,s){
 // A stable chest leads; most flexion belongs to the caudal peduncle.
 const q=clamp((s-.40)/.56),shape=q*q*(3-2*q),angle=phase-1.65*shape;
 const wave=Math.sin(angle)+.14*Math.sin(2*angle-.6);
 const derivative=Math.cos(angle)+.28*Math.cos(2*angle-.6);
 const offset=.085*shape*wave;
 const slope=s<=.40||s>=.96?0:.085/.56*(6*q*(1-q)*(wave-1.65*shape*derivative));
 return {offset,slope};
}
export function whaleStrokeSpeed(phase){return .92+.16*Math.cos(phase-WHALE_LAG)**2;}
/** Exact integral of the visible tail's speed envelope; its derivative is whaleStrokeSpeed. */
export function whaleStrokeTravel(time,id=0){
 const omega=TAU/WHALE_PERIOD,phase=time*omega+id*.8;
 return time+.08/(2*omega)*Math.sin(2*(phase-WHALE_LAG));
}
export function goldfishWave(phase,s){
 const q=clamp((s-.30)/.17),angle=phase-.55*q;
 const offset=.012*q*q*Math.sin(angle),slope=.012/.17*(2*q*Math.sin(angle)-.55*q*q*Math.cos(angle));
 return {offset:offset+Math.max(0,s-.47)*slope,slope};
}
// The visible reference tail's speed is proportional to |sin(phase/2)|.
export function goldfishStrokeSpeed(phase){
 return .85+.15*Math.PI/2*Math.abs(Math.sin(phase/2));
}

/** A continuous biological clock: stroke rate wanders gently without frame-wise randomness. */
export function swimClock(time,seed=0){
 const a=.071*time+seed,b=.137*time+seed*1.7;
 return {time:time+.8*(Math.sin(a)-Math.sin(seed))+.35*(Math.sin(b)-Math.sin(seed*1.7)),
  rate:1+.0568*Math.cos(a)+.04795*Math.cos(b)};
}
