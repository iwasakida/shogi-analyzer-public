const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
function bezier(start,segments){
 const points=[start];let a=start;
 for(const [b,c,d] of segments){
  for(let k=1;k<=12;k++){const t=k/12,u=1-t;points.push([u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1]]);}
  a=d;
 }return points;
}
// Contours traced in the 1280px reference frame; the snout is (650,260).
const ref=(start,segments)=>bezier(start,segments).map(([x,y])=>[(x-650)/445,(y-260)/445]);
const body=ref([650,259],[
 [[644,245],[625,228],[600,225]],[[575,219],[535,220],[510,222]],
 [[490,221],[477,230],[469,244]],[[451,258],[442,285],[430,313]],
 [[427,329],[452,351],[479,354]],[[521,358],[559,344],[588,325]],
 [[617,303],[646,279],[650,259]],
]);
const tail=ref([448,314],[
 [[409,311],[362,323],[320,315]],[[282,310],[257,293],[242,284]],
 [[235,265],[242,226],[216,205]],[[229,242],[231,273],[228,289]],
 [[217,304],[205,307],[207,316]],[[239,332],[269,328],[300,333]],
 [[331,347],[346,348],[359,347]],[[376,330],[414,332],[448,331]],
 [[449,325],[449,319],[448,314]],
]);
const veil=ref([438,326],[
 [[432,374],[405,404],[391,438]],[[375,478],[349,496],[326,509]],
 [[302,512],[265,471],[245,454]],[[265,490],[304,519],[328,528]],
 [[371,517],[403,481],[420,450]],[[440,412],[456,367],[468,340]],
 [[457,339],[446,334],[438,326]],
]);
const dorsal=ref([463,260],[
 [[478,232],[479,210],[454,196]],[[469,190],[488,200],[496,211]],
 [[502,222],[512,226],[521,227]],[[494,237],[481,248],[463,260]],
]);
const chest=ref([584,300],[
 [[591,317],[600,353],[614,374]],[[603,368],[588,351],[585,335]],
 [[580,323],[575,314],[570,309]],[[574,305],[579,301],[584,300]],
]);
const ventral=ref([522,337],[
 [[523,375],[501,411],[486,433]],[[478,439],[479,450],[478,463]],
 [[468,450],[465,427],[474,410]],[[485,385],[486,359],[485,344]],
 [[498,346],[510,342],[522,337]],
]);
const parts=[['tail',tail],['veil',veil],['dorsal',dorsal],['ventral',ventral],['chest',chest],['body',body]];
export const goldfishFinRoots={tail:[-.46,.14],veil:[-.45,.17],dorsal:[-.35,-.07],ventral:[-.32,.18],chest:[-.15,.10]};
export const goldfishEye=[(605-650)/445,(250-260)/445];
export function insideGoldfishPolygon(x,y,polygon){
 let inside=false;
 for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
  const a=polygon[i],b=polygon[j];if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;
 }return inside;
}
/** Attachment motion is shared; flexible membrane tips follow the root with a delay. */
export function goldfishMaterialPoint(x,y,phase,turn=0,part='body'){
 const rear=clamp((-x-.12)/.88,0,1),steer=clamp(turn,-.28,.28);
 const wave=.024*rear*rear*Math.sin(phase-2.4*rear),curve=steer*.24*rear*rear;
 let px=x,py=y;
 const root=goldfishFinRoots[part];
 if(root){
  const dx=x-root[0],dy=y-root[1],length=Math.hypot(dx,dy),u=clamp(length/.58,0,1);
  const amplitude=part==='veil'?.15:part==='tail'?.13:part==='ventral'?.11:.08;
  const angle=amplitude*u*u*Math.sin(phase-2.8*u-(part==='veil'?.8:0));
  px=root[0]+dx*Math.cos(angle)-dy*Math.sin(angle);
  py=root[1]+dx*Math.sin(angle)+dy*Math.cos(angle);
  const ripple=.022*u*u*Math.sin(phase-4*u+(part==='veil'?.7:0));
  py+=ripple;
 }
 return [px,py+wave+curve];
}
export function goldfishAnatomy(phase=0,heading=0,turn=0){
 const c=Math.cos(heading),s=Math.sin(heading);
 return parts.map(([name,polygon])=>({name,polygon:polygon.map(([x,y])=>{
  const p=goldfishMaterialPoint(x,y,phase,turn,name);return[p[0]*c-p[1]*s,p[0]*s+p[1]*c];
 })}));
}
const material=[];
for(let y=-.17;y<=.62;y+=.010)for(let x=-1.03;x<=.025;x+=.010){
 let name;for(const [part,polygon] of parts)if(insideGoldfishPolygon(x,y,polygon))name=part;
 if(!name)continue;
 const root=goldfishFinRoots[name]||[0,0],dx=x-root[0],dy=y-root[1],u=clamp(Math.hypot(dx,dy)/.6,0,1);
 const rays=.5+.5*Math.cos(Math.atan2(dy,dx)*24+u*3);
 const isBody=name==='body';
 const gill=Math.abs(Math.hypot((x+.20)/.095,(y-.045)/.12)-1)<.05&&x<-.15&&y>.01;
 const eye=Math.hypot((x-goldfishEye[0])/.019,(y-goldfishEye[1])/.021)<1;
 const light=isBody?clamp(.80-.60*y+.10*Math.cos((x+.2)*7)-(gill?.24:0),.38,.98):clamp(.40+.30*rays+.11*(1-u),.3,.86);
 material.push({x,y,name,eye:eye&&isBody,light,alpha:isBody?1:.40+.40*rays});
}
export function goldfishAnatomyPoints(phase,heading,turn=0){
 const c=Math.cos(heading),s=Math.sin(heading),result=[];
 for(const p of material){
  if(p.eye)continue;
  const [x,y]=goldfishMaterialPoint(p.x,p.y,phase,turn,p.name),light=clamp(p.light+.018*Math.sin(phase-2*Math.max(0,-p.x)),.25,1);
  const q=[x*c-y*s,x*s+y*c,1,255*light,210*light,95*light,p.alpha];q.part=p.name;result.push(q);
 }
 return result;
}
