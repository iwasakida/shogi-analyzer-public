import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeaFrame, drawPlanform, jellyPoses, mantaWing, planformPoses, seaLayout } from '../src/seaAscii';
import { companions, currentTravel } from '../src/seaCompanions';

test('water current speed stays bounded through a day of playback', () => {
  for(let t=0;t<86400;t+=37){
    const speed=(currentTravel(t+.01)-currentTravel(t-.01))/.02;
    assert.ok(Math.abs(speed-(4+6*Math.sin(t*.021)))<1e-5);
  }
});

test('manta tail remains visible while crossing phone-sized character cells',()=>{
 const layout=seaLayout(390,780),length=180;
 for(let offset=0;offset<layout.cell;offset+=.4){
  const F=createSeaFrame(layout),x=195,y=390+offset;
  drawPlanform(F,'manta',{x,y,heading:0,length,phase:0,time:0,roll:0,gain:1,breath:[]});
  for(const s of [.7,.8,.9]){
   const q=Math.floor((x+(.4-s)*length)/layout.cell);
   let light=0;
   for(let r=Math.floor((y-.06*length)/layout.cell);r<=Math.ceil((y+.06*length)/layout.cell);r++)light=Math.max(light,F.light[r*layout.cols+q]);
   assert.ok(light>1,`tail at ${s}, offset ${offset}`);
  }
 }
});

test('jellyfish drift across columns, lean into the current and fit phone screens', () => {
  for (const [w,h] of [[390,780],[1280,720]]) {
    let lo=Infinity,hi=-Infinity;
    for(let t=1;t<180;t+=.25){
      const p=jellyPoses(t,w,h,w<768)[0];lo=Math.min(lo,p.x);hi=Math.max(hi,p.x);
      assert.ok(Math.abs(p.heading+Math.PI/2)<=.38+1e-9);
      if(w<768)assert.ok(p.length<=w*.4);
      if(Math.abs(p.sway!)>.005)assert.equal(Math.sign(p.heading+Math.PI/2),Math.sign(p.sway!));
    }
    assert.ok(hi-lo>w*.2);
  }
});

test('wake uses the animal size at the time the wake was emitted', () => {
  const anchor={x:0,y:0,heading:0,length:100,past:()=>({x:50,y:50,heading:0,length:20})};
  const sprites=companions('whale',0,1280,720,false,[anchor]);
  assert.ok(Math.abs(sprites[56].x-(50-20*.46))<1e-9);
});

test('turtle eyes follow the moving head through breathing and turning', () => {
  for (const turn of [-.6, 0, .6]) for (const breathe of [0, .5, 1]) {
    const F = createSeaFrame(seaLayout(1000, 700)), length = 400, phase = 1;
    drawPlanform(F, 'turtle', { x: 500, y: 350, heading: 0, length, phase, time: 0, roll: turn, gain: 1, breath: [], breathe });
    assert.equal(F.nEyes, 2);
    const look = .014 * Math.sin(phase - .6) + turn * .045;
    for (let i = 0; i < 2; i++) {
      assert.ok(Math.abs(F.eyes[i * 3] - (500 + (.55 - .062 + .035 * breathe) * length)) < 4);
      assert.ok(Math.abs(Math.abs((F.eyes[i * 3 + 1] - 350) / length - look) - .046) < .01);
    }
  }
});

test('manta wings preserve segment length while projecting their height', () => {
  for (let t = 0; t < 13; t += .13) for (const roll of [-.6, 0, .6]) {
    const w = mantaWing(t, roll, 1);
    let arc = 0;
    for (let i = 1; i < w.reach.length; i++) {
      assert.ok(w.reach[i] > w.reach[i - 1]);
      arc += Math.hypot(w.reach[i] - w.reach[i - 1], w.height[i] - w.height[i - 1]);
    }
    assert.ok(Math.abs(arc - 1) < 1e-6);
  }
  assert.ok(Math.abs(mantaWing(1.2).height[24] - mantaWing(3).height[24]) > .1);
});

test('jellyfish glide through pulses and wraps without snapping their heading', () => {
  const dt = 1 / 60;
  for (const [w, h] of [[390, 780], [1280, 720]]) {
    let previous = jellyPoses(0, w, h, w < 768), velocities = previous.map(() => 0);
    for (let frame = 1; frame <= 180 * 60; frame++) {
      const poses = jellyPoses(frame * dt, w, h, w < 768);
      poses.forEach((p, i) => {
        assert.ok(Math.abs(p.heading - previous[i].heading) / dt < .04, `heading snapped at ${frame * dt}`);
        const dy = p.y - previous[i].y, vy = dy / dt / p.length;
        if (Math.abs(dy) < p.length && frame > 1 && Math.abs(velocities[i]) < 1) {
          assert.ok(Math.abs(vy - velocities[i]) / dt < .23, `pulse acceleration at ${frame * dt}`);
        }
        velocities[i] = vy;
      });
      previous = poses;
    }
  }
});




test('manta wing shape varies between bouts while its banked projection remains ordered',()=>{
 let changed=0;
 for(let t=0;t<120;t+=.2){
  const a=mantaWing(t,0,1),b=mantaWing(t+13,0,1);
  changed+=Math.abs(a.height[24]-b.height[24]);
  for(const bank of [-.6,.6])for(const side of [-1,1]){
   const w=mantaWing(t,bank,side);let previous=0;
   for(let k=1;k<w.reach.length;k++){
    const x=w.reach[k]*Math.cos(bank*.5)-side*w.height[k]*Math.sin(bank*.5);
    assert(x>previous,'the inverse projection does not fold or tear');previous=x;
   }
  }
 }
 assert(changed>20,'the silhouette does not replay the same 13-second routine');
});


test('the projected manta membranes remain connected to the chest across strokes and banks',()=>{
 for(const t of [0,1.8,3.6,10,35,72])for(const roll of [-.6,0,.6]){
  const F=createSeaFrame(seaLayout(700,500));
  drawPlanform(F,'manta',{x:350,y:250,heading:0,length:300,phase:0,time:t,roll,gain:1,breath:[]});
  const seen=new Uint8Array(F.light.length),cols=F.layout.cols;let total=0,largest=0;
  for(let k=0;k<F.light.length;k++)if(F.light[k]>1){total++;if(seen[k])continue;const stack=[k];seen[k]=1;let size=0;
   while(stack.length){const at=stack.pop()!;size++;for(const next of [at-1,at+1,at-cols,at+cols])if(next>=0&&next<F.light.length&&!seen[next]&&F.light[next]>1){seen[next]=1;stack.push(next);}}
   largest=Math.max(largest,size);
  }
  assert.ok(total>200&&largest/total>.85,`membrane tears at ${t}/${roll}: ${largest}/${total}`);
 }
});




test('four mantas of different sizes swim on phone and desktop screens',()=>{
 for(const [w,h] of [[320,640],[390,780],[768,800],[1280,800]])for(let t=0;t<300;t+=.5){
  const poses=planformPoses('manta',t,w,h,w<768);assert.equal(poses.length,4);
  assert.ok(poses[2].length<poses[0].length&&poses[3].length<poses[1].length);
  for(const q of poses)assert.ok(Number.isFinite(q.x+q.y+q.heading+q.length));
 }
});

test('a nearer manta hides the one behind it and keeps a dark outline between them',()=>{
 const L=seaLayout(700,500),pose={x:350,y:250,heading:0,length:260,phase:0,time:5,roll:0,gain:1,breath:[] as Array<[number,number,number]>};
 const far=createSeaFrame(L);drawPlanform(far,'manta',{...pose,x:300,gain:.7});
 const near=createSeaFrame(L);drawPlanform(near,'manta',pose);
 const both=createSeaFrame(L);drawPlanform(both,'manta',{...pose,x:300,gain:.7});drawPlanform(both,'manta',pose);
 let same=0,covered=0,dimmed=0;
 for(let k=0;k<both.light.length;k++){
  if(near.light[k]>3){covered++;if(Math.abs(both.light[k]-near.light[k])<.6)same++;}
  else if(near.light[k]===0&&far.light[k]>3&&both.light[k]<far.light[k]*.6)dimmed++;
 }
 assert.ok(same/covered>.95,`the near body is drawn as if alone: ${same}/${covered}`);
 assert.ok(dimmed>10,`the far body is dimmed along the near outline: ${dimmed}`);
});
