import { Color, Position, Square, Piece, handPieceTypes, movableDirections, reverseDirection, resolveMoveType, MoveType } from "tsshogi";

export const TSUME_SOLVER_NAME = "tsshogi-bounded-tsume";
// 2.0.0: 無駄合を玉方の応手から除き、手数に数えない（isUselessInterposition）
export const TSUME_SOLVER_VERSION = "2.0.0";

export function normalizePositionKey(sfen) {
  const parts = String(sfen || "").trim().replace(/^sfen\s+/, "").split(/\s+/);
  if (parts.length < 3) throw new Error("SFENが不正です");
  return parts.slice(0, 3).join(" ");
}

export function parsePosition(sfen) {
  const normalized = `${normalizePositionKey(sfen)} 1`;
  const position = Position.newBySFEN(normalized);
  if (!position) throw new Error("SFENを解析できません");
  return position;
}

export function validatePosition(position) {
  return Boolean(position?.board.findKing(Color.BLACK) && position?.board.findKing(Color.WHITE));
}

/**
 * 王手されている側が持駒を打って王手を防げる升（一枚の飛び駒の王手で、玉との間の空き升）。
 * 両王手・隣接の王手・桂の王手は打って防げない。81升に打ってみる方法と同じ結果を、利きの線をたどって求める。
 */
function blockingSquares(position) {
  const king = position.board.findKing(position.color);
  if (!king) return [];
  const checkers = position.listAttackers(king).filter((square) => position.board.at(square)?.color !== position.color);
  if (checkers.length !== 1) return [];
  const checker = checkers[0], df = Math.sign(checker.file - king.file), dr = Math.sign(checker.rank - king.rank);
  // 桂の王手（縦横斜めの線上にない）は打って防げない
  if ((df && dr && Math.abs(checker.file - king.file) !== Math.abs(checker.rank - king.rank)) || (!df && !dr)) return [];
  const squares = [];
  for (let file = king.file + df, rank = king.rank + dr; file !== checker.file || rank !== checker.rank; file += df, rank += dr) {
    const square = new Square(file, rank);
    if (position.board.at(square)) return [];
    squares.push(square);
  }
  return squares;
}

export function listLegalMoves(position, checkingOnly = false, firstOnly = false) {
  const moves = [];
  const seen = new Set();
  const add = (move) => {
    if (!move || seen.has(move.usi)) return;
    if (checkingOnly && move.from instanceof Square) {
      if (position.board.at(move.to)?.color === position.color) return;
      position.doMove(move, {ignoreValidation:true});
      const checks = position.checked;
      position.undoMove(move);
      if (!checks) return;
    }
    if (!position.isValidMove(move)) return;
    seen.add(move.usi);
    moves.push(move);
  };
  const addStep = (destinations, from, df, dr) => {
    const to = new Square(from.file + df, from.rank + dr);
    if (to.valid) destinations.push(to);
  };
  const addSlide = (destinations, from, df, dr) => {
    for (let file = from.file + df, rank = from.rank + dr; ; file += df, rank += dr) {
      const to = new Square(file, rank);
      if (!to.valid) return;
      destinations.push(to);
      if (position.board.at(to)) return;
    }
  };
  for (const from of Square.all) {
    const piece = position.board.at(from);
    if (!piece || piece.color !== position.color) continue;
    const destinations = [];
    const forward = piece.color === Color.BLACK ? -1 : 1;
    const gold = [[0,forward],[-1,forward],[1,forward],[-1,0],[1,0],[0,-forward]];
    switch (piece.type) {
      case "pawn": addStep(destinations, from, 0, forward); break;
      case "lance": addSlide(destinations, from, 0, forward); break;
      case "knight": addStep(destinations, from, -1, 2 * forward); addStep(destinations, from, 1, 2 * forward); break;
      case "silver": for (const [df,dr] of [[0,forward],[-1,forward],[1,forward],[-1,-forward],[1,-forward]]) addStep(destinations, from, df, dr); break;
      case "gold": case "promPawn": case "promLance": case "promKnight": case "promSilver":
        for (const [df,dr] of gold) addStep(destinations, from, df, dr); break;
      case "king":
        for (let df = -1; df <= 1; df += 1) for (let dr = -1; dr <= 1; dr += 1) if (df || dr) addStep(destinations, from, df, dr);
        break;
      case "bishop": case "horse":
        for (const [df,dr] of [[-1,-1],[-1,1],[1,-1],[1,1]]) addSlide(destinations, from, df, dr);
        if (piece.type === "horse") for (const [df,dr] of [[-1,0],[1,0],[0,-1],[0,1]]) addStep(destinations, from, df, dr);
        break;
      case "rook": case "dragon":
        for (const [df,dr] of [[-1,0],[1,0],[0,-1],[0,1]]) addSlide(destinations, from, df, dr);
        if (piece.type === "dragon") for (const [df,dr] of [[-1,-1],[-1,1],[1,-1],[1,1]]) addStep(destinations, from, df, dr);
        break;
    }
    for (const to of destinations) {
      const move = position.createMove(from, to);
      add(move);
      if (firstOnly && moves.length) return moves;
      if (move) add(move.withPromote());
      if (firstOnly && moves.length) return moves;
    }
  }
  const hand = position.hand(position.color);
  const king = checkingOnly ? position.board.findKing(position.color === Color.BLACK ? Color.WHITE : Color.BLACK) : null;
  // Under check, drops can only block the checking line. Compute those squares
  // once instead of testing every empty square again for each hand piece.
  // Computed lazily: with an empty hand no drop square is needed at all.
  let dropSquares = null;
  const getDropSquares = () => dropSquares ??= (!king && position.checked ? blockingSquares(position) : Square.all);
  for (const pieceType of handPieceTypes) {
    if (hand.count(pieceType) < 1) continue;
    if (king) {
      // A drop can only give direct check: walk the existing piece movement rays backwards from the king.
      const piece = new Piece(position.color, pieceType);
      for (const direction of movableDirections(piece)) {
        const reverse=reverseDirection(direction);
        for(let to=king.neighbor(reverse);to.valid&&!position.board.at(to);to=to.neighbor(reverse)){
          add(position.createMove(pieceType,to));
          if (firstOnly && moves.length) return moves;
          if(resolveMoveType(piece,direction)!==MoveType.LONG)break;
        }
      }
    } else for (const to of getDropSquares()) {
      add(position.createMove(pieceType, to));
      if (firstOnly && moves.length) return moves;
    }
  }
  return moves.sort((a, b) => a.usi.localeCompare(b.usi));
}

/**
 * 無駄合（2026-11-27 ユーザー判断: 玉方は無駄合をせず、手数にも数えない）。
 * 一枚の駒の王手に対して、その駒の利きの途中へ持駒を打つ合駒で、王手した駒がそれを取ったあと、
 * 玉方が取り返せず、取った駒を使わずに同じ残り手数で詰むものを無駄合とする。合駒とそれを取る手の2手は数えない。
 * 移動合（盤上の駒を動かす合駒）は対象外。
 * @param isMateAfterCapture 取ったあとの局面（玉方の手番・取った駒は攻方の持駒から除いた）を受け取り、
 *   "mate" / "nomate" / "unknown" を返す。
 * @returns true（無駄合）/ false / null（判定できなかった）
 */
export function isUselessInterposition(position, move, attacker, isMateAfterCapture) {
  if (!move || move.from instanceof Square) return false;
  const king = position.board.findKing(position.color);
  if (!king) return false;
  const checkers = position.listAttackers(king).filter((square) => position.board.at(square)?.color === attacker);
  if (checkers.length !== 1) return false;
  const checker = checkers[0];
  if (Math.max(Math.abs(checker.file - king.file), Math.abs(checker.rank - king.rank)) < 2) return false;
  let unknownResult = false, useless = false;
  position.doMove(move, {ignoreValidation:true});
  try {
    const plain = position.createMove(checker, move.to);
    for (const capture of plain ? [plain, plain.withPromote()] : []) {
      if (!position.isValidMove(capture)) continue;
      position.doMove(capture, {ignoreValidation:true});
      // 取り返せる合駒（紐の付いた合駒）は「ただ取られるだけ」ではないので無駄合にしない。
      const recapture = position.listAttackers(move.to).some((square) => {
        if (position.board.at(square)?.color !== position.color) return false;
        const back = position.createMove(square, move.to);
        return back && position.isValidMove(back);
      });
      if (recapture) { position.undoMove(capture); continue; }
      const hand = position.hand(attacker);
      hand.reduce(move.pieceType, 1);
      let status;
      try { status = isMateAfterCapture(position); } finally { hand.add(move.pieceType, 1); position.undoMove(capture); }
      if (status === "mate") { useless = true; break; }
      if (status !== "nomate") unknownResult = true;
    }
  } finally { position.undoMove(move); }
  return useless ? true : unknownResult ? null : false;
}

/**
 * 王手されている玉方に、無駄合しか応手がない（＝詰み）。合駒を取った局面も同じ基準で詰みかを見る。
 * 無駄合の判定は持駒を1枚ずつ使うので、再帰は必ず終わる。
 */
const tsumeMateMemo = new Map();
export function isTsumeMate(position, attacker = position.color === Color.BLACK ? Color.WHITE : Color.BLACK) {
  if (!position.checked || position.color === attacker) return false;
  const first = listLegalMoves(position, false, true);
  if (!first.length) return true;
  // 盤上の駒を動かす手は先に列挙されるので、最初の手が持駒を打つ手なら応手はすべて合駒。
  if (first[0].from instanceof Square) return false;
  // 合駒を取り続ける局面は、合駒の順番違いで同じ局面に何度も着くので覚えておく。
  const key = `${normalizePositionKey(position.sfen)}|${attacker}`;
  if (tsumeMateMemo.has(key)) return tsumeMateMemo.get(key);
  // 末端では、合駒はすぐ取られて取った駒も使わないので、合駒の種類は結果に関わらない（玉方の持駒の数だけが効く）。
  // 升ごとに、玉方が最も多く持つ種類の駒だけを調べる。玉に近い升（取り返しやすい升）から調べる。
  const hand = position.hand(position.color), byTo = new Map();
  for (const move of listLegalMoves(position)) {
    const key = move.to.usi, best = byTo.get(key);
    if (!best || hand.count(move.pieceType) > hand.count(best.pieceType)) byTo.set(key, move);
  }
  const king = position.board.findKing(position.color);
  const mate = [...byTo.values()].sort((a, b) => Math.max(Math.abs(a.to.file - king.file), Math.abs(a.to.rank - king.rank))
    - Math.max(Math.abs(b.to.file - king.file), Math.abs(b.to.rank - king.rank)))
    .every((move) => isUselessInterposition(position, move, attacker, (next) => isTsumeMate(next, attacker) ? "mate" : "nomate") === true);
  if (tsumeMateMemo.size > 200_000) tsumeMateMemo.clear();
  tsumeMateMemo.set(key, mate);
  return mate;
}

export function applyUsiMove(position, usi) {
  const move = position.createMoveByUSI(usi);
  if (!move || !position.isValidMove(move)) return null;
  const next = position.clone();
  if (!next.doMove(move, {ignoreValidation:true})) return null;
  return next;
}

/**
 * Replays a solver/USI PV and only accepts it as a tsume answer when every
 * attacker move gives check and the final position is an actual checkmate.
 * This keeps a normal-analysis PV from being mistaken for a proof merely
 * because the engine reported a mate score at an earlier, incomplete depth.
 */
export function validateMatePv(sfenOrPosition, pv, options = {}) {
  const root = typeof sfenOrPosition === "string" ? parsePosition(sfenOrPosition) : sfenOrPosition.clone();
  const attacker = options.attacker ?? root.color;
  const maxPly = Math.max(1, Number(options.maxPly ?? 11));
  if (!Array.isArray(pv) || !pv.length) return { valid:false, reason:"empty-pv", pv:[] };
  if (pv.length > maxPly) return { valid:false, reason:"over-max-ply", pv:pv.slice(0, maxPly) };
  const position = root.clone(), accepted = [];
  for (const usi of pv) {
    if (typeof usi !== "string") return { valid:false, reason:"invalid-pv", pv:accepted };
    const movingSide = position.color;
    const move = position.createMoveByUSI(usi);
    if (!move || !position.isValidMove(move) || !position.doMove(move)) {
      return { valid:false, reason:"illegal-pv", pv:accepted, move:usi };
    }
    accepted.push(usi);
    if (movingSide === attacker && !position.checked) {
      return { valid:false, reason:"non-checking-attack", pv:accepted, move:usi };
    }
  }
  const legal = listLegalMoves(position);
  // 無駄合しか応手がない局面も詰み（無駄合は手数に数えない）
  const valid = position.checked && position.color !== attacker && (legal.length === 0 || isTsumeMate(position, attacker));
  return { valid, reason:valid ? null : "pv-not-mate", pv:accepted, distance:accepted.length,
    finalSfen:position.sfen, legalReplies:legal.length };
}

function unknown(nodes, reason) {
  return { status: "unknown", pv: [], nodes, reason, complete: false, distanceExact: false, selection: "unknown",
    timeout:reason === "timeout", nodeLimit:reason === "node-limit" };
}

function unresolvedReason(items) {
  const reasons = items.map((item) => item?.reason).filter(Boolean);
  if (reasons.includes("cancelled")) return "cancelled";
  if (reasons.includes("depth-limit")) return "depth-limit";
  if (reasons.includes("timeout")) return "timeout";
  if (reasons.includes("node-limit")) return "node-limit";
  return "incomplete";
}

/**
 * Selects the defender's move from already searched legal replies.
 * `distance` is the number of plies from the current defender position to mate,
 * including the defender move itself. A larger distance is therefore better for
 * the defender. At equal distance, fewer attacker hand pieces are preferred.
 * A proven nomate reply always outranks mate replies.
 */
export function selectDefenderOutcome(replies, nodes = 0) {
  const ordered = [...replies].sort((a, b) => a.move.localeCompare(b.move));
  const verifiedBranches = ordered.filter((reply) => reply.complete === true && ["mate", "nomate"].includes(reply.status)).length;
  const exactBranches = ordered.length > 0 && ordered.every((reply) => reply.complete !== false
    && ["mate", "nomate"].includes(reply.status) && reply.distanceExact !== false);
  const escapes = ordered.filter((reply) => reply.status === "nomate").sort((a,b) => Number(a.depthLimited === true)-Number(b.depthLimited === true));
  const unresolved = ordered.filter((reply) => reply.status === "unknown");
  const mates = ordered.filter((reply) => reply.status === "mate");
  const handCount = (reply) => Number.isInteger(reply.remainingHandPieces) ? reply.remainingHandPieces : Number.MAX_SAFE_INTEGER;
  const compareMates = (a, b) => (b.distance - a.distance) || (handCount(a) - handCount(b)) || a.move.localeCompare(b.move);
  if (escapes.length) {
    const chosen = escapes[0];
    return { status:"nomate", pv:chosen.pv, nodes, complete:true, allRepliesComplete:unresolved.length===0, verifiedBranches,
      distanceExact:true, depthLimited:chosen.depthLimited === true, selection:"escape", bestMoveCount:escapes.length };
  }
  if (unresolved.length) {
    const provisional = mates.sort(compareMates)[0];
    return { ...unknown(nodes, unresolvedReason(unresolved)), verifiedBranches, ...(provisional ? {
      pv:provisional.pv, provisional:true, provisionalMove:provisional.move, selection:"time-budget-candidate",
    } : {}) };
  }
  if (!mates.length) return { status:"nomate", pv:[], nodes, complete:true, allRepliesComplete:true, verifiedBranches, distanceExact:true, selection:"escape", bestMoveCount:0 };
  const ranked = mates.sort(compareMates), chosen = ranked[0];
  return { status:"mate", distance:chosen.distance, pv:chosen.pv, remainingHandPieces:chosen.remainingHandPieces,
    nodes, complete:true, allRepliesComplete:true, verifiedBranches, distanceExact:exactBranches,
    selection:exactBranches ? "longest-resistance" : "all-replies-proof",
    bestMoveCount:ranked.filter((reply) => reply.distance === chosen.distance && handCount(reply) === handCount(chosen)).length };
}

/**
 * Bounded AND/OR search.
 * The attacker may only give check (OR); the defender tries every legal reply (AND).
 */
export function solveTsume(sfenOrPosition, options = {}) {
  const root = typeof sfenOrPosition === "string" ? parsePosition(sfenOrPosition) : sfenOrPosition.clone();
  const attacker = options.attacker ?? root.color;
  const maxPly = Math.max(1, Number(options.maxPly ?? 11));
  const deadline = Date.now() + Math.max(1, Number(options.timeoutMs ?? 5000));
  const nodeLimit = Math.max(1, Number(options.nodeLimit ?? 250000));
  const stopAtFirstMate = options.stopAtFirstMate === true;
  const preferredRootMoves = new Map((Array.isArray(options.preferredRootMoves) ? options.preferredRootMoves : []).map((move, index) => [String(move), index]));
  // A timed-out defender-root search already contains useful proofs for the
  // replies it completed.  Keep those branches and spend the expanded retry
  // budget only on unresolved replies.
  const knownRootMoves = new Map((Array.isArray(options.knownRootMoves) ? options.knownRootMoves : [])
    .filter((item) => item && item.complete === true && ["mate", "nomate"].includes(item.status) && typeof item.move === "string")
    .map((item) => [item.move, item]));
  const preferred = options.searchPreferred || new Map();
  let preferredPosition = root.clone();
  for (const usi of options.preferredPv || []) {
    preferred.set(normalizePositionKey(preferredPosition.sfen), usi);
    const next = applyUsiMove(preferredPosition, usi);
    if (!next) break;
    preferredPosition = next;
  }
  const shouldCancel = options.shouldCancel ?? (() => false);
  const memo = options.searchMemo || new Map();
  let nodes = 0;

  if (!(validatePosition(root) || (options.allowMissingAttackerKing === true && root.board.findKing(attacker === Color.BLACK ? Color.WHITE : Color.BLACK)))) return { status: "nomate", pv: [], nodes: 0, reason: "invalid-position" };

  // proof: 詰みの有無だけを見る（最初の詰み・最初の逃れで打ち切る）。無駄合の判定はこちらで行う。
  const search = (position, remaining, isRoot = false, proof = stopAtFirstMate) => {
    if (shouldCancel()) return unknown(nodes, "cancelled");
    if (Date.now() >= deadline) return unknown(nodes, "timeout");
    if (++nodes > nodeLimit) return unknown(nodes, "node-limit");
    const positionKey = normalizePositionKey(position.sfen);
    const key = `${positionKey}|${attacker}|${remaining}|policy:${proof ? "first-proof" : "full-distance"}`;
    const cached = memo.get(key);
    if (cached) return cached;

    const legalStarted = performance.now();
    let legal = listLegalMoves(position, position.color === attacker, remaining <= 0);
    // 無駄合は玉方の応手にしない。残り0手では、応手がすべて無駄合なら詰み。
    if (remaining <= 0 && position.color !== attacker && position.checked && legal.length && !(legal[0].from instanceof Square)
      && isTsumeMate(position, attacker)) legal = [];
    const legalGenerationMs = performance.now() - legalStarted;
    const preferredMove=preferred.get(positionKey);
    const targetKing = proof && position.color === attacker
      ? position.board.findKing(attacker === Color.BLACK ? Color.WHITE : Color.BLACK) : null;
    const kingDistance = (move) => targetKing ? Math.max(Math.abs(move.to.file-targetKing.file),Math.abs(move.to.rank-targetKing.rank)) : 0;
    if (preferredMove || proof) legal.sort((a,b) =>
      Number(b.usi===preferredMove)-Number(a.usi===preferredMove)
      || Number(Boolean(b.capturedPieceType))-Number(Boolean(a.capturedPieceType))
      || kingDistance(a)-kingDistance(b));
    if (legal.length === 0) {
      const result = position.checked && position.color !== attacker
        ? { status: "mate", distance: 0, pv: [], nodes, complete:true, distanceExact:true, selection:"terminal",
          remainingHandPieces:handPieceTypes.reduce((count, type) => count + position.hand(attacker).count(type), 0) }
        : { status: "nomate", pv: [], nodes, complete:true, distanceExact:true, selection:"terminal" };
      if (result.status !== "unknown") memo.set(key, result);
      return result;
    }
    if (remaining <= 0) return { status: "nomate", pv: [], nodes, complete:true, distanceExact:true, depthLimited:true, selection:"limit" };

    if (position.color === attacker) {
      let best = null;
      const unresolved = [];
      let bestMoveCount = 0;
      let depthLimited = false;
      const attackerMoves = isRoot && preferredRootMoves.size
        ? [...legal].sort((left,right)=>(preferredRootMoves.get(left.usi)??Number.MAX_SAFE_INTEGER)-(preferredRootMoves.get(right.usi)??Number.MAX_SAFE_INTEGER)||left.usi.localeCompare(right.usi))
        : legal;
      for (const move of attackerMoves) {
        position.doMove(move, {ignoreValidation:true});
        if (!position.checked) { position.undoMove(move); continue; }
        const child = search(position, remaining - 1, false, proof);
        position.undoMove(move);
        if (child.status === "nomate" && child.depthLimited) depthLimited = true;
        if (child.status === "unknown") unresolved.push(child);
        if (child.status === "mate") {
          const candidate = { status: "mate", distance: 1 + child.distance, pv: [move.usi, ...child.pv], nodes,
            remainingHandPieces:child.remainingHandPieces,
            allRepliesComplete: child.complete === true && child.allRepliesComplete !== false, verifiedBranches: child.verifiedBranches || 0 };
          if (proof) {
            const result = { ...candidate, complete:true, distanceExact:false, selection:"first-proof", bestMoveCount:1 };
            memo.set(key, result);
            preferred.set(positionKey, move.usi);
            return result;
          }
          if (!best || candidate.distance < best.distance) { best = candidate; bestMoveCount = 1; }
          else if (candidate.distance === best.distance) {
            bestMoveCount += 1;
            // The attacker prefers the line that leaves more pieces in hand.
            if ((candidate.remainingHandPieces ?? -1) > (best.remainingHandPieces ?? -1)
              || (candidate.remainingHandPieces === best.remainingHandPieces && candidate.pv.join(" ") < best.pv.join(" "))) best = candidate;
          }
        }
      }
      const result = !proof && unresolved.length ? unknown(nodes, unresolvedReason(unresolved))
        : best ? { ...best, complete:true, distanceExact:true, selection:"shortest-mate", bestMoveCount }
        : unresolved.length ? unknown(nodes, unresolvedReason(unresolved))
        : { status:"nomate", pv:[], nodes, complete:true, distanceExact:true, depthLimited, selection:"no-checking-mate" };
      if (result.status !== "unknown") memo.set(key, result);
      return result;
    }

    // Defender: compare every legal reply. Escape > longest proven mate > shorter mate.
    // 無駄合の判定は重いので、玉方が選ぶ手（逃れ・最長）になった合駒だけを調べる。
    const uselessCheck = (move) => isUselessInterposition(position, move, attacker, (next) => search(next, remaining, false, true).status);
    const replies = [];
    for (const move of legal) {
      const known = isRoot ? knownRootMoves.get(move.usi) : null;
      if (known) {
        replies.push({ ...known, move:move.usi, pv:Array.isArray(known.pv) && known.pv[0] === move.usi ? [...known.pv] : [move.usi, ...(known.pv || [])], reused:true });
        continue;
      }
      const nodesBefore = nodes, branchStarted = performance.now();
      position.doMove(move, {ignoreValidation:true});
      const child = search(position, remaining - 1, false, proof);
      position.undoMove(move);
      // Existence proof: one legal escape disproves this checking move.
      // Full-distance mode still enumerates all replies for its public result.
      // 深さの打ち切りなしの逃れは、合駒を取って読み進めても詰まないので、無駄合かを調べない。
      if (proof && child.status === "nomate" && !(position.checked && !(move.from instanceof Square) && child.depthLimited === true && uselessCheck(move) === true)) {
        const result = {...child,pv:[move.usi,...(child.pv||[])]};
        memo.set(key, result);
        preferred.set(positionKey, move.usi);
        return result;
      }
      replies.push({ move:move.usi, status:child.status, ...(child.distance == null ? {} : { distance:1 + child.distance }),
        remainingHandPieces:child.remainingHandPieces,
        pv:[move.usi, ...(child.pv || [])], nodes:Math.max(0, nodes - nodesBefore), reason:child.reason || null,
        elapsedMs:performance.now()-branchStarted, distanceExact:child.distanceExact, depthLimited:child.depthLimited === true, complete:child.complete !== false, timeout:child.timeout === true || child.reason === "timeout",
        nodeLimit:child.nodeLimit === true || child.reason === "node-limit" });
    }
    let result = selectDefenderOutcome(replies, nodes);
    // 証明モードは詰みの有無だけを見る。無駄合を除いても詰みは逃れにならないので、逃れの合駒（上で確認済み）以外は調べない。
    if (position.checked && !proof) {
      const tested = new Set();
      for (;;) {
        const chosen = result.status === "unknown" ? null : result.pv?.[0];
        const candidates = !chosen ? [] : result.status === "nomate" ? [chosen]
          : replies.filter((reply) => reply.status === "mate" && reply.distance === result.distance && (reply.remainingHandPieces ?? null) === (result.remainingHandPieces ?? null)).map((reply) => reply.move);
        const drops = candidates.filter((usi) => usi.includes("*") && !tested.has(usi));
        if (!drops.length) break;
        let removed = false;
        for (const usi of drops) {
          tested.add(usi);
          const useless = uselessCheck(position.createMoveByUSI(usi));
          if (useless === null) { result = unknown(nodes, "incomplete"); break; }
          if (useless) { replies.splice(replies.findIndex((reply) => reply.move === usi), 1); removed = true; }
        }
        if (result.status === "unknown" || !removed) break;
        result = replies.length ? selectDefenderOutcome(replies, nodes)
          : { status:"mate", distance:0, pv:[], nodes, complete:true, allRepliesComplete:true, distanceExact:true, selection:"terminal",
            remainingHandPieces:handPieceTypes.reduce((count, type) => count + position.hand(attacker).count(type), 0) };
      }
    }
    if (isRoot) {result.rootMoves = replies;result.legalGenerationMs=legalGenerationMs;}
    if (result.status !== "unknown") memo.set(key, result);
    return result;
  };

  const result = search(root, maxPly, true);
  return { ...result, depthLimited:result.depthLimited === true, nodes, maxPly, solver: TSUME_SOLVER_NAME, version: TSUME_SOLVER_VERSION };
}

/** Exact shortest mate length by iterative deepening over attacker plies. */
export function solveTsumeIterative(sfenOrPosition, options = {}) {
  const root = typeof sfenOrPosition === "string" ? parsePosition(sfenOrPosition) : sfenOrPosition.clone();
  const maxPly = Math.max(1, Number(options.maxPly ?? 11));
  const limits = [];
  for (let ply = 1; ply <= maxPly; ply += 2) limits.push(ply);
  let totalNodes = 0, depthLimited = false;
  const searchMemo = options.searchMemo || new Map(), searchPreferred = options.searchPreferred || new Map();
  const deadline=Date.now()+Math.max(1,Number(options.timeoutMs??5000));
  for (const limit of limits) {
    const remainingMs=deadline-Date.now();
    if(remainingMs<=0)return {...unknown(totalNodes,"timeout"),exact:false};
    const result = solveTsume(root, { ...options, searchMemo, searchPreferred, maxPly: limit, timeoutMs:remainingMs, nodeLimit:Math.max(1,Number(options.nodeLimit??250000)-totalNodes), stopAtFirstMate: options.proofOnly === true });
    totalNodes += result.nodes || 0;
    depthLimited = result.depthLimited === true;
    if (result.status === "nomate" && !depthLimited) return { ...result, nodes:totalNodes, exact:true, testedPly:limit };
    if (result.status === "unknown") return { ...result, nodes: totalNodes, exact: false, testedPly: limit,
      reason: limit < maxPly ? `shorter-${result.reason || "unknown"}` : result.reason };
    if (result.status === "mate") return { ...result, nodes: totalNodes, distance: limit, maxPly, exact:true, testedPly:limit,
      complete:true, distanceExact:true, selection:"shortest-mate" };
  }
  return { status: "nomate", pv: [], nodes: totalNodes, maxPly, exact: true, testedPly: limits.at(-1) || 1,
    complete:true, distanceExact:true, depthLimited, selection:"no-checking-mate", solver: TSUME_SOLVER_NAME, version: TSUME_SOLVER_VERSION };
}

/** Exact comparison at a checked defender root; no search for a forced reply. */
export function solveTsumeDefense(sfenOrPosition, options = {}) {
  const deadline=Date.now()+Math.max(1,Number(options.timeoutMs??5000));
  const root=typeof sfenOrPosition==="string"?parsePosition(sfenOrPosition):sfenOrPosition.clone();
  const attacker=options.attacker,started=performance.now();
  if(root.color===attacker||!root.checked)throw new Error("Expected checked defender position");
  // 無駄合は玉方の応手にしない（判定できない合駒は応手として残す）
  const legal=listLegalMoves(root).filter((move)=>isUselessInterposition(root,move,attacker,(next)=>solveTsume(next,{...options,
    maxPly:Math.max(1,Number(options.maxPly??11)),timeoutMs:Math.max(1,deadline-Date.now()),stopAtFirstMate:true}).status)!==true);
  const legalGenerationMs=performance.now()-started;
  if(!legal.length)return {status:"mate",distance:0,pv:[],nodes:0,complete:true,distanceExact:true,selection:"terminal",legalGenerationMs,
    remainingHandPieces:handPieceTypes.reduce((count,type)=>count+root.hand(attacker).count(type),0)};
  if(legal.length===1)return {status:"forced",pv:[legal[0].usi],nodes:0,complete:true,distanceExact:false,selection:"forced-reply",legalGenerationMs};
  const replies=[];
  const searchMemo = options.searchMemo || new Map(), searchPreferred = options.searchPreferred || new Map();
  let nodes=0;
  const returnEscape = (reply) => ({status:"nomate",pv:reply.pv||[reply.move],nodes,complete:true,
    allRepliesComplete:false,distanceExact:true,depthLimited:false,selection:"escape",bestMoveCount:1,rootMoves:[reply],
    legalGenerationMs,solver:TSUME_SOLVER_NAME,version:TSUME_SOLVER_VERSION});
  // A completed finite-horizon refutation ends a missed puzzle attempt. It
  // proves survival of the scoring limit, not an unbounded escape or longest PV.
  const escapeWithinPly = Number(options.escapeWithinPly);
  if (Number.isInteger(escapeWithinPly) && escapeWithinPly >= 2 && escapeWithinPly <= options.maxPly) {
    for (const move of legal) {
      const remainingMs = deadline - Date.now(), remainingNodes = Number(options.nodeLimit ?? 250000) - nodes;
      if (remainingMs <= 0 || remainingNodes <= 0) break;
      const child = solveTsume(applyUsiMove(root, move.usi), {...options, searchMemo, searchPreferred,
        maxPly:escapeWithinPly - 1, timeoutMs:remainingMs, nodeLimit:remainingNodes, stopAtFirstMate:true});
      nodes += child.nodes || 0;
      if (child.status === "nomate" && child.complete === true) return {
        status:"nomate", pv:[move.usi, ...(child.pv || [])], nodes, complete:true,
        allRepliesComplete:false, distanceExact:false, depthLimited:child.depthLimited === true,
        selection:"bounded-escape", exactWithinLimit:true, survivesPly:escapeWithinPly,
        legalGenerationMs, solver:TSUME_SOLVER_NAME, version:TSUME_SOLVER_VERSION,
      };
      if (child.status === "unknown") break;
    }
  }
  for(const move of legal){
    const started=performance.now();
    const known=options.knownRootMoves?.find(item=>item.move===move.usi&&item.complete===true&&item.distanceExact===true
      && (item.status === "mate" || item.status === "nomate" && item.depthLimited === false));
    if(known){
      const reply={...known,reused:true,elapsedMs:performance.now()-started};
      if(reply.status==="nomate")return returnEscape(reply);
      replies.push(reply);continue;
    }
    const remainingMs=deadline-Date.now();
    let child=remainingMs<=0?unknown(0,"timeout"):solveTsumeIterative(applyUsiMove(root,move.usi),{
      ...options,searchMemo,searchPreferred,maxPly:options.maxPly-1,timeoutMs:remainingMs,nodeLimit:Math.max(1,Number(options.nodeLimit??250000)-nodes),proofOnly:true,
      preferredPv:options.preferredPv?.[0]===move.usi?options.preferredPv.slice(1):[],
    });
    if (child.status === "nomate" && child.depthLimited) child = {...child,...unknown(child.nodes,"depth-limit")};
    nodes+=child.nodes||0;
    const reply={move:move.usi,status:child.status,pv:[move.usi,...(child.pv||[])],distance:child.distance==null?undefined:1+child.distance,
      remainingHandPieces:child.remainingHandPieces,
      depthLimited:child.depthLimited,
      distanceExact:child.distanceExact===true,complete:child.complete===true,nodes:child.nodes||0,reason:child.reason||null,elapsedMs:performance.now()-started};
    if(reply.status==="nomate"&&reply.complete===true)return returnEscape(reply);
    replies.push(reply);
  }
  // A first-proof PV may spend extra attacker pieces. Resolve equal-length
  // replies with the full attacker choice before comparing hand remainders.
  const longest=Math.max(...replies.filter(reply=>reply.status==="mate").map(reply=>reply.distance??0));
  const tied=replies.filter(reply=>reply.status==="mate"&&reply.distance===longest);
  if(replies.every(reply=>reply.status==="mate")&&tied.length>1){
    const refined=[];
    for(const reply of tied){
      const remainingMs=deadline-Date.now(),remainingNodes=Number(options.nodeLimit??250000)-nodes;
      if(remainingMs<=0||remainingNodes<=0)break;
      const child=solveTsume(applyUsiMove(root,reply.move),{...options,maxPly:reply.distance-1,
        timeoutMs:remainingMs,nodeLimit:remainingNodes,stopAtFirstMate:false,
        preferredPv:reply.pv.slice(1)});
      nodes+=child.nodes||0;
      if(child.status!=="mate"||child.distance!==reply.distance-1||child.complete!==true)break;
      refined.push({...reply,pv:[reply.move,...child.pv],remainingHandPieces:child.remainingHandPieces,
        nodes:reply.nodes+(child.nodes||0)});
    }
    if(refined.length===tied.length)for(let index=0;index<tied.length;index+=1)replies[replies.indexOf(tied[index])]=refined[index];
  }
  return {...selectDefenderOutcome(replies,nodes),rootMoves:replies,legalGenerationMs,solver:TSUME_SOLVER_NAME,version:TSUME_SOLVER_VERSION};
}
