import test from "node:test";
import assert from "node:assert/strict";
import { UsiReadyGate } from "../lib/usi-ready-gate.mjs";

test("readyok前に届いた要求を準備完了後に全て開始できる",async()=>{
  const gate=new UsiReadyGate(),started=[];
  const requests=Array.from({length:3},(_,index)=>gate.wait(500).then(()=>started.push(index)));
  await Promise.resolve();
  assert.deepEqual(started,[]);
  gate.markReady();
  await Promise.all(requests);
  assert.deepEqual([...started].sort((a,b)=>a-b),[0,1,2]);
});

test("エンジン停止時は待機中の要求を構造化可能な同じエラーで失敗させる",async()=>{
  const gate=new UsiReadyGate();
  const error=Object.assign(new Error("engine stopped"),{code:"ENGINE_DISCONNECTED"});
  const pending=gate.wait(500);
  gate.markUnavailable(error);
  await assert.rejects(pending,(received)=>received===error&&received.code==="ENGINE_DISCONNECTED");
});

test("通信遅延中にreadyokが来なければ無期限に待たない",async()=>{
  const gate=new UsiReadyGate();
  await assert.rejects(()=>gate.wait(40,()=>Object.assign(new Error("ready timeout"),{code:"ENGINE_DISCONNECTED"})),/ready timeout/);
});
