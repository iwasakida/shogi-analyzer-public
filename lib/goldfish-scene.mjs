import {createGoldfishAsciiLight} from './goldfish-ascii-light.mjs';
import {goldfishReferencePoints,goldfishReferenceEye as upperEye,createGoldfishReference} from './goldfish-reference.mjs';
import {goldfishLowerReferenceData} from './goldfish-lower-reference-data.mjs';
import {GOLDFISH_PERIOD} from './swim-cycle.mjs';
const lower=createGoldfishReference(goldfishLowerReferenceData);
export const GOLDFISH_LOOP_SECONDS=GOLDFISH_PERIOD;
/** Measure the actual source poses instead of repelling fish with oversized discs. */
const envelopes=new Map();
export function goldfishSurfaceEnvelope(count,variant='both'){
 const key=`${count}:${variant}`;let envelope=envelopes.get(key);
 if(!envelope){
  envelope=new Float32Array(count).fill(.05);
  const sources=variant==='upper'?[goldfishReferencePoints]:variant==='lower'?[lower.points]:[goldfishReferencePoints,lower.points];
  for(const getPoints of sources)for(let i=0;i<73;i++)for(const p of getPoints(i/71*Math.PI*2,0,1,0,0,true,i===72?69:null)){
   const k=Math.max(0,Math.min(count-1,Math.round(-p[0]*(count-1))));
   envelope[k]=Math.max(envelope[k],Math.hypot(-p[0]-k/(count-1),p[1])+.04);
  }
  envelopes.set(key,envelope);
 }
 return envelope;
}
/** A real near-front reference pose bridges the left/right mirror without an upside-down fish. */
export function goldfishFacingLayers(heading){
 const c=Math.cos(heading),v=Math.max(0,Math.min(1,Math.abs(c)/.16)),sideWeight=v*v*(3-2*v),side=c<0?-1:1;
 if(sideWeight>=.999)return [[side,1,false]];
 if(sideWeight<=.001)return [[1,1,true]];
 return [[1,1-sideWeight,true],[side,sideWeight,false]];
}
// The source is a side view: keep its back upright while the path bends.
export function goldfishPoseHeading(heading){
 const tilt=Math.max(-.55,Math.min(.55,Math.atan2(Math.sin(heading),Math.abs(Math.cos(heading)))));
 return Math.cos(heading)<0?Math.PI-tilt:tilt;
}
export function createGoldfishSurfacePainter(){
 const paint=createGoldfishAsciiLight();
 return{models:[{length:445},{length:400.5}],paint(ctx,_width,_height,fish){
  let points=0;
  for(const swimmer of fish){
   const ref=swimmer.variant==='lower'||(swimmer.variant!== 'upper'&&swimmer.id===1)?lower:null;
   const getPoints=ref?ref.points:goldfishReferencePoints,getEye=ref?ref.eye:upperEye;
   const reference=swimmer.stabilize===false,layers=reference?[[swimmer.referenceSide??1,1,false]]:goldfishFacingLayers(swimmer.heading),surface=[];
   const pose=reference?swimmer.heading:goldfishPoseHeading(swimmer.poseHeading!==undefined&&Math.cos(swimmer.poseHeading)*Math.cos(swimmer.heading)>0?swimmer.poseHeading:swimmer.heading);
   for(const [side,weight,front] of layers){
    const frame=front?69:(swimmer.referenceFrame??null);
    const part=getPoints(swimmer.phase,front?0:pose,swimmer.length,swimmer.nodes[0],swimmer.nodes[1],!reference,frame,side);
    for(const p of part){p[6]*=weight;surface.push(p);}
   }
   paint(ctx,surface,swimmer.length/445);
   for(const [side,weight,front] of layers){
    if(ref&&reference)continue;
    const eye=getEye(swimmer.phase,front?0:pose,!reference,front?69:(swimmer.referenceFrame??null),side),r=Math.max(1.5,swimmer.length*(ref ? .006 : .009));
    const x=swimmer.nodes[0]+eye[0]*swimmer.length,y=swimmer.nodes[1]+eye[1]*swimmer.length;
    ctx.fillStyle='#050607';ctx.globalAlpha=weight;ctx.fillRect(x-r,y-r,r*2,r*2);
   }
   ctx.globalAlpha=1;points+=surface.length;
  }return{points,finPoints:points};
 }};
}
