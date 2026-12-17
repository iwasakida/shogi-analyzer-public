/** A rare axial roll, independent of steering and the propulsion stroke. */
export function whaleRoll(time:number,id:number,along=.4) {
  const cycle=((time+(id%2)*13-(along-.3)*1.1)%84+84)%84;
  const progress=Math.max(0,Math.min(1,(cycle-18)/24));
  return Math.PI*2*progress*progress*(3-2*progress);
}

export function whaleHalfWidth(s:number) {
  return s<.14?.13*Math.sqrt(Math.max(0,1-((s-.14)/.14)**2))
    :s<.42?.13-.012*(s-.14)/.28
    :s<.9?.118*(1-(s-.42)/.48)**1.2+.014:.014*Math.max(0,1-s)/.1;
}

export function whaleBodyProjection(roll:number) {
  return Math.hypot(Math.cos(roll),.72*Math.sin(roll));
}

function whaleMaterialAngle(s:number,v:number,roll:number) {
  const across=Math.max(-1,Math.min(1,v/Math.max(.002,whaleHalfWidth(s)*whaleBodyProjection(roll))));
  return Math.asin(across)-roll;
}

/** Surface normal in animal coordinates: +1 back, 0 flank, -1 belly. */
export function whaleSurface(s:number,v:number,roll:number) {
  return Math.cos(whaleMaterialAngle(s,v,roll));
}

export function whaleGroove(s:number,v:number,roll:number) {
  return s>.12&&s<.58&&whaleSurface(s,v,roll)<-.4&&Math.abs(Math.sin(whaleMaterialAngle(s,v,roll)*14))<.16;
}

export function whaleColor(surface:number,shade:number) {
  const back=[83,119,143],flank=[155,192,207],belly=[239,237,221];
  const amount=Math.min(1,Math.abs(surface)),target=surface>=0?back:belly;
  const light=.94+.06*Math.max(0,Math.min(1,shade));
  return flank.map((value,i)=>Math.round((value+(target[i]-value)*amount)*light));
}

/** Broad rostrum, tapered body, two swept pectorals and notched flukes. */
export function whalePart(s:number,v:number,stroke=0,roll=0):'body'|'flipper'|'fluke'|null {
  const width=whaleHalfWidth(s)*whaleBodyProjection(roll);
  if(s>=0&&s<=.94&&Math.abs(v)<=width)return 'body';
  if(Math.abs(Math.cos(roll))<.035)return null;
  v/=Math.cos(roll);
  for(const side of [-1,1]) {
    const y=v*side;
    if(y<0)continue;
    const x=s-.37,dy=y-.17;
    const along=x*.75+dy*.66,across=-x*.66+dy*.75;
    if((along/.17)**2+(across/.037)**2<=1)return 'flipper';
    // A vertical fluke beat foreshortens equally above and below the body plane.
    const spread=y/(.24*Math.cos(.8*stroke));
    const leading=.885+.075*Math.pow(spread,.75),trailing=.95+.055*Math.sin(Math.PI*spread);
    if(spread<=1&&s>=leading&&s<=trailing)return 'fluke';
  }
  return null;
}
