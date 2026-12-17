import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { Move, Position, RecordFormatType, detectRecordFormat, importKIF, importKI2 } from "tsshogi";
import { kifuOutcome } from "./kifu-result.ts";
import { scoreStrengthLoss } from "./kifu-strength-report.ts";
import { winRate } from "./koushu.mjs";
import { playerSide, splitPlayerNames } from "./next-move.mjs";
import { listLegalMoves, validatePosition } from "./tsume-solver.mjs";

export const KIFU_STRENGTH_ANALYSIS_VERSION = 1;
export const KIFU_STRENGTH_METRICS_VERSION = 4;
export const KIFU_STRENGTH_SETTINGS = { durationMs: 3000, multiPv: 1 };
const swingThreshold = 15;
const initialPosition = new Position().sfen;
const boardKey = sfen => sfen.split(/\s+/).slice(0, 3).join(" ");
const sha = value => createHash("sha256").update(value).digest("hex");

function header(text, names) {
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:手数\s*-|[▲△☗☖]|[0-9]+\s+)/.test(line)) break;
    const match = line.match(/^\s*([^：:]+)[：:]\s*(.*?)\s*$/);
    if (match && names.includes(match[1].trim())) return match[2];
  }
  return "";
}

export function strengthTimeControl(text) {
  const limit = header(text, ["持ち時間"]).normalize("NFKC");
  const byoyomi = header(text, ["秒読み"]).normalize("NFKC");
  const tournament = header(text, ["棋戦"]).normalize("NFKC");
  const value = limit || tournament.match(/(?:\(|（|\s)(\d+(?:時間|分|秒)(?:切れ負け|\s*\+\s*\d+秒))(?=\)|）|\s|$)/)?.[1] || "";
  const match = value.replace(/\s/g, "").match(/^(?:(\d+)時間)?(?:(\d+)分)?(?:(\d+)秒)?(?:(切れ負け)|\+(\d+)秒(?:の)?(加算|追加|秒読み)?)?$/);
  if (!match || !match.slice(1, 4).some(part => part !== undefined)) return { key: "unknown", label: "不明", seconds: null };
  const seconds = Number(match[1] || 0) * 3600 + Number(match[2] || 0) * 60 + Number(match[3] || 0);
  const explicitByoyomi = byoyomi.match(/^(\d+)\s*秒$/)?.[1];
  const extra = match[5] ?? explicitByoyomi;
  const suffix = match[6] === "追加" ? "加算" : match[6];
  const style = match[4] || (extra !== undefined ? suffix || (explicitByoyomi ? "秒読み" : "+") : "");
  const time = seconds % 60 === 0 ? `${seconds / 60}分` : `${seconds}秒`;
  const label = style === "切れ負け" ? `${time}切れ負け` : extra === undefined ? time : `${time}＋${extra}秒${style === "+" ? "" : style}`;
  return { key: `${seconds}:${style}:${extra ?? ""}`, label, seconds };
}

function gameDate(text) {
  const value = header(text, ["開始日時", "開始日", "対局日"]).normalize("NFKC");
  const match = value.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?(?:(?:T|\s+)(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(value => Number(value || 0));
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(utc);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day && hour < 24 && minute < 60 && second < 60 ? utc - 9 * 3600_000 : null;
}

function replay(initial, moves, expected = []) {
  const position = Position.newBySFEN(initial);
  if (!position || !validatePosition(position) || !moves.length) return null;
  const start = position.getSFEN(1);
  const positions = [start];
  for (const [index, usi] of moves.entries()) {
    const move = position.createMoveByUSI(usi);
    if (!move || move.usi !== usi || !position.doMove(move)) return null;
    const sfen = position.getSFEN(index + 2);
    if (expected[index] && boardKey(expected[index]) !== boardKey(sfen)) return null;
    positions.push(sfen);
  }
  return { start, moves, positions };
}

function prepareGame(game) {
  const text = String(game.text || "").trim();
  let mainline;
  if (game.positions?.length) {
    const last = game.positions.at(-1);
    const played = game.positions.slice(1, last.moveUsi ? undefined : -1);
    if (played.every(position => position.moveUsi)) mainline = replay(game.positions[0].sfen, played.map(position => position.moveUsi), played.map(position => position.sfen));
  }
  if (!mainline && text) {
    const record = detectRecordFormat(text) === RecordFormatType.KI2 ? importKI2(text) : importKIF(text);
    if (!(record instanceof Error)) {
      record.goto(0);
      mainline = replay(record.position.sfen, record.moves.slice(1).filter(node => node.move instanceof Move).map(node => node.move.usi));
    }
  }
  const date = gameDate(text);
  const time = strengthTimeControl(text);
  const revision = mainline ? sha(`${mainline.start}|${mainline.moves.join(" ")}`) : sha(text);
  const outcome = kifuOutcome(text, game.positions);
  const blackName = game.blackName || header(text, ["先手", "下手"]);
  const whiteName = game.whiteName || header(text, ["後手", "上手"]);
  return { game, mainline, date, time, revision, outcome, blackName, whiteName, hirate: mainline?.start === initialPosition };
}

const phaseIndex = ply => ply <= 30 ? 0 : ply <= 79 ? 1 : 2;
const freshMoves = () => ({ moves: 0, bad: 0, loss: 0 });
const freshSide = () => ({ phases: Array.from({ length: 3 }, freshMoves), phaseQuality: Array.from({ length: 3 }, () => ({ points: 0, moves: 0 })), punish: [0, 0], led: false, fellBehind: false, recovered: false });
function percent(row, side) {
  if (row?.score?.type !== "cp") return null;
  return 100 * winRate((side === "black" ? 1 : -1) * row.score.value);
}

function moveQuality(before, after, played, side, phase) {
  if (!(before?.choices > 1) || !before.score || (!after?.score && after?.terminal !== "checkmate")) return null;
  const sign = side === "black" ? 1 : -1;
  const beforeValue = before.score.value * sign;
  const afterValue = (after.score?.value ?? 0) * sign;
  if (before.score.type === "mate" && beforeValue < 0) return null;
  if (before.bestMove === played) return 100;
  const winsAfter = after.terminal === "checkmate" || (after.score.type === "mate" && afterValue > 0);
  if (winsAfter) return 100;
  if (before.score.type === "mate" || after.score.type === "mate") return 0;
  return scoreStrengthLoss(beforeValue - afterValue, phase);
}

export function measureKifuStrength(mainline, rows) {
  const bySide = { black: freshSide(), white: freshSide() };
  for (let index = 0; index < mainline.moves.length; index += 1) {
    const side = mainline.positions[index].split(" ")[1] === "b" ? "black" : "white";
    const own = bySide[side];
    const phase = phaseIndex(index + 1);
    const quality = moveQuality(rows[index], rows[index + 1], mainline.moves[index], side, phase);
    if (quality !== null) {
      own.phaseQuality[phase].points += quality;
      own.phaseQuality[phase].moves += 1;
    }
    const before = percent(rows[index], side), after = percent(rows[index + 1], side);
    if (before === null) continue;
    if (before >= 80) own.led = true;
    if (before <= 20) own.fellBehind = true;
    if (own.fellBehind && before >= 40) own.recovered = true;
    if (after === null) continue;
    if (rows[index].choices > 1) {
      const totals = own.phases[phase];
      const loss = rows[index].bestMove === mainline.moves[index] ? 0 : Math.max(0, before - after);
      totals.moves += 1;
      totals.bad += Number(loss >= swingThreshold);
      totals.loss += loss;
    }
    if (index > 0) {
      const prior = percent(rows[index - 1], side);
      if (prior !== null && before - prior >= swingThreshold && rows[index - 1].bestMove !== mainline.moves[index - 1]) {
        own.punish[1] += 1;
        own.punish[0] += Number(after >= prior + 0.8 * (before - prior));
      }
    }
  }
  return bySide;
}

export class KifuStrengthStore {
  constructor(file) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kifu_strength_games (
        id TEXT PRIMARY KEY, revision TEXT NOT NULL, profile TEXT NOT NULL,
        total INTEGER NOT NULL, next INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
        retry_at INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        metrics_version INTEGER, metrics TEXT
      );
      CREATE TABLE IF NOT EXISTS kifu_strength_positions (
        game_id TEXT NOT NULL REFERENCES kifu_strength_games(id) ON DELETE CASCADE,
        ply INTEGER NOT NULL, result TEXT NOT NULL, PRIMARY KEY(game_id, ply)
      );
    `);
    this.jobs = this.db.prepare("SELECT id, revision, profile, total, next, retry_at, status, metrics_version, metrics FROM kifu_strength_games");
    this.job = this.db.prepare("SELECT revision, profile, next, failures, status FROM kifu_strength_games WHERE id = ?");
    this.add = this.db.prepare("INSERT INTO kifu_strength_games (id, revision, profile, total, status) VALUES (?, ?, ?, ?, ?)");
    this.remove = this.db.prepare("DELETE FROM kifu_strength_games WHERE id = ?");
    this.addPosition = this.db.prepare("INSERT INTO kifu_strength_positions (game_id, ply, result) VALUES (?, ?, ?)");
    this.readPositions = this.db.prepare("SELECT result FROM kifu_strength_positions WHERE game_id = ? ORDER BY ply");
    this.advance = this.db.prepare("UPDATE kifu_strength_games SET next = ?, failures = 0, retry_at = 0 WHERE id = ?");
    this.finish = this.db.prepare("UPDATE kifu_strength_games SET status = 'complete', metrics_version = ?, metrics = ? WHERE id = ?");
    this.failed = this.db.prepare("UPDATE kifu_strength_games SET failures = ?, retry_at = ?, status = ? WHERE id = ?");
    this.prepared = new WeakMap();
  }

  synchronize(games, profile) {
    const current = new Map();
    for (const game of games) {
      if (!game.id || game.deletedAt || current.has(game.id)) continue;
      if (!this.prepared.has(game)) this.prepared.set(game, prepareGame(game));
      current.set(game.id, this.prepared.get(game));
    }
    const jobs = new Map(this.jobs.all().map(job => [job.id, job]));
    this.db.transaction(() => {
      for (const [id, job] of jobs) {
        const entry = current.get(id);
        if (!entry || entry.revision !== job.revision || job.profile !== profile) {
          this.remove.run(id);
          jobs.delete(id);
        }
      }
      for (const [id, entry] of current) {
        const job = jobs.get(id);
        if (job) continue;
        const total = entry.mainline?.positions.length ?? 0;
        const status = total ? "pending" : "failed";
        this.add.run(id, entry.revision, profile, total, status);
        jobs.set(id, { id, revision: entry.revision, profile, status, next: 0, total, retry_at: 0 });
      }
    })();
    const entries = [...current.values()].sort((a, b) => (b.date ?? b.game.savedAt ?? 0) - (a.date ?? a.game.savedAt ?? 0) || a.game.id.localeCompare(b.game.id));
    return { entries, jobs };
  }

  async step(games, profile, analyze, signal, refresh) {
    const { entries, jobs } = this.synchronize(games, profile);
    const entry = entries.find(({ game }) => {
      const job = jobs.get(game.id);
      return job.status === "pending" && job.retry_at <= Date.now();
    });
    if (!entry) return false;
    const { game, mainline } = entry;
    const { next: ply } = jobs.get(game.id);
    const sfen = mainline.positions[ply];
    const position = Position.newBySFEN(sfen);
    const choices = listLegalMoves(position).length;
    const final = ply === mainline.moves.length;
    const repeated = final && entry.outcome === "draw" && mainline.positions.filter(item => boardKey(item) === boardKey(sfen)).length >= 4;
    let result;
    try {
      signal.throwIfAborted();
      if (repeated) {
        result = { choices, terminal: "repetition" };
      } else if (choices) {
        const history = { start: mainline.start, moves: mainline.moves.slice(0, ply) };
        const analysis = await analyze(sfen, history, signal);
        if (!["cp", "mate"].includes(analysis.score?.type) || !Number.isFinite(analysis.score.value) || analysis.score.bound || !analysis.pv?.length) {
          throw Object.assign(new Error("局面の評価値が不足しています。"), { code: "INSUFFICIENT_ANALYSIS" });
        }
        result = { score: analysis.score, pv: analysis.pv, bestMove: analysis.pv[0], choices };
      } else {
        result = { choices: 0, terminal: position.checked ? "checkmate" : "no-legal-moves" };
      }
    } catch (error) {
      if (error.code !== "INSUFFICIENT_ANALYSIS") throw error;
      signal.throwIfAborted();
      const job = this.job.get(game.id);
      if (job?.revision === entry.revision && job.profile === profile && job.next === ply) {
        const failures = job.failures + 1;
        const delay = Math.min(3_600_000, 60_000 * 2 ** Math.min(failures - 1, 6));
        this.failed.run(failures, Date.now() + delay, "pending", game.id);
      }
      return true;
    }
    const live = (await refresh()).find(row => row.id === game.id && !row.deletedAt);
    signal.throwIfAborted();
    if (!live || (live !== game && prepareGame(live).revision !== entry.revision)) return true;
    this.db.transaction(() => {
      const job = this.job.get(game.id);
      if (!job || job.profile !== profile || job.revision !== entry.revision || job.next !== ply || job.status !== "pending") return;
      this.addPosition.run(game.id, ply, JSON.stringify(result));
      this.advance.run(ply + 1, game.id);
      if (ply + 1 === mainline.positions.length) this.updateMetrics(game.id, mainline);
    })();
    return true;
  }

  updateMetrics(id, mainline) {
    const metrics = measureKifuStrength(mainline, this.readPositions.all(id).map(row => JSON.parse(row.result)));
    this.finish.run(KIFU_STRENGTH_METRICS_VERSION, JSON.stringify(metrics), id);
    return metrics;
  }

  report(games, playerName, profile) {
    const { entries, jobs } = this.synchronize(games, profile);
    const samples = [], progress = { pending: 0, complete: 0, failed: 0 };
    let undated = 0;
    for (const entry of entries) {
      const { game } = entry;
      const job = jobs.get(game.id);
      progress[job.status] += 1;
      const isBlack = playerSide({ blackName: entry.blackName }, playerName) === "black";
      const isWhite = playerSide({ whiteName: entry.whiteName }, playerName) === "white";
      if (isBlack === isWhite || !entry.hirate) continue;
      if (entry.date === null) { undated += 1; continue; }
      if (samples.length >= 200) continue;
      let metrics = null;
      if (job.status === "complete") {
        const bySide = job.metrics_version === KIFU_STRENGTH_METRICS_VERSION ? JSON.parse(job.metrics) : this.updateMetrics(game.id, entry.mainline);
        const side = isBlack ? "black" : "white";
        metrics = { ...bySide[side], won: entry.outcome === side, ended: entry.outcome !== "unknown" };
      }
      samples.push({ time: entry.time, status: job.status, metrics });
    }
    return { samples, progress, undated, hasPlayerName: splitPlayerNames(playerName).length > 0 };
  }

  close() { this.db.close(); }
}
