import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, watch } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";

const projectDir = process.cwd();
const watched = [join(projectDir, "server.mjs"), join(projectDir, "next.config.mjs"), join(projectDir, "lib")];
const serverHost = process.env.HOSTNAME || "0.0.0.0";
const serverPort = Number(process.env.PORT || 3000);
let child = null;
let restartTimer = null;
const forceTimers = new Map();
let restartPending = false;
let terminatingChild = null;
let starting = false;
let stopping = false;
let shutdownFinishing = false;

function canBindServerPort() {
  return new Promise((resolve) => {
    const probe = createNetServer();
    probe.unref();
    probe.once("error", (error) => {
      resolve(error?.code !== "EADDRINUSE");
    });
    probe.listen({ host: serverHost, port: serverPort, exclusive: true }, () => {
      probe.close(() => resolve(true));
    });
  });
}

async function waitForServerPort() {
  let waitingLogged = false;
  while (!stopping) {
    if (await canBindServerPort()) return true;
    if (!waitingLogged) {
      console.log(`[dev] waiting for ${serverHost}:${serverPort} to be released...`);
      waitingLogged = true;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function start() {
  if (stopping || child || starting) return;
  starting = true;
  const portAvailable = await waitForServerPort();
  starting = false;
  if (!portAvailable || stopping || child) return;
  const processChild = spawn(process.execPath, ["server.mjs"], {
    cwd: projectDir,
    env: process.env,
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
  child = processChild;
  processChild.once("exit", (code, signal) => {
    if (terminatingChild === processChild) terminatingChild = null;
    if (child !== processChild) return;
    child = null;
    if (stopping) return;
    if (restartPending) {
      restartPending = false;
      start();
      return;
    }
    console.error(`[dev] server stopped (${signal || (code ?? "unknown")}); restarting...`);
    restartTimer = setTimeout(start, 500);
  });
}

function signalChildTree(processChild, signal) {
  try {
    if (process.platform !== "win32" && processChild.pid) {
      process.kill(-processChild.pid, signal);
    } else {
      processChild.kill(signal);
    }
  } catch (error) {
    if (error?.code !== "ESRCH") processChild.kill(signal);
  }
}

function stopChild(processChild, signal = "SIGTERM") {
  if (!processChild || terminatingChild === processChild) return;
  terminatingChild = processChild;
  signalChildTree(processChild, signal);
  const forceTimer = setTimeout(() => {
    signalChildTree(processChild, "SIGKILL");
    forceTimers.delete(processChild);
  }, 2_500);
  forceTimers.set(processChild, forceTimer);
}

function restart(filename) {
  if (stopping) return;
  restartPending = true;
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    if (!child) {
      restartPending = false;
      return start();
    }
    console.log(`[dev] backend changed${filename ? `: ${filename}` : ""}; restarting server...`);
    stopChild(child);
  }, 180);
}

// macOS の fs.watch は、中身が変わらなくても（属性の変更や別のプログラムの読み書きで）通知を出すことがある。
// 再起動するとログインが切れるので、中身が前と同じなら再起動しない（2026-11-28）。
const contentHashes = new Map();
const hashOf = (file) => { try { return createHash("sha1").update(readFileSync(file)).digest("hex"); } catch { return null; } };
for (const path of watched) {
  if (path.endsWith(".mjs")) contentHashes.set(path, hashOf(path));
  else for (const name of readdirSync(path)) if (name.endsWith(".mjs")) contentHashes.set(join(path, name), hashOf(join(path, name)));
}
function contentChanged(file) {
  const hash = hashOf(file);
  if (contentHashes.get(file) === hash) return false;
  contentHashes.set(file, hash);
  return true;
}

const watchers = watched.map((path) => watch(path, { persistent: true }, (_event, filename) => {
  const name = String(filename || "");
  if (!path.endsWith(".mjs") && !name.endsWith(".mjs")) return;
  const file = path.endsWith(".mjs") ? path : join(path, name);
  if (contentChanged(file)) restart(name);
}));

function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  watchers.forEach((watcher) => watcher.close());
  if (!child) return finishShutdown();
  const processChild = child;
  processChild.once("exit", () => finishShutdown(processChild));
  stopChild(processChild, signal);
  setTimeout(() => finishShutdown(processChild), 2_750);
}

async function finishShutdown(processChild = null) {
  if (shutdownFinishing) return;
  shutdownFinishing = true;
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline && !(await canBindServerPort())) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!(await canBindServerPort()) && processChild) {
    signalChildTree(processChild, "SIGKILL");
  }
  for (const timer of forceTimers.values()) clearTimeout(timer);
  forceTimers.clear();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
start();
