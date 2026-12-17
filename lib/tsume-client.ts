import type { Move, Position } from "tsshogi";
// The solver is shared with Node Worker Threads and is intentionally emitted as ESM JavaScript.
// @ts-expect-error TypeScript does not associate declarations with .mjs under bundler resolution.
import { listLegalMoves as sharedListLegalMoves, isTsumeMate as sharedIsTsumeMate } from "./tsume-solver.mjs";
export const listLegalMoves: (position: Position, checkingOnly?: boolean) => Move[] = sharedListLegalMoves;
/** 王手されている玉方に無駄合しか応手がない（詰み）。無駄合は手数に数えない。 */
export const isTsumeMate: (position: Position) => boolean = sharedIsTsumeMate;
