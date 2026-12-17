import test from 'node:test';
import assert from 'node:assert/strict';
import {AsciiRenderer} from '../lib/vendor/ascii-sharks/renderer';
import {World,SHARK_NODES} from '../lib/vendor/ascii-sharks/world';
const tau=Math.PI*2;

test('curved jellyfish strands remain connected to the bell throughout a turn',()=>{
  const original=globalThis.document;
  try {
    const context=new Proxy({},{get:()=>()=>{}}) as unknown as CanvasRenderingContext2D;
    const canvas={getContext:()=>context} as unknown as HTMLCanvasElement;
    globalThis.document={createElement:()=>canvas} as unknown as Document;
    for(const [width,height] of [[900,900],[390,844]])for(const bend of [-2.4,2.4])for(const phase of [0,2,4,6]) {
      const renderer=new AsciiRenderer(canvas,.72);renderer.resize(width,height,1);
      const world=new World([{kind:'jellyfish',size:.76}],0);world.resize(width,height,renderer.cellWidth,renderer.cellHeight);
      const animal=world.sharks[0],L=animal.length;animal.phase=phase*Math.PI/4;animal.speed=18;
      for(let k=0;k<SHARK_NODES;k++) {
        const s=k/19,tail=Math.max(0,s-.32);
        animal.nodes[k*2]=width/2+(bend?L/bend*(1-Math.cos(bend*tail)):0);
        animal.nodes[k*2+1]=120+L*Math.min(s,.32)+(bend?L/bend*Math.sin(bend*tail):L*tail);
      }
      renderer.render(world,0);
      const {sharkFlag,cols,rows}=renderer as unknown as {sharkFlag:Uint8Array;cols:number;rows:number};
      const start=sharkFlag.findIndex(Boolean),seen=new Set([start]),queue=[start];
      while(queue.length) {
        const i=queue.pop()!;
        for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++) {
          const c=i%cols+dx,r=Math.floor(i/cols)+dy,j=r*cols+c;
          if(c<0||c>=cols||r<0||r>=rows||!sharkFlag[j]||seen.has(j))continue;
          seen.add(j);queue.push(j);
        }
      }
      assert.equal(seen.size,sharkFlag.filter(Boolean).length,`${width}px bend=${bend} phase=${phase}: no detached strand fragments`);
    }
  }finally{globalThis.document=original;}
});
