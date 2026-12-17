import { InitialPositionSFEN, Position, type Move } from "tsshogi";
import { aperyBookKey, binaryBookMove, packedBookPosition } from "./research-book-binary";
import { displayMove } from "./shogi-notation";
import type { ResearchBookNode } from "./research-types";

type BookMove = {
  usi: string;
  reply?: string;
  score?: number;
  depth?: number;
  count?: number;
  annotation?: string;
  stateId?: number;
};
type BookEntry = { moves: BookMove[]; comment?: string };
type Book = {
  firstSfen?: string;
  read(position: Position, stateId?: number): BookEntry | undefined;
};
const decoder = new TextDecoder("utf-8", { fatal: true });
const usiPattern = /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i])$/;
const positionKey = (sfen: string) => sfen.trim().split(/\s+/).slice(0, 3).join(" ");

function readTextBook(data: Uint8Array): Book {
  const entries = new Map<string, BookEntry>();
  let firstSfen: string | undefined;
  let entry: BookEntry | undefined;
  for (const raw of decoder.decode(data).split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    if (line.startsWith("sfen ")) {
      const sfen = line.slice(5).trim();
      firstSfen ??= sfen;
      const key = positionKey(sfen);
      entry = entries.get(key) ?? { moves: [] };
      entries.set(key, entry);
      continue;
    }
    const [usi, reply, score, depth, count] = line.split(/\s+/);
    if (!entry || !usiPattern.test(usi)) continue;
    const number = (value: string | undefined) => value && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
    entry.moves.push({ usi, reply: usiPattern.test(reply ?? "") ? reply : undefined, score: number(score), depth: number(depth), count: number(count) });
  }
  if (!entries.size) throw new Error("やねうら王のテキスト定跡を読み取れませんでした。");
  return { firstSfen, read: (position) => entries.get(positionKey(position.sfen)) };
}

function lowerBound(count: number, compare: (index: number) => number) {
  let low = 0, high = count;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (compare(mid) < 0) low = mid + 1;
    else high = mid;
  }
  return low;
}

function readYbb(data: Uint8Array): Book {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const invalid = () => new Error("やねうら王のバイナリ定跡を読み取れませんでした。");
  if (data.length < 32 || decoder.decode(data.subarray(0, 16)) !== "YANE-BINBOOK-V1\0") throw invalid();
  const records = Number(view.getBigUint64(16, true));
  const flags = view.getBigUint64(24, true);
  const moveSize = flags === BigInt(1) ? 6 : 4;
  const movesStart = 32 + records * 44;
  if (flags > BigInt(1) || movesStart > data.length) throw invalid();
  return { read(position) {
    const key = packedBookPosition(position);
    const compare = (index: number) => {
      const offset = 32 + index * 44;
      for (let i = 0; i < 32; i++) {
        if (data[offset + i] !== key[i]) return data[offset + i] - key[i];
      }
      return 0;
    };
    const found = lowerBound(records, compare);
    if (found === records || compare(found) !== 0) return undefined;
    const offset = 32 + found * 44;
    const begin = movesStart + Number(view.getBigUint64(offset + 32, true));
    const count = view.getUint16(offset + 42, true);
    if (begin + count * moveSize > data.length) throw invalid();
    const moves = Array.from({ length: count }, (_, i) => {
      const start = begin + i * moveSize;
      return {
        usi: binaryBookMove(view.getUint16(start, true), true),
        score: view.getInt16(start + 2, true),
        depth: moveSize === 6 ? view.getUint16(start + 4, true) || undefined : undefined,
      };
    });
    return { moves };
  } };
}

function readApery(data: Uint8Array): Book {
  if (!data.length || data.length % 16) throw new Error("Aperyの定跡を読み取れませんでした。");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const size = data.length / 16;
  return { read(position) {
    const key = aperyBookKey(position);
    const start = lowerBound(size, (index) => view.getBigUint64(index * 16, true) < key ? -1 : 0);
    const moves: BookMove[] = [];
    for (let offset = start * 16; offset < data.length && view.getBigUint64(offset, true) === key; offset += 16) {
      moves.push({
        usi: binaryBookMove(view.getUint16(offset + 8, true), false),
        count: view.getUint16(offset + 10, true),
        score: view.getInt32(offset + 12, true),
      });
    }
    return moves.length ? { moves } : undefined;
  } };
}

type ProtoField = { field: number; number?: number; bytes?: Uint8Array };

// Only the wire types and fields needed for the ShogiGUI SBook schema.
function* protoFields(data: Uint8Array): Generator<ProtoField> {
  let cursor = 0;
  const invalid = () => new Error("ShogiGUIの定跡を読み取れませんでした。");
  const varint = () => {
    let value = 0;
    for (let shift = 0; shift < 70 && cursor < data.length; shift += 7) {
      const byte = data[cursor++];
      if (shift < 32) value |= (byte & 127) << shift;
      if (byte < 128) return value >>> 0;
    }
    throw invalid();
  };
  while (cursor < data.length) {
    const tag = varint(), field = tag >>> 3;
    if (!field) throw invalid();
    switch (tag & 7) {
      case 0: yield { field, number: varint() | 0 }; break;
      case 2: {
        const end = varint() + cursor;
        if (end > data.length) throw invalid();
        const bytes = data.subarray(cursor, end);
        cursor = end;
        yield { field, bytes };
        break;
      }
      case 1: cursor += 8; break;
      case 5: cursor += 4; break;
      default: throw invalid();
    }
    if (cursor > data.length) throw invalid();
  }
}

function sbkMove(word: number) {
  const square = (file: number, rank: number) => file > 0 && file <= 9 && rank > 0 && rank <= 9
    ? String(file) + String.fromCharCode(96 + rank) : "";
  const file = (word >>> 4) & 15, rank = word & 15;
  const to = square((word >>> 12) & 15, (word >>> 8) & 15);
  const drop = " PLNSGBR"[(word >>> 24) & 15];
  const from = file === 0 && rank === 0 && drop?.trim() ? drop + "*" : square(file, rank);
  return from && to ? from + to + (word & 0x80000 ? "+" : "") : "";
}

function readSbk(data: Uint8Array): Book {
  const states = new Map<number, BookEntry>();
  const roots = new Map<string, { id: number; sfen: string }>();
  let firstSfen: string | undefined;
  const annotations = ["", "絶対手", "好手", "疑問手", "悪手"];
  for (const field of protoFields(data)) {
    if (field.field !== 3 || !field.bytes) continue;
    let id: number | undefined, sfen = "", comment = "";
    const moves: BookMove[] = [];
    let evalDepth = -1, evalScore: number | undefined;
    for (const item of protoFields(field.bytes)) {
      if (item.field === 1) id = item.number;
      if (item.field === 7 && item.bytes) sfen = decoder.decode(item.bytes).trim();
      if (item.field === 8 && item.bytes) comment = decoder.decode(item.bytes);
      if (item.field === 9 && item.bytes) {
        let word = 0, count: number | undefined, stateId: number | undefined, annotation: string | undefined;
        for (const part of protoFields(item.bytes)) {
          if (part.field === 1) word = part.number ?? 0;
          if (part.field === 2) annotation = annotations[part.number ?? 0];
          if (part.field === 3) count = part.number;
          if (part.field === 4) stateId = part.number;
        }
        moves.push({ usi: sbkMove(word), count, stateId, annotation });
      }
      if (item.field === 10 && item.bytes) {
        let depth = 0, score: number | undefined;
        for (const part of protoFields(item.bytes)) {
          if (part.field === 1) score = part.number;
          if (part.field === 2) depth = part.number ?? 0;
        }
        if (score !== undefined && depth > evalDepth) { evalDepth = depth; evalScore = score; }
      }
    }
    if (id === undefined) continue;
    if (!states.size && !sfen) sfen = InitialPositionSFEN.STANDARD;
    if (sfen) {
      firstSfen ??= sfen;
      roots.set(positionKey(sfen), { id, sfen });
    }
    const evaluation = evalScore === undefined ? "" : `定跡の局面評価 ${evalScore}（深さ ${evalDepth}）`;
    states.set(id, { moves, comment: [comment.trim(), evaluation].filter(Boolean).join("\n") });
  }
  if (!states.size) throw new Error("ShogiGUIの定跡を読み取れませんでした。");
  const known = new Map([...roots].map(([key, root]) => [key, root.id]));
  let indexed = false;
  return { firstSfen, read(position, stateId) {
    const key = positionKey(position.sfen);
    if (stateId === undefined && !known.has(key) && !indexed) {
      // A state may omit SFEN and be reachable only through NextStateId.
      const queue = [...roots.values()].flatMap(({ id, sfen }) => {
        const pos = Position.newBySFEN(sfen);
        return pos ? [{ id, position: pos }] : [];
      });
      const visited = new Set(queue.map(({ id }) => id));
      while (queue.length) {
        const item = queue.pop()!;
        for (const candidate of states.get(item.id)?.moves ?? []) {
          const next = candidate.stateId;
          if (next === undefined || visited.has(next) || !states.has(next)) continue;
          const pos = item.position.clone();
          const move = candidate.usi && pos.createMoveByUSI(candidate.usi);
          if (!move || !pos.doMove(move)) continue;
          visited.add(next);
          known.set(positionKey(pos.sfen), next);
          queue.push({ id: next, position: pos });
        }
      }
      indexed = true;
    }
    const id = stateId ?? known.get(key);
    return id === undefined ? undefined : states.get(id);
  } };
}

function candidateMemo(move: BookMove, sbk: boolean) {
  return [
    move.annotation,
    move.score === undefined ? "" : `評価値 ${move.score}（指した側から見た値）`,
    move.depth === undefined ? "" : `深さ ${move.depth}`,
    move.count === undefined ? "" : `${sbk ? "重み" : "採用回数"} ${move.count}`,
  ].filter(Boolean).join("、");
}

export function buildResearchBook(data: Uint8Array, fileName: string, startSfen: string, depth = Infinity) {
  const extension = fileName.split(".").at(-1)?.toLowerCase();
  const sbk = extension === "sbk";
  const book = sbk ? readSbk(data) : extension === "db" ? readTextBook(data)
    : extension === "ybb" ? readYbb(data) : extension === "bin" ? readApery(data) : null;
  if (!book) throw new Error("SBK、DB、YBB、BINの定跡ファイルを選んでください。");
  const explicit = Boolean(startSfen.trim());
  const start = Position.newBySFEN(startSfen.trim() || InitialPositionSFEN.STANDARD);
  if (!start) throw new Error("開始局面のSFENを確認してください。");
  let position = start, rootSfen = startSfen.trim() || InitialPositionSFEN.STANDARD;
  if (!explicit && book.firstSfen && !book.read(start)?.moves.length) {
    const first = Position.newBySFEN(book.firstSfen);
    if (first) { position = first; rootSfen = book.firstSfen; }
  }
  const entry = book.read(position);
  const moveNumber = Number(rootSfen.trim().split(/\s+/)[3] || 1);
  if (!Number.isSafeInteger(moveNumber) || moveNumber < 1) throw new Error("開始局面のSFENを確認してください。");
  const startPly = moveNumber - 1;
  type Pending = { position: Position; entry?: BookEntry; parent: number; lastMove?: Move; ply: number };
  const queue: (Pending | undefined)[] = [{ position, entry, parent: -1, ply: 0 }];
  const nodes: ResearchBookNode[] = [];
  const visited = new Map<string, number>();
  const sbkEntries = new WeakMap<BookEntry, number>();
  let entryCount = 0;
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i]!;
    queue[i] = undefined;
    if (item.ply >= depth || !item.entry) continue;
    // SBK can link distinct records from the same position. Keep their distinct continuations.
    if (sbk && !sbkEntries.has(item.entry)) sbkEntries.set(item.entry, ++entryCount);
    const key = positionKey(item.position.sfen) + ":" + (sbk ? sbkEntries.get(item.entry) : item.entry.moves.map(({ usi, reply }) => `${usi}/${reply ?? ""}`).join(","));
    const earlier = visited.get(key);
    if (earlier !== undefined) {
      nodes[item.parent].continuation = earlier;
      continue;
    }
    visited.set(key, item.parent);
    const candidates = [...item.entry.moves].sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || (b.score ?? 0) - (a.score ?? 0));
    const added = new Set<string>();
    for (const candidate of candidates) {
      if (!candidate.usi || added.has(candidate.usi)) continue;
      const next = item.position.clone();
      const move = next.createMoveByUSI(candidate.usi);
      if (!move || !next.isValidMove(move)) continue;
      const moveDisplay = displayMove(next, move, item.lastMove);
      next.doMove(move);
      const nextEntry = !sbk || candidate.stateId !== undefined ? book.read(next, candidate.stateId) : undefined;
      const comment = [candidateMemo(candidate, sbk), nextEntry?.comment].filter(Boolean).join("\n").replace(/[\u0000-\u0008\u000B-\u001F]/g, "").slice(0, 400);
      queue.push({
        position: next, parent: nodes.length, lastMove: move, ply: item.ply + 1,
        entry: nextEntry?.moves.length ? nextEntry : candidate.reply ? { moves: [{ usi: candidate.reply }] } : undefined,
      });
      nodes.push({ parent: item.parent, moveUsi: candidate.usi, moveDisplay, comment });
      added.add(candidate.usi);
    }
  }
  if (!nodes.length) throw new Error("開始局面に取り込める手がありません。定跡に含まれる局面のSFENを入力してください。");
  return {
    startSfen: position.getSFEN(startPly + 1), startPly,
    initialBook: { nodes, rootComment: entry?.comment ?? "" },
  };
}
