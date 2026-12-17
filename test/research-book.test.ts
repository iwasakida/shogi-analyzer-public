import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { InitialPositionSFEN, Position } from "tsshogi";
import { buildResearchBook } from "../lib/research-book";
import { aperyBookKey, packedBookPosition } from "../lib/research-book-binary";
// @ts-expect-error The Node research API has no TypeScript declaration.
import { handleResearchApi } from "../lib/research-api.mjs";
// @ts-expect-error The SQLite research store has no TypeScript declaration.
import { createResearchStore } from "../lib/research-store.mjs";

const start = InitialPositionSFEN.STANDARD;
const textBook = () => Buffer.from(`#YANEURAOU-DB2016 1.00\nsfen ${start}\n7g7f 3c3d 10 22 30\n2g2f none 20 30 12\n`);
const varint = (value: number): number[] => value < 128 ? [value] : [value % 128 + 128, ...varint(Math.floor(value / 128))];
const numberField = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const bytesField = (field: number, value: number[] | Buffer) => [...varint(field * 8 + 2), ...varint(value.length), ...value];

test("text book adds branches and a recorded reply, up to the selected depth", () => {
  const book = buildResearchBook(textBook(), "opening.db", "", 2);
  assert.deepEqual(book.initialBook.nodes.map(({ parent, moveUsi }) => [parent, moveUsi]), [[-1, "7g7f"], [-1, "2g2f"], [0, "3c3d"]]);
  assert.match(book.initialBook.nodes[0].comment, /深さ 22、採用回数 30/);
  assert.equal(buildResearchBook(textBook(), "opening.db", "", 1).initialBook.nodes.length, 2);
});

test("an unlimited import keeps the move reaching a repeated position and links back", () => {
  const position = Position.newBySFEN("4k4/9/9/9/9/9/9/9/4K4 b - 1")!;
  const start = position.sfen;
  const loop = ["5i4i", "5a4a", "4i5i", "4a5a"];
  const rows = loop.map((usi) => {
    const sfen = position.sfen;
    assert(position.doMove(position.createMoveByUSI(usi)!));
    return `sfen ${sfen}\n${usi} none 0 0 1\n`;
  });
  const book = buildResearchBook(Buffer.from(rows.join("")), "cycle.db", start);
  assert.deepEqual(book.initialBook.nodes.map(({ moveUsi }) => moveUsi), loop);
  assert.equal(book.initialBook.nodes.at(-1)?.continuation, -1);
});

test("ShogiGUI book follows linked states without SFEN and preserves comments", () => {
  const move = (word: number, next: number) => bytesField(9, [
    ...numberField(1, word), ...numberField(2, 2), ...numberField(3, 20), ...numberField(4, next),
  ]);
  const sbk = Buffer.from([
    ...bytesField(3, [...numberField(1, 0), ...bytesField(8, Buffer.from("序盤")), ...move(0x01007677, 1)]),
    ...bytesField(3, [...numberField(1, 1), ...bytesField(8, Buffer.from("先手の初手")), ...move(0x91003433, 2)]),
  ]);
  const book = buildResearchBook(sbk, "opening.sbk", "", 2);
  assert.equal(book.initialBook.rootComment, "序盤");
  assert.deepEqual(book.initialBook.nodes.map(({ parent, moveUsi }) => [parent, moveUsi]), [[-1, "7g7f"], [0, "3c3d"]]);
  assert.match(book.initialBook.nodes[0].comment, /好手、重み 20\n先手の初手/);
});

test("YBB and Apery locate the standard position from their binary keys", () => {
  const startKey = "58a451220ceb67227e9653221caf447824c22b119e53221ceb6f223e9651220c";
  assert.equal(Buffer.from(packedBookPosition(new Position())).toString("hex"), startKey);
  const aperyInitialKey = BigInt("0xeebe8ee7e1ad7e15");
  assert.equal(aperyBookKey(new Position()), aperyInitialKey);
  const white = Position.newBySFEN("ln1gk1snl/6gb1/2sppppp1/p7p/2R6/Pr4P2/2PPPPN1P/1BGK2S2/LNS2G2L w 3Pp 26")!;
  assert.equal(aperyBookKey(white), BigInt("0x7020a21ad03aa7ff"));

  const moveWord = (60 << 7) | 59;
  const ybb = Buffer.alloc(32 + 44 + 6);
  ybb.write("YANE-BINBOOK-V1\0");
  ybb.writeBigUInt64LE(BigInt(1), 16);
  ybb.writeBigUInt64LE(BigInt(1), 24);
  Buffer.from(startKey, "hex").copy(ybb, 32);
  ybb.writeUInt16LE(1, 74);
  ybb.writeUInt16LE(moveWord, 76);
  ybb.writeInt16LE(-55, 78);
  ybb.writeUInt16LE(24, 80);
  assert.match(buildResearchBook(ybb, "book.ybb", "", 2).initialBook.nodes[0].comment, /評価値 -55.*深さ 24/);

  const bin = Buffer.alloc(16);
  bin.writeBigUInt64LE(aperyInitialKey);
  bin.writeUInt16LE(moveWord, 8);
  bin.writeUInt16LE(3, 10);
  assert.equal(buildResearchBook(bin, "book.bin", "", 2).initialBook.nodes[0].moveUsi, "7g7f");
  assert.throws(() => buildResearchBook(bin.subarray(0, 15), "book.bin", "", 2));
});

test("the research API saves the tree atomically and rejects an illegal branch", async () => {
  const store = createResearchStore(":memory:");
  const book = buildResearchBook(textBook(), "opening.db", "", 2);
  async function add(input: object) {
    const request = Object.assign(Readable.from([JSON.stringify(input)]), { method: "POST" });
    let status = 0, response;
    await handleResearchApi(request, { writeHead(code: number) { status = code; }, end(data: string) { response = JSON.parse(data); } },
      new URL("http://localhost/api/research"), store);
    return { status, response };
  }
  const rejected = structuredClone(book);
  rejected.initialBook.nodes[2].moveUsi = "7g7h";
  assert.equal((await add({ name: "Invalid", ...rejected })).status, 400);
  assert.equal(store.list().length, 0);

  const accepted = await add({ name: "Opening", ...book, sourceName: "opening.db" });
  assert.equal(accepted.status, 201);
  const project = store.get(store.list()[0].id);
  const root = project.nodes[project.rootNodeId];
  assert.deepEqual(root.childIds.map((id: string) => project.nodes[id].moveUsi), ["7g7f", "2g2f"]);
  const first = project.nodes[root.mainChildId];
  const reply = project.nodes[first.mainChildId];
  assert.deepEqual([first.turn, reply.turn, reply.ply], ["white", "black", 2]);
  assert.match(first.comment, /採用回数 30/);
});
