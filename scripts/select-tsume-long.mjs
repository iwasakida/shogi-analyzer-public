#!/usr/bin/env node
// 5・7・9手詰の候補（generate-tsume-long / generate-tsume-backward の出力）から出題用を選ぶ。
// 例: node scripts/select-tsume-long.mjs --plies 7 --count 20 --out data/tsume-composed-7.json raw7-a.jsonl raw7-b.jsonl
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { condition15Approved, condition7Approved } from "../lib/tsume-compose.mjs";
import { TSUME_COMPOSE_LONG_VERSION, rescoreLong } from "../lib/tsume-compose-long.mjs";

const argv = process.argv.slice(2), args = { files: [] };
for (let i = 0; i < argv.length; i += 1) { if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i]; else args.files.push(argv[i]); }
const matePly = Number(args.plies), count = Number(args.count || 20), minPieces = Math.max(matePly === 5 ? 6 : 0, Number(args["min-pieces"] || 0));
if (!Number.isFinite(minPieces)) throw new Error("--min-pieces must be a number");
const out = args.out || `data/tsume-composed-${matePly}.json`;
const unique = new Map();
let read = 0;
for (const file of args.files) for (const line of readFileSync(file, "utf8").split("\n")) {
  if (!line.trim()) continue;
  read += 1;
  const raw = JSON.parse(line);
  if (Number(raw.matePly) !== matePly) continue;
  let item;
  try { item = rescoreLong(raw, matePly); } catch { continue; }
  if (!item || item.pieces < minPieces || !condition15Approved(item) || !condition7Approved(item)) continue;
  const current = unique.get(item.key);
  if (!current || item.score > current.score) unique.set(item.key, item);
}
// 同じ逆算元から生まれた「初手だけ駒が違う」問題が並ばないよう、2手目以降の手順が同じものは1問まで
const tail = (item) => item.labels.slice(1).join(" ");
const ranked = [...unique.values()].sort((a, b) => b.score - a.score || b.pieces - a.pieces || a.key.localeCompare(b.key));
// 逆算で作った問題は初手がすべて「打って捨てる」形になるので、全体の6割までにして初手の形をばらけさせる
const dropSacrifice = (item) => item.labels[0].endsWith("打") && /^[▲△]同/.test(item.labels[1] || "");
// 指す駒だけ違って、駒が動くマスの順番が同じ（＝ほぼ同じ手順）のものも1問まで
const route = (item) => item.solution.map((usi) => usi.slice(2, 4)).join(" ");
const seenTail = new Set(), seenRoute = new Set(), chosen = [];
for (const pass of [0, 1]) for (const item of ranked) {
  if (chosen.length >= count) break;
  if (seenTail.has(tail(item)) || seenRoute.has(route(item)) || chosen.includes(item)) continue;
  if (pass === 0 && dropSacrifice(item) && chosen.filter(dropSacrifice).length >= Math.ceil(count * 0.6)) continue;
  seenTail.add(tail(item)); seenRoute.add(route(item)); chosen.push(item);
}
chosen.sort((a, b) => b.score - a.score || b.pieces - a.pieces);
const problems = chosen.map((item, index) => ({
  id: `c${matePly}_${createHash("sha256").update(item.key).digest("hex").slice(0, 12)}`, number: index + 1, matePly,
  sfen: item.sfen, attackerKing: item.attackerKing, solution: item.solution, labels: item.labels,
  score: item.score, points: item.points, tags: item.tags, pieces: item.pieces, method: item.method || item.material || "random",
  composeVersion: item.composeVersion || TSUME_COMPOSE_LONG_VERSION,
}));
writeFileSync(out, `${JSON.stringify({ version: 1, matePly, generator: "scripts/generate-tsume-long.mjs / generate-tsume-backward.mjs", composeVersion: TSUME_COMPOSE_LONG_VERSION,
  createdAt: new Date().toISOString(), candidates: read, unique: unique.size, count: problems.length, problems }, null, 1)}\n`);
console.log(JSON.stringify({ matePly, read, unique: unique.size, selected: problems.length }));
