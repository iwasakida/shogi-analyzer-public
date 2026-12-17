import test from 'node:test';
import assert from 'node:assert/strict';
import {createWhaleModel, whaleAxialRoll, WHALE_STRIDE as N} from '../lib/whale-model.mjs';
import {createWhalePainter,whaleSwimPose,makeWhaleRaster,rasterWhale} from '../lib/whale-scene.mjs';
const model=createWhaleModel(3);
const context=new Proxy({createLinearGradient:()=>({addColorStop(){}})},{get:(t,k)=>k in t?t[k]:()=>{}});
function rollTime(angle){let lo=82,hi=106;for(let i=0;i<40;i++){const mid=(lo+hi)/2;if(whaleAxialRoll(mid)<angle)lo=mid;else hi=mid;}return (lo+hi)/2;}
const rollPoses=[6,rollTime(Math.PI/2),94,rollTime(Math.PI*1.5),106];

test('surface sampling leaves no white slits through the torso at the reviewed size and angles',()=>{
  const body=[];
  for(let i=0;i<model.length;i+=N)if(model[i+8]===0)body.push(...model.slice(i,i+N));
  for(const time of rollPoses.slice(0,4)){
    const raster=makeWhaleRaster(685,520,3.26);raster.depth.fill(-1e9);
    rasterWhale(new Float32Array(body),{x:350,y:260,length:535,heading:.13,id:0},time,raster);
    for(let x=0;x<raster.cols;x++){
      const rows=[];for(let y=0;y<raster.rows;y++)if(raster.owner[y*raster.cols+x])rows.push(y);
      if(rows.length<10)continue;
      for(let y=rows[0]+1;y<rows[rows.length-1];y++)assert(raster.owner[y*raster.cols+x],'no interior sampling gaps');
    }
  }
});

test('the lighter card model keeps a filled torso at card size while turning',()=>{
  const card=createWhaleModel(3,true),body=[];
    for(let i=0;i<card.length;i+=N)if(card[i+8]===0)body.push(...card.slice(i,i+N));
  for(const heading of [0,Math.PI/2,Math.PI,3*Math.PI/2])for(const time of [6,7.6,9.2]){
    const raster=makeWhaleRaster(116,93,.85);raster.depth.fill(-1e9);
    rasterWhale(new Float32Array(body),{x:58,y:46,length:90,heading,id:0},time,raster);
    for(let x=0;x<raster.cols;x++){
      const rows=[];for(let y=0;y<raster.rows;y++)if(raster.owner[y*raster.cols+x])rows.push(y);
      if(rows.length<8)continue;
      for(let y=rows[0]+1;y<rows[rows.length-1];y++)assert(raster.owner[y*raster.cols+x],`no card-body holes at heading ${heading}`);
    }
  }
});

test('the curved torso remains filled during real turns at several stroke phases',()=>{
  const body=[];
  for(let i=0;i<model.length;i+=N)if(model[i+8]===0)body.push(...model.slice(i,i+N));
  const torso=new Float32Array(body);
  for(const time of [6,20,40,60,80,100]){
    const raster=makeWhaleRaster(685,520,3.26);raster.depth.fill(-1e9);
    const motion=whaleSwimPose(time,0,1440,900);
    rasterWhale(torso,{...motion,x:350,y:260,length:535,heading:.13},time,raster);
    for(let x=0;x<raster.cols;x++){
      const rows=[];for(let y=0;y<raster.rows;y++)if(raster.owner[y*raster.cols+x])rows.push(y);
      if(rows.length<10)continue;
      for(let y=rows[0]+1;y<rows[rows.length-1];y++)assert(raster.owner[y*raster.cols+x],`no interior holes at ${time}s`);
    }
  }
});

test('whales follow continuous broad turns with heads aligned to travel and no offscreen teleport',()=>{
  for(const [width,height] of [[1440,900],[390,844],[2560,720]])for(let id=0;id<2;id++){
    let previous=whaleSwimPose(0,id,width,height),left=0,right=0;
    for(let t=.1;t<180;t+=1){
      const pose=whaleSwimPose(t,id,width,height),prior=whaleSwimPose(t-.1,id,width,height),dx=pose.x-prior.x,dy=pose.y-prior.y;
      const distance=Math.hypot(dx,dy),heading=Math.atan2(dy,dx);
      assert(distance>0&&distance<pose.length*.015,'continuous forward travel including route seams');
      assert(Math.cos(heading-pose.heading)<-.999,'the broad rostrum leads along the path');
      assert(Math.abs(pose.turn)<2.01,'minimum turn radius exceeds half a body length');
      if(dx>0)right++;else left++;previous=pose;
    }
    assert(left>0&&right>0,'the whale returns through a real turn');
    const painted=createWhalePainter()(context,width,height,6);assert(painted.cells>0);
  }
});

test('the two whales keep their rendered bodies and flippers apart through long turns and changes of trim',()=>{
  for(const [width,height] of [[1440,900],[1280,720],[390,844]]){
    const first=makeWhaleRaster(width,height,3),second=makeWhaleRaster(width,height,3);
    for(let time=0;time<=180;time+=15){
      for(const [id,raster] of [[0,first],[1,second]]){
        raster.owner.fill(0);raster.depth.fill(-1e9);
        rasterWhale(model,whaleSwimPose(time,id,width,height),time,raster);
      }
      for(let i=0;i<first.owner.length;i++)assert(!(first.owner[i]&&second.owner[i]),'whale surfaces must not overlap');
    }
  }
});

test('whales remain almost entirely in view through sampled turns and rolls',()=>{
  for(const [width,height] of [[1440,900],[390,844],[320,568]]){
    const pad=600,cell=3,raster=makeWhaleRaster(width+pad*2,height+pad*2,cell);
    for(let time=0;time<=180;time+=15)for(let id=0;id<2;id++){
      raster.depth.fill(-1e9);raster.owner.fill(0);
      const pose=whaleSwimPose(time,id,width,height);
      rasterWhale(model,{...pose,x:pose.x+pad,y:pose.y+pad},time,raster);
      let total=0,inside=0;
      for(let i=0;i<raster.owner.length;i++)if(raster.owner[i]){
        total++;const x=(i%raster.cols+.5)*cell-pad,y=(Math.floor(i/raster.cols)+.5)*cell-pad;
        if(x>=0&&x<width&&y>=0&&y<height)inside++;
      }
      assert(total>0&&inside/total>.98,`${width}px, ${time}s: whale remains visible`);
    }
  }
});
