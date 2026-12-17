const smooth=value=>{const v=Math.max(0,Math.min(1,value));return v*v*(3-2*v);};
/** Rest-space attachments: each fin follows the shoulder rather than the whole image. */
export function createBodyLife(rest){
 const rig=rest.map(([x,y])=>({
  shoulder:smooth((610-x)/110)*smooth((x-400)/70),
  pectoral:smooth((x-565)/25)*smooth((y-330)/45),
  dorsal:smooth((x-430)/25)*smooth((545-x)/25)*smooth((220-y)/35),
  lower:smooth((x-410)/45)*smooth((575-x)/25)*smooth((y-345)/65),
 }));
 return (points,phase)=>{
  const depths=[...points.depths];
  const result=points.map((p,i)=>{
   const r=rig[i];let [x,y]=p;
   const lag=(610-rest[i][0])/150;
   const wave=delay=>Math.sin(phase-delay)+Math.sin(delay);
   const sway=4*r.shoulder*wave(.3+lag*.45);
   x+=1.4*r.shoulder*wave(.65+lag*.4);y+=sway;
   const rotate=(weight,anchorX,anchorY,amplitude,delay)=>{
    const angle=amplitude*weight*wave(delay),dx=x-anchorX,dy=y-anchorY;
    x=anchorX+dx*Math.cos(angle)-dy*Math.sin(angle);
    y=anchorY+dx*Math.sin(angle)+dy*Math.cos(angle);
    depths[i]+=weight*dy*Math.sin(angle*.8);
   };
   rotate(r.pectoral,590,330+sway,.30,.4);
   rotate(r.dorsal,485,220+sway,.16,.9);
   rotate(r.lower,490,345+sway,.18,1.15);
   depths[i]+=6*r.shoulder*wave(.65+lag*.45);
   // Small, coherent light-size changes express the body surface without random sparkle.
   const light=1+.025*r.shoulder*Math.sin(phase-lag)*Math.sin(phase/2);
   return [x,y,p[2]*light,...p.slice(3)];
  });
  result.depths=depths;result.shades=points.shades;return result;
 };
}
