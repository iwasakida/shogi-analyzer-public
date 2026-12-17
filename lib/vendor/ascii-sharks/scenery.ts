import {clamp,hash3} from './math';
import {SHARK_NODES,type World} from './world';

type Bubble={x:number;y:number;radius:number;age:number;life:number;rise:number;seed:number;ambient:boolean};
type Leaf={x:number;y:number;radius:number;angle:number;spin:number;nextRipple:number};
type Ripple={x:number;y:number;age:number};

/** Decorative only: never changes the animal or fish simulation. */
export class WaterScenery {
  bubbles:Bubble[]=[];
  leaves:Leaf[]=[];
  ripples:Ripple[]=[];
  private mode='';
  private width=0;
  private height=0;
  private lastTime=0;
  private serial=0;
  private nextRipple=0;
  private trails=new Map<number,{x:number;y:number;distance:number}>();

  update(world:World) {
    const kind=world.sharks[0]?.kind;
    const mode=(kind==='whale'||kind==='turtle')&&world.sharks.every(a=>a.kind===kind)?kind:'';
    if(mode!==this.mode||world.width!==this.width||world.height!==this.height||world.time<this.lastTime) {
      this.mode=mode;this.width=world.width;this.height=world.height;this.lastTime=world.time;
      this.bubbles=[];this.leaves=[];this.ripples=[];this.trails.clear();this.serial=0;
      if(mode==='whale')for(let i=0;i<(this.width<600?4:7);i++)this.addBubble(world.width*(.08+.84*hash3(i,1,7)),world.height*(.12+.8*hash3(i,2,7)),true);
      if(mode==='turtle') {
        const positions=[[.12,.34],[.82,.18],[.65,.76],[.2,.9],[.92,.58]];
        for(let i=0;i<(this.width<600?3:5);i++)this.leaves.push({x:this.width*positions[i][0],y:this.height*positions[i][1],radius:(24+hash3(i,3,7)*6)*(this.width<600?.65:1),angle:hash3(i,4,7)*Math.PI*2,spin:0,nextRipple:world.time+2});
        this.ripples=this.leaves.slice(0,2).map((leaf,i)=>({x:leaf.x,y:leaf.y,age:.8+i}));
        this.nextRipple=world.time+8;
      }
    }
    const dt=clamp(world.time-this.lastTime,0,.1);this.lastTime=world.time;
    if(mode==='whale') {
      this.bubbles=this.bubbles.filter(b=>{
        b.age+=dt;b.y-=b.rise*dt;b.x+=Math.sin(world.time*.35+b.seed)*.9*dt;
        if(b.y<-b.radius||b.age>b.life) {
          if(!b.ambient)return false;
          b.y=this.height+b.radius;b.x=this.width*(.08+.84*hash3(++this.serial,8,7));b.age=0;
        }
        return true;
      });
      for(const animal of world.sharks) {
        const x=animal.nodes[0],y=animal.nodes[1],previous=this.trails.get(animal.id);
        if(previous) {
          previous.distance+=Math.hypot(x-previous.x,y-previous.y);previous.x=x;previous.y=y;
          if(previous.distance>animal.length*.12) {
            const k=(SHARK_NODES-1)*2;
            this.addBubble(animal.nodes[k]-Math.cos(animal.heading)*5,animal.nodes[k+1]-Math.sin(animal.heading)*5,false);
            previous.distance=0;
          }
        }else this.trails.set(animal.id,{x,y,distance:0});
      }
    }
    if(mode==='turtle') {
      this.ripples=this.ripples.filter(r=>(r.age+=dt)<4.5);
      for(const leaf of this.leaves) {
        leaf.x+=(1.6+Math.sin(world.time*.12+leaf.radius)*.5)*dt;
        leaf.y+=Math.sin(world.time*.1+leaf.radius)*.65*dt;
        if(leaf.x>this.width+leaf.radius)leaf.x=-leaf.radius;
        if(leaf.y<-leaf.radius)leaf.y=this.height+leaf.radius;
        if(leaf.y>this.height+leaf.radius)leaf.y=-leaf.radius;
        let influence=0;
        for(const animal of world.sharks) {
          let gap=Infinity,side=0;
          for(let k=0;k<SHARK_NODES;k++) {
            const dx=leaf.x-animal.nodes[k*2],dy=leaf.y-animal.nodes[k*2+1];
            const clearance=Math.hypot(dx,dy)-animal.radii[k]-leaf.radius;
            if(clearance<gap){gap=clearance;side=Math.cos(animal.heading)*dy-Math.sin(animal.heading)*dx;}
          }
          const near=clamp(1-gap/70,0,1);
          influence=Math.max(influence,near);
          leaf.spin+=(side<0?-1:1)*near*.045*dt;
        }
        leaf.spin=clamp(leaf.spin,-.035,.035);
        leaf.angle+=(leaf.spin+Math.sin(world.time*.16+leaf.radius)*.008)*dt;leaf.spin*=Math.exp(-dt*1.1);
        // Keep floating leaves outside the complete shell/paddle envelope.
        for(let pass=0;pass<4;pass++)for(const animal of world.sharks)for(let k=0;k<SHARK_NODES;k++) {
          const dx=leaf.x-animal.nodes[k*2],dy=leaf.y-animal.nodes[k*2+1],d=Math.hypot(dx,dy),gap=animal.radii[k]+leaf.radius+5;
          if(d<gap){leaf.x+=(d?dx/d:1)*(gap-d);leaf.y+=(d?dy/d:0)*(gap-d);}
        }
        if(influence>.12&&world.time>=leaf.nextRipple){this.addRipple(leaf);leaf.nextRipple=world.time+5;}
      }
      if(world.time>=this.nextRipple) {
        this.addRipple(this.leaves[Math.floor(world.time/8)%this.leaves.length]);
        this.nextRipple=world.time+8;
      }
    }
  }

  private addBubble(x:number,y:number,ambient:boolean) {
    if(this.bubbles.length>=(this.width<600?12:20))return;
    const seed=++this.serial;
    const rise=ambient?5+hash3(seed,5,7)*4:7+hash3(seed,5,7)*3;
    this.bubbles.push({x,y,radius:ambient?2+hash3(seed,6,7)*4:1.2+hash3(seed,6,7)*1.5,age:ambient?1:0,life:ambient?this.height/rise+5:5.5,rise,seed,ambient});
  }
  private addRipple(leaf:Leaf) {
    if(this.ripples.length<(this.width<600?4:6))this.ripples.push({x:leaf.x,y:leaf.y,age:0});
  }

  draw(ctx:CanvasRenderingContext2D) {
    ctx.save();
    for(const b of this.bubbles) {
      const fade=Math.min(1,b.age/.7,(b.life-b.age)/1.5);
      ctx.strokeStyle=`rgba(170,195,215,${fade*(b.ambient?.62:.48)})`;ctx.lineWidth=.8;
      ctx.beginPath();ctx.arc(b.x,b.y,b.radius,0,Math.PI*2);ctx.stroke();
    }
    for(const r of this.ripples) {
      const fade=Math.sin(Math.PI*r.age/4.5),radius=9+r.age*8;
      ctx.strokeStyle=`rgba(165,190,170,${fade*.42})`;ctx.lineWidth=.7;
      ctx.beginPath();ctx.ellipse(r.x,r.y,radius,radius*.55,0,0,Math.PI*2);ctx.stroke();
    }
    for(const leaf of this.leaves) {
      const r=leaf.radius*.72;
      ctx.save();ctx.translate(leaf.x,leaf.y);ctx.rotate(leaf.angle);
      ctx.fillStyle='rgba(131,154,126,.62)';
      ctx.beginPath();ctx.moveTo(-r,0);
      ctx.quadraticCurveTo(0,-r*.8,r,0);ctx.quadraticCurveTo(0,r*.65,-r,0);
      ctx.fill();
      ctx.fillStyle='rgba(173,190,159,.4)';
      ctx.beginPath();ctx.moveTo(-r,0);ctx.quadraticCurveTo(0,-r*.8,r,0);
      ctx.quadraticCurveTo(0,r*.08,-r,0);ctx.fill();
      ctx.strokeStyle='rgba(76,100,75,.34)';ctx.lineWidth=.7;
      ctx.beginPath();ctx.moveTo(-r*.78,0);ctx.quadraticCurveTo(0,r*.06,r*.77,0);ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
}
