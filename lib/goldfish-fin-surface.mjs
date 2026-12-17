const clamp=v=>Math.max(0,Math.min(1,v));
const smooth=v=>{v=clamp(v);return v*v*(3-2*v);};
const isFin=([x,y])=>x<430||(y>345&&x<580)||(x>=580&&y>335)||(x>430&&x<545&&y<225);

/** Reconstruct local pieces of membrane, then sample the visible surface onto light-dot cells. */
export function createFinSurface(rest){
 const patches=rest.map((p,i)=>{
  if(!isFin(p))return null;
  const neighbours=[];let xx=0,xy=0,yy=0;
  rest.forEach((q,j)=>{
   const x=q[0]-p[0],y=q[1]-p[1],d=x*x+y*y;
   if(j!==i&&d<19*19){neighbours.push([j,x,y]);xx+=x*x;xy+=x*y;yy+=y*y;}
  });
  return {neighbours,xx,xy,yy,det:xx*yy-xy*xy};
 });
 return function sample(posed){
  const cells=new Map(),body=[];
  for(let i=0;i<posed.length;i++){
   const p=posed[i],patch=patches[i];
   if(!patch){body.push({point:p,depth:posed.depths[i],shade:posed.shades[i]});continue;}
   let ux=1,uy=0,uz=0,vx=0,vy=1,vz=0;
   if(patch.det>1){
    const a=[0,0,0],b=[0,0,0];
    for(const [j,x,y]of patch.neighbours){const q=posed[j],d=[q[0]-p[0],q[1]-p[1],posed.depths[j]-posed.depths[i]];for(let k=0;k<3;k++){a[k]+=x*d[k];b[k]+=y*d[k];}}
    const u=a.map((v,k)=>(v*patch.yy-b[k]*patch.xy)/patch.det),v=b.map((v,k)=>(v*patch.xx-a[k]*patch.xy)/patch.det);
    [ux,uy,uz]=u;[vx,vy,vz]=v;
   }
   const determinant=ux*vy-uy*vx;if(Math.abs(determinant)<.12)continue;
   const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,facing=Math.abs(determinant)/Math.hypot(nx,ny,determinant);
   const radius=7.2,ex=radius*Math.hypot(ux,vx),ey=radius*Math.hypot(uy,vy);
   for(let gy=Math.ceil((p[1]-ey-3)/8);gy<=Math.floor((p[1]+ey-3)/8);gy++){
    for(let gx=Math.ceil((p[0]-ex-2)/8);gx<=Math.floor((p[0]+ex-2)/8);gx++){
     const x=gx*8+2,y=gy*8+3,dx=x-p[0],dy=y-p[1];
     const a=(dx*vy-dy*vx)/determinant,b=(dy*ux-dx*uy)/determinant;
     let coverage=smooth((1-Math.hypot(a,b)/radius)/.60);if(coverage<.002)continue;
     const z=posed.depths[i]+a*uz+b*vz,key=`${gx},${gy}`;let cell=cells.get(key);
     if(!cell){cell={x,y,z,weight:0,r:0,red:0,green:0,blue:0,facing:0};cells.set(key,cell);}
     if(z>cell.z){const fade=Math.exp((cell.z-z)/8);for(const k of ['weight','r','red','green','blue','facing'])cell[k]*=fade;}
     else coverage*=Math.exp((z-cell.z)/8);
     cell.z=Math.max(cell.z,z);cell.weight+=coverage;cell.r+=p[2]*coverage;
     cell.red+=p[3]*coverage;cell.green+=p[4]*coverage;cell.blue+=p[5]*coverage;cell.facing+=facing*coverage;
    }
   }
  }
  const visible=body.map(({point,depth,shade})=>({point:[...point,1],depth,shade}));
  // Only neighbouring body dots can occlude a fin cell; avoid scanning the entire body per dot.
  const bodyGrid=new Map();
  for(const b of body){const key=`${Math.floor(b.point[0]/8)},${Math.floor(b.point[1]/8)}`;const bucket=bodyGrid.get(key)||[];bucket.push(b);bodyGrid.set(key,bucket);}
  for(const c of cells.values()){
   const w=c.weight,face=c.facing/w;let coverage=Math.min(1,w);
   // The body is opaque even between its light dots; a far fin cannot shine through it.
   const bx=Math.floor(c.x/8),by=Math.floor(c.y/8);
   for(let y=by-1;y<=by+1;y++)for(let x=bx-1;x<=bx+1;x++)for(const b of bodyGrid.get(`${x},${y}`)||[]){if(b.depth>c.z+3){const d=Math.hypot(b.point[0]-c.x,b.point[1]-c.y);if(d<6.5)coverage*=smooth((d-3.5)/3);}}
   const alpha=coverage*(.70+.30*face);if(alpha<.025)continue;
   visible.push({point:[c.x,c.y,c.r/w*(.85+.15*face),c.red/w,c.green/w,c.blue/w,alpha],depth:c.z,shade:1,fin:true});
  }
  visible.sort((a,b)=>a.depth-b.depth);
  const result=visible.map(v=>v.point);result.depths=visible.map(v=>v.depth);result.shades=visible.map(v=>v.shade);
  result.finPoints=visible.filter(v=>v.fin).map(v=>v.point);result.bodyPoints=visible.filter(v=>!v.fin).map(v=>v.point);
  result.finCount=result.finPoints.length;return result;
 };
}

/** A short shutter exposure softens cell births without random flicker or playback-state dependence. */
export function exposeFinFrames(current,previous){
 const cells=new Map();
 for(const frame of [current,previous])for(const p of frame.finPoints){const key=`${p[0]},${p[1]}`;let q=cells.get(key);if(!q){q=[...p];q[6]=0;cells.set(key,q);}q[6]+=p[6]/2;}
 const result=[...cells.values(),...current.bodyPoints];result.finPoints=[...cells.values()];result.bodyPoints=current.bodyPoints;result.finCount=result.finPoints.length;
 return result;
}

/** Fixed-colour glow sprite; changes in coverage do not grow a per-frame colour cache. */
export function createSurfacePainter(){
 let sprite;
 return function paint(ctx,points){
  if(!sprite){
   sprite=document.createElement('canvas');sprite.width=sprite.height=48;
   const c=sprite.getContext('2d'),g=c.createRadialGradient(24,24,0,24,24,24);
   for(const [stop,colour]of [[0,'rgba(255,244,200,1)'],[.2,'rgba(255,210,125,.95)'],[.3,'rgba(255,182,68,.94)'],[.55,'rgba(255,121,26,.3)'],[1,'rgba(230,69,8,0)']])g.addColorStop(stop,colour);
   c.fillStyle=g;c.fillRect(0,0,48,48);
  }
  ctx.globalCompositeOperation='source-over';
  for(const [x,y,r,,,,alpha=1]of points){const size=r*7.3;ctx.globalAlpha=.9*alpha;ctx.drawImage(sprite,x-size/2,y-size/2,size,size);}
  for(const [x,y,r,red,green,blue,alpha=1]of points){
   ctx.globalAlpha=alpha;ctx.fillStyle=`rgb(${Math.round(red)},${Math.min(255,Math.round(green+20))},${Math.min(245,Math.round(blue+45))})`;
   ctx.beginPath();ctx.arc(x,y,r*.76,0,Math.PI*2);ctx.fill();
  }
  ctx.globalAlpha=1;
 };
}
