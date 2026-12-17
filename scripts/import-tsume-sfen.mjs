#!/usr/bin/env node
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Color } from "tsshogi";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { getTsumeProvider } from "../lib/tsume-providers.mjs";
import { normalizePositionKey, parsePosition, validatePosition } from "../lib/tsume-solver.mjs";

const argv = process.argv.slice(2), args = {};
for (let i = 0; i < argv.length; i += 1) if (argv[i].startsWith("--")) { const key = argv[i].slice(2), next = argv[i + 1]; args[key] = next && !next.startsWith("--") ? (i += 1, next) : true; }
if (!args.file) { console.error("Usage: npm run tsume:import -- --file /path/problems.sfen --plies 3 --count 1000 [--resume]"); process.exit(2); }
const file = resolve(String(args.file)), matePly = Number(args.plies || basename(file).match(/(?:^|\D)(3|5|7|9|11|13)(?:\D|$)/)?.[1]);
const count = Math.max(1, Number(args.count || 1000)), provider = getTsumeProvider(String(args.provider || "yaneuraou-tsume-5m"));
if (!provider) throw new Error("有効なproviderが見つかりません");
if (!Number.isInteger(matePly) || matePly < 1 || matePly % 2 === 0) throw new Error("--plies に奇数の詰み手数を指定してください");
const dbFile = resolve(String(args.db || ".data/tsume.sqlite")), checkpoint = `${file}.tsume-import-${matePly}.json`;
const progressFile = args["progress-file"] ? resolve(String(args["progress-file"])) : null;
let state = { lineOffset: 0, seenLines: 0, validLines: 0, brokenLines: 0, reservoir: [] };
if (args.resume && existsSync(checkpoint)) {
  const saved = JSON.parse(readFileSync(checkpoint, "utf8"));
  // A completed smaller reservoir cannot grow when resumed from EOF. Re-scan the
  // stream when the requested sample size was increased, while keeping DB rows.
  if (Array.isArray(saved.reservoir) && saved.reservoir.length >= count) state = { ...state, ...saved };
}
const hash = createHash("sha256"), lines = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
let lineNo = 0;
const report = (extra = {}) => { if (progressFile) writeFileSync(progressFile, JSON.stringify({ matePly, readLines: state.seenLines, validLines: state.validLines, brokenLines: state.brokenLines, pending: state.reservoir.length, ...extra }), "utf8"); };
const saveCheckpoint = () => { writeFileSync(checkpoint, JSON.stringify(state), "utf8"); report({ phase: "sampling" }); };
for await (const original of lines) {
  hash.update(`${original}\n`); lineNo += 1;
  if (lineNo <= state.lineOffset) continue;
  state.seenLines += 1;
  try {
    const raw = original.trim().replace(/^sfen\s+/, "");
    if (!raw || raw.startsWith("#")) continue;
    const key = normalizePositionKey(raw), position = parsePosition(key);
    if (!validatePosition(position)) throw new Error("king missing");
    const item = { sfen: `${key} 1`, attacker: position.color === Color.WHITE ? "white" : "black", sourcePly: lineNo };
    state.validLines += 1;
    if (state.reservoir.length < count) state.reservoir.push(item);
    else { const at = Math.floor(Math.random() * state.validLines); if (at < count) state.reservoir[at] = item; }
  } catch { state.brokenLines += 1; }
  state.lineOffset = lineNo;
  if (lineNo % 10000 === 0) { saveCheckpoint(); process.stdout.write(`\r${lineNo.toLocaleString()}行 / 有効${state.validLines.toLocaleString()} / 破損${state.brokenLines.toLocaleString()}`); }
}
const sha256 = hash.digest("hex"), store = createTsumeStore(dbFile); let imported = 0;
for (const item of state.reservoir) { store.upsertProblem({ ...item, matePly, sourceType: "public", sourceId: basename(file), sourceName: provider.name,
  providerId: provider.id, engineName: "provider-classification", engineVersion: provider.importerVersion, conditions: { publishedMatePly: matePly, verificationBasis:"provider-trusted" }, solution: [], verifiedStatus: "provider-trusted" }); imported += 1; }
store.saveImport({ providerId: provider.id, fileKey: `${basename(file)}:${matePly}`, filePath: file, sha256, lineOffset: lineNo,
  seenLines: state.seenLines, validLines: state.validLines, brokenLines: state.brokenLines, importedCount: imported, completed: 1, acquiredAt: new Date().toISOString() });
store.close(); saveCheckpoint();
report({ phase: "done", checked:0, imported, verified:0, rejected:0, unknown:0, pending:0, providerTrusted:imported });
console.log(`\n完了: ${imported}問を増分登録 / 有効${state.validLines} / 破損${state.brokenLines} / SHA-256 ${sha256}`);
