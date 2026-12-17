import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { spawn, spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const input = JSON.parse(process.argv[2] || "{}"), sourceDir = resolve(input.sourceDir), dbFile = resolve(input.dbFile);
const plies = Array.isArray(input.plies) ? input.plies.filter((n) => [3,5,7,9,11].includes(Number(n))).map(Number) : [3];
const count = Math.min(1000, Math.max(1, Number(input.count || 100))), verify=input.verify!==false, archive = join(sourceDir, "mate3_5_7_9_11.zip");
const url = "https://drive.usercontent.google.com/download?id=1nJbFFaQeOx3gFafiVIR_oDIcG8iCOHf4&export=download&confirm=t";
let child = null, cancelled = false;
const emit = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
process.on("SIGTERM", () => { cancelled = true; if (child) child.kill("SIGTERM"); process.exit(143); });
mkdirSync(sourceDir, { recursive: true });

if (!existsSync(archive)) {
  const part = `${archive}.part`, response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`公開データをダウンロードできませんでした (HTTP ${response.status})`);
  const total = Number(response.headers.get("content-length") || 0), stream = Readable.fromWeb(response.body); let downloaded = 0, last = 0;
  stream.on("data", (chunk) => { downloaded += chunk.length; if (downloaded - last >= 1024 * 1024) { last = downloaded; emit({ phase:"downloading", downloadedBytes:downloaded, totalBytes:total, providerName:"やねうら王 詰将棋500万問" }); } });
  await pipeline(stream, createWriteStream(part)); renameSync(part, archive);
}
emit({ phase:"downloaded", downloadedBytes:statSync(archive).size, totalBytes:statSync(archive).size });

const archiveTest = spawnSync("unzip", ["-t", archive], { encoding:"utf8", maxBuffer:1024*1024 });
if (archiveTest.status !== 0) throw new Error("公開問題ZIPが破損しています。再取得するか、正常な公式ZIPへ置き換えてください。");
const archiveList = spawnSync("unzip", ["-Z1", archive], { encoding:"utf8", maxBuffer:1024*1024 });
if (archiveList.status !== 0) throw new Error("公開問題ZIPの内容を確認できませんでした。");
const entries = new Set(archiveList.stdout.split(/\r?\n/).filter(Boolean));
for (const ply of plies) if (!entries.has(`mate${ply}.sfen`)) throw new Error(`公開問題ZIPにmate${ply}.sfenがありません。`);

const run = (command, args) => new Promise((resolveRun, reject) => {
  child = spawn(command, args, { cwd: process.cwd(), stdio:["ignore","pipe","pipe"] }); let error = "";
  child.stderr.on("data", (data) => { error += data; }); child.on("exit", (code) => { child = null; code === 0 ? resolveRun() : reject(new Error(error.trim() || `${command}が終了コード${code}で停止しました`)); });
});
const extract = (entry, destination) => new Promise((resolveExtract, reject) => {
  const part = `${destination}.part`;
  try { if (existsSync(part)) unlinkSync(part); } catch {}
  child = spawn("unzip", ["-p", archive, entry], { cwd:process.cwd(), stdio:["ignore","pipe","pipe"] });
  const output = createWriteStream(part); let error = "", exitCode = null, streamClosed = false, settled = false;
  const finish = () => {
    if (settled || exitCode === null || !streamClosed) return;
    settled = true;
    if (exitCode !== 0 || !existsSync(part) || statSync(part).size < 1024) {
      try { if (existsSync(part)) unlinkSync(part); } catch {}
      reject(new Error(error.trim() || `${entry}を安全に展開できませんでした`)); return;
    }
    renameSync(part, destination); resolveExtract();
  };
  child.stdout.pipe(output); child.stderr.on("data", (data) => { error += data; });
  child.on("exit", (code) => {
    child = null; exitCode = code; finish();
  });
  output.on("close", () => { streamClosed = true; finish(); });
  output.on("error", reject);
});
for (const ply of plies) {
  if (cancelled) break;
  const sfen = join(sourceDir, `mate${ply}.sfen`), progress = join(sourceDir, `import-${ply}-progress.json`);
  if (!existsSync(sfen)) { emit({ phase:"extracting", matePly:ply }); await extract(`mate${ply}.sfen`, sfen); }
  emit({ phase:"importing", matePly:ply, targetCount:count });
  if (existsSync(progress)) unlinkSync(progress);
  const timer = setInterval(() => { try { emit({ ...JSON.parse(readFileSync(progress,"utf8")), downloadedBytes:statSync(archive).size, targetCount:count }); } catch {} }, 500);
  try { await run(process.execPath, ["scripts/import-tsume-dataset.mjs", "--file", sfen, "--plies", String(ply), "--count", String(count), "--resume", "--db", dbFile, "--progress-file", progress, "--verify", String(verify)]); }
  finally { clearInterval(timer); }
  try { emit({ ...JSON.parse(readFileSync(progress,"utf8")), matePly:ply, targetCount:count }); } catch {}
}
emit({ phase:"done", providerName:"やねうら王 詰将棋500万問" });
