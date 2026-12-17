import test from "node:test";
import assert from "node:assert/strict";
import { TsumeService } from "../lib/tsume-service.mjs";

test("対局中の応手は実行中・待機中の事前解析より先に処理する", async () => {
  const service = new TsumeService(new URL("./fixtures/tsume-queue-worker.mjs", import.meta.url));
  const order = [];
  const active = service.solve({ generation: "background-active", background: true, delayMs: 200 }).then((result) => { order.push("active"); return result; });
  const queued = service.solve({ generation: "background-queued", background: true }).then((result) => { order.push("queued"); return result; });
  const foreground = service.solve({ generation: "defense" }).then((result) => { order.push("foreground"); return result; });
  const [cancelled, reply, leftover] = await Promise.all([active, foreground, queued]);
  assert.equal(cancelled.reason, "cancelled");
  assert.equal(cancelled.cancelReason, "foreground-preempted");
  assert.equal(reply.generation, "defense");
  assert.equal(leftover.generation, "background-queued");
  assert.ok(order.indexOf("foreground") < order.indexOf("queued"));
});
