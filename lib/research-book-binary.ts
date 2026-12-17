import { Color, PieceType, Square, pieceTypeToSFEN, type Position } from "tsshogi";

const indexOfSquare = (square: Square) => (square.file - 1) * 9 + square.rank - 1;
const squareAt = (index: number) => new Square(Math.floor(index / 9) + 1, index % 9 + 1);
const squares = Array.from({ length: 81 }, (_, index) => squareAt(index));
const drops = " PLNSBRG";
const handPieces = [PieceType.PAWN, PieceType.LANCE, PieceType.KNIGHT, PieceType.SILVER, PieceType.GOLD, PieceType.BISHOP, PieceType.ROOK];

export function binaryBookMove(value: number, ybb: boolean): string {
  const to = squares[value & 127];
  const from = (value >>> 7) & 127;
  const drop = ybb ? Boolean(value & 0x4000) : from >= 81;
  const piece = drops[ybb ? from : from - 80];
  const promote = Boolean(value & (ybb ? 0x8000 : 0x4000));
  if (!to || (drop ? !piece?.trim() || promote : !squares[from])) return "";
  return (drop ? piece + "*" : squares[from].usi) + to.usi + (promote ? "+" : "");
}

// PackedSfen in YaneuraOu's binary-book index, written least-significant bit first.
const packedPieces = [
  ["P", 18, 1, 2, 2], ["L", 4, 3, 4, 9], ["N", 4, 11, 4, 13],
  ["S", 4, 7, 4, 11], ["G", 4, 15, 5, 27], ["B", 2, 31, 6, 47],
  ["R", 2, 63, 6, 63],
] as const;

export function packedBookPosition(position: Position): Uint8Array {
  const data = new Uint8Array(32);
  let cursor = 0;
  const write = (value: number, bits: number) => {
    if (cursor + bits > 256) throw new RangeError("PackedSfen");
    for (let bit = 0; bit < bits; bit++, cursor++) {
      data[cursor >>> 3] |= ((value >>> bit) & 1) << (cursor & 7);
    }
  };
  const remaining: number[] = packedPieces.map(([, total]) => total);
  write(Number(position.color === Color.WHITE), 1);
  for (const color of [Color.BLACK, Color.WHITE]) {
    const king = position.board.findKing(color);
    write(king ? indexOfSquare(king) : 81, 7);
  }
  for (const square of squares) {
    const piece = position.board.at(square);
    if (!piece) { write(0, 1); continue; }
    const symbol = pieceTypeToSFEN(piece.type);
    if (symbol === "K") continue;
    const index = packedPieces.findIndex(([name]) => symbol.endsWith(name));
    const [name, , code, bits] = packedPieces[index];
    remaining[index]--;
    write(code, bits);
    if (name !== "G") write(Number(symbol.startsWith("+")), 1);
    write(Number(piece.color === Color.WHITE), 1);
  }
  for (const color of [Color.BLACK, Color.WHITE]) {
    packedPieces.forEach(([name, , code, bits], index) => {
      const count = position.hand(color).count(handPieces[index]);
      remaining[index] -= count;
      for (let i = 0; i < count; i++) {
        write(code >> 1, bits - 1);
        if (name !== "G") write(0, 1);
        write(Number(color === Color.WHITE), 1);
      }
    });
  }
  packedPieces.forEach(([name, , , bits, box], index) => {
    for (let i = 0; i < remaining[index]; i++) {
      write(box, bits);
      if (name !== "G") write(0, 1);
    }
  });
  if (cursor !== 256 || remaining.some((count) => count < 0)) throw new RangeError("PackedSfen");
  return data;
}

// Apery initializes its 64-bit Zobrist tables with the default MT19937-64 seed.
function aperyRandomTable() {
  const state = [BigInt(5489)];
  for (let i = 1; i < 312; i++) {
    state.push(BigInt.asUintN(64, BigInt("6364136223846793005") * (state[i - 1] ^ (state[i - 1] >> BigInt(62))) + BigInt(i)));
  }
  return Array.from({ length: 31 * 81 + 7 * 19 + 1 }, (_, index) => {
    const i = index % 312;
    if (i === 0) {
      for (let j = 0; j < 312; j++) {
        const value = (state[j] & BigInt("0xffffffff80000000")) | (state[(j + 1) % 312] & BigInt("0x7fffffff"));
        state[j] = state[(j + 156) % 312] ^ (value >> BigInt(1)) ^ ((value & BigInt(1)) * BigInt("0xb5026f5aa96619e9"));
      }
    }
    let value = state[i];
    value ^= (value >> BigInt(29)) & BigInt("0x5555555555555555");
    value ^= (value << BigInt(17)) & BigInt("0x71d67fffeda60000");
    value ^= (value << BigInt(37)) & BigInt("0xfff7eee000000000");
    return value ^ (value >> BigInt(43));
  });
}

const aperyPieceOrder = ["", "P", "L", "N", "S", "B", "R", "G", "K", "+P", "+L", "+N", "+S", "+B", "+R"];
let aperyTable: bigint[] | undefined;

export function aperyBookKey(position: Position): bigint {
  const table = aperyTable ??= aperyRandomTable();
  let key = position.color === Color.WHITE ? table[table.length - 1] : BigInt(0);
  for (const [index, square] of squares.entries()) {
    const piece = position.board.at(square);
    if (!piece) continue;
    const code = aperyPieceOrder.indexOf(pieceTypeToSFEN(piece.type)) + (piece.color === Color.WHITE ? 16 : 0);
    key ^= table[code * 81 + index];
  }
  for (const [index, name] of handPieces.entries()) {
    const count = position.hand(position.color).count(name);
    if (count >= 19) throw new RangeError("Apery position");
    key ^= table[31 * 81 + index * 19 + count];
  }
  return key;
}
