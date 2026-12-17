// 必死問題の量産: 「受け番で既に必死の局面T」を先に見つけ、攻方の最後の一手を戻した局面Pを問題候補にする逆算。
// Tの判定は1局面の検証で安く済み、Pの全着手分類（重い）はTが見つかったときだけ行う。
import { Color, Piece, Square, handPieceTypes } from 'tsshogi';
import { parsePosition, applyUsiMove, listLegalMoves } from './tsume-solver.mjs';
import { createHisshiVerifier, verifyHisshi, withRemainingDefenderHand } from './hisshi.mjs';

export const HISSHI_COMPOSE_VERSION = 3;
/** 作成中の速い予算と、保存前の最終検証の予算（問題データの budget に保存し、テストも同じ予算で再検証する） */
export const HISSHI_FAST_BUDGET = { timeoutMs: 400, totalMs: 2500, screenMs: 80, maxPly: 7, maxPlyLadder: [7], nodeLimit: 100000 };
export const HISSHI_FINAL_BUDGET = { timeoutMs: 4000, totalMs: 30000, screenMs: 300, maxPly: 7, maxPlyLadder: [7], nodeLimit: 600000 };

// 後手の囲い・玉形（左右反転は重複判定で同一視する）。駒の一部をランダムに残して戦いの後の形を作る。
export const CASTLES = {
  mino: 'K2b S3b G4a G5b N2a L1a P1c P2c P3c P4d',
  ginkan: 'K2b S2c G3b N2a L1a P1d P2d P3d P4c',
  yagura: 'K2b G3b S3c G4c N2a L1a P1c P2c P3d',
  anaguma: 'K1a L1b N2a S2b G3a G3b P1c P2c P3c',
  hashi: 'K1b L1a N2a G2b P1c P2c P1d',
  funa: 'K3b G4b S5b G6a L1a N2a P1c P2c P3c P4c',
  igyoku: 'K5a G4a G6a S4b S6b P4c P5c P6c',
  nakazumai: 'K5b G4b G6b S3b S7b P4c P5c P6c',
  kataMino: 'K3b S2b G4a G5b N2a L1a P1c P2c P3c P4c',
  takaMino: 'K2b S3b G3c G4b N2a L1a P1d P2c P3d P4d',
  kinmuso: 'K3b S4b G5b G6b L1a N2a P1c P2c P3c P4c P5c',
  gangi: 'K4b G5b S4c S5c G3b N2a L1a P1c P2c P3d P4d P5d',
  migigyoku: 'K2b G3b S2c G4b P1c P2d P3c',
};
const LETTER = { K: 'king', G: 'gold', S: 'silver', N: 'knight', L: 'lance', P: 'pawn', R: 'rook', B: 'bishop' };
const UNPROMOTE = { promPawn: 'pawn', promLance: 'lance', promKnight: 'knight', promSilver: 'silver', horse: 'bishop', dragon: 'rook' };
const ATTACKERS = ['gold', 'silver', 'dragon', 'horse', 'knight', 'lance', 'promPawn', 'gold', 'silver', 'dragon', 'horse', 'bishop', 'rook', 'pawn'];
const HAND = ['gold', 'silver', 'knight', 'pawn', 'lance', 'gold', 'silver'];

export function createRandom(seed) {
  let state = seed >>> 0;
  const next = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
  return { next, pick: (list) => list[Math.floor(next() * list.length)] };
}
const square = (text) => new Square(Number(text[0]), text.charCodeAt(1) - 96);
const distance = (a, b) => Math.max(Math.abs(a.file - b.file), Math.abs(a.rank - b.rank));

// 玉と大駒の間に受け駒を置き、ピンと別方向からの攻めを組み合わせる。
export function buildTacticalTarget(random) {
  const motif = random.pick(['pinned-dragon', 'pinned-horse', 'pincer']);
  const p = parsePosition('9/9/9/9/9/9/9/9/9 b - 1');
  const king = new Square(random.pick([1, 2, 3, 4, 5]), random.pick([1, 1, 2, 2, 3, 4]));
  const place = (df, dr, color, type) => {
    const at = new Square(king.file + df, king.rank + dr);
    if (at.valid && !p.board.at(at)) p.board.set(at, new Piece(color, type));
  };
  place(0, 0, Color.WHITE, 'king');
  if (motif === 'pincer') {
    for (const df of [-1, 1]) place(df * random.pick([1, 2]), random.pick([-1, 0, 1, 2]), Color.BLACK, random.pick(ATTACKERS));
    place(0, random.pick([-1, 1, 2]), Color.WHITE, random.pick(DEFENDER_ADD));
  } else {
    const [df, dr] = random.pick(motif === 'pinned-dragon' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 1], [-1, 1], [1, -1], [-1, -1]]);
    if (!new Square(king.file + 2 * df, king.rank + 2 * dr).valid) return null;
    place(df, dr, Color.WHITE, random.pick(DEFENDER_ADD));
    place(2 * df, 2 * dr, Color.BLACK, motif === 'pinned-dragon' ? 'dragon' : 'horse');
    place(-df, -dr, Color.BLACK, random.pick(ATTACKERS));
  }
  for (let i = random.pick([1, 2, 3]); i > 0; i--) {
    place(random.pick([-1, 0, 1]), random.pick([-1, 0, 1]), Color.WHITE, random.pick(DEFENDER_ADD));
  }
  place(random.pick([-2, -1, 0, 1, 2]), random.pick([-1, 0, 1, 2]), Color.BLACK, random.pick(ATTACKERS));
  for (let i = random.pick([0, 1, 1, 2]); i > 0; i--) p.hand(Color.BLACK).add(random.pick(HAND), 1);
  try { return { castle: motif, sfen: withRemainingDefenderHand(p.sfen), king }; } catch { return null; }
}

/** 受け番の必死候補T（先手番SFEN）を1つ作る。不正配置なら null。 */
export function buildTarget(random, options = {}) {
  const castle = random.pick(Object.keys(CASTLES)), keep = options.keep ?? 0.5;
  // 囲いを盤上で平行移動して玉の位置を変える（筋+0〜2、段+0〜1）。
  // 実測（2026-11-18）: 平行移動ありでは22分・6並列で必死形がほぼ見つからず採択0。既定は無効（HISSHI_SHIFT=1 で有効）。
  const shift = options.shift ?? process.env.HISSHI_SHIFT === '1';
  const shiftFile = shift ? Math.floor(random.next() * 3) : 0, shiftRank = shift ? Math.floor(random.next() * 2) : 0;
  const p = parsePosition('9/9/9/9/9/9/9/9/9 b - 1');
  let king = null;
  for (const part of CASTLES[castle].split(' ')) {
    const type = LETTER[part[0]], base = square(part.slice(1)), at = new Square(base.file + shiftFile, base.rank + shiftRank);
    if (!at.valid) continue;
    if (type === 'king') { king = at; p.board.set(at, new Piece(Color.WHITE, type)); }
    else if (random.next() < keep) p.board.set(at, new Piece(Color.WHITE, type));
  }
  for (let i = 2 + Math.floor(random.next() * 2); i > 0; i--) {
    const at = new Square(king.file + Math.floor(random.next() * 5) - 2, king.rank + Math.floor(random.next() * 4) - 1);
    if (at.valid && !p.board.at(at)) p.board.set(at, new Piece(Color.BLACK, random.pick(ATTACKERS)));
  }
  for (let i = Math.floor(random.next() * 2); i > 0; i--) p.hand(Color.BLACK).add(random.pick(HAND), 1);
  try { return { castle, sfen: withRemainingDefenderHand(p.sfen), king }; } catch { return null; }
}

/** 問題候補Pを直接作る（囲い多め・盤上の攻め駒1〜2枚・持駒1〜2枚。教材の典型に近い形）。 */
export function buildProblem(random, options = {}) {
  const castle = random.pick(Object.keys(CASTLES)), keep = options.keep ?? 0.65;
  const p = parsePosition('9/9/9/9/9/9/9/9/9 b - 1');
  let king = null;
  for (const part of CASTLES[castle].split(' ')) {
    const type = LETTER[part[0]], at = square(part.slice(1));
    if (type === 'king') { king = at; p.board.set(at, new Piece(Color.WHITE, type)); }
    else if (random.next() < keep) p.board.set(at, new Piece(Color.WHITE, type));
  }
  for (let i = 1 + Math.floor(random.next() * 2); i > 0; i--) {
    const at = new Square(king.file + Math.floor(random.next() * 7) - 3, king.rank + Math.floor(random.next() * 5) - 1);
    if (at.valid && !p.board.at(at)) p.board.set(at, new Piece(Color.BLACK, random.pick(ATTACKERS)));
  }
  for (let i = 1 + Math.floor(random.next() * 2); i > 0; i--) p.hand(Color.BLACK).add(random.pick(HAND), 1);
  try { return { castle, sfen: withRemainingDefenderHand(p.sfen), king }; } catch { return null; }
}

/** Pの全着手のうち、非王手で「指した後に threatPly 手以内の詰めろ」になり、受け番の必死判定(安い予算)も通る手。
 * 必死の詰めろはほぼ短いので、7手の不詰証明を全着手に払う全分類より先に、ここで候補の有無を安く判定する。 */
export function screenProblem(sfen, budget = {}) {
  const root = parsePosition(sfen), verifier = createHisshiVerifier({ timeoutMs: 250, nodeLimit: 50000, maxPly: 7, totalMs: 1e9, ...budget });
  verifier.reset();
  const quick = verifier.mate(root, 1);
  if (quick.status === 'mate') return { status: 'initial-mate', moves: [] };
  const moves = [], pending = [];
  for (const move of listLegalMoves(root)) {
    const after = applyUsiMove(root, move.usi);
    if (!after || after.checked) continue;
    verifier.reset(budget.threatMs ?? 60);
    if (verifier.mate(parsePosition(after.sfen.replace(' w ', ' b ')), budget.threatPly ?? 3).status !== 'mate') continue;
    verifier.reset(budget.positionMs ?? 300);
    const r = verifier.position(after);
    if (r.status === 'correct') moves.push(move.usi);
    else if (r.status === 'pending') pending.push(move.usi);
  }
  return { status: 'ok', moves, pending };
}

/** Tが受け番で必死か（詰めろ＋全応手で詰み）。安い予算で判定し、未確定は不成立扱い。 */
export function isTargetHisshi(sfen, budget = {}) {
  const verifier = createHisshiVerifier({ timeoutMs: 250, nodeLimit: 50000, maxPly: 7, totalMs: 300, ...budget });
  try {
    // 前段: 放置したら threatPly 手以内に詰むか（必死の詰めろはほぼ短い）。詰めろの無い局面の7手不詰証明を省く。
    const threat = verifier.mate(parsePosition(sfen), budget.threatPly ?? 3);
    if (threat.status !== 'mate') return 'no-threat';
    return verifier.position(parsePosition(sfen.replace(' b ', ' w '))).status;
  } catch { return 'error'; }
}

/** Tの玉の近く(距離2以内)の攻方の駒を1つ戻した局面P。戻し方は「持駒に戻す（駒打ち）」と「元の升へ戻す（成りを含む）」。 */
export function predecessors(sfen) {
  const target = parsePosition(sfen), king = target.board.findKing(Color.WHITE), result = [];
  const board = sfen.split(' ')[0];
  for (const at of Square.all) {
    const piece = target.board.at(at);
    if (!piece || piece.color !== Color.BLACK || distance(at, king) > 2) continue;
    if (handPieceTypes.includes(piece.type)) {
      const q = target.clone(); q.board.remove(at); q.hand(Color.BLACK).add(piece.type, 1);
      result.push({ sfen: q.sfen, move: `${PIECE_LETTER[piece.type]}*${at.usi}`, piece: piece.type, to: at.usi });
    }
    for (const origin of [piece.type, UNPROMOTE[piece.type]].filter(Boolean)) for (const from of Square.all) {
      if (target.board.at(from)) continue;
      const q = target.clone(); q.board.remove(at); q.board.set(from, new Piece(Color.BLACK, origin));
      const usi = `${from.usi}${at.usi}${origin !== piece.type ? '+' : ''}`, next = applyUsiMove(q, usi);
      if (next && next.sfen.split(' ')[0] === board) result.push({ sfen: q.sfen, move: usi, piece: piece.type, to: at.usi, from: from.usi });
    }
  }
  return result;
}
const PIECE_LETTER = { pawn: 'P', lance: 'L', knight: 'N', silver: 'S', gold: 'G', bishop: 'B', rook: 'R' };

const DEFENDER_ADD = ['gold', 'silver', 'pawn', 'knight', 'lance', 'gold', 'silver'];
/** 一手前Pが既に詰む・別解がある候補を修復する変異。正解手の駒と行き先には触れない。
 * 攻方の余分な駒（盤上・持駒）を1枚除く、玉の近くに受方の駒を1枚足す、受方の駒を1升動かす。 */
export function mutate(sfen, answer, random) {
  const p = parsePosition(sfen), king = p.board.findKing(Color.WHITE);
  const to = answer.replace('+', '').slice(-2), from = answer.includes('*') ? null : answer.slice(0, 2);
  const kind = random.next();
  if (kind < 0.4) {
    const options = [];
    for (const at of Square.all) { const piece = p.board.at(at); if (piece && piece.color === Color.BLACK && at.usi !== from) options.push(['board', at]); }
    const dropped = answer.includes('*') ? { P: 'pawn', L: 'lance', N: 'knight', S: 'silver', G: 'gold', B: 'bishop', R: 'rook' }[answer[0]] : null;
    for (const type of handPieceTypes) { const n = p.hand(Color.BLACK).count(type) - (type === dropped ? 1 : 0); if (n > 0) options.push(['hand', type]); }
    if (!options.length) return null;
    const [where, what] = random.pick(options);
    if (where === 'board') p.board.remove(what); else p.hand(Color.BLACK).reduce(what, 1);
  } else if (kind < 0.75) {
    const at = new Square(king.file + Math.floor(random.next() * 5) - 2, king.rank + Math.floor(random.next() * 4) - 1);
    if (!at.valid || p.board.at(at) || at.usi === to) return null;
    p.board.set(at, new Piece(Color.WHITE, random.pick(DEFENDER_ADD)));
  } else {
    const own = Square.all.filter((at) => { const piece = p.board.at(at); return piece && piece.color === Color.WHITE && piece.type !== 'king'; });
    if (!own.length) return null;
    const at = random.pick(own), dest = new Square(at.file + Math.floor(random.next() * 3) - 1, at.rank + Math.floor(random.next() * 3) - 1);
    if (!dest.valid || p.board.at(dest) || dest.usi === to) return null;
    const piece = p.board.at(at); p.board.remove(at); p.board.set(dest, piece);
  }
  try { return withRemainingDefenderHand(p.sfen); } catch { return null; }
}

/** 初形に maxPly 手以内の詰みがないことの確認。'none'（上限内に詰みなし）/'mate'/'unknown'。 */
export function initialMate(sfen, options = {}) {
  const verifier = createHisshiVerifier({ timeoutMs: options.timeoutMs ?? 1500, nodeLimit: options.nodeLimit ?? 300000, totalMs: options.timeoutMs ?? 1500 });
  const r = verifier.mate(parsePosition(sfen), options.maxPly ?? 9);
  return r.status === 'mate' ? 'mate' : r.status === 'unknown' && r.reason === 'depth-limit' || r.status === 'nomate' ? 'none' : 'unknown';
}

/** 出題に値するか（盤上4枚以上、玉方の盤上駒あり、受け2通り以上、3手以上の詰みを含む）。 */
export function meaningful(sfen, proof) {
  if (proof?.status !== 'accepted') return 'not-accepted';
  const p = parsePosition(sfen), pieces = Square.all.map((at) => p.board.at(at)).filter(Boolean);
  if (pieces.length < 4) return 'few-pieces';
  if (!pieces.some((piece) => piece.color === Color.WHITE && piece.type !== 'king')) return 'no-defender-piece';
  const answer = proof.answers[proof.correct[0]];
  if ((answer.branches?.length || 0) < 2) return 'few-defenses';
  if (!((answer.threat?.length || 0) >= 3 || answer.branches.some((branch) => branch.pv.length >= 3))) return 'short-mates';
  return null;
}

/** 駒を1枚ずつ除き、同じ正解の唯一解が保たれる限り削る（意味のない駒を残さない）。 */
export function reduceHisshi(sfen, proof, budget) {
  let root = parsePosition(sfen), current = proof; const removed = [];
  for (let changed = true; changed;) {
    changed = false;
    const options = [];
    for (const at of Square.all) { const piece = root.board.at(at); if (piece && piece.type !== 'king') { const q = root.clone(); q.board.remove(at); options.push([q, `board:${at.usi}`]); } }
    for (const type of handPieceTypes) if (root.hand(Color.BLACK).count(type)) { const q = root.clone(); q.hand(Color.BLACK).reduce(type, 1); options.push([q, `hand:${type}`]); }
    for (const [q, label] of options) {
      let next, nextSfen;
      try { nextSfen = withRemainingDefenderHand(q.sfen); next = verifyHisshi(nextSfen, budget); } catch { continue; }
      if (next.status === 'accepted' && next.correct[0] === current.correct[0] && !meaningful(nextSfen, next)) {
        root = parsePosition(nextSfen); current = next; removed.push(label); changed = true; break;
      }
    }
  }
  return { sfen: root.sfen, proof: current, removed };
}


/**
 * 3手必至（送りの手筋）の逆算（2026-11-27、docs/hisshi/scoring.md）。
 * 1手必死の問題Pの玉を、隣の空き升 s0 に戻し、Pで玉がいた升に攻方の持駒を捨てて王手する局面P'を作る。
 * P'で ▲(駒)打 △同玉 と進むとPになり、そこからPの正解手で必死になる。持駒を捨てて玉を必死の形へ「送る」手筋。
 * 王手で取らせる駒は、Pの玉の升から s0 に利く駒だけ。P'の成立（唯一の王手・全応手が詰みか1手必死）は
 * verifyHisshiIntroduction で確かめる。
 */
export function introductionCandidates(sfen) {
  const target = parsePosition(sfen), king = target.board.findKing(Color.WHITE), result = [];
  if (!king) return result;
  for (let df = -1; df <= 1; df += 1) for (let dr = -1; dr <= 1; dr += 1) {
    if (!df && !dr) continue;
    const file = king.file + df, rank = king.rank + dr;
    if (file < 1 || file > 9 || rank < 1 || rank > 9) continue;
    const origin = new Square(file, rank);
    if (target.board.at(origin)) continue;
    for (const type of ['gold', 'silver', 'rook', 'bishop', 'lance', 'knight', 'pawn']) {
      const q = target.clone();
      q.board.remove(king); q.board.set(origin, new Piece(Color.WHITE, 'king')); q.hand(Color.BLACK).add(type, 1);
      let before;
      try { before = parsePosition(withRemainingDefenderHand(q.sfen)); } catch { continue; }
      if (before.board.isChecked(Color.WHITE)) continue;
      const move = `${PIECE_LETTER[type]}*${king.usi}`, checked = applyUsiMove(before, move);
      if (!checked?.checked) continue;
      // 玉が取れる（紐が付いていない）捨て駒だけを候補にする
      const capture = applyUsiMove(checked, `${origin.usi}${king.usi}`);
      if (!capture) continue;
      result.push({ sfen: before.sfen, move, piece: type, origin: origin.usi });
    }
  }
  return result;
}
