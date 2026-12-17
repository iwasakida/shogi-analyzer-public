import { availableParallelism } from "node:os";
import { MessageChannel, Worker, isMainThread, workerData } from "node:worker_threads";
import { MateEngine, mateEngineAvailable } from "./tsume-mate-engine.mjs";

const DATA_BYTES = 64 * 1024;
const MAX_WORKER_ENGINES = Math.max(8, availableParallelism());
const unavailable = { status: "error", pv: [], ms: 0 };
let activeEngines = 0;

/** Keep child-process handles in the main thread so cancelling a Worker cannot abandon them. */
export function createMateWorker(url, options = {}) {
  if (!isMainThread || !mateEngineAvailable()) return new Worker(url, options);

  const { port1, port2 } = new MessageChannel();
  let worker;
  try {
    worker = new Worker(url, {
      ...options,
      workerData: { ...options.workerData, mateEnginePort: port2 },
      transferList: [...(options.transferList || []), port2],
    });
  } catch (error) {
    port1.close();
    port2.close();
    throw error;
  }

  let engine, closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    port1.close();
    if (engine) void engine.close().finally(() => { activeEngines -= 1; });
  };
  worker.once("exit", close);
  port1.once("close", close);
  port1.on("message", async ({ sfen, timeoutMs, maxLen, hashMb, response }) => {
    if (closed) return;
    if (!engine && activeEngines < MAX_WORKER_ENGINES) {
      engine = new MateEngine({ hashMb, threads: 1 });
      activeEngines += 1;
    }

    let result = unavailable;
    try {
      if (engine) result = await engine.mate(sfen, { timeoutMs, maxLen });
    } finally {
      const bytes = new Uint8Array(response, 4);
      const control = new Int32Array(response, 0, 1);
      const output = new TextEncoder().encode(JSON.stringify(result));
      const length = Math.min(output.length, bytes.length);
      bytes.set(output.subarray(0, length));
      Atomics.store(control, 0, length);
      Atomics.notify(control, 0);
    }
  });
  port1.unref();
  return worker;
}

/** Worker-only synchronous facade over the main-thread engine. */
export function createSyncMateCheck({ hashMb = 128 } = {}) {
  const port = workerData?.mateEnginePort;
  if (isMainThread || !port) return null;
  port.unref();
  const response = new SharedArrayBuffer(4 + DATA_BYTES);
  const control = new Int32Array(response, 0, 1);
  const bytes = new Uint8Array(response, 4), decoder = new TextDecoder();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    port.close();
  };
  const check = (sfen, { timeoutMs = 1000, maxLen = 0 } = {}) => {
    if (closed) return unavailable;
    Atomics.store(control, 0, 0);
    port.postMessage({ sfen, timeoutMs, maxLen, hashMb, response });
    // Include USI startup time when the engine has to be started or restarted.
    if (Atomics.wait(control, 0, 0, timeoutMs + 47_000) === "timed-out") {
      close();
      return unavailable;
    }
    try { return JSON.parse(decoder.decode(bytes.subarray(0, Atomics.load(control, 0)))); }
    catch { return unavailable; }
  };
  check.close = close;
  return check;
}
