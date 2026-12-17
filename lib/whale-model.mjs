import {whaleWave} from './swim-cycle.mjs';
import {whaleMotion} from './whale-motion.mjs';
const TAU=Math.PI*2;
export const WHALE_STRIDE=14;
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const ease=v=>{v=clamp(v);return v*v*(3-2*v);};
const mix=(a,b,t)=>a+(b-a)*t;
const hash=(a,b)=>{const n=Math.sin(a*127.1+b*311.7)*43758.5453;return n-Math.floor(n);};
// s, lateral radius, dorsal height, ventral depth. The rostrum is broad and flattened.
const profile=[[0,.022,.018,.022],[.035,.072,.048,.056],[.10,.114,.065,.095],[.23,.123,.108,.137],[.36,.107,.122,.122],[.50,.087,.102,.105],[.67,.056,.069,.068],[.82,.025,.034,.031],[.92,.012,.016,.014],[.96,.004,.006,.005]];
export function whaleSection(s){
 let i=1;while(i<profile.length-1&&s>profile[i][0])i++;
 const a=profile[i-1],b=profile[i],prev=profile[Math.max(0,i-2)],next=profile[Math.min(profile.length-1,i+1)];
 const h=b[0]-a[0],t=clamp((s-a[0])/h),t2=t*t,t3=t2*t;
 const slope=(left,right)=>left*right<=0?0:2*left*right/(left+right);
 return [1,2,3].map(k=>{
  const d=(b[k]-a[k])/h;
  const m0=prev===a?d:slope((a[k]-prev[k])/(a[0]-prev[0]),d);
  const m1=next===b?d:slope(d,(next[k]-b[k])/(next[0]-b[0]));
  return Math.max(.003,(2*t3-3*t2+1)*a[k]+(t3-2*t2+t)*h*m0+(-2*t3+3*t2)*b[k]+(t3-t2)*h*m1);
 });
}
export function whaleAxialRoll(time,id=0,s=.3){
 // A living trim of the chest, not a scheduled barrel roll.
 const lag=(s-.3)*1.8;
 return .12*Math.sin((time-lag)*.071+id*1.7)+.07*Math.sin((time-lag)*.113+id*.8);
}
function colour(s,a,seed){
 const dorsal=clamp((Math.sin(a)+.05)/.8),belly=ease((-Math.sin(a)-.04)/.6);
 let c=[mix(111,54,dorsal),mix(165,96,dorsal),mix(190,135,dorsal)];
 const patch=.91+.05*Math.sin(s*27+Math.sin(a*3+seed))+.04*Math.sin(s*51-a*4+seed*.7);
 c=c.map(v=>v*patch);
 if(belly){const white=[207,222,217],weight=belly*(1-ease((s-.72)/.22));c=c.map((v,i)=>mix(v,white[i],weight));}

 // A clean jaw seam and stable, restrained barnacles; never animated texture noise.
 if(s<.32&&Math.abs(Math.sin(a)+.23)<.045)c=[45,78,100];
 if(s<.22&&hash(Math.floor(s*100)+seed,Math.floor(a*35))>.982)c=[209,231,231];
 return c;
}
/** Packed surface samples: xyz, normal xyz, s, span, part, RGB, material, side. */
export function createWhaleModel(seed=0,card=false){
 const points=[];
 const add=(x,y,z,nx,ny,nz,s,u,part,c,material=0,side=0)=>{
  const n=Math.hypot(nx,ny,nz)||1;points.push(x,y,z,nx/n,ny/n,nz/n,s,u,part,...c,material,side);
 };
 const rings=card?144:224,slices=card?144:160;
 for(let i=0;i<=rings;i++){
  const s=i/rings*.956,[ry,up,down]=whaleSection(s),before=whaleSection(Math.max(0,s-.002)),after=whaleSection(Math.min(.956,s+.002));
  for(let j=0;j<slices;j++){
   const a=j/slices*TAU,ca=Math.cos(a),sa=Math.sin(a),rz=sa>=0?up:down;
   const tubercle=s<.2?.0022*Math.max(0,Math.cos(a*8+s*115))**8:0;
   const y=(ry+tubercle)*ca,z=(rz+tubercle)*sa;
   const derivative=((after[0]-before[0])*ca*ca+(after[sa>=0?1:2]-before[sa>=0?1:2])*sa*sa)/.004;
   const c=colour(s,a,seed);
   add(s-.5,y,z,-derivative,ca/Math.max(.005,ry),sa/Math.max(.005,rz),s,0,0,c);
  }
 }
 // Throat pleats are continuous surface curves, so they do not alias into zigzag bands.
 for(let line=0;line<10;line++)for(let i=0;i<=140;i++){
  const s=.035+i/140*.54,[ry,,down]=whaleSection(s);
  const a=-Math.PI/2+(line-4.5)*.16*(.6+.4*ease(s/.22));
  const ca=Math.cos(a),sa=Math.sin(a);
  add(s-.5,ry*ca,down*sa,0,ca/ry,sa/down,s,0,0,[145,177,187],2);
 }
 // Raised eye patches and continuous mouth corners give the broad head a readable face.
 for(const side of [-1,1]){
  for(let ring=0;ring<=12;ring++)for(let j=0;j<48;j++){
   const r=ring/12,a=j/48*TAU,ex=Math.cos(a)*r,ey=Math.sin(a)*r,s=.225+ex*.0105,angle=(side>0?.12:Math.PI-.12)+ey*.10;
   const [ry,up,down]=whaleSection(s),ca=Math.cos(angle),sa=Math.sin(angle);
   const glint=(ex+.23)**2+(ey-.29)**2<.19**2;
   const c=glint?[238,247,241]:r<.72?[27,56,70]:[92,139,157];
   add(s-.5,ry*ca*1.02,(sa>0?up:down)*sa*1.02,0,ca,sa,s,0,0,c,1,side);
  }
  for(let j=0;j<=150;j++){
   const s=.015+j/150*.29,a=side>0?-.18:Math.PI+.18,[ry,,down]=whaleSection(s);
   add(s-.5,ry*Math.cos(a),down*Math.sin(a),0,Math.cos(a),Math.sin(a),s,0,0,[59,99,122],3);
  }
 }
 // Long swept pectorals: both faces and a thickened, scalloped leading edge.
 for(const side of [-1,1])for(let i=0;i<=48;i++){
  const u=i/48,centre=.295+.255*u-.035*Math.sin(Math.PI*u),span=side*(.101+.295*u);
   const chord=.003+.068*Math.sin(Math.PI*Math.pow(u,.76))**.72;
  for(let j=0;j<=16;j++)for(const face of [-1,1]){
   const v=j/16*2-1,x=centre+chord*v;
   const scallop=v<-.8?.0032*Math.sin(u*42)**2:0;
   const z=-.025-.105*u+.012*Math.sin(Math.PI*u)+face*.0045*Math.sin(Math.PI*u);
   let c=face>0?[89,142,169]:[229,235,222];
   if(u>.15&&v<-.45&&hash(i+seed,j)>.8)c=[193,221,223];
   add(x-.5,span,z,0,side*.08,face,x,u,1,c,0,side);
   if(scallop)add(x-.5-scallop,span,z,0,side*.2,face,x,u,1,c,0,side);
  }
 }
 // Swept flukes with a shallow central notch and gently curved upper and lower faces.
 for(const side of [-1,1])for(let i=0;i<=50;i++){
  const u=i/50,y=side*.165*u,lead=.89+.07*(.7*u+.3*u*u),trail=.98+.064*Math.sin(Math.PI*u)-.02*u;
  const leadSlope=.07*(.7+.6*u),trailSlope=.064*Math.PI*Math.cos(Math.PI*u)-.02;
  for(let j=0;j<=19;j++)for(const face of [-1,1]){
   const v=j/19,x=mix(lead,trail,v),sine=Math.sin(Math.PI*v),z=face*.003*sine+.006*u*u+.004*u*u*sine;
   const zx=(face*.003+.004*u*u)*Math.PI*Math.cos(Math.PI*v)/Math.max(.0001,trail-lead);
   const zy=(.012*u+.008*u*sine-zx*mix(leadSlope,trailSlope,v))/(side*.165);
   let c=face>0?[74,122,153]:[225,232,219];
   if(face<0&&hash(Math.floor(u*22)+seed,Math.floor(v*13))>.66)c=[175,202,204];
   add(x-.5,y,z,-face*zx,-face*zy,face,.92,u,2,c,0,side);
  }
 }
 // Low, curved humpback dorsal, attached to the posterior torso.
 for(let i=0;i<=24;i++)for(let j=0;j<=14;j++)for(const side of [-1,1]){
  const u=i/24,v=j/14,s=.61+.15*u,[,up]=whaleSection(s);
  add(s-.5,side*.003*(1-v),up+.043*Math.sin(Math.PI*u)**1.4*v,0,side,0,s,v,3,[71,114,141]);
 }
 return new Float32Array(points);
}

/** Cache each surface ring's transform once per frame, not once per point. */
export function createWhalePose(time,id=0,motion=whaleMotion(time,id)){
 const {phase,effort,glide,curiosity}=motion,turn=motion.turn||0,bank=motion.bank||0,body=new Map(),fins=new Map(),flukes=new Map();
 const rootRoll=whaleAxialRoll(time,id,.3),rawLead=whaleAxialRoll(time+.7,id,.3);
 const lead=rootRoll+Math.atan2(Math.sin(rawLead-rootRoll),Math.cos(rawLead-rootRoll));
 function transform(s,u,part,side){
  const cache=part===1?fins:body,key=part===2?2:part===1?u+side*2:s;
  let value=cache.get(key);if(value)return value;
  const along=part===2?.92:part===1?.3:s;
  const roll=(part===1?mix(rootRoll,lead,ease(u)):whaleAxialRoll(time,id,along))+bank;
  const wave=whaleWave(phase,along);
  const amplitude=.18+.82*effort,q=clamp((along-.36)/.60);
  // Retain material length as the peduncle bends in either swimming plane.
  let shorten=0;
  for(let i=0;i<8;i++){
   const at=.18+(along-.18)*(i+.5)/8;
   const slope=whaleWave(phase,at).slope*amplitude,yaw=-turn*.12*clamp((at-.36)/.60)/.60;
   shorten+=(1-1/Math.sqrt(1+slope*slope+yaw*yaw))*Math.max(0,along-.18)/8;
  }
  const yaw=-turn*.12*q/.60,finAngle=u*(turn*.38-side*((.075+.06*curiosity)*(1-.7*glide)*Math.sin(phase-1.26-u*.45)));
  const slope=wave.slope*amplitude,pitch=Math.atan(slope),yawAngle=Math.atan(yaw);
  value={cr:Math.cos(roll),sr:Math.sin(roll),flex:wave.offset*amplitude,slope,
   pc:Math.cos(pitch),ps:Math.sin(pitch),yc:Math.cos(yawAngle),ys:Math.sin(yawAngle),
   shorten,bend:-turn*.06*q*q,fc:Math.cos(finAngle),fs:Math.sin(finAngle)};cache.set(key,value);return value;
 }
 return function pose(model,offset,out=new Float64Array(6)){
  const s=model[offset+6],u=model[offset+7],part=model[offset+8],side=model[offset+13];
  let x=model[offset],y=model[offset+1],z=model[offset+2],nx=model[offset+3],ny=model[offset+4],nz=model[offset+5];
  const {cr,sr,flex,slope,shorten,yc,ys,pc,ps,bend,fc,fs}=transform(s,u,part,side);
  if(part===1){
   const ry=y-side*.101,rz=z+.025,yy=ry*fc-rz*fs;
   y=side*.101+yy;z=-.025+ry*fs+rz*fc;
   const nn=ny*fc-nz*fs;nz=ny*fs+nz*fc;ny=nn;
   // Rotate the entire flipper around its shoulder with the chest's local pitch.
   const c=pc,sn=ps,dx=x+.2;
   x=-.2+dx*c-z*sn;z=dx*sn+z*c;
   const n=nx*c-nz*sn;nz=nx*sn+nz*c;nx=n;
  }else if(part===2){
   // Passive pitch and flexible outer lobes soften the shared peduncle stroke.
   let fluke=flukes.get(u);
   if(!fluke){
    const lag=phase-1.26-u*.7,sin=Math.sin(lag),cos=Math.cos(lag);
    const angle=Math.atan(slope)+.14*effort*u*u*cos;
    fluke={c:Math.cos(angle),sn:Math.sin(angle),camber:.009*effort*u*u*sin,
     camberSlope:.009*effort*(2*u*sin-.7*u*u*cos),featherSlope:.14*effort*(2*u*cos+.7*u*u*sin)};
    flukes.set(u,fluke);
   }
   const {c,sn,camber,camberSlope,featherSlope}=fluke,dx=x-.42;
   z+=camber;
   ny-=side*(camberSlope+dx*featherSlope)/.246*nz;
   x=.42+dx*c-z*sn;z=dx*sn+z*c;
   const nn=nx*c-nz*sn;nz=nx*sn+nz*c;nx=nn;
  }else if(part!==1){
   const c=pc,sn=ps;
   x-=z*sn;z*=c;
   const nn=nx*c-nz*sn;nz=nx*sn+nz*c;nx=nn;
  }
  x-=shorten;z+=flex;
  x-=y*ys;y=bend+y*yc;
  const normalX=nx*yc-ny*ys;ny=nx*ys+ny*yc;nx=normalX;
  out[0]=x;out[1]=y*cr-z*sr;out[2]=y*sr+z*cr;
  const length=Math.sqrt(nx*nx+ny*ny+nz*nz)||1;
  out[3]=nx/length;out[4]=(ny*cr-nz*sr)/length;out[5]=(ny*sr+nz*cr)/length;
  return out;
 };
}
export function poseWhalePoint(model,offset,time,id,out=new Float64Array(6)){
 return createWhalePose(time,id)(model,offset,out);
}
