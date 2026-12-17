import test from 'node:test';
import assert from 'node:assert/strict';
import {WaterScenery} from '../lib/vendor/ascii-sharks/scenery';
import {World,SHARK_NODES,type SharkKind} from '../lib/vendor/ascii-sharks/world';
function setup(kind:SharkKind,width=1440,height=900) {
  const world=new World([{kind,size:1}],0);world.resize(width,height,9,13);
  const scenery=new WaterScenery();scenery.update(world);return{world,scenery};
}

test('pond scenery clears when switching to another current theme',()=>{
  const {scenery}=setup('turtle');assert(scenery.leaves.length>0);
  for(const kind of ['classic','hammerhead','ray','jellyfish'] as const) {
    scenery.update(setup(kind).world);
    assert.equal(scenery.bubbles.length+scenery.leaves.length+scenery.ripples.length,0);
  }
});

test('floating leaves drift, turn near a turtle and produce fading ripples without moving animals',()=>{
  const {world,scenery}=setup('turtle'),animal=world.sharks[0],leaf=scenery.leaves[0];
  const k=10*2;
  leaf.x=animal.nodes[k]+animal.radii[10]+leaf.radius+15;leaf.y=animal.nodes[k+1]+15;
  const before=leaf.angle,nodes=Array.from(animal.nodes),fish=JSON.stringify(world.fish);
  for(let frame=0;frame<180;frame++){world.time+=1/60;scenery.update(world);}
  assert(Math.abs(leaf.angle-before)>.03,'passing turtle gently turns the leaf');
  assert(scenery.ripples.some(r=>r.age<2),'passage creates a fresh ripple');
  assert.deepEqual(Array.from(animal.nodes),nodes);assert.equal(JSON.stringify(world.fish),fish);
  for(const l of scenery.leaves)for(let i=0;i<SHARK_NODES;i++)assert(Math.hypot(l.x-animal.nodes[i*2],l.y-animal.nodes[i*2+1])>=animal.radii[i]+l.radius+4.9,'leaves stay outside the shell and paddles');
  const ripple=scenery.ripples[0];
  for(let frame=0;frame<300;frame++){world.time+=1/60;scenery.update(world);}
  assert(!scenery.ripples.includes(ripple),'old ripples expire');
  const quiet=setup('turtle',390,844),x=quiet.scenery.leaves[0].x;
  // Keep the pond theme, with its turtle well away from the leaves.
  for(const animal of quiet.world.sharks)animal.nodes.fill(-10000);
  for(let frame=0;frame<120;frame++){quiet.world.time+=1/60;quiet.scenery.update(quiet.world);}
  assert(quiet.scenery.leaves[0].x>x,'leaves float slowly even without a nearby turtle');
  assert.equal(quiet.scenery.leaves[0].spin,0);
});


test('pond details remain sparse and finite while two turtles move',()=>{
  for(const [width,height] of [[1440,900],[390,844]]) {
    const world=new World([{kind:'turtle',size:.94},{kind:'turtle',size:.74}],0);world.resize(width,height,9,13);
    const scenery=new WaterScenery();
    for(let frame=0;frame<300;frame++) {
      world.step(1/30);scenery.update(world);
      assert(scenery.leaves.length>0);
      assert(scenery.ripples.length<=(width<600?4:6));
      assert(scenery.leaves.every(l=>Number.isFinite(l.x)&&Number.isFinite(l.y)&&Number.isFinite(l.angle)));
      if(frame%60===0)for(const leaf of scenery.leaves)for(const animal of world.sharks)for(let k=0;k<SHARK_NODES;k++)assert(Math.hypot(leaf.x-animal.nodes[k*2],leaf.y-animal.nodes[k*2+1])>=animal.radii[k]+leaf.radius+4.8,'leaves keep clear of both turtles');
    }
  }
});
