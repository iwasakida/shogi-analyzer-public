import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { normalizePositionKey, TSUME_SOLVER_VERSION, validateMatePv } from "./tsume-solver.mjs";
import { tsumeProviders } from "./tsume-providers.mjs";
import { getVerifiedTsumeSolution, isCompleteTsumeResult } from "./tsume-playback.mjs";
import { buildTsumePracticeReport, matchesPracticeReportFilters, normalizePracticeReportFilters } from "./tsume-practice-report.mjs";

const now = () => new Date().toISOString();
const json = (value, fallback = null) => { try { return JSON.parse(value); } catch { return fallback; } };
const idFor = (key) => `tp_${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
const cacheKeyFor = (sfen, attacker, iterative, policy) => `${normalizePositionKey(sfen)}|attacker:${attacker}|mode:${iterative ? "exact" : "bounded"}|policy:${policy}|rules:tsume-v3`;
const cacheQuality = (result) => {
  if (!result || result.status === "unknown") return 0;
  if (result.complete !== true) return 1;
  if (result.status === "nomate") return 4;
  if (result.status === "mate" && result.allRepliesComplete === true && result.distanceExact === true) return 4;
  if (result.status === "mate" && result.allRepliesComplete === true) return 3;
  return 2;
};

export function hasReusableTsumeSolution(problem) {
  return Boolean(getVerifiedTsumeSolution(problem));
}

export function selectWeightedTsumeProblem(items, random = Math.random, reusable = hasReusableTsumeSolution) {
  if (!items.length) return null;
  const weighted = items.map((item) => ({ item, weight: reusable(item) ? 3 : 1 }));
  const total = weighted.reduce((sum, entry) => sum + entry.weight, 0);
  const value = Number(random());
  const target = (Number.isFinite(value) ? Math.min(1 - Number.EPSILON, Math.max(0, value)) : 0) * total;
  let offset = 0;
  for (const entry of weighted) {
    offset += entry.weight;
    if (target < offset) return entry.item;
  }
  return weighted.at(-1).item;
}

export const TSUME_ORPHAN_OWNER = "__orphan__";
const playable = "p.verified_status IN ('verified','provider-trusted')";
const longPlayable = "(p.verified_status='verified' OR (p.source_type='classic' AND p.verified_status='provider-trusted'))";

export function createTsumeStore(filename, { progressFile, legacyProgressFile, restoreSharedProblems = true, viewerId = null } = {}) {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS tsume_providers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, source_url TEXT NOT NULL, license TEXT NOT NULL,
      attribution TEXT NOT NULL, format TEXT NOT NULL, importer TEXT NOT NULL, enabled INTEGER NOT NULL,
      manifest_json TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tsume_problems (
      id TEXT PRIMARY KEY, position_key TEXT NOT NULL UNIQUE, sfen TEXT NOT NULL, attacker TEXT NOT NULL,
      mate_ply INTEGER NOT NULL, source_type TEXT NOT NULL, source_id TEXT, source_name TEXT NOT NULL DEFAULT '',
      source_ply INTEGER, black_name TEXT NOT NULL DEFAULT '', white_name TEXT NOT NULL DEFAULT '', provider_id TEXT, engine_name TEXT NOT NULL, engine_version TEXT NOT NULL,
      conditions_json TEXT NOT NULL, solution_json TEXT NOT NULL DEFAULT '[]', verified_status TEXT NOT NULL DEFAULT 'mate',
      created_at TEXT NOT NULL, verification_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS tsume_progress (
      problem_id TEXT PRIMARY KEY REFERENCES tsume_problems(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'unattempted', attempts INTEGER NOT NULL DEFAULT 0,
      elapsed_ms INTEGER NOT NULL DEFAULT 0, hint_used INTEGER NOT NULL DEFAULT 0, solution_used INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tsume_cache (
      position_key TEXT NOT NULL, max_ply INTEGER NOT NULL, solver_version TEXT NOT NULL,
      status TEXT NOT NULL, distance INTEGER, pv_json TEXT NOT NULL, nodes INTEGER NOT NULL,
      reason TEXT, updated_at TEXT NOT NULL, metadata_json TEXT NOT NULL DEFAULT '{}', PRIMARY KEY(position_key,max_ply,solver_version)
    );
    CREATE TABLE IF NOT EXISTS tsume_imports (
      provider_id TEXT NOT NULL, file_key TEXT NOT NULL, file_path TEXT NOT NULL, sha256 TEXT,
      line_offset INTEGER NOT NULL DEFAULT 0, seen_lines INTEGER NOT NULL DEFAULT 0,
      valid_lines INTEGER NOT NULL DEFAULT 0, broken_lines INTEGER NOT NULL DEFAULT 0,
      imported_count INTEGER NOT NULL DEFAULT 0, completed INTEGER NOT NULL DEFAULT 0,
      acquired_at TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(provider_id,file_key)
    );
    CREATE TABLE IF NOT EXISTS tsume_compose_verifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT, problem_id TEXT NOT NULL,
      snapshot_json TEXT NOT NULL, verification_json TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tsume_compose_exclusions (problem_id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS tsume_problem_filter ON tsume_problems(source_type,mate_ply);
    CREATE INDEX IF NOT EXISTS tsume_problem_source_order ON tsume_problems(source_type,created_at DESC,id DESC);
  `);
  const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
  if (!columns("tsume_problems").has("black_name")) db.exec("ALTER TABLE tsume_problems ADD COLUMN black_name TEXT NOT NULL DEFAULT ''");
  if (!columns("tsume_problems").has("white_name")) db.exec("ALTER TABLE tsume_problems ADD COLUMN white_name TEXT NOT NULL DEFAULT ''");
  if (!columns("tsume_problems").has("verification_reason")) db.exec("ALTER TABLE tsume_problems ADD COLUMN verification_reason TEXT");
  if (!columns("tsume_progress").has("solution_used")) db.exec("ALTER TABLE tsume_progress ADD COLUMN solution_used INTEGER NOT NULL DEFAULT 0");
  if (!columns("tsume_cache").has("metadata_json")) db.exec("ALTER TABLE tsume_cache ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}'");
  if (!columns("tsume_problems").has("owner_id")) db.exec("ALTER TABLE tsume_problems ADD COLUMN owner_id TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS tsume_problem_owner ON tsume_problems(owner_id) WHERE owner_id IS NOT NULL");
  const ownOrPublic = viewerId ? "(p.owner_id IS NULL OR p.owner_id=@viewer)" : "1";
  // 出題できる実戦詰将棋は共通とし、owner_id は出典の表示範囲とデータ管理に使う。
  const visible = viewerId ? `(${ownOrPublic} OR (p.source_type='history' AND ${playable} AND p.owner_id<>'${TSUME_ORPHAN_OWNER}'))` : "1";
  const viewerArgs = viewerId ? { viewer: String(viewerId) } : {};
  db.prepare("UPDATE tsume_problems SET verified_status='verified' WHERE verified_status='mate'").run();
  const putProvider = db.prepare(`INSERT INTO tsume_providers VALUES(@id,@name,@sourceUrl,@license,@attribution,@format,@importer,@enabled,@manifest,@updatedAt)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name,source_url=excluded.source_url,license=excluded.license,attribution=excluded.attribution,format=excluded.format,importer=excluded.importer,enabled=excluded.enabled,manifest_json=excluded.manifest_json,updated_at=excluded.updated_at`);
  for (const provider of tsumeProviders) putProvider.run({ ...provider, enabled: Number(provider.enabled), manifest: JSON.stringify(provider), updatedAt: now() });

  const progressTable = progressFile ? "personal.tsume_progress" : "tsume_progress";
  if (progressFile) {
    mkdirSync(dirname(progressFile), { recursive:true });
    db.prepare("ATTACH DATABASE ? AS personal").run(progressFile);
    const initialized = db.prepare("SELECT 1 FROM personal.sqlite_master WHERE name='tsume_progress'").get();
    db.exec(`CREATE TABLE IF NOT EXISTS personal.tsume_progress (
      problem_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'unattempted', attempts INTEGER NOT NULL DEFAULT 0,
      elapsed_ms INTEGER NOT NULL DEFAULT 0, hint_used INTEGER NOT NULL DEFAULT 0, solution_used INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)`);
    if (!initialized && legacyProgressFile) {
      db.prepare("ATTACH DATABASE ? AS legacy").run(legacyProgressFile);
      db.exec("INSERT OR IGNORE INTO personal.tsume_progress SELECT problem_id,status,attempts,elapsed_ms,hint_used,solution_used,updated_at FROM legacy.tsume_progress");
      db.exec("DETACH DATABASE legacy");
    }
  }

  const practiceSchema = progressFile ? "personal" : "main";
  const practiceTable = `${practiceSchema}.tsume_practice_attempts`;
  const importLegacyPractice = () => db.prepare(`INSERT INTO ${practiceTable}
    (id, problem_id, mate_ply, status, elapsed_ms, answered_at, legacy, source_type)
    SELECT 'legacy:' || g.problem_id, g.problem_id, p.mate_ply, g.status,
      CASE WHEN g.status='correct' AND g.attempts=1 AND g.hint_used=0 AND g.solution_used=0 AND g.elapsed_ms>0
        THEN g.elapsed_ms ELSE NULL END,
      g.updated_at, 1, p.source_type
    FROM ${progressTable} g JOIN tsume_problems p ON p.id=g.problem_id
    WHERE g.status IN ('correct', 'wrong') AND ${visible}`).run(viewerArgs);
  const initializePractice = db.transaction(() => {
    if (db.prepare(`SELECT 1 FROM ${practiceSchema}.sqlite_master WHERE name='tsume_practice_attempts'`).get()) {
      const fields = new Set(db.prepare(`PRAGMA ${practiceSchema}.table_info(tsume_practice_attempts)`).all().map(column => column.name));
      if (!fields.has("outcome")) {
        db.exec(`ALTER TABLE ${practiceTable} ADD COLUMN outcome TEXT`);
      }
      if (!fields.has("source_type")) {
        db.exec(`ALTER TABLE ${practiceTable} ADD COLUMN source_type TEXT`);
        db.prepare(`UPDATE ${practiceTable} AS a SET source_type=p.source_type
          FROM tsume_problems p WHERE a.problem_id=p.id AND ${visible}`).run(viewerArgs);
      }
      return;
    }
    db.exec(`CREATE TABLE ${practiceTable} (
      id TEXT PRIMARY KEY, problem_id TEXT NOT NULL, mate_ply INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('correct', 'wrong')), elapsed_ms INTEGER,
      answered_at TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0, outcome TEXT, source_type TEXT
    )`);
    importLegacyPractice();
  });
  let practiceInitialized = false;
  const ensurePracticeHistory = () => {
    if (practiceInitialized) return;
    initializePractice.immediate();
    practiceInitialized = true;
  };
  const exportPracticeHistory = () => db.prepare(`SELECT * FROM ${practiceTable} ORDER BY answered_at,id`).all();

  const hideSource = (ownerId) => Boolean(viewerId && ownerId && ownerId !== String(viewerId));
  const row = (r) => {
    if (!r) return r;
    const hidden = hideSource(r.owner_id);
    let sourceName = r.source_name;
    if (hidden || sourceName.includes("�")) sourceName = r.source_type === "history" || hidden ? "実戦の局面" : "出典不明";
    return { id: r.id, sfen: r.sfen, positionKey: normalizePositionKey(r.sfen), attacker: r.attacker, matePly: r.mate_ply,
      sourceType: r.source_type, sourceId: hidden ? null : r.source_id, sourceName,
      sourcePly: !hidden && r.source_type === "history" ? r.source_ply : null, sourceLine: r.source_type === "public" ? r.source_ply : null, sourceNumber: ["composed", "classic"].includes(r.source_type) ? r.source_ply : null,
      blackName: hidden || r.black_name.includes("�") ? "" : r.black_name, whiteName: hidden || r.white_name.includes("�") ? "" : r.white_name,
      providerId: r.provider_id, engineName: r.engine_name, engineVersion: r.engine_version,
      conditions: json(r.conditions_json, {}), solution: json(r.solution_json, []), verifiedStatus: r.verified_status, verificationReason: r.verification_reason || null,
      createdAt: r.created_at, status: r.status || "unattempted", attempts: Number(r.attempts || 0),
      elapsedMs: Number(r.elapsed_ms || 0), hintUsed: Boolean(r.hint_used), solutionUsed: Boolean(r.solution_used) };
  };
  let statsCache = null;
  const totalChanges = db.prepare("SELECT total_changes()").pluck();
  const statsVersion = () => `${db.pragma("data_version", { simple: true })}:${progressFile ? db.pragma("personal.data_version", { simple: true }) : ""}:${totalChanges.get()}`;
  const reusableCache = new Map();
  const reusableSolutionCached = (problem) => {
    const key = `${problem.sfen}\u0000${problem.attacker}\u0000${problem.matePly}\u0000${problem.verifiedStatus}\u0000${JSON.stringify(problem.solution)}`;
    let value = reusableCache.get(key);
    if (value === undefined) {
      if (reusableCache.size >= 20_000) reusableCache.clear();
      value = hasReusableTsumeSolution(problem);
      reusableCache.set(key, value);
    }
    return value;
  };
  const api = {
    exportData() {
      ensurePracticeHistory();
      // 一般の利用者の個人バックアップは、自分の挑戦記録と自分の対局から作った問題だけにする。
      // 共有の問題（約2万問・80MB超）を毎日全員分に複製すると、容量と上限（BACKUP_MAX_BYTES）を使い切るため（2026-11-28）。
      if (!restoreSharedProblems) return db.transaction(() => ({
        providers: [], imports: [], composeVerifications: [], composeExclusions: [],
        problems: viewerId ? db.prepare("SELECT * FROM tsume_problems p WHERE p.owner_id=@viewer ORDER BY id").all(viewerArgs) : [],
        progress: db.prepare(`SELECT * FROM ${progressTable} ORDER BY problem_id`).all(),
        practiceAttempts: exportPracticeHistory(),
      }))();
      return db.transaction(() => ({
        providers: db.prepare("SELECT * FROM tsume_providers ORDER BY id").all(),
        problems: db.prepare(`SELECT * FROM tsume_problems p WHERE ${ownOrPublic} ORDER BY id`).all(viewerArgs),
        progress: db.prepare(`SELECT * FROM ${progressTable} ORDER BY problem_id`).all(),
        practiceAttempts: exportPracticeHistory(),
        imports: db.prepare("SELECT * FROM tsume_imports ORDER BY provider_id,file_key").all(),
        composeVerifications: db.prepare("SELECT * FROM tsume_compose_verifications ORDER BY id").all(),
        composeExclusions: db.prepare("SELECT * FROM tsume_compose_exclusions ORDER BY problem_id").all(),
      }))();
    },
    importData(data) {
      if (!data || !Array.isArray(data.providers) || !Array.isArray(data.problems) || !Array.isArray(data.progress) || !Array.isArray(data.imports)) throw new Error("詰将棋バックアップの構造が不正です。");
      ensurePracticeHistory();
      const columnsFor = (table) => {
        const [schema, name] = table.includes(".") ? table.split(".") : ["main", table];
        return db.prepare(`PRAGMA ${schema}.table_info(${name})`).all().map((column) => column.name);
      };
      const insertRows = (table, rows) => {
        const columns = columnsFor(table);
        const conflict = progressFile && table !== progressTable ? "IGNORE" : "REPLACE";
        const insert = db.prepare(`INSERT OR ${conflict} INTO ${table} (${columns.join(",")}) VALUES (${columns.map((column) => `@${column}`).join(",")})`);
        for (const row of rows) insert.run(Object.fromEntries(columns.map((column) => [column, row[column] ?? null])));
      };
      const restorePractice = () => {
        db.prepare(`DELETE FROM ${practiceTable}`).run();
        if (Array.isArray(data.practiceAttempts)) insertRows(practiceTable, data.practiceAttempts);
        else importLegacyPractice();
      };
      db.transaction(() => {
        db.prepare(`DELETE FROM ${progressTable}`).run();
        if (!restoreSharedProblems) {
          insertRows(progressTable, data.progress);
          restorePractice();
          return;
        }
        if (!progressFile) {
          db.prepare("DELETE FROM tsume_problems").run(); db.prepare("DELETE FROM tsume_imports").run(); db.prepare("DELETE FROM tsume_providers").run();
        }
        insertRows("tsume_providers", data.providers);
        // Shared knowledge is additive during a personal backup restore.
        // 持ち主の列がない古いバックアップは、復元する本人を棋譜の持ち主にする。
        const problems = viewerId ? data.problems.map((problem) => problem.source_type === "history" && !Object.hasOwn(problem, "owner_id") ? { ...problem, owner_id: viewerId } : problem) : data.problems;
        insertRows("tsume_problems", problems); insertRows(progressTable, data.progress); insertRows("tsume_imports", data.imports);
        restorePractice();
        if (!progressFile && Array.isArray(data.composeVerifications)) {
          db.prepare("DELETE FROM tsume_compose_verifications").run();
          insertRows("tsume_compose_verifications", data.composeVerifications);
        } else if (progressFile && Array.isArray(data.composeVerifications)) {
          const exists = db.prepare("SELECT 1 FROM tsume_compose_verifications WHERE problem_id=? AND snapshot_json=? AND verification_json=? AND created_at=?");
          const insert = db.prepare("INSERT INTO tsume_compose_verifications(problem_id,snapshot_json,verification_json,created_at) VALUES(?,?,?,?)");
          for (const entry of data.composeVerifications) {
            const values = [entry.problem_id, entry.snapshot_json, entry.verification_json, entry.created_at];
            if (!exists.get(...values)) insert.run(...values);
          }
        }
        if (Array.isArray(data.composeExclusions)) {
          if (!progressFile) db.prepare("DELETE FROM tsume_compose_exclusions").run();
          const insert = db.prepare("INSERT OR IGNORE INTO tsume_compose_exclusions(problem_id,created_at) VALUES(?,?)");
          for (const entry of data.composeExclusions) insert.run(entry.problem_id, entry.created_at);
          db.prepare("UPDATE tsume_problems SET verified_status='rejected',verification_reason=CASE WHEN verified_status='rejected' THEN COALESCE(verification_reason,'excluded-by-user') ELSE 'excluded-by-user' END WHERE id IN (SELECT problem_id FROM tsume_compose_exclusions) AND source_type='composed'").run();
        }
      })();
    },
    recordComposeVerification(problemId, verification) {
      const problem = api.get(problemId);
      if (!problem || problem.sourceType !== "composed") throw new Error("作品が見つかりません");
      if (!verification || typeof verification !== "object" || Array.isArray(verification)) throw new Error("検証結果が不正です");
      const createdAt = now();
      const snapshot = { id: problem.id, sfen: problem.sfen, matePly: problem.matePly, attacker: problem.attacker,
        solution: problem.solution, conditions: problem.conditions, sourceId: problem.sourceId, sourceNumber: problem.sourceNumber };
      // 作品1件の記録に最新の検証結果の要約を持たせる（過去の結果は検証履歴に残す）。
      const latest = { status: verification.status || "unknown", verifyVersion: verification.verifyVersion || null, ruleVersion: verification.ruleVersion || null,
        scoreVersion: verification.scoreVersion || null, engine: verification.engine?.name || verification.engine || null, engineVersion: verification.engine?.version || verification.engineVersion || null,
        failures: verification.failures || [], pending: verification.pending || [], score: verification.internal?.quality?.score ?? verification.rules?.quality?.score ?? null, checkedAt: createdAt };
      const conditions = { ...problem.conditions, compose: { ...(problem.conditions?.compose || {}), latest } };
      const result = db.transaction(() => {
        db.prepare("UPDATE tsume_problems SET conditions_json=? WHERE id=?").run(JSON.stringify(conditions), problem.id);
        return db.prepare("INSERT INTO tsume_compose_verifications(problem_id,snapshot_json,verification_json,created_at) VALUES(?,?,?,?)")
          .run(problem.id, JSON.stringify(snapshot), JSON.stringify(verification), createdAt);
      })();
      return { id: Number(result.lastInsertRowid), problemId: problem.id, snapshot, verification, createdAt };
    },
    updateComposeRecord(problemId, patch) {
      const problem = api.get(problemId);
      if (!problem || problem.sourceType !== "composed") return null;
      const previous = problem.conditions?.compose || {};
      const compose = { ...previous, ...patch };
      if (patch.review?.version) {
        compose.reviews = { ...previous.reviews, ...(previous.review?.version ? { [previous.review.version]: previous.review } : {}),
          [patch.review.version]: patch.review };
      }
      db.prepare("UPDATE tsume_problems SET conditions_json=? WHERE id=?").run(JSON.stringify({ ...problem.conditions, compose }), problemId);
      return api.get(problemId);
    },
    /** 作品の採点（点数・内訳・タグ）を付け直す。局面と解答は変えない */
    updateComposedConditions(problemId, patch) {
      const problem = api.get(problemId);
      if (!problem || problem.sourceType !== "composed") return null;
      db.prepare("UPDATE tsume_problems SET conditions_json=? WHERE id=?").run(JSON.stringify({ ...problem.conditions, ...patch }), problemId);
      return api.get(problemId);
    },
    /** 挑戦記録を別の問題へ写す（置き換えた作品に引き継ぐ）。写し先に挑戦済みの記録があれば何もしない */
    copyProgress(fromId, toId) {
      const row = db.prepare(`SELECT * FROM ${progressTable} WHERE problem_id=?`).get(fromId);
      const target = db.prepare(`SELECT status,attempts FROM ${progressTable} WHERE problem_id=?`).get(toId);
      if (!row || (target && (target.attempts > 0 || target.status !== "unattempted"))) return false;
      db.prepare(`INSERT OR REPLACE INTO ${progressTable}(problem_id,status,attempts,elapsed_ms,hint_used,updated_at,solution_used) VALUES(?,?,?,?,?,?,?)`)
        .run(toId, row.status, row.attempts, row.elapsed_ms, row.hint_used, row.updated_at, row.solution_used ?? 0);
      return true;
    },
    // 退会した人の実戦詰将棋を消す（ほかの人の挑戦記録の行は残っても出題されない）
    deleteOwnedProblems(ownerId) { return ownerId ? db.prepare("DELETE FROM tsume_problems WHERE owner_id=?").run(String(ownerId)).changes : 0; },
    deleteComposeProblem(problemId) {
      const problem = api.get(problemId);
      if (!problem || problem.sourceType !== "composed") return false;
      db.transaction(() => {
        db.prepare("DELETE FROM tsume_compose_verifications WHERE problem_id=?").run(problemId);
        db.prepare("DELETE FROM tsume_compose_exclusions WHERE problem_id=?").run(problemId);
        db.prepare(`DELETE FROM ${progressTable} WHERE problem_id=?`).run(problemId);
        db.prepare("DELETE FROM tsume_problems WHERE id=?").run(problemId);
      })();
      return true;
    },
    listComposeVerifications(problemId) {
      return db.prepare("SELECT * FROM tsume_compose_verifications WHERE problem_id=? ORDER BY id DESC").all(problemId)
        .map((r) => ({ id:r.id, problemId:r.problem_id, snapshot:json(r.snapshot_json), verification:json(r.verification_json), createdAt:r.created_at }));
    },
    isComposeExcluded(sfen) { return Boolean(db.prepare("SELECT 1 FROM tsume_compose_exclusions WHERE problem_id=?").get(idFor(normalizePositionKey(sfen)))); },
    excludeComposeProblem(problemId, reason = "excluded-by-user") {
      const problem = api.get(problemId);
      if (!problem || problem.sourceType !== "composed") return null;
      return db.transaction(() => {
        db.prepare("INSERT OR IGNORE INTO tsume_compose_exclusions(problem_id,created_at) VALUES(?,?)").run(problemId, now());
        db.prepare("UPDATE tsume_problems SET verified_status='rejected',verification_reason=? WHERE id=?").run(reason, problemId);
        return api.get(problemId);
      })();
    },
    restoreComposeProblem(problemId) {
      const problem = api.get(problemId), latest = api.listComposeVerifications(problemId)[0];
      if (!problem || problem.sourceType !== "composed" || !api.isComposeExcluded(problem.sfen) || latest?.verification?.status !== "checked" || latest.snapshot?.sfen !== problem.sfen || JSON.stringify(latest.snapshot?.solution) !== JSON.stringify(problem.solution)) return null;
      return db.transaction(() => {
        db.prepare("DELETE FROM tsume_compose_exclusions WHERE problem_id=?").run(problemId);
        db.prepare("UPDATE tsume_problems SET verified_status='verified',verification_reason=NULL WHERE id=?").run(problemId);
        return api.get(problemId);
      })();
    },
    upsertProblem(input) {
      const positionKey = normalizePositionKey(input.sfen), classic = input.sourceType === "classic";
      // 同じ局面が実践問題にもあっても、古典作品の出典と挑戦状況を保持する。
      const key = classic ? `classic:${positionKey}` : positionKey, id = idFor(key), timestamp = now();
      // 持ち主: 実戦詰将棋だけが持つ。共有の出典（公開問題・プロ棋譜など）から同じ局面が来たら共有に変え、
      // 出典（対局名・対局者）も共有の出典に置き換える（ほかの人の対局名を見せないため）。持ち主同士がぶつかったら先の人のまま。
      const ownerId = input.ownerId ? String(input.ownerId) : null;
      const takeShared = (column) => `${column}=CASE WHEN owner_id IS NOT NULL AND excluded.owner_id IS NULL THEN excluded.${column} ELSE ${column} END`;
      db.prepare(`INSERT INTO tsume_problems(id,position_key,sfen,attacker,mate_ply,source_type,source_id,source_name,source_ply,black_name,white_name,provider_id,engine_name,engine_version,conditions_json,solution_json,verified_status,created_at,owner_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(position_key) DO UPDATE SET
        mate_ply=CASE WHEN excluded.mate_ply<mate_ply THEN excluded.mate_ply ELSE mate_ply END,
        solution_json=CASE WHEN excluded.solution_json<>'[]' AND excluded.mate_ply<=mate_ply THEN excluded.solution_json ELSE solution_json END,
        source_ply=CASE WHEN owner_id IS NOT NULL AND excluded.owner_id IS NULL THEN excluded.source_ply WHEN excluded.provider_id IS NOT NULL AND excluded.provider_id=provider_id THEN excluded.source_ply ELSE source_ply END,
        ${["source_type", "source_id", "source_name", "black_name", "white_name", "provider_id"].map(takeShared).join(",")},
        owner_id=CASE WHEN excluded.owner_id IS NULL THEN NULL ELSE owner_id END,
        verified_status=CASE WHEN excluded.verified_status IN ('verified','mate') THEN 'verified' WHEN excluded.verified_status='provider-trusted' AND verified_status NOT IN ('verified') THEN 'provider-trusted' ELSE verified_status END
        WHERE excluded.source_type <> 'classic'`)
        .run(id, key, `${positionKey} 1`, input.attacker || (key.split(" ")[1] === "w" ? "white" : "black"), input.matePly,
          input.sourceType, input.sourceId || null, input.sourceName || "", input.sourcePly ?? null, input.blackName || "", input.whiteName || "", input.providerId || null,
          input.engineName || "unverified", input.engineVersion || "", JSON.stringify(input.conditions || {}),
          JSON.stringify(input.solution || []), input.verifiedStatus || "unverified", input.createdAt || timestamp, ownerId);
      // 挑戦記録の行は、その問題が見える人のストアでだけ作る
      const saved = db.prepare("SELECT owner_id FROM tsume_problems WHERE id=?").get(id);
      if (!classic && (!viewerId || !saved?.owner_id || saved.owner_id === String(viewerId))) db.prepare(`INSERT OR IGNORE INTO ${progressTable}(problem_id,updated_at) VALUES(?,?)`).run(id, timestamp);
      return api.get(id);
    },
    get(id) { return row(db.prepare(`SELECT p.*,g.status,g.attempts,g.elapsed_ms,g.hint_used,g.solution_used FROM tsume_problems p LEFT JOIN ${progressTable} g ON g.problem_id=p.id WHERE p.id=@id AND ${visible}`).get({ ...viewerArgs, id })); },
    list(filters = {}, randomOrder = false) {
      const where = [visible], args = { ...viewerArgs };
      if (["history", "public", "composed", "classic"].includes(filters.source)) { where.push("p.source_type=@source"); args.source = filters.source; }
      if (filters.source === "practical") where.push("p.source_type IN ('history','public')");
      if (Number(filters.matePly)) { where.push("p.mate_ply=@matePly"); args.matePly = Number(filters.matePly); }
      if (Number(filters.minMatePly) >= 13) { where.push("p.mate_ply>=@minMatePly", longPlayable); args.minMatePly = Number(filters.minMatePly); }
      if (["unattempted", "wrong", "correct"].includes(filters.status)) { where.push("COALESCE(g.status,'unattempted')=@status"); args.status = filters.status; }
      if (filters.includePending !== "true" && filters.includePending !== true) where.push(playable);
      const limit = Math.min(500, Math.max(1, Number(filters.limit || 100)));
      const offset = Math.min(100_000, Math.max(0, Math.floor(Number(filters.offset || 0))));
      return db.prepare(`SELECT p.*,g.status,g.attempts,g.elapsed_ms,g.hint_used,g.solution_used${randomOrder ? ",COUNT(*) OVER() AS match_count" : ""} FROM tsume_problems p LEFT JOIN ${progressTable} g ON g.problem_id=p.id ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ${randomOrder ? "random()" : "p.created_at DESC,p.id DESC"} LIMIT ${limit} OFFSET ${offset}`).all(args).map((item) => randomOrder ? { ...row(item), total: item.match_count } : row(item));
    },
    /**
     * 問題一覧（詰将棋一覧画面）。出題できる問題だけを、出題元・手数（複数、13は13手以上）・挑戦状況・タグ（すべて含む）で絞る。
     * 返り値: 表示用に軽くした問題、件数、挑戦状況ごとの件数（挑戦状況以外の条件で数える）、タグごとの件数（すべての条件で数える）。
     */
    index(filters = {}) {
      const where = [playable, visible], args = { ...viewerArgs };
      if (["history", "public", "composed", "classic"].includes(filters.source)) { where.push("p.source_type=@source"); args.source = filters.source; }
      if (filters.source === "practical") where.push("p.source_type IN ('history','public')");
      const plies = [...new Set(String(filters.matePlies || "").split(",").map(Number).filter((ply) => Number.isInteger(ply) && ply > 0 && ply < 100))].slice(0, 20);
      if (plies.length) where.push(`(${plies.map((ply) => ply >= 13 ? `(p.mate_ply>=13 AND ${longPlayable})` : `p.mate_ply=${ply}`).join(" OR ")})`);
      const tags = [...new Set(String(filters.tags || "").split(",").map((tag) => tag.trim()).filter(Boolean))].slice(0, 10);
      tags.forEach((tag, i) => { where.push(`EXISTS (SELECT 1 FROM json_each(p.conditions_json,'$.tags') t WHERE t.value=@tag${i})`); args[`tag${i}`] = tag.slice(0, 40); });
      const base = `FROM tsume_problems p LEFT JOIN ${progressTable} g ON g.problem_id=p.id WHERE ${where.join(" AND ")}`;
      const statusCounts = { all: 0, unattempted: 0, wrong: 0, correct: 0 };
      for (const r of db.prepare(`SELECT COALESCE(g.status,'unattempted') status,COUNT(*) count ${base} GROUP BY 1`).all(args)) {
        if (r.status in statusCounts) statusCounts[r.status] += Number(r.count); statusCounts.all += Number(r.count);
      }
      const status = ["unattempted", "wrong", "correct"].includes(filters.status) ? filters.status : null;
      const filtered = status ? `${base} AND COALESCE(g.status,'unattempted')=@status` : base;
      if (status) args.status = status;
      const tagCounts = {};
      for (const r of db.prepare(`SELECT t.value tag,COUNT(*) count ${filtered.replace("WHERE", ", json_each(p.conditions_json,'$.tags') t WHERE")} GROUP BY t.value`).all(args)) tagCounts[r.tag] = Number(r.count);
      const limit = Math.min(200, Math.max(1, Number(filters.limit || 50)));
      const offset = Math.min(100_000, Math.max(0, Math.floor(Number(filters.offset || 0))));
      const order = filters.sort === "score" ? "CAST(json_extract(p.conditions_json,'$.score') AS REAL) DESC,p.created_at DESC,p.id DESC"
        : filters.sort === "oldest" ? "p.created_at ASC,p.id ASC" : filters.sort === "ply" ? "p.mate_ply ASC,p.created_at DESC,p.id DESC" : filters.sort === "recent" ? "COALESCE(g.updated_at,'') DESC,p.created_at DESC,p.id DESC" : "p.created_at DESC,p.id DESC";
      const items = db.prepare(`SELECT p.*,g.status,g.attempts,g.elapsed_ms,g.hint_used,g.solution_used,g.updated_at progress_at ${filtered} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`).all(args).map((r) => {
        const problem = row(r);
        return { id: problem.id, sfen: problem.sfen, attacker: problem.attacker, matePly: problem.matePly, sourceType: problem.sourceType, sourceName: problem.sourceName,
          sourcePly: problem.sourcePly, sourceNumber: problem.sourceNumber, status: problem.status, attempts: problem.attempts, elapsedMs: problem.elapsedMs,
          tags: Array.isArray(problem.conditions?.tags) ? problem.conditions.tags : [], score: problem.conditions?.score ?? null,
          hideAttackerKing: Boolean(problem.conditions?.hideAttackerKing), createdAt: problem.createdAt, progressAt: r.progress_at || null };
      });
      return { items, total: status ? statusCounts[status] : statusCounts.all, statusCounts, tagCounts, offset, limit };
    },
    random(filters = {}) {
      const all = api.list({ ...filters, limit: 500 }, ["classic", "all", "practical", "history", "public"].includes(filters.source));
      // 直前に出した問題は除く（候補がそれ1問だけのときはそのまま出す）
      const exclude = String(filters.exclude || "").slice(0, 120);
      const others = exclude ? all.filter((item) => item.id !== exclude) : all;
      const items = others.length ? others : all;
      // 解答の再検証は1問数百μsかかるため、同じ内容の問題は結果を使い回す
      const selected = selectWeightedTsumeProblem(items, Math.random, reusableSolutionCached);
      return selected ? { ...selected, total: selected.total ?? items.length } : null;
    },
    practiceReport() {
      ensurePracticeHistory();
      const groups = db.prepare(`SELECT mate_ply AS matePly, COUNT(*) AS attempts,
        SUM(status='correct') AS correct, COUNT(elapsed_ms) AS timed,
        COALESCE(SUM(elapsed_ms), 0) AS totalMs, SUM(legacy) AS legacy
        FROM ${practiceTable} WHERE answered_at >= ? AND outcome IS NOT 'skipped' GROUP BY mate_ply ORDER BY mate_ply`);
      const today = Date.now();
      return db.transaction(() => ({
        all: groups.all(""),
        30: groups.all(new Date(today - 30 * 86_400_000).toISOString()),
        90: groups.all(new Date(today - 90 * 86_400_000).toISOString()),
        365: groups.all(new Date(today - 365 * 86_400_000).toISOString()),
      }))();
    },
    practiceReportDetails(timeZone, options) {
      ensurePracticeHistory();
      const filters = normalizePracticeReportFilters(options);
      return db.transaction(() => {
        const rows = db.prepare(`SELECT a.problem_id AS problemId, a.mate_ply AS matePly, a.status,
          a.elapsed_ms AS elapsedMs, a.answered_at AS answeredAt, a.legacy, a.outcome,
          COALESCE(a.source_type,p.source_type) AS sourceType
          FROM ${practiceTable} a LEFT JOIN tsume_problems p ON p.id=a.problem_id AND ${visible}
          ORDER BY a.answered_at,a.rowid`).all(viewerArgs);
        const review = db.prepare(`WITH latest AS (
          SELECT problem_id, status, outcome, answered_at,
            ROW_NUMBER() OVER (PARTITION BY problem_id ORDER BY answered_at DESC,rowid DESC) AS position
          FROM ${practiceTable}
        ) SELECT p.id, p.mate_ply AS matePly, p.source_name AS sourceName, p.owner_id AS ownerId,
          p.source_type AS sourceType, COALESCE(a.outcome, 'unknown') AS outcome, a.answered_at AS answeredAt
          FROM latest a JOIN tsume_problems p ON p.id=a.problem_id
          WHERE a.position=1 AND a.status='wrong' AND p.verified_status IN ('verified','provider-trusted') AND ${visible}
          ORDER BY a.answered_at DESC,p.id`);
        const reviewItems = [];
        for (const { ownerId, ...item } of review.iterate(viewerArgs)) {
          if (matchesPracticeReportFilters(item, filters)) reviewItems.push({ ...item, sourceName: hideSource(ownerId) ? "実戦の局面" : item.sourceName });
          if (reviewItems.length === 30) break;
        }
        return { periods: buildTsumePracticeReport(rows, timeZone, Date.now(), options), review: reviewItems };
      })();
    },
    updateProgress(id, patch) {
      const practice = patch.practiceAttempt;
      const recordPractice = typeof practice?.id === "string" && /^[\w-]{1,80}$/.test(practice.id)
        && ["wrong", "correct"].includes(practice.status);
      if (recordPractice) ensurePracticeHistory();
      return db.transaction(() => {
        const current = api.get(id);
        if (!current) return null;
        const timestamp = now();
        const outcome = recordPractice && (practice.status === "correct"
          ? practice.outcome === "correct" ? "correct" : null
          : ["wrong", "hint", "answer", "analysis", "skipped"].includes(practice.outcome) ? practice.outcome : null);
        if (outcome !== "skipped") {
          db.prepare(`INSERT OR IGNORE INTO ${progressTable}(problem_id,updated_at) VALUES(?,?)`).run(id, timestamp);
          const status = ["unattempted", "wrong", "correct"].includes(patch.status) ? patch.status : current.status;
          db.prepare(`UPDATE ${progressTable} SET status=?,attempts=attempts+?,elapsed_ms=elapsed_ms+?,hint_used=CASE WHEN ? THEN 1 ELSE hint_used END,solution_used=CASE WHEN ? THEN 1 ELSE solution_used END,updated_at=? WHERE problem_id=?`)
            .run(status, patch.attempt ? 1 : 0, Math.max(0, Number(patch.elapsedMs || 0)), Number(Boolean(patch.hintUsed)), Number(Boolean(patch.solutionUsed)), timestamp, id);
        }
        if (recordPractice) {
          const elapsedMs = practice.status === "correct" && Number.isFinite(practice.elapsedMs) && practice.elapsedMs >= 0
            ? Math.min(86_400_000, Math.round(practice.elapsedMs)) : null;
          db.prepare(`INSERT INTO ${practiceTable}(id, problem_id, mate_ply, status, elapsed_ms, answered_at, outcome, source_type)
            VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
            .run(practice.id, id, current.matePly, practice.status, elapsedMs, timestamp, outcome || null, current.sourceType);
        }
        return api.get(id);
      }).immediate();
    },
    // Display candidates stay in a separate policy namespace from mate proofs.
    getLiveAnalysis(sfen, maxPly, attacker, engineKey, kind = "answer") {
      const key = cacheKeyFor(sfen, attacker, false, `live-${kind}:${engineKey}`);
      const r = db.prepare("SELECT * FROM tsume_cache WHERE position_key=? AND max_ply=? AND solver_version=?").get(key, maxPly, TSUME_SOLVER_VERSION);
      return r ? { ...json(r.metadata_json, {}), status:r.status, distance:r.distance ?? undefined, pv:json(r.pv_json, []), nodes:r.nodes,
        reason:r.reason, complete:false, exact:false, distanceExact:false, source:"cache" } : null;
    },
    putLiveAnalysis(sfen, maxPly, attacker, engineKey, result, kind = "answer") {
      if (!result.pv?.length || !["mate", "unknown", "practice"].includes(result.status)) return;
      const key = cacheKeyFor(sfen, attacker, false, `live-${kind}:${engineKey}`);
      const metadata = { depth:result.depth, engineName:result.engineName, selection:result.selection };
      db.prepare(`INSERT OR REPLACE INTO tsume_cache(position_key,max_ply,solver_version,status,distance,pv_json,nodes,reason,updated_at,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(key, maxPly, TSUME_SOLVER_VERSION, result.status, result.distance ?? null, JSON.stringify(result.pv), result.nodes || 0,
          result.reason || "live-answer", now(), JSON.stringify(metadata));
    },
    getCache(sfen, maxPly, attacker = normalizePositionKey(sfen).split(" ")[1] === "w" ? "white" : "black", iterative = false, policy = iterative ? "iterative-shortest" : "full-minimax-distance") {
      const cacheKey = cacheKeyFor(sfen, attacker, iterative, policy);
      const r = db.prepare("SELECT * FROM tsume_cache WHERE position_key=? AND max_ply=? AND solver_version=?").get(cacheKey, maxPly, TSUME_SOLVER_VERSION);
      return r && r.status !== "unknown" ? { status:r.status, distance:r.distance, pv:json(r.pv_json, []), nodes:r.nodes, reason:r.reason,
        exact:iterative, solver:"tsshogi-bounded-tsume", version:TSUME_SOLVER_VERSION, ...json(r.metadata_json, {}) } : null;
    },
    getCacheSeed(sfen, maxPly, attacker = normalizePositionKey(sfen).split(" ")[1] === "w" ? "white" : "black", iterative = false, policy = iterative ? "iterative-shortest" : "full-minimax-distance") {
      const exactKey = cacheKeyFor(sfen, attacker, iterative, policy);
      const prefix = `${normalizePositionKey(sfen)}|attacker:${attacker}|`;
      const rows = db.prepare("SELECT * FROM tsume_cache WHERE position_key LIKE ? AND max_ply=? AND solver_version=? AND position_key<>? AND status<>? ORDER BY length(pv_json) DESC,updated_at DESC")
        .all(`${prefix}%`, maxPly, TSUME_SOLVER_VERSION, exactKey, "unknown");
      const r = rows[0];
      return r ? { status:r.status, distance:r.distance, pv:json(r.pv_json, []), nodes:r.nodes, reason:r.reason,
        exact:r.position_key.includes("|mode:exact|"), solver:"tsshogi-bounded-tsume", version:TSUME_SOLVER_VERSION, ...json(r.metadata_json, {}) } : null;
    },
    putCache(sfen, maxPly, result, attacker = normalizePositionKey(sfen).split(" ")[1] === "w" ? "white" : "black", iterative = false, policy = iterative ? "iterative-shortest" : "full-minimax-distance", limits = {}) {
      if (result.status === "unknown") return;
      const cacheKey = cacheKeyFor(sfen, attacker, iterative, policy);
      const metadata = { complete:result.complete, allRepliesComplete:result.allRepliesComplete, distanceExact:result.distanceExact,
        depthLimited:result.depthLimited,
        remainingHandPieces:result.remainingHandPieces,
        selection:result.selection, bestMoveCount:result.bestMoveCount, verifiedBranches:result.verifiedBranches, rootMoves:result.rootMoves, source:result.source, solver:result.solver,
        engineName:result.engineName, engineVersion:result.engineVersion, searchLimits:{timeoutMs:limits.timeoutMs,nodeLimit:limits.nodeLimit} };
      const current = db.prepare("SELECT status,distance,pv_json,metadata_json FROM tsume_cache WHERE position_key=? AND max_ply=? AND solver_version=?").get(cacheKey, maxPly, TSUME_SOLVER_VERSION);
      if (current) {
        const currentResult = { status:current.status, distance:current.distance, pv:json(current.pv_json, []), exact:iterative, ...json(current.metadata_json, {}) };
        if (cacheQuality(currentResult) > cacheQuality(result)) return;
      }
      db.prepare(`INSERT OR REPLACE INTO tsume_cache(position_key,max_ply,solver_version,status,distance,pv_json,nodes,reason,updated_at,metadata_json) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(cacheKey, maxPly, TSUME_SOLVER_VERSION, result.status, result.distance ?? null, JSON.stringify(result.pv || []), result.nodes || 0, result.reason || null, now(), JSON.stringify(metadata));
    },
    verifyProblem(id, result) {
      const current=api.get(id);
      if(!current||current.sourceType==="classic"||current.verifiedStatus==="verified"||!isCompleteTsumeResult(result))return current;
      if(result.status==="mate"){
        if(result.distance!==current.matePly||!Array.isArray(result.pv)||result.pv.length!==current.matePly)return current;
        let checked;
        try { checked=validateMatePv(current.sfen,result.pv,{attacker:current.attacker,maxPly:current.matePly}); } catch { return current; }
        if(!checked.valid||checked.distance!==current.matePly)return current;
      }
      const verified = result.status === "mate" ? "verified" : result.status === "nomate" ? "rejected" : "unknown";
      db.prepare(`UPDATE tsume_problems SET
        verified_status=CASE WHEN @verified='unknown' AND verified_status='provider-trusted' THEN verified_status ELSE @verified END,
        mate_ply=CASE WHEN @verified='verified' THEN COALESCE(@distance,mate_ply) ELSE mate_ply END,
        solution_json=CASE WHEN @verified='verified' THEN @solution WHEN @verified='rejected' THEN '[]' ELSE solution_json END,
        engine_name=CASE WHEN @verified<>'unknown' THEN @engineName ELSE engine_name END,
        engine_version=CASE WHEN @verified<>'unknown' THEN @engineVersion ELSE engine_version END,
        verification_reason=@reason WHERE id=@id`).run({ verified, distance: result.distance ?? null, solution: JSON.stringify(result.pv || []), engineName: result.engineName || result.solver || "", engineVersion: result.engineVersion || result.version || "", reason: result.reason || null, id });
      return api.get(id);
    },
    providers() { return db.prepare(`SELECT p.manifest_json,(SELECT acquired_at FROM tsume_imports i WHERE i.provider_id=p.id ORDER BY updated_at DESC LIMIT 1) fetched_at,(SELECT sha256 FROM tsume_imports i WHERE i.provider_id=p.id ORDER BY updated_at DESC LIMIT 1) checksum FROM tsume_providers p WHERE p.enabled=1 ORDER BY p.name`).all().map((r) => ({ ...json(r.manifest_json, {}), fetchedAt: r.fetched_at || null, checksum: r.checksum || null })); },
    getImport(providerId, fileKey) { return db.prepare("SELECT * FROM tsume_imports WHERE provider_id=? AND file_key=?").get(providerId, fileKey) || null; },
    saveImport(data) { db.prepare(`INSERT INTO tsume_imports(provider_id,file_key,file_path,sha256,line_offset,seen_lines,valid_lines,broken_lines,imported_count,completed,acquired_at,updated_at) VALUES(@providerId,@fileKey,@filePath,@sha256,@lineOffset,@seenLines,@validLines,@brokenLines,@importedCount,@completed,@acquiredAt,@updatedAt) ON CONFLICT(provider_id,file_key) DO UPDATE SET sha256=excluded.sha256,line_offset=excluded.line_offset,seen_lines=excluded.seen_lines,valid_lines=excluded.valid_lines,broken_lines=excluded.broken_lines,imported_count=excluded.imported_count,completed=excluded.completed,acquired_at=excluded.acquired_at,updated_at=excluded.updated_at`).run({ sha256:null,lineOffset:0,seenLines:0,validLines:0,brokenLines:0,importedCount:0,completed:0,acquiredAt:null,...data,updatedAt:now() }); },
    counts() { const result = db.prepare(`SELECT COUNT(*) total,SUM(source_type='history') history,SUM(source_type='public') public,SUM(source_type='composed') composed,SUM(source_type='classic') classic FROM tsume_problems p WHERE ${visible}`).get(viewerArgs); return { total: Number(result.total || 0), history: Number(result.history || 0), public: Number(result.public || 0), composed: Number(result.composed || 0), classic: Number(result.classic || 0) }; },
    verifiedComposedCounts() {
      const rows = db.prepare(`SELECT p.mate_ply,COUNT(*) AS count FROM tsume_problems p
        WHERE p.source_type='composed' AND p.verified_status='verified' AND ${visible}
          AND NOT EXISTS (SELECT 1 FROM tsume_compose_exclusions e WHERE e.problem_id=p.id)
        GROUP BY p.mate_ply`).all(viewerArgs);
      return new Map(rows.map(row => [row.mate_ply, row.count]));
    },
    verifiedOnePlyCount({ ruleVersion, ruleVersions, verifyVersion, qualityReviewVersion }) {
      const versions = Array.isArray(ruleVersions) && ruleVersions.length ? ruleVersions : [ruleVersion];
      const placeholders = versions.map((_, index) => `@ruleVersion${index}`).join(", ");
      const ruleArgs = Object.fromEntries(versions.map((value, index) => [`ruleVersion${index}`, value]));
      return db.prepare(`SELECT COUNT(*) AS count FROM tsume_problems p
        WHERE p.source_type='composed' AND p.mate_ply=1 AND p.verified_status='verified' AND ${visible}
          AND NOT EXISTS (SELECT 1 FROM tsume_compose_exclusions e WHERE e.problem_id=p.id)
          AND json_extract(p.conditions_json,'$.compose.latest.status')='checked'
          AND json_extract(p.conditions_json,'$.compose.latest.ruleVersion') IN (${placeholders})
          AND json_extract(p.conditions_json,'$.compose.latest.verifyVersion')=@verifyVersion
          AND COALESCE(json_array_length(p.conditions_json,'$.compose.latest.pending'),0)=0
          AND COALESCE(
            json_extract(p.conditions_json,@reviewOutcomePath),
            CASE WHEN json_extract(p.conditions_json,'$.compose.review.version')=@qualityReviewVersion
              THEN json_extract(p.conditions_json,'$.compose.review.outcome') END
          )='kept'`).get({
        ...viewerArgs, ...ruleArgs, verifyVersion, qualityReviewVersion,
        reviewOutcomePath: `$.compose.reviews.${JSON.stringify(qualityReviewVersion)}.outcome`,
      }).count;
    },
    providerSignature(providerId) { return db.prepare("SELECT position_key,source_ply,mate_ply FROM tsume_problems WHERE provider_id=? AND verified_status<>'rejected'").all(providerId).map((r) => `${r.position_key}#${r.source_ply}#${r.mate_ply}`).sort().join("\n"); },
    retireProviderProblems(providerId, keys) {
      const keep = new Set(keys), rows = db.prepare("SELECT id,position_key FROM tsume_problems WHERE provider_id=? AND verified_status<>'rejected'").all(providerId);
      const retire = db.prepare("UPDATE tsume_problems SET verified_status='rejected',verification_reason='removed-from-composed' WHERE id=?");
      let removed = 0;
      for (const row of rows) if (!keep.has(row.position_key)) removed += retire.run(row.id).changes;
      return removed;
    },
    providerCount(providerId) { return Number(db.prepare("SELECT COUNT(*) count FROM tsume_problems WHERE provider_id=?").get(providerId)?.count || 0); },
    transaction(fn) { return db.transaction(fn)(); },
    stats() {
      // 集計は数十msかかり、詰将棋画面は数秒ごとに取得するため、DBが変わっていなければ前回の結果を返す
      const version = statsVersion();
      if (statsCache && statsCache.version === version) return structuredClone(statsCache.value);
      const value = api.statsUncached();
      statsCache = { version, value };
      return structuredClone(value);
    },
    statsUncached() {
      const result = { ...api.counts(), verified: 0, providerTrusted: 0, pending: 0, unknown: 0, rejected: 0, byMatePly: {}, availability: {}, groups: [] };
      for (const row of db.prepare(`SELECT source_type,mate_ply,verified_status,COUNT(*) count FROM tsume_problems p WHERE ${visible} GROUP BY source_type,mate_ply,verified_status ORDER BY source_type,mate_ply,verified_status`).all(viewerArgs)) {
        const count = Number(row.count || 0), status = row.verified_status;
        const statusKey = status === 'provider-trusted' ? 'providerTrusted' : status;
        if (statusKey in result) result[statusKey] += count;
        result.byMatePly[row.mate_ply] ||= { total: 0, available:0, history: 0, public: 0, composed: 0, classic: 0, verified: 0, providerTrusted: 0, pending: 0, unknown: 0, rejected: 0 };
        result.byMatePly[row.mate_ply].total += count; result.byMatePly[row.mate_ply][row.source_type] += count;
        if (statusKey in result.byMatePly[row.mate_ply]) result.byMatePly[row.mate_ply][statusKey] += count;
        if (status === 'verified' || status === 'provider-trusted') result.byMatePly[row.mate_ply].available += count;
        result.groups.push({ sourceType: row.source_type, matePly: Number(row.mate_ply), verifiedStatus: status, count });
      }
      for (const row of db.prepare(`SELECT p.source_type,p.mate_ply,p.verified_status,COALESCE(g.status,'unattempted') progress_status,COUNT(*) count
        FROM tsume_problems p LEFT JOIN ${progressTable} g ON g.problem_id=p.id
        WHERE p.verified_status IN ('verified','provider-trusted') AND ${visible}
        GROUP BY p.source_type,p.mate_ply,p.verified_status,COALESCE(g.status,'unattempted')`).all(viewerArgs)) {
        const count = Number(row.count || 0), progressStatus = row.progress_status;
        for (const ply of [String(row.mate_ply), ...(row.mate_ply >= 13 && (row.verified_status === 'verified' || row.source_type === 'classic') ? ["13+"] : [])]) {
          result.availability[ply] ||= {};
          for (const source of ["all", row.source_type, ...(["history", "public"].includes(row.source_type) ? ["practical"] : [])]) {
            result.availability[ply][source] ||= { all: 0, unattempted: 0, wrong: 0, correct: 0 };
            result.availability[ply][source].all += count;
            if (progressStatus in result.availability[ply][source]) result.availability[ply][source][progressStatus] += count;
          }
        }
      }
      return result;
    },
    close() { db.close(); },
  };
  return api;
}
