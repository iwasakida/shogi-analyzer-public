import {whaleMotion} from './whale-motion.mjs';
import {createWhaleModel,createWhalePose,whaleAxialRoll,WHALE_STRIDE} from './whale-model.mjs';
const TAU=Math.PI*2,CE=Math.cos(.48),SE=Math.sin(.48);
const models=[createWhaleModel(3),createWhaleModel(19)];
const cardModel=createWhaleModel(3,true);
let route=null;
function whaleRoute(width,height,length){
 if(route?.width===width&&route.height===height)return route;
 const horizontal=Math.max(length*.4,width*.5-length*.37);
 const ry=Math.min(height*.5-length*.37,horizontal*1.45),rx=Math.min(horizontal,ry*1.65);
 const steps=2048,arc=new Float64Array(steps+1),rates=new Float64Array(steps+1);
 const at=angle=>{
  const x=width*.5+rx*(Math.cos(angle)-.04*Math.cos(3*angle)),y=height*.49-ry*Math.sin(angle);
  const dx=rx*(-Math.sin(angle)+.12*Math.sin(3*angle)),dy=-ry*Math.cos(angle);
  const ddx=rx*(-Math.cos(angle)+.36*Math.cos(3*angle)),ddy=ry*Math.sin(angle);
  return {x,y,dx,dy,curvature:(dx*ddy-dy*ddx)/Math.hypot(dx,dy)**3};
 };
 let previous=at(0);rates[0]=1/Math.hypot(previous.dx,previous.dy);
 for(let i=1;i<=steps;i++){const next=at(i*TAU/steps);arc[i]=arc[i-1]+Math.hypot(next.x-previous.x,next.y-previous.y);rates[i]=1/Math.hypot(next.dx,next.dy);previous=next;}
 route={width,height,arc,rates,total:arc[steps],at};return route;
}
// shift: a fraction of a lap added to where the course puts the whale (kept by the player through a resize)
export function whaleSwimPose(time,id,width,height,shift=0){
 const baseLength=Math.max(1,Math.min(500,width*.38,height*.43)),length=baseLength*(id?.79:1);
 const motion=whaleMotion(time,id),path=whaleRoute(width,height,baseLength),distance=baseLength*.085*motion.travel;
 const raw=path.total*(.1+id*.5)+distance,along=((raw+shift*path.total)%path.total+path.total)%path.total;
 let lo=0,hi=path.arc.length-1;
 while(hi-lo>1){const mid=(lo+hi)>>1;if(path.arc[mid]>along)hi=mid;else lo=mid;}
 const span=path.arc[hi]-path.arc[lo],u=(along-path.arc[lo])/span,u2=u*u,u3=u2*u,step=TAU/(path.arc.length-1);
 // Match the arc-length slope at both ends, avoiding a tiny speed step at each sample.
 const angle=lo*step+(3*u2-2*u3)*step+span*((u3-2*u2+u)*path.rates[lo]+(u3-u2)*path.rates[hi]);
 const point=path.at(angle),tangentLength=Math.hypot(point.dx,point.dy),tx=point.dx/tangentLength,ty=point.dy/tangentLength;
 const speed=baseLength*.085*motion.speed,acceleration=baseLength*.085*(whaleMotion(time+.01,id).speed-whaleMotion(time-.01,id).speed)/.02;
 const ox=TAU/96,oy=TAU/121,driftX=Math.min(width*.035,baseLength*.05),driftY=Math.min(height*.025,baseLength*.05);
 const phaseX=time*ox+id*.9,phaseY=time*oy+id*1.3;
 const vx=tx*speed+driftX*ox*Math.cos(phaseX),vy=ty*speed+driftY*oy*Math.cos(phaseY);
 const ax=tx*acceleration-ty*point.curvature*speed*speed-driftX*ox*ox*Math.sin(phaseX);
 const ay=ty*acceleration+tx*point.curvature*speed*speed-driftY*oy*oy*Math.sin(phaseY);
 const turn=(vx*ay-vy*ax)/Math.hypot(vx,vy)**3*length;
 const bank=Math.max(-.42,Math.min(.42,-turn*.25*motion.speed**2))+.08*motion.curiosity*Math.sin(time*.32+id);
 return {...motion,x:point.x+driftX*Math.sin(phaseX),y:point.y+driftY*Math.sin(phaseY),length,heading:Math.atan2(vy,vx)-Math.PI,id,turn,bank,lap:raw/path.total};
}
export function makeWhaleRaster(width,height,cell=3){
 const cols=Math.ceil(width/cell),rows=Math.ceil(height/cell),n=cols*rows;
 return {cell,cols,rows,depth:new Float32Array(n),rgb:new Uint8Array(n*3),part:new Uint8Array(n),owner:new Uint8Array(n),key:new Uint32Array(n),rim:new Float32Array(n),lit:new Float32Array(n),eye:new Uint8Array(n)};
}
export function rasterWhale(model,pose,time,raster){
 if(pose.x+pose.length*.6<0||pose.x-pose.length*.6>raster.cols*raster.cell)return;
 const deform=createWhalePose(time,pose.id,pose.phase===undefined?undefined:pose);
 const {cell,cols,rows,depth,rgb,owner,part,key,rim,eye}=raster,out=new Float64Array(6);
 const horizontal=Math.cos(pose.heading),vertical=Math.sin(pose.heading),yawScale=1.1;
 const yaw=Math.atan2(vertical*yawScale,horizontal),c=Math.cos(yaw),s=Math.sin(yaw);
 const pitch=Math.atan2(vertical*(yawScale*SE-1),Math.hypot(horizontal,vertical*yawScale)*CE),cp=Math.cos(pitch),sp=Math.sin(pitch);
 for(let i=0;i<model.length;i+=WHALE_STRIDE){
  deform(model,i,out);
  const along=out[0]*cp-out[2]*sp,up=out[0]*sp+out[2]*cp;
  const worldX=along*c-out[1]*s,worldY=along*s+out[1]*c;
  const normalAlong=out[3]*cp-out[5]*sp,normalUp=out[3]*sp+out[5]*cp;
  const normalX=normalAlong*c-out[4]*s,normalY=normalAlong*s+out[4]*c;
  const facing=normalY*CE+normalUp*SE;if(facing<-.025)continue;
  const x=pose.x+worldX*pose.length,y=pose.y+(-up*CE+worldY*SE)*pose.length;
  const col=Math.floor(x/cell),row=Math.floor(y/cell);if(col<0||col>=cols||row<0||row>=rows)continue;
  const at=row*cols+col,z=(worldY*CE+up*SE+(model[i+12]===1?.006:model[i+12]===2?.006:model[i+12]===3?.004:0))*pose.length+(pose.id?0:1000);
  if(z<depth[at])continue;
  depth[at]=z;eye[at]=model[i+12]===1?1+(model[i+13]>0?1:0):0;owner[at]=pose.id+1;part[at]=model[i+8]+1;key[at]=(i/WHALE_STRIDE+pose.id*97)>>>0;rim[at]=facing;
  const nx=normalX,ny=-normalUp*CE+normalY*SE;
  const light=Math.max(0,-nx*.35-ny*.45+facing*.82);
  if(raster.lit)raster.lit[at]=light;   // the plain diffuse light, for painters that shade the body themselves (the night ASCII sea)
  const shade=(.88+.12*light)*(facing<.17?.76:1)*(pose.id?.97:1);
  for(let k=0;k<3;k++)rgb[at*3+k]=Math.min(255,Math.round(model[i+9+k]*shade));
 }
}

/** True depth-tested surfaces, not a rotating flat silhouette. */
export function createWhalePainter(){
 let raster=null;
 return function paint(ctx,width,height,time,{card=false,study=false,heading=0}={}){
  const cell=card?.85:study?Math.max(2.3,width/210):Math.max(2.1,Math.min(3.1,width/430));
  if(!raster||raster.cols!==Math.ceil(width/cell)||raster.rows!==Math.ceil(height/cell)||raster.cell!==cell)raster=makeWhaleRaster(width,height,cell);
  raster.depth.fill(-1e9);raster.owner.fill(0);
  ctx.clearRect(0,0,width,height);
  if(!card){const bg=ctx.createLinearGradient(0,0,width,height);bg.addColorStop(0,'#f0f9fb');bg.addColorStop(1,'#deedf3');ctx.fillStyle=bg;ctx.fillRect(0,0,width,height);}
  if(card||study){
   rasterWhale(card?cardModel:models[0],{x:width*.52-(study?width*.0018*time:0),y:height*.51,length:Math.min(width*.78,height*1.35),heading:study?.13:heading,id:0},time,raster);
  }else for(let id=0;id<2;id++)rasterWhale(models[id],whaleSwimPose(time,id,width,height),time,raster);
  const {owner,rgb,part,key,rim,cols}=raster;
  if(!card){
   for(let i=0;i<25;i++){
    const x=((i*.61803398875)%1)*width,y=((i*.38196601125*height-time*(2+i%4))%height+height)%height;
    const col=Math.floor(x/cell),row=Math.floor(y/cell);
    if(owner[row*cols+col]||owner[row*cols+col-1]||owner[row*cols+col+1])continue;
    ctx.strokeStyle='rgba(112,160,185,.22)';ctx.lineWidth=.7;ctx.beginPath();ctx.arc(x,y,.7+(i%4)*.5,0,TAU);ctx.stroke();
   }
  }
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`500 ${Math.max(2,cell*.96)}px ui-monospace,monospace`;
  let filled=0,belly=0;const eyes=new Map();
  for(let i=0;i<owner.length;i++)if(owner[i]){
   filled++;const r=rgb[i*3],g=rgb[i*3+1],b=rgb[i*3+2];if(r>175&&g>175&&b>160)belly++;
   const x=(i%cols+.5)*cell,y=(Math.floor(i/cols)+.5)*cell;
   if(raster.eye[i]){
    const tag=owner[i]*3+raster.eye[i];let eye=eyes.get(tag);
    if(!eye){eye={x:0,y:0,count:0,minX:x,maxX:x,minY:y,maxY:y};eyes.set(tag,eye);}
    eye.x+=x;eye.y+=y;eye.count++;eye.minX=Math.min(eye.minX,x);eye.maxX=Math.max(eye.maxX,x);eye.minY=Math.min(eye.minY,y);eye.maxY=Math.max(eye.maxY,y);continue;
   }
   ctx.fillStyle=`rgb(${r},${g},${b})`;
   ctx.beginPath();ctx.arc(x,y,cell*(rim[i]<.12?.39:.49),0,TAU);ctx.fill();
   if(!card&&key[i]%9===0&&part[i]===1){
    ctx.fillStyle=`rgba(${Math.max(35,r-38)},${Math.max(60,g-35)},${Math.max(80,b-28)},.65)`;
    ctx.fillText(['·',':',';','~'][key[i]%4],x,y+.2);
   }
  }
  // A round, antialiased pupil stays gentle at home/card scale; only depth-visible eyes are drawn.
  for(const eye of eyes.values()){
   const x=eye.x/eye.count,y=eye.y/eye.count,r=Math.max(cell*.55,Math.min(cell*1.8,(Math.max(eye.maxX-eye.minX,eye.maxY-eye.minY)+cell)*.42));
   ctx.fillStyle='#739aa9';ctx.beginPath();ctx.arc(x,y,r,0,TAU);ctx.fill();
   ctx.fillStyle='#203e50';ctx.beginPath();ctx.arc(x,y,r*.82,0,TAU);ctx.fill();
   if(r>1.1){ctx.fillStyle='#f1f8f6';ctx.beginPath();ctx.arc(x-r*.28,y-r*.3,r*.22,0,TAU);ctx.fill();}
  }
  return {cells:filled,bellyCells:belly,roll:whaleAxialRoll(time,0),raster};
 };
}
