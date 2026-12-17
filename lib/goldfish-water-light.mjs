/** Restrained amber cores with a soft copper halo, against deep blue water. */
export function createWaterLight(){
 let halo;
 return (ctx,points)=>{
  if(!halo){halo=document.createElement('canvas');halo.width=halo.height=40;const c=halo.getContext('2d'),g=c.createRadialGradient(20,20,0,20,20,20);g.addColorStop(0,'rgba(239,174,91,.65)');g.addColorStop(.4,'rgba(204,121,55,.12)');g.addColorStop(1,'rgba(168,89,43,0)');c.fillStyle=g;c.fillRect(0,0,40,40);}
  ctx.globalCompositeOperation='source-over';
  for(const [x,y,r,,,,alpha=1]of points){ctx.globalAlpha=alpha*.7;const size=r*5.4;ctx.drawImage(halo,x-size/2,y-size/2,size,size);}
  for(const [x,y,r,red,green,blue,alpha=1]of points){ctx.globalAlpha=alpha;ctx.fillStyle=`rgb(${Math.round(220+red*.12)},${Math.round(115+green*.37)},${Math.round(55+blue*.36)})`;ctx.beginPath();ctx.arc(x,y,r*.82,0,Math.PI*2);ctx.fill();}
  ctx.globalAlpha=1;
 };
}
