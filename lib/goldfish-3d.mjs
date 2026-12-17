import {goldfishWave} from './swim-cycle.mjs';
const TAU=Math.PI*2,clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const ease=v=>{v=clamp(v);return v*v*(3-2*v);};
const mix=(a,b,t)=>a+(b-a)*t;
const hash=(a,b)=>{const n=Math.sin(a*127.1+b*311.7)*43758.5453;return n-Math.floor(n);};
export const GOLDFISH_STRIDE=16;
const CE=Math.cos(.58),SE=Math.sin(.58);

function section(s){
 const core=Math.sqrt(Math.max(0,1-((s-.235)/.255)**2));
 const neck=1-.70*ease((s-.34)/.16);
 return [.119*core*neck,.15*core*neck,.133*core*neck];
}
/** xyz, normal xyz, part, axial position, span, chord, side, RGB, material, light. */
export function createGoldfish3D(id=0){
 const points=[];
 function add(x,y,z,nx,ny,nz,part,s,u,v,side,rgb,material=0,light=1){
  const d=Math.hypot(nx,ny,nz);if(d<1e-12){ny=1;}const norm=d||1;points.push(x,y,z,nx/norm,ny/norm,nz/norm,part,s,u,v,side,...rgb,material,light);
 }
 for(let i=0;i<=108;i++){
  const base=i/108*.49;
  for(let j=0;j<112;j++){
   const s=clamp(base+(hash(i,j)-.5)*.003,0,.49),[ry,up,down]=section(s);
   const a=(j+(i%2)*.5+(hash(j,i)-.5)*.32)/112*TAU,ca=Math.cos(a),sa=Math.sin(a),rz=sa>0?up:down;
   const dorsal=clamp(sa*.8+.2),belly=ease((-sa-.15)/.7),scale=.91+.09*Math.sin(s*170+Math.sin(a*13))**2;
   let rgb=[255,mix(234,185,dorsal),mix(192,94,dorsal)];
   rgb=rgb.map((c,k)=>mix(c,[255,245,215][k],belly*.65)*scale);
   if(id===1){rgb[1]=Math.min(241,rgb[1]+12);rgb[2]+=15;}
   if(Math.abs(s-(.166+.012*Math.cos(a)))<.003&&s>.12){rgb[1]*=.75;rgb[2]*=.7;}
   const lo=section(Math.max(0,s-.001)),hi=section(Math.min(.49,s+.001)),delta=Math.min(.49,s+.001)-Math.max(0,s-.001);
   const dry=(hi[0]-lo[0])/delta,drz=(hi[sa>0?1:2]-lo[sa>0?1:2])/delta;
   add(-s,ry*ca,rz*sa,dry*ca*ca+ry*drz/Math.max(.001,rz)*sa*sa,ca,ry/Math.max(.001,rz)*sa,0,s,0,0,0,rgb);
  }
 }
 // A rounded muzzle closes the body without a pointed fish-shaped cutout.
 const [noseY,noseUp,noseDown]=section(0);
 for(let i=0;i<16;i++)for(let j=0;j<48;j++){
  const t=i/16*Math.PI/2,a=j/48*TAU,c=Math.cos(t),sa=Math.sin(a);
  add(.016*Math.sin(t),noseY*c*Math.cos(a),(sa>0?noseUp:noseDown)*c*sa,Math.sin(t),c*Math.cos(a),c*sa,0,0,0,0,0,[255,234,178]);
 }
 // Two laterally separated, folded caudal veils retain volume in a frontal view.
 for(const side of [-1,1])for(let i=0;i<=64;i++)for(let j=0;j<=56;j++)for(const face of [-1,1]){
  const u=i===0||i===64?i/64:(i+(hash(i,j)-.5)*.65)/64,v=j===0||j===56?j/56*2-1:(j+(hash(j,i)-.5)*.65)/56*2-1,span=(id===0?.32:.345)*u**.78;
  const x=-.47-u*(.39+.18*Math.abs(v)**.8)+.018*u*u*Math.sin(v*8+side),y=side*(.012+.083*u)+.023*Math.sin(Math.PI*u)*Math.cos(v*2.7)+face*.0015,z=v*span;
  const ray=Math.cos(v*31+u*2.5)>.83,tip=ease((u-.68)/.32);
  const xu=-(.39+.18*Math.abs(v)**.8),xv=-u*.144*Math.sign(v)*Math.max(.001,Math.abs(v))**(-.2);
  const yu=side*.083+.023*Math.PI*Math.cos(Math.PI*u)*Math.cos(v*2.7),yv=-.023*2.7*Math.sin(Math.PI*u)*Math.sin(v*2.7);
  const zu=v*(id===0?.32:.345)*.78*Math.max(.01,u)**(-.22),zv=span;
  add(x,y,z,(yu*zv-zu*yv)*face,(zu*xv-xu*zv)*face,(xu*yv-yu*xv)*face,1,-x,u,v,side,[255,ray?242:mix(205,225,tip),ray?182:mix(117,157,tip)],0,ray?1:.86);
 }
 // A back sail and a short anal veil, rooted directly on the torso.
 for(const lower of [false,true])for(let i=0;i<=40;i++)for(let j=0;j<=24;j++)for(const face of [-1,1]){
  const u=i/40,v=j/24,s=(lower?.31:.13)+u*(lower?.17:.30),[,up,down]=section(s);
  const height=(lower?.12:.17)*Math.sin(Math.PI*u)**.8;
  const z=(lower?-down:up)+(lower?-1:1)*height*v;
  add(-s-.055*v,.013*v*Math.sin(u*4)+face*.001,z,0,face,0,lower?4:3,s,v,u,0,[255,216+(i%6===0?24:0),139],0,.9);
 }
 // Paired pectorals trail from the shoulder; each face is separately shaded.
 for(const side of [-1,1])for(let i=0;i<=48;i++)for(let j=0;j<=24;j++)for(const face of [-1,1]){
  const u=i/48,v=j/24*2-1,chord=.005+.047*Math.sin(Math.PI*u)**.7;
  const x=-.19-.28*u+chord*v,y=side*(.088+.12*u)+face*.001,z=-.043-.25*u+.035*Math.sin(Math.PI*u);
  const ray=j%6===0;
  add(x,y,z,0,face*(.25-.035*Math.PI*Math.cos(Math.PI*u)),face*side*.12,2,-x,u,v,side,[255,ray?244:215,ray?185:133],0,ray?1:.86);
 }
 // Bulging eyes face slightly forward, so both read during a head-on turn.
 for(const side of [-1,1]){
  const s=.076,[ry]=section(s),cx=-s,cy=side*(ry+.009),cz=.022;
  const normal=[.46,side*.88,.08],d=Math.hypot(...normal);normal.forEach((n,i)=>normal[i]=n/d);
  const e1=[side*.886,-.463,0],e2=[.037,side*.071,-.997];
  for(let ring=0;ring<=12;ring++)for(let j=0;j<48;j++){
   const r=ring/12,a=j/48*TAU,dx=Math.cos(a)*r*.024,dy=Math.sin(a)*r*.022;
   const bump=.012*Math.sqrt(Math.max(0,1-r*r));
   const pupil=r<.60,glint=pupil&&dx<-.003&&dy<-.003&&r<.33;
   add(cx+e1[0]*dx+e2[0]*dy+normal[0]*bump,cy+e1[1]*dx+e2[1]*dy+normal[1]*bump,cz+e2[2]*dy+normal[2]*bump,...normal,5,s,0,0,side,glint?[255,247,211]:pupil?[8,6,3]:[255,192,67],glint?2:pupil?1:0);
  }
 }
 // A small mouth reads in frontal views, without drawing a face over the far side.
 for(let i=0;i<=8;i++)for(let j=0;j<32;j++){
  const r=i/8,a=j/32*TAU;
  add(.0165,r*.012*Math.cos(a),-.008+r*.009*Math.sin(a),1,0,0,5,0,0,0,0,[15,10,4],1);
 }
 return {id,length:id===0?445:575,vertices:new Float32Array(points)};
}

/** Local deformations are rooted in anatomy; the torso never follows a bent route field. */
export function deformGoldfish3D(model,phase,out=new Float32Array(model.vertices.length)){
 const src=model.vertices,tailCache=new Map(),finCache=new Map(),bodyCache=new Map(),root=goldfishWave(phase,.47),rootYaw=Math.atan(-root.slope);out.set(src);
 for(let i=0;i<src.length;i+=GOLDFISH_STRIDE){
  const part=src[i+6],u=src[i+8],side=src[i+10];let x=src[i],y=src[i+1],z=src[i+2],nx=src[i+3],ny=src[i+4],nz=src[i+5];
  if(part===1){
   const station=Math.round(u*64)/64;let tr=tailCache.get(station);
   if(!tr){const angle=rootYaw-.20*ease(station)*Math.sin(phase-.55-station*.65);tr=[Math.cos(angle),Math.sin(angle),.006*station*station*Math.sin(phase-.55-station*1.1)];tailCache.set(station,tr);}
   const [c,s,wave]=tr,rx=x+.47;y+=wave;const xx=rx*c-y*s;y=root.offset+rx*s+y*c;x=-.47+xx;z+=.006*u*u*Math.sin(phase-.55-u*1.1);const nn=nx*c-ny*s;ny=nx*s+ny*c;nx=nn;
  }else if(part===2){
   const key=u+side*2;let tr=finCache.get(key);
   if(!tr){const angle=side*.13*u*u*Math.sin(phase-.55-u*.65);tr=[Math.cos(angle),Math.sin(angle)];finCache.set(key,tr);}
   const [c,s]=tr,ry=y-side*.088,rz=z+.043;const yy=ry*c-rz*s;y=side*.088+yy;z=-.043+ry*s+rz*c;const nn=ny*c-nz*s;nz=ny*s+nz*c;ny=nn;
  }else if(part===3||part===4){
   const sway=.015*u*u*Math.sin(phase-.55-u*.65);y+=sway;ny=src[i+4];nx-=sway*.8;
  }
  if(part!==1&&part!==2&&part!==5&&src[i+7]>.30){
   const along=Math.round(src[i+7]*512)/512;let wave=bodyCache.get(along);if(!wave){wave=goldfishWave(phase,along);bodyCache.set(along,wave);}
   y+=wave.offset;nx+=wave.slope*ny;
  }
  out[i]=x;out[i+1]=y;out[i+2]=z;out[i+3]=nx;out[i+4]=ny;out[i+5]=nz;
 }
 return out;
}

/** Swim in a horizontal water plane under a fixed elevated camera; the back stays uppermost. */
export function goldfishCamera(heading,turn=0){
 const x=Math.cos(heading),y=Math.sin(heading)/SE,d=Math.hypot(x,y),fx=x/d,fy=y/d;
 const bank=clamp(-turn*1.1,-.22,.22),c=Math.cos(bank),s=Math.sin(bank);
 return {f:[fx,fy,0],r:[-fy*c,fx*c,s],u:[fy*s,-fx*s,c]};
}
export function createGoldfishRaster(width,height,cell){
 const cols=Math.ceil(width/cell),rows=Math.ceil(height/cell),n=cols*rows;
 return {cols,rows,cell,depth:new Float32Array(n),x:new Float32Array(n),y:new Float32Array(n),rgb:new Uint8Array(n*3),material:new Uint8Array(n),owner:new Uint8Array(n)};
}

export function rasterGoldfish3D(model,vertices,fish,raster,depthScale=1){
 const {f,r,u}=goldfishCamera(fish.heading,fish.turn),L=fish.length*depthScale,{cell,cols,rows}=raster;
 const ox=fish.nodes[0],oy=fish.nodes[1];
 for(let i=0;i<vertices.length;i+=GOLDFISH_STRIDE){
  const a=vertices[i],b=vertices[i+1],c=vertices[i+2];
  const X=f[0]*a+r[0]*b+u[0]*c,Y=f[1]*a+r[1]*b+u[1]*c,Z=r[2]*b+u[2]*c;
  const nx=f[0]*vertices[i+3]+r[0]*vertices[i+4]+u[0]*vertices[i+5],ny=f[1]*vertices[i+3]+r[1]*vertices[i+4]+u[1]*vertices[i+5],nz=r[2]*vertices[i+4]+u[2]*vertices[i+5];
  const facing=ny*CE+nz*SE;if(facing<-.015)continue;
  const depth=Y*CE+Z*SE,perspective=1/(1-depth*.13);
  const px=ox+X*L*perspective,py=oy+(Y*SE-Z*CE)*L*perspective;
  const col=Math.floor(px/cell),row=Math.floor(py/cell);if(col<0||col>=cols||row<0||row>=rows)continue;
  const k=row*cols+col,z=depth*L+oy*CE/SE+(vertices[i+14]===1?.002:0)*L;
  if(z<raster.depth[k])continue;
  raster.depth[k]=z;raster.x[k]=px;raster.y[k]=py;raster.owner[k]=model.id+1;raster.material[k]=vertices[i+14];
  const light=clamp(-nx*.26+ny*.58+nz*.73),shade=(.76+.24*light)*vertices[i+15]*(facing<.15?.82:1);
  for(let n=0;n<3;n++)raster.rgb[k*3+n]=Math.round(vertices[i+11+n]*shade);
 }
}

let sharedModels;
export function createGoldfish3DPainter(pointPainter){
 const models=sharedModels??=[createGoldfish3D(0),createGoldfish3D(1)],poses=[];let raster=null;
 return {models,paint(ctx,width,height,fish){
  const cell=Math.max(.9,Math.min(6,Math.max(...fish.map(f=>f.length))/82));
  if(!raster||raster.cols!==Math.ceil(width/cell)||raster.rows!==Math.ceil(height/cell)||raster.cell!==cell)raster=createGoldfishRaster(width,height,cell);
  raster.depth.fill(-1e9);raster.owner.fill(0);
  for(const f of fish){const model=models[f.id-1],near=1/(1-(f.nodes[1]/height-.5)*.16);rasterGoldfish3D(model,deformGoldfish3D(model,f.phase,poses[f.id-1]??=new Float32Array(model.vertices.length)),f,raster,near);}
  const points=[],eyes=[],glints=[];
  for(let k=0;k<raster.owner.length;k++)if(raster.owner[k]){
   const p=[raster.x[k],raster.y[k],cell*.34,...raster.rgb.slice(k*3,k*3+3)];
   if(raster.material[k]===1)eyes.push(p);else if(raster.material[k]===2)glints.push(p);else points.push(p);
  }
  pointPainter(ctx,points);
  ctx.fillStyle='#080603';for(const p of eyes){ctx.beginPath();ctx.arc(p[0],p[1],cell*.48,0,TAU);ctx.fill();}
  pointPainter(ctx,glints);
  return {points:points.length,eyeCells:eyes.length};
 }};
}

const envelopes=new WeakMap();
/** Conservative projected sweep of the fins, including perspective and bank, for route avoidance. */
export function goldfish3DEnvelope(model,count){
 let cached=envelopes.get(model);if(cached?.length===count)return cached;
 const radii=new Float32Array(count),pose=new Float32Array(model.vertices.length);
 for(let step=0;step<8;step++){
  deformGoldfish3D(model,step*TAU/8,pose);
  for(let h=0;h<24;h++)for(const turn of [-.2,.2]){
   const heading=h*TAU/24,{f,r,u}=goldfishCamera(heading,turn),c=Math.cos(heading),s=Math.sin(heading);
   for(let i=0;i<pose.length;i+=GOLDFISH_STRIDE*4){
    const a=pose[i],b=pose[i+1],z=pose[i+2],X=f[0]*a+r[0]*b+u[0]*z,Y=f[1]*a+r[1]*b+u[1]*z,Z=r[2]*b+u[2]*z;
    const p=1.09/(1-(Y*CE+Z*SE)*.13),x=X*p,y=(Y*SE-Z*CE)*p,along=-(x*c+y*s),across=-x*s+y*c;
    const k=Math.round(clamp(along)*(count-1)),d=Math.hypot(along-k/(count-1),across);
    radii[k]=Math.max(radii[k],d+.026);
   }
  }
 }
 envelopes.set(model,radii);return radii;
}
