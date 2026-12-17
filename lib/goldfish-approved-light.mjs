/** The approved rest-shape light treatment. */
export function paintApprovedShape(ctx,points,glow){
 glow(ctx,points,.9);
 for(const [x,y,r,red,green,blue]of points){
  ctx.fillStyle=`rgb(${red},${Math.min(255,green+20)},${Math.min(245,blue+45)})`;
  ctx.beginPath();ctx.arc(x,y,r*.76,0,Math.PI*2);ctx.fill();
 }
}
