// 作品（自作・自動作成）の検証。内部判定（必須条件・不要駒・格下げ）と、解析ソフトによる独立した照合をまとめる。
// 結果は作品ごとに版・解析ソフト・日時付きで保存し、条件や採点が変わったときに過去作品を再検証できるようにする。
//
// 不要駒の判定（docs/tsume-compose/README.md 条件10）:
//   盤上の駒（玉以外、攻方・玉方とも）を1枚ずつ外した局面を作る。攻方の駒を外した分は玉方の持駒に入る。
//   1. 内部判定: 外した局面がそのまま同じ手数の作品として成り立つ（唯一解・駒余りなし等）なら、その駒は不要駒。
//   2. 解析ソフト: 外した局面を約2秒ずつ解かせる。内部判定が「N手以内に詰まない」とした局面で解析ソフトが
//      N手以内の詰み筋を示したら、アプリの解図器（別実装）でも解く。解図器も詰みとすれば内部判定の誤りなので
//      不合格ではなく未完了にする。解析ソフトの読み筋は玉方の最善応手とは限らないので、それだけでは詰みの証明にしない。
//   玉方の駒を外すと余詰や早詰になるのは、その駒が余詰を防いでいる証拠であり、不要駒ではない。
//   解析ソフトの時間切れは不詰の証明ではないので、不要駒かどうかは内部判定（全応手の探索）で決める。
//
// 余詰・逃れの照合（2.1.0）: 本手順の各局面で解析ソフトを約2秒ずつ使う。
//   攻方の番（残り3手以上）: 本手順以外の王手をすべて指してみて、残り手数以内の詰み筋を探す。見つかれば
//     アプリの解図器で全応手を確かめ、詰めば余詰（不合格）、詰まなければ解析ソフトの読み違い、確定できなければ未完了。
//   玉方の番: すべての応手について、残り手数以内の詰み筋を探す。見つからなければ解図器で確かめ、
//     詰まなければ逃れ（不詰、不合格）。解図器が詰みとすれば内部判定どおり。
import { createMateWorker } from "./tsume-mate-engine-sync.mjs";
import { analyzeThreePly, buildPosition, isPlainCompose, needsComposeReview, pieceVariants, problemFromSfen, hasUnnecessaryPiece, pointsKey, routePlayable, scoreProblem, solutionRoute, toSfen, TSUME_COMPOSE_VERSION } from "./tsume-compose.mjs";
import { analyzeLong, scoreLong, TSUME_LONG_SCORE_VERSION, KEPT_DECOYS } from "./tsume-compose-long.mjs";
import { analyzeTechniques, multiPlyQuality, onePlyDifficulty, ONE_PLY_VERSION } from "./tsume-compose-techniques.mjs";
import { applyUsiMove, isTsumeMate, isUselessInterposition, listLegalMoves, parsePosition, solveTsume, solveTsumeIterative, validateMatePv } from "./tsume-solver.mjs";

/** 玉方の応手のうち無駄合を除いたもの（無駄合は玉方が指さず、手数にも数えない。解図器 2.0.0） */
function meaningfulReplies(position, remaining) {
  const attacker = position.color === "black" ? "white" : "black";
  return listLegalMoves(position).filter((reply) => isUselessInterposition(position, reply, attacker,
    (next) => solveTsume(next, { maxPly: Math.max(1, remaining), stopAtFirstMate: true, timeoutMs: 3000, nodeLimit: 1_000_000 }).status) !== true);
}

// 2.5.0（2026-11-27）: 無駄合を玉方の応手から除く・紛れを作る玉方の駒を不要駒としない（KEPT_DECOYS 枚まで）
export const COMPOSE_VERIFY_VERSION = "2.5.0";
export const COMPOSE_PLIES = [1, 3, 5, 7, 9, 11, 13];
// 完全性ルールの版は、採点・生成方法の版（TSUME_COMPOSE_VERSION 等）と分離する（2026-12-14）。
// 採点や候補づくりを変えても詰みの完全性ルール自体が変わっていなければ、全問のエンジン再検証（recheck）は走らせない。
// 2026-12-13 に同じ完全性ルールのまま "2.0.0" / "2.0.0-one.3" で検証された作品も同等版として扱う。
export const TSUME_THREE_RULE_VERSION = "1.7.1";
export const TSUME_LONG_RULE_VERSION = "1.8.1";
export const ruleVersionFor = (ply) => ply === 1 ? `${TSUME_LONG_RULE_VERSION}-one.${ONE_PLY_VERSION}` : ply === 3 ? TSUME_THREE_RULE_VERSION : TSUME_LONG_RULE_VERSION;
export const ruleVersionsFor = (ply) => ply === 1
  ? [ruleVersionFor(1), `2.0.0-one.${ONE_PLY_VERSION}`]
  : ply === 3 ? [TSUME_THREE_RULE_VERSION, "2.0.0"] : [TSUME_LONG_RULE_VERSION, "2.0.0"];
export const isCurrentRuleVersion = (ply, version) => Boolean(version) && ruleVersionsFor(ply).includes(version);
export const scoreVersionFor = (ply) => ply >= 5 ? TSUME_LONG_SCORE_VERSION : ply === 3 ? TSUME_COMPOSE_VERSION : ruleVersionFor(ply);
export const minimumPieces = (ply) => ply === 3 ? 7 : ply === 5 ? 6 : ply === 1 ? 5 : 0;
const NO_MATE = new Set(["no-mate", "no-mate-in-3", "no-check"]);
const KAN = "〇一二三四五六七八九";
const DEGRADE_BUDGET_MS = 45_000;
export const squareName = (at) => { const [file, rank] = at.split(",").map(Number); return `${file}${KAN[rank]}`; };

/** 保存SFENにある攻方玉の位置（[筋, 段]）。なければ null */
export function attackerKingSpot(sfen) {
  const rows = String(sfen).split(" ")[0].split("/");
  for (let rank = 1; rank <= rows.length; rank += 1) {
    let file = 9;
    for (let i = 0; i < rows[rank - 1].length; i += 1) {
      const ch = rows[rank - 1][i];
      if (/\d/.test(ch)) { file -= Number(ch); continue; }
      if (ch === "+") i += 1;
      else if (ch === "K") return [file, rank];
      file -= 1;
    }
  }
  return null;
}

const analyzerFor = (ply, nodeLimit) => (position, details = true) => ply === 3 ? analyzeThreePly(position, { details }) : analyzeLong(position, ply, { nodeLimit });

/** 内部判定（同期・重い）。ワーカーで呼ぶ。 */
export function inspectComposition({ sfen, solution = [], ply, nodeLimit = 300_000 }) {
  const problem = problemFromSfen(sfen), position = buildPosition(problem);
  if (!position) return { ok: false, reason: "illegal", pieces: [], degradable: [] };
  const analyze = analyzerFor(ply, nodeLimit);
  const full = analyze(position);
  if (!full.ok && ["node-limit", "timeout"].includes(full.reason)) return { ok: false, incomplete: true, reason: full.reason, pieces: [], degradable: [] };
  const moves = full.ok ? (ply === 3 ? [full.first, full.reply, full.final] : full.moves) : [];
  const sameLine = full.ok && (!solution.length || full.pv.join(" ") === solution.join(" ")
    || (ply >= 5 && solution.length === full.pv.length && solution.slice(0, -1).every((move, i) => move === full.pv[i]) && full.finalMoves.includes(solution.at(-1))));
  const plain = ply > 1 && full.ok && isPlainCompose(sfen, full.pv);
  const king = attackerKingSpot(sfen), options = king ? { attackerKing: king } : {};
  const variant = (next, { confirm = true } = {}) => {
    const reduced = buildPosition(next);
    if (!reduced) return { holds: false, reason: "illegal", sfen: null };
    const result = analyze(reduced, false), sfen = toSfen(next, options);
    // 「詰まない」とした局面は、アプリの解図器でも確かめておく（解析ソフトとの照合に使う）
    let solver = null;
    if (confirm && !result.ok && NO_MATE.has(result.reason)) {
      try { const solved = solveTsumeIterative(sfen, { maxPly: ply, timeoutMs: 3000, nodeLimit: 1_000_000 }); solver = { status: solved.status, distance: solved.distance ?? null }; }
      catch { solver = { status: "unknown", distance: null }; }
    }
    return { holds: result.ok === true, reason: result.ok ? null : result.reason, pv: result.pv || [], sfen, solver };
  };
  const pieces = [], degradable = [];
  for (const [at, piece] of problem.board) {
    if (piece === "k") continue;
    const next = { board: new Map(problem.board), hand: problem.hand };
    next.board.delete(at);
    pieces.push({ square: at, name: squareName(at), piece, side: piece === piece.toLowerCase() ? "defender" : "attacker", ...variant(next) });
  }
  // 紛れを作る玉方の駒（除いても詰むが、除くと同じ本手順で紛れの採点が下がる）は KEPT_DECOYS 枚まで不要駒としない（作成時の整えと同じ基準）
  if (full.ok && ply === 1) {
    const base = onePlyDifficulty(sfen, full.pv);
    for (const item of pieces) {
      if (item.holds && item.pv[0] === full.pv[0] && onePlyDifficulty(item.sfen, item.pv) < base) item.decoy = true;
    }
  }
  if (full.ok && ply >= 5) {
    const base = multiPlyQuality(sfen, full.pv).score;
    for (const item of pieces) {
      if (pieces.filter((piece) => piece.decoy).length >= KEPT_DECOYS) break;
      if (item.holds && item.side === "defender" && item.pv.join(" ") === full.pv.join(" ") && multiPlyQuality(item.sfen, item.pv).score < base) item.decoy = true;
    }
  }
  // 格下げ: 成駒→元の駒・金で同じ手数が成り立つ、または、より弱い駒（持駒を含む）で同じ詰み筋が成り立つなら、その駒は強すぎる。
  // 1枚の駒につき、成り立つうちで最も弱い候補を1件だけ挙げる。作成時の仕上げで格下げ済みのため、ここは確認であり、
  // 検証全体がワーカーの時間上限を超えないよう DEGRADE_BUDGET_MS で打ち切る（打ち切りは不合格にせず degradeChecked=false で残す）。
  // より弱い駒は、採点の内訳（盤面の形・紛れ・手順の妙など全項目）が同じで、替えても不要駒が出ないときだけ挙げる。
  // 採点が変わる駒は作品上の役割がある駒として残す（既存作品の見直しと同じ基準、2026-11-21）。
  let degradeChecked = true;
  const quality = full.ok ? (ply === 3 ? scoreProblem(problem, full) : scoreLong(problem, full, sfen)) : null;
  const reason = !full.ok ? full.reason : !sameLine ? "solution-mismatch" : plain ? "plain-line" : null;
  // 他の理由で不合格の局面は、格下げを調べない（時間の節約）
  if (!reason) {
    const flagged = new Set(), started = Date.now();
    for (const item of pieceVariants(problem)) {
      if (Date.now() - started > DEGRADE_BUDGET_MS) { degradeChecked = false; break; }
      const id = `${item.at}:${item.from}`;
      if (flagged.has(id) || (item.weak && !routePlayable(item, full.pv, options))) continue;
      const position = buildPosition(item.problem);
      const result = position ? analyze(position, false) : { ok: false };
      if (!result.ok || (item.weak && solutionRoute(result.pv) !== solutionRoute(full.pv))) continue;
      // 既存作品の見直しと同じ基準: 採点の内訳が全項目同じで、替えても不要駒が出ないときだけ「格下げできる」とする
      if (item.weak) {
        const variantQuality = ply === 3 ? scoreProblem(item.problem, analyzeThreePly(position)) : scoreLong(item.problem, result, ply === 1 ? toSfen(item.problem, options) : undefined);
        if (pointsKey(variantQuality.points) !== pointsKey(quality.points)) continue;
        if (hasUnnecessaryPiece(item.problem, (next) => analyze(next, false))) continue;
      }
      flagged.add(id);
      degradable.push({ square: item.at, name: item.at === "hand" ? "持駒" : squareName(item.at), piece: item.from, to: item.to });
    }
  }
  return { ok: !reason, reason, pv: full.pv || [], condition7Review: Boolean(full.condition7Review),
    condition15Review: full.ok ? needsComposeReview(moves) : false, quality, pieceCount: quality?.pieces ?? null, pieces, degradable, degradeChecked };
}

/** 解図器での確認（ワーカーで呼ぶ）。mode=solve: 攻方番の局面 / mode=cook: 攻方番の局面で move を指した後の全応手 */
export function confirmWithSolver({ mode, sfen, move, maxPly }) {
  const status = (result, limit) => result.status === "mate" && result.distance <= limit ? "mate" : result.status === "nomate" ? "nomate" : "unknown";
  const root = parsePosition(sfen);
  if (mode === "solve") { const result = solveTsumeIterative(root, { maxPly, timeoutMs: 5000, nodeLimit: 2_000_000 }); return { status: status(result, maxPly), distance: result.distance ?? null }; }
  const next = applyUsiMove(root, move);
  if (!next) return { status: "nomate", distance: null };
  if (isTsumeMate(next)) return { status: "mate", distance: 1 };
  const replies = meaningfulReplies(next, maxPly - 1);
  if (!replies.length) return { status: next.checked ? "mate" : "nomate", distance: 1 };
  let longest = 0;
  for (const reply of replies) {
    const after = applyUsiMove(next, reply.usi);
    const solved = solveTsumeIterative(after, { maxPly: maxPly - 2, timeoutMs: 3000, nodeLimit: 1_000_000 }), result = status(solved, maxPly - 2);
    if (result !== "mate") return { status: result, distance: null, reply: reply.usi };
    longest = Math.max(longest, solved.distance + 2);
  }
  return { status: longest <= maxPly ? "mate" : "nomate", distance: longest };
}

/** 本手順に沿って、解析ソフトで余詰（攻方の別の王手）と逃れ（玉方の応手）を調べる */
async function probeMainLine({ sfen, pv, ply, engineSolve, timeoutMs, signal, confirm }) {
  const cooks = [], escapes = [];
  let position = parsePosition(sfen), probes = 0;
  for (let i = 0; i < pv.length - 1; i += 1) {
    const remaining = ply - i;
    if (i % 2 === 0) {
      for (const move of remaining >= 3 ? listLegalMoves(position, true) : []) {
        if (move.usi === pv[i]) continue;
        const next = applyUsiMove(position, move.usi);
        const mated = next ? isTsumeMate(next) : false;
        if (!next || (move.usi.startsWith("P*") && mated)) continue;
        // 指した時点で詰む別の王手（早詰。無駄合しか応手がない場合を含む）は解析ソフトに聞くまでもない
        const engine = mated ? { mate: true, distance: 0 } : await probe(engineSolve, next.sfen, remaining - 1, timeoutMs, signal);
        if (!mated) probes += 1;
        if (engine.fatal) return { fatal: true };
        if (!engine.mate) continue;
        const solver = await confirm({ mode: "cook", sfen: position.sfen, move: move.usi, maxPly: remaining });
        cooks.push({ ply: i + 1, move: move.usi, engineDistance: engine.distance + 1, solver: solver.status || "unknown", solverDistance: solver.distance ?? null });
      }
    } else {
      for (const reply of meaningfulReplies(position, remaining)) {
        const next = applyUsiMove(position, reply.usi);
        if (!next) continue;
        const engine = await probe(engineSolve, next.sfen, remaining - 1, timeoutMs, signal); probes += 1;
        if (engine.fatal) return { fatal: true };
        if (engine.mate) continue;
        const solver = await confirm({ mode: "solve", sfen: next.sfen, maxPly: remaining - 1 });
        escapes.push({ ply: i + 1, move: reply.usi, engineError: engine.error || null, solver: solver.status || "unknown" });
      }
    }
    position = applyUsiMove(position, pv[i]);
    if (!position) break;
  }
  return { probes, cooks, escapes };
}

export function runInspectWorker(input, { timeoutMs = input.ply <= 5 ? 90_000 : 240_000, signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = createMateWorker(new URL("../workers/tsume-compose-verify-worker.mjs", import.meta.url), { workerData: input });
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      void worker.terminate();
    };
    const abort = () => { cleanup(); reject(signal.reason); };
    const done = (result) => { cleanup(); resolve(result); };
    const timer = setTimeout(() => done({ ok: false, reason: "timeout", incomplete: true }), timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    worker.once("message", done);
    worker.once("error", (error) => done({ ok: false, reason: "worker-error", message: error.message, incomplete: true }));
  });
}

const approved = (approval, sfen, solution) => approval?.sfen === sfen && JSON.stringify(approval?.solution) === JSON.stringify(solution);

/**
 * 解析ソフトで1局面を解く。engineSolve({ sfen, maxPly, timeoutMs }) は読み筋を返す。
 * 読み筋は必ず合法手・王手・詰みの確認（validateMatePv）を通してから使う。
 */
async function probe(engineSolve, sfen, maxPly, timeoutMs, signal) {
  signal?.throwIfAborted();
  // 1手詰の確認は解図器（内部判定とは別実装）で王手を全部指してみれば確定する。解析ソフトは「詰まない」を時間切れでしか
  // 返せず、毎回約2秒待っていた（作成記録 11-24〜25: 1手の確認の「不明」474回、約0.25時間）。
  if (maxPly <= 1) {
    const position = parsePosition(sfen), solved = position ? solveTsumeIterative(position, { maxPly: 1, timeoutMs: 1000, nodeLimit: 100_000 }) : null;
    const checked = solved?.status === "mate" ? validateMatePv(sfen, solved.pv || [], { attacker: "black", maxPly: 1 }) : { valid: false };
    if (solved && ["mate", "nomate"].includes(solved.status)) return { mate: checked.valid, distance: checked.valid ? checked.distance : null, pv: checked.valid ? checked.pv : [], engine: "solver", engineVersion: null };
  }
  try {
    const result = await engineSolve({ sfen, maxPly, timeoutMs, signal });
    const checked = validateMatePv(sfen, result?.pv || [], { attacker: "black", maxPly });
    return { mate: checked.valid, distance: checked.valid ? checked.distance : null, pv: checked.valid ? checked.pv : [], engine: result?.engineName || null, engineVersion: result?.engineVersion || null };
  } catch (error) {
    if (error?.name === "AbortError" || signal?.aborted) throw error;
    return { mate: false, error: error?.code || "engine-error", fatal: ["ENGINE_DISCONNECTED", "ENGINE_UNAVAILABLE"].includes(error?.code) };
  }
}

/** 前回の検証が「本手順の照合だけが合わなかった」もので、同じ局面・手順・版か（照合だけのやり直しに使える） */
export function lineOnlyRetry(previous, { sfen, solution = [], ply }) {
  return Boolean(previous && previous.status === "incomplete" && !(previous.failures || []).length
    && (previous.pending || []).length === 1 && previous.pending[0] === "engine-line-mismatch"
    && previous.verifyVersion === COMPOSE_VERIFY_VERSION && isCurrentRuleVersion(ply, previous.ruleVersion) && previous.ply === ply
    && (ply < 5 || previous.scoreVersion === scoreVersionFor(ply))
    && previous.sfen === sfen && JSON.stringify(previous.solution || []) === JSON.stringify(solution)
    && previous.internal?.pv?.length && previous.pieces && previous.mainLine);
}

/**
 * 作品を検証する。status は checked（合格）/ failed（必須条件を満たさない）/ incomplete（確認できない）。
 * failed と incomplete を区別し、時間切れや解析ソフト停止を不合格として扱わない。
 */
export async function verifyComposition({ sfen, solution = [], ply, approvals = {} }, { engineSolve, inspect = runInspectWorker, confirm = (input) => runInspectWorker({ ...input, confirmMode: input.mode, mode: "confirm" }, { timeoutMs: 60_000 }), pieceTimeoutMs = 2000, lineTimeoutMs = 20_000, nodeLimit = 300_000, signal, previous = null } = {}) {
  const startedAt = Date.now();
  const base = { verifyVersion: COMPOSE_VERIFY_VERSION, ruleVersion: ruleVersionFor(ply), scoreVersion: scoreVersionFor(ply), ply,
    method: { unnecessaryPieces: "remove-each-board-piece", cooks: "engine-each-check-on-main-line", escapes: "engine-each-reply-on-main-line", pieceTimeoutMs, lineTimeoutMs } };
  const done = (status, extra) => ({ ...base, status, ...extra, elapsedMs: Date.now() - startedAt, checkedAt: new Date().toISOString(),
    message: extra.message || { checked: "必須条件・不要駒・解析ソフトの照合をすべて確認しました。", failed: "必須条件を満たしません。", incomplete: "確認できない項目があります。" }[status] });
  if (!COMPOSE_PLIES.includes(ply)) return done("failed", { failures: ["invalid-ply"], message: "手数が不正です。" });
  signal?.throwIfAborted();
  // 本手順の照合だけが合わなかった前回の結果があれば、照合だけをやり直す（不要駒・余詰め・逃れの確認は前回の結果を使う）。
  // 作成記録（11-12〜21）では、照合が合わなかった50局面のうち、やり直して決着した36局面はすべて合格（不合格0）で、
  // 原因は解析ソフトの時間不足だった。検証全体のやり直しは長手数で1回2〜5分かかっていた。
  if (lineOnlyRetry(previous, { sfen, solution, ply }) && engineSolve) {
    const matches = (result) => result.mate && result.distance === ply && result.pv[0] === previous.internal.pv[0];
    let line = await probe(engineSolve, sfen, ply, lineTimeoutMs, signal);
    if (!line.fatal && !matches(line)) line = await probe(engineSolve, sfen, ply, lineTimeoutMs * 4, signal);
    if (line.fatal) return done("incomplete", { failures: [], pending: ["engine-unavailable"], internal: previous.internal, message: "解析ソフトが接続されていません。" });
    const lineValid = matches(line);
    const engine = { name: line.engine, version: line.engineVersion, line: { mate: line.mate, distance: line.distance, pv: line.pv, error: line.error || null } };
    const pending = lineValid ? [] : [line.error ? "engine-timeout" : "engine-line-mismatch"];
    return done(pending.length ? "incomplete" : "checked", { failures: [], pending, review: previous.review, internal: previous.internal, engine, lineValid,
      pieces: previous.pieces, mainLine: previous.mainLine, lineOnly: true, ...(pending.length ? { message: `確認できない項目があります（${pending.join("・")}）。` } : {}) });
  }
  const internal = await inspect({ sfen, solution, ply, nodeLimit });
  signal?.throwIfAborted();
  if (internal.incomplete) return done("incomplete", { failures: [], pending: [internal.reason], internal });
  const failures = [];
  if (!internal.ok) failures.push(internal.reason);
  const unnecessary = (internal.pieces || []).filter((piece) => piece.holds && !piece.decoy);
  if (unnecessary.length) failures.push("unnecessary-piece");
  if (internal.degradable?.length) failures.push("degradable-piece");
  if (internal.ok && internal.pieceCount < minimumPieces(ply)) failures.push("too-few-pieces");
  if (internal.ok && ply >= 3 && analyzeTechniques(sfen, internal.pv).score === 0) failures.push("no-technique");
  const summary = { pv: internal.pv, quality: internal.quality, condition7Review: internal.condition7Review, condition15Review: internal.condition15Review,
    unnecessaryPieces: unnecessary.map(({ name, piece, side }) => ({ name, piece, side })), degradable: internal.degradable || [], degradeChecked: internal.degradeChecked !== false };
  if (failures.length) return done("failed", { failures, ...(failures.includes("no-technique") ? { reason: "no-technique" } : {}), pending: [], internal: summary, pieces: (internal.pieces || []).map(({ sfen: _sfen, pv: _pv, ...piece }) => piece),
    message: `必須条件を満たしません（${failures.join("・")}）。` });
  const pending = [];
  if ((internal.pieces || []).some(piece => ["node-limit", "timeout"].includes(piece.reason))) pending.push("piece-analysis-incomplete");
  const review = { condition7: internal.condition7Review && !approved(approvals.condition7, sfen, internal.pv), condition15: internal.condition15Review && !approved(approvals.condition15, sfen, internal.pv) };
  if (review.condition7) pending.push("condition7-review");
  if (review.condition15) pending.push("condition15-review");
  if (!engineSolve) return done("incomplete", { failures, pending: [...pending, "engine-unavailable"], internal: summary, message: "解析ソフトが接続されていません。" });
  const matches = (result) => result.mate && result.distance === ply && result.pv[0] === internal.pv[0];
  let line = await probe(engineSolve, sfen, ply, lineTimeoutMs, signal);
  // 作成記録（11-14〜11-18）では、本手順の照合が合わなかった24局面のうち22局面が、時間を延ばした再検証で合格した（残り2局面は未決着）。
  // 失敗しやすいのは解析ソフトの時間不足なので、検証全体をやり直す前に、本手順の照合だけを4倍の時間でその場でやり直す。
  if (!line.fatal && !matches(line)) line = await probe(engineSolve, sfen, ply, lineTimeoutMs * 4, signal);
  if (line.fatal) return done("incomplete", { failures, pending: [...pending, "engine-unavailable"], internal: summary, message: "解析ソフトが接続されていません。" });
  const lineValid = matches(line);
  if (!lineValid) pending.push(line.error ? "engine-timeout" : "engine-line-mismatch");
  const pieces = [];
  for (const piece of internal.pieces || []) {
    const engine = piece.sfen ? await probe(engineSolve, piece.sfen, ply, pieceTimeoutMs, signal) : { mate: false, error: "illegal" };
    if (engine.fatal) return done("incomplete", { failures, pending: [...pending, "engine-unavailable"], internal: summary, message: "解析ソフトが停止しました。" });
    // 内部判定「詰まない」に対し、解図器が詰みとする、または解析ソフトが詰み筋を示し解図器が確定できない場合は食い違い。
    const solverMate = piece.solver?.status === "mate" && piece.solver.distance <= ply, solverUnsure = piece.solver && !["mate", "nomate"].includes(piece.solver.status);
    const conflict = NO_MATE.has(piece.reason) && (solverMate || (engine.mate && engine.distance <= ply && solverUnsure));
    pieces.push({ square: piece.square, name: piece.name, piece: piece.piece, side: piece.side, holds: piece.holds, reason: piece.reason, solver: piece.solver || null,
      engine: { mate: engine.mate, distance: engine.distance, error: engine.error || null }, conflict });
  }
  if (pieces.some((piece) => piece.conflict)) pending.push("engine-conflict");
  const mainLine = await probeMainLine({ sfen, pv: internal.pv, ply, engineSolve, timeoutMs: pieceTimeoutMs, signal, confirm });
  if (mainLine.fatal) return done("incomplete", { failures, pending: [...pending, "engine-unavailable"], internal: summary, message: "解析ソフトが停止しました。" });
  if (mainLine.cooks.some((item) => item.solver === "mate")) failures.push("engine-cook");
  if (mainLine.escapes.some((item) => item.solver === "nomate")) failures.push("engine-escape");
  if (mainLine.cooks.some((item) => item.solver === "unknown") && !pending.includes("engine-conflict")) pending.push("engine-conflict");
  const engine = { name: line.engine, version: line.engineVersion, line: { mate: line.mate, distance: line.distance, pv: line.pv, error: line.error || null } };
  if (failures.length) return done("failed", { failures, pending, review, internal: summary, engine, lineValid, pieces, mainLine,
    message: `必須条件を満たしません（${failures.join("・")}）。` });
  return done(pending.length ? "incomplete" : "checked", { failures, pending, review, internal: summary, engine, lineValid, pieces, mainLine,
    ...(pending.length ? { message: `確認できない項目があります（${pending.join("・")}）。` } : {}) });
}
