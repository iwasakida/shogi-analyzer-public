import test from "node:test";
import assert from "node:assert/strict";
import { IdleAnalysisOrder } from "../lib/idle-analysis-order.mjs";

function fixture(random=()=>0) {
  const states=new Map(["owner","alice","bob"].map(id=>[id,{pending:true,hasPendingHistory:async function(){return this.pending;}}]));
  const workspaces=new Map([...states].map(([id,idleAnalysis])=>[id,{idleAnalysis}]));
  return {states,order:new IdleAnalysisOrder(workspaces,random)};
}
test("other users are chosen randomly before owner, independently of timer registration order",async()=>{
  for(const [random,first,second]of [[()=>0,"alice","bob"],[()=>0.99,"bob","alice"]]){
    const {states,order}=fixture(random);
    assert.equal(await order.claim("owner"),false);
    assert.equal(await order.claim(second),false);
    assert.equal(await order.claim(first),true);
    assert.equal(await order.claim("owner"),false);
    states.get(first).pending=false;order.release(first);
    assert.equal(await order.claim("owner"),false);
    assert.equal(await order.claim(second),true);
    states.get(second).pending=false;order.release(second);
    assert.equal(await order.claim("owner"),true);
  }
});
test("simultaneous claims choose once and only grant one owner",async()=>{
  let draws=0;const {order}=fixture(()=>{draws++;return 0.99;});
  assert.deepEqual(await Promise.all(["owner","alice","bob"].map(id=>order.claim(id))),[false,false,true]);
  assert.equal(draws,1);assert.equal(order.owner,"bob");
  order.release("alice");assert.equal(order.owner,"bob");
  order.release("bob");assert.equal(order.owner,null);
});
test("owner yields to newly added work, while completed and retrying users are skipped",async()=>{
  const {states,order}=fixture();states.get("alice").pending=false;states.get("bob").pending=false;
  assert.equal(await order.claim("alice"),false);assert.equal(order.turn,"owner");
  states.get("alice").pending=true;assert.equal(await order.claim("owner"),false);
  assert.equal(await order.claim("alice"),true);order.release("alice");
  states.get("alice").retryAt=Date.now()+60_000;
  assert.equal(await order.claim("owner"),true);order.release("owner");
  states.get("alice").retryAt=0;assert.equal(await order.claim("owner"),false);
  assert.equal(await order.claim("alice"),true);
});
test("selection failure releases the selection promise so later attempts can recover",async()=>{
  const {states,order}=fixture();const alice=states.get("alice");
  alice.hasPendingHistory=async()=>{throw Error("read failed");};
  await assert.rejects(()=>order.claim("owner"),/read failed/);
  assert.equal(order.selecting,null);assert.equal(order.owner,null);
  alice.hasPendingHistory=async()=>true;
  assert.equal(await order.claim("alice"),true);
});
test("a user whose saved state fails to load cannot hold the next turn indefinitely",async()=>{
  const {states,order}=fixture();
  const alice=states.get("alice");alice.loaded=Promise.resolve().then(()=>{alice.loadFailed=true;});
  assert.equal(await order.claim("owner"),false);
  assert.equal(await order.claim("bob"),true);
});
test("a failed priority refresh does not keep a stale owner reservation",async()=>{
  const {states,order}=fixture();states.get("alice").pending=false;states.get("bob").pending=false;
  await order.claim("alice");assert.equal(order.turn,"owner");
  states.get("alice").hasPendingHistory=async()=>{throw Error("read failed");};
  await assert.rejects(()=>order.claim("owner"),/read failed/);assert.equal(order.turn,null);
  states.get("alice").hasPendingHistory=async()=>true;
  assert.equal(await order.claim("alice"),true);
});

test("composition receives 65% of elapsed work time while personal and shared history remains queued",async()=>{
  const {states,order}=fixture();
  states.get("owner").composeStep=()=>true;
  let composeMs=0, historyMs=0;
  for (let i=0;i<141;i++) {
    const lane=await order.claim("owner");
    if (lane==="compose") {
      composeMs+=300;
      order.release("owner",lane,300,true);
    } else {
      assert.equal(lane,false);
      assert.equal(await order.claim("alice"),"history");
      historyMs+=30;
      order.release("alice","history",30);
    }
  }
  assert.ok(Math.abs(composeMs/(composeMs+historyMs)-0.65)<0.02);
  states.get("alice").pending=false; states.get("bob").pending=false;
  assert.ok(["compose","history"].includes(await order.claim("owner")));
});

test("when composition has no work, history proceeds on the next turn",async()=>{
  const {states,order}=fixture();
  states.get("owner").composeStep=()=>false;
  assert.equal(await order.claim("owner"),"compose");
  order.release("owner","compose",1,false);
  assert.equal(await order.claim("alice"),true);
});
