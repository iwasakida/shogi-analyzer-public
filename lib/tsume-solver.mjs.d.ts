import { Color, Move, Position } from "tsshogi";
export type TsumeRootMove = { move:string; status:"mate"|"nomate"|"unknown"; distance?:number; remainingHandPieces?:number; pv:string[]; nodes:number; reason?:string|null; complete:boolean; timeout:boolean; nodeLimit:boolean };
export type TsumeResult = { status: "mate" | "nomate" | "unknown"; distance?: number; remainingHandPieces?:number; pv: string[]; nodes: number; depth?:number; reason?: string; solver?: string; version?: string; complete?:boolean; depthLimited?:boolean; exactWithinLimit?:boolean; survivesPly?:number; allRepliesComplete?:boolean; distanceExact?:boolean; selection?:string; bestMoveCount?:number; provisionalMove?:string; rootMoves?:TsumeRootMove[]; timeout?:boolean; nodeLimit?:boolean };
export function normalizePositionKey(sfen: string): string;
export function parsePosition(sfen: string): Position;
export function validatePosition(position: Position): boolean;
export function listLegalMoves(position: Position, checkingOnly?:boolean, firstOnly?:boolean): Move[];
export function isTsumeMate(position: Position, attacker?: Color): boolean;
export function isUselessInterposition(position: Position, move: Move, attacker: Color, isMateAfterCapture: (position: Position) => string): boolean | null;
export function applyUsiMove(position: Position, usi: string): Position | null;
export function validateMatePv(sfenOrPosition: string | Position, pv: string[], options?: { attacker?: Color; maxPly?: number }): { valid:boolean; reason:string|null; pv:string[]; distance?:number; finalSfen?:string; legalReplies?:number; move?:string };
export function solveTsume(sfenOrPosition: string | Position, options?: { attacker?: Color; allowMissingAttackerKing?: boolean; maxPly?: number; timeoutMs?: number; nodeLimit?: number; stopAtFirstMate?: boolean; preferredRootMoves?:string[]; knownRootMoves?:TsumeRootMove[]; shouldCancel?: () => boolean }): TsumeResult;
export function solveTsumeIterative(sfenOrPosition: string | Position, options?: { attacker?: Color; allowMissingAttackerKing?: boolean; maxPly?: number; timeoutMs?: number; nodeLimit?: number; stopAtFirstMate?: boolean; preferredRootMoves?:string[]; knownRootMoves?:TsumeRootMove[]; shouldCancel?: () => boolean }): TsumeResult & { exact: boolean; testedPly: number };
export function selectDefenderOutcome(replies: TsumeRootMove[], nodes?: number): TsumeResult;

export function solveTsumeDefense(sfenOrPosition: string | Position, options?: {attacker:Color;maxPly:number;escapeWithinPly?:number;timeoutMs?:number;nodeLimit?:number;preferredPv?:string[];knownRootMoves?:TsumeRootMove[]}): Omit<TsumeResult,"status"> & {status:"mate"|"nomate"|"unknown"|"forced"};
