import test from "node:test";
import assert from "node:assert/strict";
import { UserEngines, concurrentEngineProfile } from "../lib/user-engines.mjs";

const fake = () => ({ analyzing:false, commandReady:true, tsumeJobs:new Set(), tsumeWaiters:new Map(), probeWaiters:new Map(), dispose() { this.disposed=true; } });

test("each user has an independent engine; a third user cannot interrupt two busy users", () => {
  const a=fake(), pool=new UserEngines(fake,"a",a), b=pool.get("b");
  assert.notEqual(a,b);assert.equal(pool.get("a"),a);
  a.analyzing=true;b.tsumeJobs.add("solve");
  assert.throws(()=>pool.get("c"),{code:"ENGINE_CAPACITY"});
  assert.equal(a.disposed,undefined);assert.equal(b.disposed,undefined);
  a.analyzing=false;
  const c=pool.get("c");assert.notEqual(c,a);assert.equal(a.disposed,true);
  assert.equal(pool.get("b"),b);assert.equal(pool.engines.size,2);
});

test("startup, queued searches and tsume waiters reserve their engine", () => {
  for (const state of [{child:{},commandReady:false,activeSessionId:"opening"},{readyGate:{waiters:new Set([{}])}},{pendingRequest:{}},{deferredAnalysis:{}},{tsumeWaiters:new Map([["request",{}]])},{probeWaiters:new Map([["probe",{}]])}]) {
    const a=Object.assign(fake(),state),pool=new UserEngines(fake,"a",a);
    pool.get("b").analyzing=true;
    assert.throws(()=>pool.get("c"),{code:"ENGINE_CAPACITY"});
  }
});

test("an unused startup engine does not reserve a slot against two other users", () => {
  const boot=Object.assign(fake(),{child:{},commandReady:false}),pool=new UserEngines(fake,"admin",boot);
  pool.get("a").analyzing=true;
  assert(pool.get("b"));assert(boot.disposed);assert.equal(pool.engines.size,2);
});

test("switching replaces every user engine; shutdown disposes all remaining engines", () => {
  const a=fake(), pool=new UserEngines(fake,"a",a), b=pool.get("b"), next=fake();
  pool.replace("a",next);assert(a.disposed);assert(b.disposed);
  assert.equal(pool.peek("b"),undefined);assert.equal(pool.get("a"),next);
  const newB=pool.get("b");pool.dispose();assert(next.disposed);assert(newB.disposed);assert.equal(pool.engines.size,0);
});

test("concurrent engine limits preserve evaluation settings and smaller explicit budgets", () => {
  const profile={path:"engine",options:{Threads:4,USI_Hash:1024,EvalDir:"mini/eval",MultiPV:5}};
  const reduced=concurrentEngineProfile(profile);
  assert.deepEqual(reduced.options,{Threads:2,USI_Hash:512,EvalDir:"mini/eval",MultiPV:5});
  assert.equal(profile.options.Threads,4);assert.equal(profile.options.USI_Hash,1024);
  assert.deepEqual(concurrentEngineProfile({options:{Threads:1,USI_Hash:128}}).options,{Threads:1,USI_Hash:128});
});

test("local seats fill first, then the remote Mac while it is available", () => {
  let remoteUp = true;
  const created = [];
  const make = (location) => { const engine = Object.assign(fake(), { location }); created.push(engine); return engine; };
  const a = fake(), pool = new UserEngines(make, "a", a, { slots: { local: 2, remote: 1 }, remoteAvailable: () => remoteUp });
  a.analyzing = true;
  const b = pool.get("b"); b.analyzing = true;
  assert.equal(b.location, "local");
  const c = pool.get("c"); c.analyzing = true;
  assert.equal(c.location, "remote");
  assert.throws(() => pool.get("d"), { code: "ENGINE_CAPACITY" });
  // 別のMacが眠ったら、解析していない remote の席は外して本体の空き席で始め直す
  c.analyzing = false; remoteUp = false; b.analyzing = false;
  const again = pool.get("c");
  assert.equal(c.disposed, true);
  assert.equal(again.location, "local");
});

test("without a reachable remote Mac the local seat count is the limit", () => {
  const make = (location) => Object.assign(fake(), { location });
  const a = Object.assign(fake(), { analyzing: true }), pool = new UserEngines(make, "a", a, { slots: { local: 1, remote: 1 }, remoteAvailable: () => false });
  assert.throws(() => pool.get("b"), { code: "ENGINE_CAPACITY" });
  assert.deepEqual(pool.status().engines, [{ userId: "a", location: "local", busy: true }]);
});

test("seat limits come from the per-location settings", () => {
  const profile = { options: { Threads: 4, USI_Hash: 1024 } };
  assert.deepEqual(concurrentEngineProfile(profile, { threads: 4, hash: 1024 }).options, { Threads: 4, USI_Hash: 1024 });
  assert.deepEqual(concurrentEngineProfile(profile, { threads: 3, hash: 512 }).options, { Threads: 3, USI_Hash: 512 });
});
