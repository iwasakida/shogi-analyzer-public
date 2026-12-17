
import test from 'node:test';
import assert from 'node:assert/strict';
import {World,SHARK_NODES} from '../lib/vendor/ascii-sharks/world';
test('reference ocean keeps articulated sharks and independently swimming schools',()=>{
  const world=new World();world.resize(1440,850,12,17);
  assert.equal(world.sharks.length,4);
  assert.deepEqual(world.sharks.map(shark=>shark.kind).sort(),['classic','hammerhead','tiger','zebra']);
  assert(world.fish.length>0);
  assert(world.sharks.every(shark=>shark.nodes.length===SHARK_NODES*2));
  const before=world.fish.map(f=>[f.x,f.y]);
  for(let i=0;i<120;i++)world.step(1/30);
  assert(world.fish.some((f,i)=>f.x!==before[i][0]||f.y!==before[i][1]));
  assert(world.sharks.every(shark=>Array.from(shark.nodes).every(Number.isFinite)));
  const fish=world.fish.find(f=>f.alive)!;world.splash(fish.x+15,fish.y);
  assert.equal(fish.alarm,1);
});
test('large animals keep their complete bodies apart across all themes',()=>{
  const specs=[undefined,[{kind:'turtle' as const,size:.94},{kind:'turtle' as const,size:.74}],[{kind:'ray' as const,size:1.08},{kind:'ray' as const,size:.8}],[{kind:'jellyfish' as const,size:1.05},{kind:'jellyfish' as const,size:.76}]];
  for(const spec of specs)for(const [width,height] of [[1440,900],[390,844]]) {
    const world=new World(spec);world.resize(width,height,12,17);
    // Force a crossing that heading-only steering cannot fix.
    const a=world.sharks[0],b=world.sharks[1];b.nodes.set(a.nodes);
    for(let frame=0;frame<24;frame++) {
      world.step(1/60);
      for(let i=0;i<world.sharks.length;i++)for(let j=i+1;j<world.sharks.length;j++) {
        const x=world.sharks[i],y=world.sharks[j];
        for(let k=0;k<SHARK_NODES;k++)for(let l=0;l<SHARK_NODES;l++)assert(Math.hypot(x.nodes[k*2]-y.nodes[l*2],x.nodes[k*2+1]-y.nodes[l*2+1])>=x.radii[k]+y.radii[l]-.1);
      }
    }
    if(spec?.[0].kind==='turtle')assert(world.sharks.every(t=>t.speed/t.length<.11));
  }
});
test('fish avoid the head, whole body, fins and tail in every theme',()=>{
  for(const kind of ['classic','hammerhead','turtle','ray','jellyfish'] as const) {
    const world=new World([{kind,size:1}]);world.resize(1440,900,12,17);
    const animal=world.sharks[0];
    // Include exact centre-line positions, even at the tail.
    for(let i=0;i<world.fish.length;i++) {
      const f=world.fish[i],k=i%SHARK_NODES;
      f.x=animal.nodes[k*2];f.y=animal.nodes[k*2+1];f.vx=0;f.vy=0;
    }
    for(let frame=0;frame<24;frame++) {
      world.step(1/60);
      for(const fish of world.fish.filter(f=>f.alive))for(let k=0;k<SHARK_NODES;k++) {
        assert(Math.hypot(fish.x-animal.nodes[k*2],fish.y-animal.nodes[k*2+1])>=animal.radii[k]+8-.1,kind+' fish overlaps body');
        assert(Number.isFinite(fish.x)&&Number.isFinite(fish.y));
      }
    }
  }
});
test('resize scales animal bodies to the new viewport without broken spines',()=>{
  const world=new World([{kind:'turtle',size:.94},{kind:'turtle',size:.74}]);world.resize(1440,900,10,15);
  const before=world.sharks.map(a=>a.length);world.resize(390,844,7,10);
  assert(world.sharks.every((a,i)=>a.length<before[i]));
  for(const a of world.sharks)for(let k=1;k<SHARK_NODES;k++)assert(Math.abs(Math.hypot(a.nodes[k*2]-a.nodes[(k-1)*2],a.nodes[k*2+1]-a.nodes[(k-1)*2+1])-a.length/(SHARK_NODES-1))<.01);
});
test('gentle swimmers stay present during responsive patrol',()=>{
  const original=Math.random;
  try {
    for(const kind of ['ray','turtle','jellyfish'] as const)for(const [width,height] of [[1440,900],[390,844]]) {
      let seed=42;Math.random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
      const world=new World(kind==='ray'?[{kind,size:1.08},{kind,size:.8}]:kind==='turtle'?[{kind,size:.94},{kind,size:.74}]:kind==='jellyfish'?[{kind,size:1.05},{kind,size:.76}]:[{kind,size:1.4},{kind,size:1.05}],0);world.resize(width,height,9,13);
      for(let frame=0;frame<300;frame++) {
        world.step(1/60);
        assert(world.sharks.some(a=>Array.from({length:SHARK_NODES},(_,k)=>a.nodes[k*2]>=0&&a.nodes[k*2]<=width&&a.nodes[k*2+1]>=0&&a.nodes[k*2+1]<=height).some(Boolean)),kind+' both animals disappeared');
      }
    }
  }finally{Math.random=original;}
});
