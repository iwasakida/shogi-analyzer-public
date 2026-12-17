/** Gold-on-black character cells, matching the other ocean themes without bitmap sprites. */
export function createGoldfishAsciiLight(){
 return (ctx,points,scale=1)=>{
  const cw=Math.max(2.5,Math.min(6.2,6.2*scale)),ch=cw*1.20,cells=new Map();
  for(const [x,y,,red,green,blue,alpha=1]of points){
   if(alpha<.10)continue;
   // Distribute coverage across adjacent cells so crossing a grid boundary fades,
   // rather than snapping an entire bright character into a different position.
   const px=x/cw-.5,py=y/ch-.5,gx=Math.floor(px),gy=Math.floor(py),fx=px-gx,fy=py-gy;
   for(let iy=0;iy<2;iy++)for(let ix=0;ix<2;ix++){
    const weight=alpha*(ix?fx:1-fx)*(iy?fy:1-fy);if(weight<.015)continue;
    const key=`${gx+ix},${gy+iy}`;
    let cell=cells.get(key);if(!cell){cell={gx:gx+ix,gy:gy+iy,weight:0,light:0};cells.set(key,cell);}
    cell.weight+=weight;cell.light+=weight*(red+green+blue)/765;
   }
  }
  ctx.globalCompositeOperation='source-over';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.font=`700 ${ch*1.03}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.shadowColor='#ff9d32';ctx.shadowBlur=scale>0.6?2.8*scale:.8;
  const ramp='.,:;oSX#@';
  for(const cell of cells.values()){
   const coverage=Math.min(1,cell.weight),light=cell.light/cell.weight;
   const level=Math.max(0,Math.min(8,Math.floor(coverage*light*12)));
   const x=(cell.gx+.5)*cw,y=(cell.gy+.5)*ch;
   const highlight=Math.max(0,Math.min(1,(light-.57)/.22));
   ctx.globalAlpha=coverage*(.88+.12*light);ctx.fillStyle=`rgb(${Math.round(245+10*light)},${Math.round(145+85*light+25*highlight)},${Math.round(45+130*light+70*highlight)})`;
   ctx.fillText(ramp[level],x,y);
  }
  ctx.globalAlpha=1;ctx.shadowBlur=0;
 };
}
