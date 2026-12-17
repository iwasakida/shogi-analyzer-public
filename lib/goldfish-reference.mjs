import {goldfishReferenceData as data} from './goldfish-reference-data.mjs';
export function createGoldfishReference(data){
const fields=data.frames.map(encoded=>{
 const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),field=new Uint8Array(data.width*data.height);
 let index=0,value=0,shift=0;for(const byte of bytes){value|=(byte&127)<<shift;if(byte&128){shift+=7;continue;}index+=value>>>4;field[index]=(value&15)*17;value=shift=0;}return field;
});
const lit=fields.map(field=>{const cells=[];for(let k=0;k<field.length;k++)if(field[k]>=36)cells.push(k);return cells;});
const warpedX=new Float32Array(fields[0].length),warpedY=new Float32Array(fields[0].length),warpedMass=new Float32Array(fields[0].length),touched=[];
const first=6,last=Math.min(32,fields.length-1),span=last-first;
// Match bright cells once per frame pair, on first use, so page load stays fast.
const flowCache=[];
const flows=new Proxy(flowCache,{get:(cache,key)=>{const index=Number(key);return Number.isInteger(index)?cache[index]??=matchFrames(index):cache[key];}});
function matchFrames(index){
 const frame=index+first;
 const a=fields[frame],b=fields[frame+1],radius=4;
 const forward=new Int16Array(a.length),backward=new Int16Array(a.length);
 for(const [source,target,flow] of [[a,b,forward],[b,a,backward]])for(let k=0;k<source.length;k++){
  if(source[k]<36)continue;
  const x=k%data.width,y=Math.floor(k/data.width);let best=k,score=Infinity;
  for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=data.width||ny>=data.height)continue;
   const j=ny*data.width+nx;if(target[j]<36)continue;
   const cost=Math.abs(source[k]-target[j])*.035+(dx*dx+dy*dy)*.35;
   if(cost<score){score=cost;best=j;}
  }
  flow[k]=best-k;
 }
 return {forward,backward};
}
// The detected eye occasionally jumps to a nearby fold; smooth the reference
// trajectory before it is used both as an eye and as the home travel anchor.
const eyes=data.eyes.map((_,i)=>{
 let x=0,y=0,total=0;
 for(let j=-4;j<=4;j++){const weight=5-Math.abs(j),e=data.eyes[Math.max(0,Math.min(data.eyes.length-1,i+j))];x+=e[0]*weight;y+=e[1]*weight;total+=weight;}
 return [x/total,y/total];
});
function eyeAt(t){const i=Math.floor(t),a=eyes[i],b=eyes[Math.min(last,i+1)],mix=t-i;return[a[0]*(1-mix)+b[0]*mix,a[1]*(1-mix)+b[1]*mix];}
/** One smooth sweep out and back, with no dwell at either end. */
function goldfishReferenceTime(phase){
 return first+span*(1-Math.cos(phase/2))/2;
}
/** Move cells between matched positions instead of fading fixed grid locations. */
function goldfishReferencePoints(phase,heading=0,length=1,headX=0,headY=0,stabilize=false,referenceFrame=null,side=1){
 const t=referenceFrame===null?goldfishReferenceTime(phase):Math.max(0,Math.min(fields.length-1,referenceFrame)),i=Math.floor(t),still=i>last&&referenceFrame!==null,frame=Math.max(first,Math.min(i,last)),mix=still||i>=last?0:t-i,a=still?fields[i]:fields[frame],b=still?a:fields[Math.min(frame+1,last)],flow=flows[Math.min(frame,last-1)-first],c=Math.cos(heading),s=Math.sin(heading),points=[];
 const eye=stabilize?eyeAt(t):eyes[0],offsetX=(eye[0]-eyes[0][0])/data.length,offsetY=(eye[1]-eyes[0][1])/data.length;
 for(const [source,cells,direction,weight] of [[a,lit[still?i:frame],flow.forward,1-mix],[b,lit[still?i:Math.min(frame+1,last)],flow.backward,mix]]){
  if(weight<=0)continue;
  for(const k of cells){
   const value=source[k]/255;
   const target=k+direction[k],fromX=k%data.width,fromY=Math.floor(k/data.width);
   const fraction=source===a?mix:1-mix;
   const gx=fromX+((target%data.width)-fromX)*fraction,gy=fromY+(Math.floor(target/data.width)-fromY)*fraction,key=Math.round(gx)+data.width*Math.round(gy),mass=value*weight;
   if(!warpedMass[key])touched.push(key);
   warpedX[key]+=gx*mass;warpedY[key]+=gy*mass;warpedMass[key]+=mass;
  }
 }
 for(const key of touched){
  const mass=warpedMass[key],x=((data.origin[0]+warpedX[key]/mass*data.step-data.head[0])/data.length-offsetX)*(data.flipX||1);
  const y=((data.origin[1]+warpedY[key]/mass*data.step-data.head[1])/data.length-offsetY)*side;
  const light=Math.sqrt(Math.min(1,mass));points.push([headX+(x*c-y*s)*length,headY+(x*s+y*c)*length,1,255*light,218*light,113*light,Math.min(1,mass*2.3)]);
  warpedX[key]=warpedY[key]=warpedMass[key]=0;
 }touched.length=0;return points;
}

function goldfishReferenceEye(phase,heading=0,stabilize=false,referenceFrame=null,side=1){
 const t=referenceFrame===null?goldfishReferenceTime(phase):Math.max(0,Math.min(fields.length-1,referenceFrame));
 const eye=stabilize?eyes[0]:eyeAt(t);
 const x=(eye[0]-data.head[0])/data.length*(data.flipX||1),y=(eye[1]-data.head[1])/data.length*side;
 return[x*Math.cos(heading)-y*Math.sin(heading),x*Math.sin(heading)+y*Math.cos(heading)];
}

 return {metadata:data,time:goldfishReferenceTime,points:goldfishReferencePoints,eye:goldfishReferenceEye};
}
const upper=createGoldfishReference(data);
export const goldfishReferenceMetadata=upper.metadata;
export const goldfishReferenceTime=upper.time;
export const goldfishReferencePoints=upper.points;
export const goldfishReferenceEye=upper.eye;
