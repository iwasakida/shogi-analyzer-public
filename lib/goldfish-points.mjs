/** Sprites are generated light, not copies of the reference image pixels. */
export function createPointPainter(){
  const sprites=new Map();
  return function paint(ctx,points,strength=1){
    ctx.globalCompositeOperation='source-over';
    for(const [x,y,r,red,green,blue] of points){
      const g=Math.round(green/12)*12,b=Math.round(blue/12)*12,key=`${red},${g},${b}`;
      let sprite=sprites.get(key);
      if(!sprite){
        sprite=document.createElement('canvas');sprite.width=sprite.height=48;
        const c=sprite.getContext('2d'),glow=c.createRadialGradient(24,24,0,24,24,24);
        glow.addColorStop(0,`rgba(${red},${green},${blue},1)`);
        glow.addColorStop(.20,`rgba(${red},${Math.min(255,g)},${Math.min(255,b)},1)`);
        glow.addColorStop(.30,'rgba(255,182,68,.94)');
        glow.addColorStop(.55,'rgba(255,121,26,.3)');
        glow.addColorStop(1,'rgba(230,69,8,0)');
        c.fillStyle=glow;c.fillRect(0,0,48,48);sprites.set(key,sprite);
      }
      const size=r*7.3;
      ctx.globalAlpha=strength*Math.min(1,(red+green+blue)/650);
      ctx.drawImage(sprite,x-size/2,y-size/2,size,size);
      ctx.fillStyle=`rgba(${red},${Math.min(255,green+20)},${Math.min(235,blue+25)},.9)`;
      ctx.beginPath();ctx.arc(x,y,r*.55,0,Math.PI*2);ctx.fill();
    }
    ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
  };
}

export function validateGoldfishPoints(data){
  if(!data||data.width!==1280||data.height!==766||data.fps!==24||!Array.isArray(data.frames)||data.frames.length<2||!data.frames.every(frame=>Array.isArray(frame)&&frame.length>0&&frame.every(point=>Array.isArray(point)&&point.length===6&&point.every(Number.isFinite)&&point[0]>=0&&point[0]<data.width&&point[1]>=0&&point[1]<data.height&&point[2]>0&&point[2]<=4&&point.slice(3).every(color=>color>=0&&color<=255))))throw new Error('金魚の描画データが不正です。');
  return data;
}

/** Keep the approved background scale, including its requested 10 percent reduction.
 * Phones get a further 25 percent reduction so both fish fit the narrow screen. */
export function goldfishScale(width,height){
 return Math.min(width/(width<721?1333:1280),height/766)*.9;
}
