export const LOOP_SECONDS=6.4;
const clamp=v=>Math.max(0,Math.min(1,v));
const smooth=v=>{v=clamp(v);return v*v*(3-2*v);};
function bend(length,amplitude,lag,stroke){
 let along=0,depth=0;
 for(let i=0;i<8;i++){
  const distance=length*(i+.5)/8,weight=smooth(distance/110),delay=lag+distance/235;
  const rest=-amplitude*weight*Math.sin(delay),angle=amplitude*weight*Math.sin(stroke-delay);
  const segment=length/8/Math.cos(rest);
  along+=segment*Math.cos(angle);depth+=segment*(Math.sin(angle)-Math.sin(rest));
 }
 return [along,depth];
}
export function advanceMotion(time,elapsed,speed){return ((time+elapsed*speed)%LOOP_SECONDS+LOOP_SECONDS)%LOOP_SECONDS;}
/** Rest silhouette stays fixed; fin-local depth and a shallow yaw create projected swimming poses. */
export function createApprovedMotion(points){
 const rig=points.map(([x,y])=>({
  tail:smooth((430-x)/110),tailLag:1.15*clamp(Math.hypot(x-426,y-320)/235),
  lower:smooth((x-405)/60)*(1-smooth((x-550)/30))*smooth((y-355)/90),lowerLag:.5+clamp(Math.hypot(x-490,y-345)/150),
  short:x>570?smooth((y-335)/50):0,
  dorsal:x>430&&x<540?smooth((214-y)/35):0,
 }));
 return function pose(time){
  const phase=advanceMotion(time,0,1)/LOOP_SECONDS*Math.PI*2;
  const wave=lag=>Math.sin(phase*2-lag)+Math.sin(lag);
  const yaw=.16*Math.sin(phase),cy=Math.cos(yaw),sy=Math.sin(yaw);
  const pitch=.012*Math.sin(phase*2),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const drift=.6*(1-Math.cos(phase)),depths=[],shades=[];
  const projected=points.map((point,i)=>{
   const r=rig[i];let [x,y]=point,z=0;
   // The tail swings sideways into depth; the long membranes follow a little later.
   if(x<430){
    const [along,depth]=bend(430-x,.44,.15,phase*2);x=430-along;z+=depth;
    const twist=.22*r.tail*wave(r.tailLag+.6+(point[1]-320)*.0018),dy=y-320;
    y=320+dy*Math.cos(twist)+r.tail*wave(r.tailLag);z+=dy*Math.sin(twist);
    const ripple=(430-point[0])/75+(point[1]-320)/65;
    z+=14*r.tail*smooth((Math.abs(point[1]-320)-15)/65)*wave(ripple);
   }
   if(r.lower){const a=.22*r.lower*wave(r.lowerLag),dy=y-345;y=345+dy*Math.cos(a);z+=dy*Math.sin(a);}
   if(r.short){const a=-.28*r.short*wave(.45),dy=y-335;y=335+dy*Math.cos(a);z+=dy*Math.sin(a);}
   if(r.dorsal)z+=12*r.dorsal*wave(.3);
   const dx=x-540,dy=y-300;
   const rx=dx*cy+z*sy,rz=-dx*sy+z*cy;
   const ry=dy*cp-rz*sp,depth=dy*sp+rz*cp;
   const scale=1800/(1800-depth);
   depths.push(depth);shades.push(Math.max(.9,Math.min(1.06,1+depth/1000)));
   return [540+rx*scale,300+ry*scale+drift,point[2]*scale,...point.slice(3)];
  });
  // Keep point identities for checks; only drawing order changes as a fin moves behind the body.
  projected.depths=depths;projected.shades=shades;
  projected.order=points.map((_,i)=>i).sort((a,b)=>depths[a]-depths[b]);
  return projected;
 };
}
