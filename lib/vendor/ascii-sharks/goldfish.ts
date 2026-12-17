/** Side-view fancy goldfish: round head, deep body and flowing divided veil tail. */
export function goldfishPart(s:number,v:number,phase=0):'body'|'fin'|'tail'|null {
  if(s<0||s>1)return null;
  const width=.135*Math.sqrt(Math.max(0,1-((s-.235)/.235)**2));
  if(s<.47&&Math.abs(v)<=width)return 'body';
  if(s>=.43){
    const t=(s-.43)/.57;
    const wave=.028*Math.sin(phase-t*3.5)*t;
    const span=.018+.28*t**.85*(.88+.12*Math.cos(phase-1.6*t));
    const across=Math.abs(v-wave);
    const notch=.17*t**2.2;
    if(across<=span&&across>=notch)return 'tail';
  }
  // Swept dorsal and ventral fins stay rooted in the quiet anterior body frame.
  const beat=.018*Math.sin(phase-.6);
  const dorsal=((s-.34)/.19)**2+((v+.12-beat)/.12)**2;
  const ventral=((s-.40)/.23)**2+((v-.14-beat)/.13)**2;
  if(dorsal<1||ventral<1)return 'fin';
  return null;
}
