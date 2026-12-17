#!/usr/bin/env node
// 作成した3手詰の候補から、点数が高く手筋が偏らないものを選んで問題集用JSONにする。
// 例: node scripts/select-tsume3.mjs --count 200 --out data/tsume-composed-3.json raw-1.jsonl raw-2.jsonl
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { TSUME_COMPOSE_VERSION, rescore, condition15Approved, condition7Approved } from "../lib/tsume-compose.mjs";

const argv = process.argv.slice(2), args = { files: [] };
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i];
  else args.files.push(argv[i]);
}
const count = Number(args.count || 200), out = args.out || "data/tsume-composed-3.json", minPieces = Math.max(7, Number(args["min-pieces"] || 7));
if (!Number.isFinite(minPieces)) throw new Error("--min-pieces must be a number");
const unique = new Map();
let read = 0, dropped = 0;
for (const file of args.files) {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    read += 1;
    const raw = JSON.parse(line);
    if (raw.pieces < minPieces) { dropped += 1; continue; }
    const item = rescore(raw);
    if (!item || item.pieces < minPieces || !condition15Approved(item) || !condition7Approved(item)) { dropped += 1; continue; }
    const current = unique.get(item.key);
    if (!current || item.score > current.score) unique.set(item.key, item);
  }
}
// 手筋の偏りを抑える: 「初手の駒・打つか動かすか・捨て駒か・詰めた駒」が同じものは上限まで
const pieceOf = (label) => label.replace(/^[▲△](同|[０-９][一二三四五六七八九])/, "").replace(/(打|成|不成)$/, "");
const signature = (item) => [pieceOf(item.labels[0]), item.labels[0].endsWith("打") ? "drop" : "move",
  item.tags.includes("捨て駒") ? "sac" : "", pieceOf(item.labels[2])].join("|");
const sameLine = (item) => item.labels.map(pieceOf).join("|") + (item.tags.includes("捨て駒") ? "|sac" : "");
const ranked = [...unique.values()].sort((a, b) => b.score - a.score || a.pieces - b.pieces || a.key.localeCompare(b.key));
const perSignature = Math.max(4, Math.ceil(count * 0.05)), perLine = Math.max(3, Math.ceil(count * 0.03));
const bySignature = new Map(), byLine = new Map(), chosen = [];
for (const item of ranked) {
  if (chosen.length >= count) break;
  const s = signature(item), l = sameLine(item);
  if ((bySignature.get(s) || 0) >= perSignature || (byLine.get(l) || 0) >= perLine) continue;
  bySignature.set(s, (bySignature.get(s) || 0) + 1); byLine.set(l, (byLine.get(l) || 0) + 1);
  chosen.push(item);
}
const problems = chosen.map((item, index) => ({
  id: `c3_${createHash("sha256").update(item.key).digest("hex").slice(0, 12)}`,
  number: index + 1,
  sfen: item.sfen, attackerKing: item.attackerKing, solution: item.solution, labels: item.labels,
  score: item.score, points: item.points, tags: item.tags, pieces: item.pieces, composeVersion: TSUME_COMPOSE_VERSION,
}));
writeFileSync(out, `${JSON.stringify({ version: 1, matePly: 3, generator: "scripts/generate-tsume3.mjs", composeVersion: TSUME_COMPOSE_VERSION,
  createdAt: new Date().toISOString(), candidates: read, unique: unique.size, count: problems.length, problems }, null, 1)}\n`);
console.log(JSON.stringify({ read, dropped, unique: unique.size, selected: problems.length,
  scores: problems.reduce((h, p) => ({ ...h, [p.score]: (h[p.score] || 0) + 1 }), {}),
  sacrifices: problems.filter((p) => p.tags.includes("捨て駒")).length }));
