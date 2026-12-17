/** Pond turtle: a rigid oval shell and four webbed feet rowing in diagonal pairs. */
/** Push of a foot over its stroke: zero on the return, rising and falling smoothly (no corner in its rate of change). */
export function turtlePower(phase: number) { const c = Math.cos(phase); return c > 0 ? c * c : 0; }
/** Turning right (turn > 0) makes the left feet push harder and the right ones less; `turn` is about -.6..0.6. */
/** `limbs`: how long the legs and how broad the feet are (1 = the light design's; the night design passes more, so the legs read at a glance). */
export function turtlePart(s: number, v: number, phase=0, turn=0, breathe=0, limbs=1, noLimbs=false): 'head'|'shell'|'limb'|'neck'|'tail'|null {
  const ellipse=(x:number,y:number,rx:number,ry:number)=>((s-x)/rx)**2+((v-y)/ry)**2<=1;
  // the head sways a little with each stroke and looks the way the turtle is turning; to breathe it stretches forward
  const look=.014*Math.sin(phase-.6)+Math.max(-.6,Math.min(.6,turn))*.045,reach=.035*breathe;
  if(ellipse(.09-reach,look,.085*(1+.12*breathe),.067)||ellipse(.027-reach,look,.027,.039))return 'head';
  // the neck bends from the shoulder out to the head
  if(s>=.13-reach&&s<=.30&&Math.abs(v-look*Math.max(0,Math.min(1,(.3-s)/.17)))<.05*(1-.2*breathe))return 'neck';
  if(ellipse(.55,0,.32,.255))return 'shell';
  if(!noLimbs)for(const sign of [-1,1]) {
    for(const front of [true,false]) {
      // the hind feet follow the front ones a little later, so the pairs do not move as one
      const lag=front?0:.35,pair=sign*(front?1:-1),effort=1+Math.max(-.6,Math.min(.6,turn))*(sign<0?1:-1)*.8;
      const swing=Math.sin(phase-lag)*pair*effort;
      const power=turtlePower(pair>0?phase-lag:phase-lag+Math.PI)*effort;
      const angle=(front?.12:.5)+swing*(front?.7:.38);   // the front feet do the rowing, the hind ones mostly steer and trim
      // Spread the webbing while sweeping back; fold it close on the return.
      const extension=.55+.45*power;
      const sn=Math.sin(angle),c=Math.cos(angle),length=(front?.17:.135)*extension*limbs;
      const x=s-(front?.36:.76),y=v*sign-(front?.18:.16);
      // Two segments with an elbow: the forearm trails and folds back on the return, and straightens as the foot pushes.
      const half=length*.5,jx=sn*half,jy=c*half;
      const a2=angle+(.2+.55*(1-power))*(front?1:.7),sn2=Math.sin(a2),c2=Math.cos(a2);
      const along=x*sn+y*c,across=x*c-y*sn;
      if(along>=-.025&&along<=half&&Math.abs(across)<.04)return 'limb';
      const x2=x-jx,y2=y-jy,along2=x2*sn2+y2*c2,across2=x2*c2-y2*sn2;
      if(Math.hypot(x2,y2)<.045)return 'limb';
      if(along2>=0&&along2<=half&&Math.abs(across2)<.034)return 'limb';
      const webWidth=(front?.061:.052)*(.5+.5*power)*(.6+.4*limbs),toes=1+.07*Math.cos(across2/webWidth*Math.PI*3);
      if(((along2-half)/((front?.06:.055)*extension*toes*(.5+.5*limbs)))**2+(across2/webWidth)**2<=1)return 'limb';
    }
  }
  if(s>.84&&s<.99&&Math.abs(v)<.035*(.99-s)/.15)return 'tail';
  return null;
}

const SCUTES=[[.36,0],[.55,0],[.74,0],[.45,.14],[.65,.14],[.45,-.14],[.65,-.14]];
export function turtleSeam(s:number,v:number,width=.012) {
  let nearest=Infinity,second=Infinity;
  for(const [x,y] of SCUTES) {
    const distance=Math.hypot(s-x,(v-y)*1.08);
    if(distance<nearest){second=nearest;nearest=distance;}else second=Math.min(second,distance);
  }
  return second-nearest<width;
}
