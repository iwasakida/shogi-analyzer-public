import type {SeaFrame, PlanformPose, MantaWing} from './seaAscii';
const TAU=Math.PI*2;
const clamp=(x:number,a=0,b=1)=>Math.max(a,Math.min(b,x));
const hash=(x:number,y:number)=>{const n=Math.sin(x*127.1+y*311.7)*43758.5453;return n-Math.floor(n);};

/**
 * The manta as one lit solid. Every part is a mesh in the body's own frame (s: head 0 → tail 1, v: across, z: up, all in
 * body lengths): two wings with an aerofoil section (a thick rounded leading edge thinning to a film at the trailing
 * edge), a domed chest, rolled head fins and a whip tail. The normals come from the deformed mesh itself, so a wing
 * that is raised, twisted or curled is shaded by its real slope, and one light fixed to the screen (upper left, toward
 * the viewer) sweeps over the body as it banks and turns. The back is dark, the belly and the shoulder marks pale: when
 * a wing tip curls up or the animal banks, the pale underside shows.
 */
const MAX=4096;
const ls=new Float32Array(MAX),lv=new Float32Array(MAX),lz=new Float32Array(MAX);      // local position
const hx=new Float32Array(MAX),hy=new Float32Array(MAX),hz=new Float32Array(MAX);      // which way is "out" (orients the normals)
const nx=new Float32Array(MAX),ny=new Float32Array(MAX),nz=new Float32Array(MAX);      // accumulated normals
const albedo=new Float32Array(MAX),pale=new Float32Array(MAX),gloss=new Float32Array(MAX);
const sx=new Float32Array(MAX),sy=new Float32Array(MAX),sd=new Float32Array(MAX),shade=new Float32Array(MAX);
let count=0;const tris:number[]=[];
let depth=new Float32Array(0),light=new Float32Array(0),pattern=new Float32Array(0),paleness=new Float32Array(0),cover=new Uint8Array(0);

function vertex(s:number,v:number,z:number,ox:number,oy:number,oz:number,a:number,p=0,g=.1) {
 const k=count++;gloss[k]=g;ls[k]=s;lv[k]=v;lz[k]=z;hx[k]=ox;hy[k]=oy;hz[k]=oz;albedo[k]=a;pale[k]=p;nx[k]=ny[k]=nz[k]=0;return k;
}
const quad=(a:number,b:number,c:number,d:number)=>{tris.push(a,b,c,a,c,d);};

/** Leading and trailing edge of the wing at span fraction r (0 shoulder → 1 tip), as s. */
const frontEdge=(r:number)=>.11+.35*r**1.35-.045*Math.sin(Math.PI*r);
const backEdge=(r:number)=>.65*(1-r)+.46*r-.13*Math.sin(Math.PI*r**.9);

export function paintManta(F:SeaFrame,p:PlanformPose,wings:[MantaWing,MantaWing]):Array<[number,number,number]> {
 // banking lowers the wing on the inside of the turn (v > 0 is the inside when roll > 0) and raises the outer one
 const P=F.layout.cell,L=p.length,sub=P/2,bank=-p.roll,cb=Math.cos(bank),sb=Math.sin(bank);
 const pitch=p.pitch??0,cp=Math.cos(pitch),sp=Math.sin(pitch),camera=.5,cc=Math.cos(camera),sc=Math.sin(camera);
 const heading=Math.atan2(Math.sin(p.heading)/cc,Math.cos(p.heading)),ch=Math.cos(heading),sh=Math.sin(heading);
 count=0;tris.length=0;
 for(const side of [-1,1])for(const face of [-1,1]) {
  const wing=wings[side<0?0:1],cols=13,start=count,n=wing.reach.length-1;
  for(let i=0;i<=n;i++) {
   const r=i/n,front=frontEdge(r),back=backEdge(r),chord=back-front,thick=(.034*(1-r)**1.4+.004)*Math.min(1,chord/.2);
   for(let j=0;j<cols;j++) {
    const u=j/(cols-1),s=front+chord*u;
    // the stroke reaches the trailing edge a little after the leading edge, so the membrane ripples chordwise
    const flap=wing.height[i]+(wing.trail[i]-wing.height[i])*u**1.4;
    const camber=.03*Math.sin(Math.PI*u)*(1-r);
    const foil=thick*2.2*Math.sqrt(u+.004)*(1-u)**1.15;                                    // aerofoil half thickness
    const flutter=.05*r**3*(u-.3)**2*Math.sin(p.time*.9-r*2);
    const z=flap*.55+camber+face*foil+flutter;
    const v=side*wing.reach[i]*.55;
    let a:number,q=0;
    if(face<0) {
     // the underside: pale, with the darker margin a manta's wing has toward the tip and trailing edge
     a=.9-.3*clamp((r-.55)/.45)-.22*u**3;q=r<.82&&u<.9?1:0;
    } else {
     // Shoulder marks: a pale backward-leaning chevron on each side of the spine (as on a real manta) with soft edges.
     const av=Math.abs(v),t=(s-.13)/.26,vc=.04+.2*t,hw=.034*(1-.5*t)+.004;
     const patch=t<=0||t>=1?0:clamp((hw-Math.abs(av-vc))/.012)*clamp(t/.12)*clamp((1-t)/.3);
     const mottling=.03*Math.sin(s*31+Math.sin(v*17))*Math.cos(v*29);
     a=.46+.1*Math.exp(-(((u-.16)/.12)**2))-.12*u**2.2-.2*Math.exp(-((r/.17)**2))+.05*r+mottling;   // lit leading edge, thin dim trailing film, shadow at the wing root
     a=a+(1-a)*patch*.95;q=patch;
    }
    vertex(s,v,z,0,0,face,a,q);
    if(i&&j){const k=start+i*cols+j;quad(k-cols-1,k-cols,k,k-1);}
   }
  }
 }
 // The body: a domed chest that rises well above the wings, a broad head and a tapered caudal peduncle.
 const sections=[[.07,.082,.022],[.15,.126,.06],[.27,.138,.092],[.4,.116,.072],[.53,.058,.03],[.65,.008,.006]];
 {
  const start=count,rings=30,slices=24;
  for(let i=0;i<=rings;i++) {
   const s=.07+(.65-.07)*i/rings;let k=1;while(k<sections.length-1&&s>sections[k][0])k++;
   const a=sections[k-1],b=sections[k],t=(s-a[0])/(b[0]-a[0]),e=t*t*(3-2*t),v=a[1]+(b[1]-a[1])*e,h=a[2]+(b[2]-a[2])*e;
   for(let j=0;j<=slices;j++) {
    const angle=j/slices*TAU,ca=Math.cos(angle),sn=Math.sin(angle),belly=sn<-.15;
    // flatter below than above: the back is a dome, the belly a shallow keel
    const z=h*(sn>0?sn:sn*.55);
    const spine=.07*Math.exp(-((ca/.3)**2))*(sn>0?1:0);                                 // a faint lighter ridge along the spine
    vertex(s,v*ca,z,0,ca,sn>0?sn*1.4:sn,belly?.9:.5+spine-.14*(1-Math.max(0,sn))**2,belly?1:0,belly?.05:.3);
    if(i&&j){const q=start+i*(slices+1)+j;quad(q-slices-2,q-slices-1,q,q-1);}
   }
  }
 }
 // Rolled cephalic lobes frame the mouth rather than forming two square antennae.
 const open=.5+.5*Math.sin(p.time*.23+1.3);
 for(const side of [-1,1]) {
  const first=count;
  for(let i=0;i<=12;i++)for(let j=0;j<=8;j++) {
   const t=i/12,a=j/8*TAU,r=.026*(1-.62*t),s=.14-.115*t;
   vertex(s,side*(.085+(.012+.014*open)*Math.sin(t*Math.PI)-.012*(1-open)*t)+r*Math.cos(a),.008+.016*t*t+r*Math.sin(a)*.8,0,Math.cos(a),Math.sin(a),.5+.12*t);
   if(i&&j){const q=first+i*9+j;quad(q-10,q-9,q,q-1);}
  }
 }
 {
  const tail=count;
  for(let i=0;i<=32;i++) {
   const s=.57+.43*i/32,u=(s-.52)/.48,bend=u**1.6*(-p.roll*.13+.026*Math.sin(p.time*.43-s*4)+.012*Math.sin(p.time*1.1-s*9));
   const radius=Math.max(.014*(1-s)/.43,P*.55/L*(1-clamp((s-.92)/.08)));
   for(const side of [-1,1])vertex(s,bend+side*radius,.004,0,0,1,.56);
   if(i){const q=tail+i*2;quad(q-2,q,q+1,q-1);}
  }
 }
 // normals of the deformed mesh, each triangle turned to face "out"
 for(let i=0;i<tris.length;i+=3) {
  const a=tris[i],b=tris[i+1],c=tris[i+2];
  const ux=ls[b]-ls[a],uy=lv[b]-lv[a],uz=lz[b]-lz[a],wx=ls[c]-ls[a],wy=lv[c]-lv[a],wz=lz[c]-lz[a];
  let x=uy*wz-uz*wy,y=uz*wx-ux*wz,z=ux*wy-uy*wx;
  if(x*(hx[a]+hx[b]+hx[c])+y*(hy[a]+hy[b]+hy[c])+z*(hz[a]+hz[b]+hz[c])<0){x=-x;y=-y;z=-z;}
  nx[a]+=x;ny[a]+=y;nz[a]+=z;nx[b]+=x;ny[b]+=y;nz[b]+=z;nx[c]+=x;ny[c]+=y;nz[c]+=z;
 }
 // one camera and one light for the whole animal
 const LX=-.42,LY=-.5,LZ=.757;
 let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
 const place=(s:number,v:number,z:number):[number,number,number]=>{
  const across=v*cb-z*sb,up0=v*sb+z*cb,f0=.4-s,forward=f0*cp+up0*sp,up=-f0*sp+up0*cp;
  const x=forward*ch-across*sh,y=forward*sh+across*ch;
  return [p.x+x*L,p.y+(y*cc-up*sc)*L,(y*sc+up*cc)*L];
 };
 const mid=place(.4,0,0)[2];
 for(let k=0;k<count;k++) {
  const at=place(ls[k],lv[k],lz[k]);sx[k]=at[0];sy[k]=at[1];sd[k]=at[2];
  if(at[0]<minX)minX=at[0];if(at[0]>maxX)maxX=at[0];if(at[1]<minY)minY=at[1];if(at[1]>maxY)maxY=at[1];
  const nn=Math.hypot(nx[k],ny[k],nz[k])||1,a=-nx[k]/nn,b=ny[k]/nn,c=nz[k]/nn;   // forward = -s
  const na=b*cb-c*sb,nu0=b*sb+c*cb,nf=a*cp+nu0*sp,nu=-a*sp+nu0*cp;
  const wx=nf*ch-na*sh,wy=nf*sh+na*ch,vx=wx,vy=wy*cc-nu*sc,vz=wy*sc+nu*cc;
  const diffuse=Math.max(0,vx*LX+vy*LY+vz*LZ),graze=1-Math.abs(vz);
  // lit side bright, far side in shade, a little light wrapping round the edges that turn away from the eye
  // light fades with depth: what is raised toward the surface is a little brighter, what hangs lower dimmer
  const lift=1+1.5*clamp((at[2]-mid)/L,-.14,.14);
  shade[k]=(albedo[k]*(.56+.86*diffuse**1.2+.12*graze*graze)+gloss[k]*diffuse**9)*lift;
 }
 const c0=Math.max(0,Math.floor(minX/P)-1),r0=Math.max(0,Math.floor(minY/P)-1),c1=Math.min(F.layout.cols-1,Math.ceil(maxX/P)+1),r1=Math.min(F.layout.rows-1,Math.ceil(maxY/P)+1);
 const w=(c1-c0+1)*2,h=(r1-r0+1)*2,n=w*h;
 if(w>0&&h>0) {
  if(depth.length<n){depth=new Float32Array(n);light=new Float32Array(n);pattern=new Float32Array(n);paleness=new Float32Array(n);}
  depth.fill(-1e9,0,n);light.fill(0,0,n);const ox=c0*P,oy=r0*P;
  for(let i=0;i<tris.length;i+=3) {
   const a=tris[i],b=tris[i+1],c=tris[i+2];
   const ax=(sx[a]-ox)/sub,ay=(sy[a]-oy)/sub,bx=(sx[b]-ox)/sub,by=(sy[b]-oy)/sub,cx=(sx[c]-ox)/sub,cy=(sy[c]-oy)/sub;
   const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(det)<1e-8)continue;
   const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(w-1,Math.ceil(Math.max(ax,bx,cx))),y0=Math.max(0,Math.floor(Math.min(ay,by,cy))),y1=Math.min(h-1,Math.ceil(Math.max(ay,by,cy)));
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
    const u=((by-cy)*(x+.5-cx)+(cx-bx)*(y+.5-cy))/det,v=((cy-ay)*(x+.5-cx)+(ax-cx)*(y+.5-cy))/det,z=1-u-v;
    if(u<0||v<0||z<0)continue;
    const at=y*w+x,d=u*sd[a]+v*sd[b]+z*sd[c];if(d<=depth[at])continue;
    depth[at]=d;light[at]=Math.max(.16,u*shade[a]+v*shade[b]+z*shade[c]);paleness[at]=u*pale[a]+v*pale[b]+z*pale[c];
    pattern[at]=hash(Math.floor((u*ls[a]+v*ls[b]+z*ls[c])*L/P),Math.floor((u*lv[a]+v*lv[b]+z*lv[c])*L/P));
   }
  }
  const cw=c1-c0+1,chh=r1-r0+1;if(cover.length<cw*chh)cover=new Uint8Array(cw*chh);cover.fill(0,0,cw*chh);
  for(let row=r0;row<=r1;row++)for(let col=c0;col<=c1;col++) {
   const k=(row-r0)*2*w+(col-c0)*2,at=row*F.layout.cols+col;
   let sum=0,covered=0,best=-1,bestLight=-1,paleSum=0;
   for(const o of [k,k+1,k+w,k+w+1])if(depth[o]>-1e8){covered++;sum+=light[o];paleSum+=paleness[o];if(light[o]>bestLight){bestLight=light[o];best=o;}}
   if(!covered)continue;
   cover[(row-r0)*cw+col-c0]=1;
   // nearer animals are painted later and hide what is behind them; a partly covered cell (the outline) blends
   const share=covered/4,value=Math.min(1.12,sum/covered)*15*p.gain;
   F.light[at]=Math.min(15,value*share+F.light[at]*(1-share)**2);
   if(share>=.5){F.pat[at]=pattern[best];F.tone[at]=paleSum/covered>.5?1:0;}
  }
  // water between it and an animal further away: what lies just outside its outline is dimmed, so the two do not merge
  for(let row=1;row<chh-1;row++)for(let col=1;col<cw-1;col++) {
   const k=row*cw+col;if(cover[k])continue;
   if(cover[k-1]||cover[k+1]||cover[k-cw]||cover[k+cw])F.light[(row+r0)*F.layout.cols+col+c0]*=.22;
   else if(cover[k-cw-1]||cover[k-cw+1]||cover[k+cw-1]||cover[k+cw+1])F.light[(row+r0)*F.layout.cols+col+c0]*=.5;
  }
 }
 return [-1,1].map(side=>{const v=place(.135,side*.123,.03);const col=Math.floor(v[0]/P),row=Math.floor(v[1]/P);
  if(col>=0&&col<F.layout.cols&&row>=0&&row<F.layout.rows){const k=row*F.layout.cols+col;F.eye[k]=1;F.light[k]*=.7;}
  return [v[0],v[1],Math.min(1,p.gain)*.6] as [number,number,number];});
}
