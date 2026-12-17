/** Pick the beginning of sustained exchanges, ignoring an isolated opening trade. */
export function kifuStartPosition(positions: readonly {sfen:string}[]): number {
  const last=Math.max(0,positions.length-1);
  if(last<24)return Math.floor(last/2);
  const boardCount=(sfen:string)=>(sfen.split(" ")[0].match(/[a-z]/gi)||[]).length;
  const captures:number[]=[];
  for(let i=1;i<=last;i++){
    if(boardCount(positions[i].sfen)<boardCount(positions[i-1].sfen))captures.push(i);
    if(i>=24){
      const recent=captures.filter(ply=>ply>=24 && ply>i-12);
      if(recent.length>=3)return recent[0]-1;
    }
  }
  return Math.min(60,Math.floor(last*0.4));
}
