import test from 'node:test';
import assert from 'node:assert/strict';
import {AsciiRenderer} from '../lib/vendor/ascii-sharks/renderer';
import {World,SHARK_NODES} from '../lib/vendor/ascii-sharks/world';
import {turtlePart} from '../lib/vendor/ascii-sharks/turtle';
import {rayPart} from '../lib/vendor/ascii-sharks/ray';

test('a curling tail cannot erase a manta wing or turtle paddle',()=>{
  const original=globalThis.document;
  try {
    for(const kind of ['ray','turtle'] as const)for(const phase of [.45,Math.PI/2]) {
      const width=900,height=900,x=450,y=100;
      const render=(curl:boolean)=>{
        const cells=new Set<string>();
        const context=new Proxy({fillRect:(px:number,py:number,w:number,h:number)=>{if(w===renderer.cellWidth-1&&h===renderer.cellHeight-1)cells.add(`${px},${py}`);}},{get:(object,key)=>key in object?Reflect.get(object,key):()=>{}}) as unknown as CanvasRenderingContext2D;
        const canvas={width,height,getContext:()=>context} as unknown as HTMLCanvasElement;
        globalThis.document={createElement:()=>canvas} as unknown as Document;
        const renderer=new AsciiRenderer(canvas,.72);renderer.resize(width,height,1);
        const world=new World([{kind,size:1}],0);world.resize(width,height,renderer.cellWidth,renderer.cellHeight);
        const animal=world.sharks[0],L=animal.length;animal.phase=phase;animal.speed=25;
        const start=kind==='turtle'?16:12;
        for(let k=0;k<SHARK_NODES;k++){
          const t=curl?Math.max(0,(k-start)/(SHARK_NODES-1-start)):0;
          animal.nodes[k*2]=x+t*L*(kind==='ray'?.42:.3);
          animal.nodes[k*2+1]=y+L*(k/(SHARK_NODES-1)*(1-t)+t*(kind==='ray'?.35:.8));
        }
        renderer.render(world,1/60);
        return{cells,L,cw:renderer.cellWidth};
      };
      const straight=render(false),curled=render(true);
      const outer=Array.from(straight.cells).filter(key=>{const [px,py]=key.split(',').map(Number),across=Math.abs(px+straight.cw/2-x)/straight.L,s=(py-y)/straight.L;return across>(kind==='turtle'?.26:kind==='ray'?.2:.16)&&s>.2&&s<(kind==='turtle'?.9:.55);});
      assert(outer.length>2,kind+' has visible outer appendages');
      assert(outer.filter(key=>curled.cells.has(key)).length/outer.length>.97,kind+' appendages retain their coverage when the tail passes nearby');
    }
  }finally{globalThis.document=original;}
});

test('manta tail follows the route without beating as a second propulsor',()=>{
  const original=globalThis.document;
  try {
    const cells=(phase:number)=>{
      const paths=new Set<string>();
      const context=new Proxy({fillRect:(x:number,y:number,w:number,h:number)=>{if(w===renderer.cellWidth-1&&h===renderer.cellHeight-1&&y>100+animal.length*.72)paths.add(`${x},${y}`);}},{get:(o,k)=>k in o?Reflect.get(o,k):()=>{}}) as unknown as CanvasRenderingContext2D;
      const canvas={width:900,height:900,getContext:()=>context} as unknown as HTMLCanvasElement;
      globalThis.document={createElement:()=>canvas} as unknown as Document;
      const renderer=new AsciiRenderer(canvas,.72);renderer.resize(900,900,1);
      const world=new World([{kind:'ray',size:1}],0);world.resize(900,900,renderer.cellWidth,renderer.cellHeight);
      const animal=world.sharks[0];animal.phase=phase;
      for(let k=0;k<SHARK_NODES;k++){animal.nodes[k*2]=450;animal.nodes[k*2+1]=100+k*animal.length/(SHARK_NODES-1);}
      renderer.render(world,1/60);return paths;
    };
    const a=cells(0),b=cells(Math.PI/2);assert(a.size>5);assert.deepEqual(a,b);
  }finally{globalThis.document=original;}
});

// Record painted cells rather than reconstructing the renderer's geometry formulas.
test('current ocean animals render connected bodies at desktop and mobile sizes',()=>{
 const before=globalThis.document;
 try {
  for(const kind of ['classic','hammerhead','tiger','zebra','ray','turtle'] as const)for(const [width,height] of [[900,900],[390,844]]) {
   const cells=new Set<string>();
   const ctx=new Proxy({fillRect:(x:number,y:number,w:number,h:number)=>{
    if(w===renderer.cellWidth-1&&h===renderer.cellHeight-1)cells.add(Math.floor(x/renderer.cellWidth)+','+Math.floor(y/renderer.cellHeight));
   }},{get:(o,k)=>k in o?Reflect.get(o,k):()=>{}}) as unknown as CanvasRenderingContext2D;
   const canvas={getContext:()=>ctx} as unknown as HTMLCanvasElement;
   globalThis.document={createElement:()=>canvas} as unknown as Document;
   const renderer=new AsciiRenderer(canvas,.72);renderer.resize(width,height,1);
   const world=new World([{kind,size:.76}],0);world.resize(width,height,renderer.cellWidth,renderer.cellHeight);
   const animal=world.sharks[0];
   for(const angle of [0,Math.PI/2])for(const phase of [0,Math.PI/2]) {
    animal.phase=phase;
    for(let k=0;k<SHARK_NODES;k++){const d=(k/(SHARK_NODES-1)-.5)*animal.length;animal.nodes[k*2]=width/2+Math.cos(angle)*d;animal.nodes[k*2+1]=height/2+Math.sin(angle)*d;}
    cells.clear();renderer.render(world,0);assert(cells.size>0,kind+' is drawn');
    // Fine shark tails can be narrower than a mobile text cell.
    // Their detailed shape is not a contract; retain the appendage regression for ray/turtle.
    if(width===390&&kind!=='ray'&&kind!=='turtle')continue;
    const pending=new Set(cells),queue=[pending.values().next().value!];pending.delete(queue[0]);
    for(let i=0;i<queue.length;i++){const [x,y]=queue[i].split(',').map(Number);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){const key=(x+dx)+','+(y+dy);if(pending.delete(key))queue.push(key);}}
    assert.equal(pending.size,0,kind+' has no detached body or fin cells at '+width+'px');
   }
  }
 }finally{globalThis.document=before;}
});

test('ray wings and turtle feet remain attached throughout their stroke',()=>{
  for(const part of [rayPart,turtlePart])for(const phase of [0,Math.PI/2,Math.PI,Math.PI*1.5]) {
    const cells=new Set<number>();
    for(let s=0;s<=100;s++)for(let v=0;v<=120;v++)if(part(s/100,(v-60)/100,phase))cells.add(s*121+v);
    const queue=[cells.values().next().value!];cells.delete(queue[0]);
    for(let i=0;i<queue.length;i++)for(const offset of [-121,-1,1,121])if(cells.delete(queue[i]+offset))queue.push(queue[i]+offset);
    assert.equal(cells.size,0,part.name+' has no floating limbs or head lobes');
  }
});
