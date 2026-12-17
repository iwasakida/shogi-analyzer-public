import test from "node:test";
import assert from "node:assert/strict";
import { engineCapacity, remotePath, remoteSpawn, remoteEngineOptions, RemoteEngineHost } from "../lib/remote-engine.mjs";

const where = { projectDir: "/opt/shogi-analyzer", remoteDir: "/opt/worker/shogi-analyzer" };

test("capacity defaults keep the 8GB limits and remote seats need both host and folder", () => {
  assert.deepEqual(engineCapacity({}), { local: { slots: 2, threads: 2, hash: 512 }, remote: null });
  const seats = engineCapacity({ ENGINE_LOCAL_SLOTS: "3", ENGINE_LOCAL_THREADS: "4", ENGINE_LOCAL_HASH_MB: "1024", ENGINE_REMOTE_SSH: "operator@shogi-worker.example.test", ENGINE_REMOTE_DIR: where.remoteDir });
  assert.deepEqual(seats.local, { slots: 3, threads: 4, hash: 1024 });
  assert.deepEqual(seats.remote, { host: "operator@shogi-worker.example.test", dir: where.remoteDir, slots: 1, threads: 4, hash: 512 });
  assert.equal(engineCapacity({ ENGINE_REMOTE_SSH: "operator@shogi-worker.example.test" }).remote, null);
});

test("engine paths and absolute options map into the remote project; outside paths do not", () => {
  assert.equal(remotePath("engines/tsuyou11/mini/YaneuraOu", where), `${where.remoteDir}/engines/tsuyou11/mini/YaneuraOu`);
  assert.equal(remotePath(`${where.projectDir}/x/eval`, where), `${where.remoteDir}/x/eval`);
  assert.equal(remotePath("/opt/engine", where), null);
  assert.deepEqual(remoteEngineOptions({ EvalDir: `${where.projectDir}/e/eval`, Threads: 4, BookFile: "no_book", Other: "/opt/x" }, where),
    { EvalDir: `${where.remoteDir}/e/eval`, Threads: 4, BookFile: "no_book", Other: "/opt/x" });
});

test("the remote command cds to the engine folder and quotes every argument", () => {
  const { command, args } = remoteSpawn({ path: `${where.projectDir}/engines/my engine/Yane'ura`, args: ["a b"] }, { host: "operator@shogi-worker.example.test", ...where });
  assert.equal(command, "/usr/bin/ssh");
  assert(args.includes("BatchMode=yes"));
  assert.equal(args.at(-2), "operator@shogi-worker.example.test");
  assert.equal(args.at(-1), `cd '${where.remoteDir}/engines/my engine' && exec ./'Yane'\\''ura' 'a b'`);
  assert.throws(() => remoteSpawn({ path: "/opt/engine" }, { host: "h", ...where }), /プロジェクト外/);
});

test("the host is unavailable until a probe succeeds and after a failure", async () => {
  let answer = "";
  const host = new RemoteEngineHost({ host: "h", probe: async () => answer, probeMs: 10, retryMs: 10 });
  assert.equal(host.available, false);
  host.start();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(host.available, true);
  host.markFailed("asleep");
  assert.equal(host.available, false);
  assert.equal(host.status().error, "asleep");
  answer = "timeout";
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(host.available, false);
  host.stop();
});

test("repeated failures and recoveries are throttled independently per host", t => {
  const log = t.mock.method(console,"error",() => {});
  const host = new RemoteEngineHost({host:"air"});
  host.available = true;
  host.markFailed("asleep");
  host.logTransition(false,"recovered");
  host.available = true;
  host.markFailed("different error");
  host.logTransition(false,"recovered again");
  assert.equal(host.status().available,false);
  assert.equal(host.status().error,"different error");
  assert.equal(log.mock.callCount(),2);
  new RemoteEngineHost({host:"other"}).logTransition(true,"unavailable");
  assert.equal(log.mock.callCount(),3);
});
