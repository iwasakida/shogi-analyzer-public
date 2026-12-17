import {engineProfiles,savedEngineId,saveEngineId,engineProfileLabel} from "./lib/engine-profiles.mjs";
import { UserEngines, concurrentEngineProfile } from "./lib/user-engines.mjs";
import { engineCapacity, RemoteEngineHost, remoteSpawn, remoteEngineOptions } from "./lib/remote-engine.mjs";
import { HOME_DESIGNS, readHomeDesign, saveHomeDesign } from "./lib/home-design.mjs";
import { readProKifuUpdateLog } from './lib/pro-kifu-update-log.mjs';
import { createProKifuDailyUpdater } from './lib/pro-kifu-daily-update.mjs';
import { normalizeProKifu, normalizeProKoushuSource } from './lib/pro-kifu-names.mjs';
import { readProKifu } from "./lib/pro-kifu.mjs";
import { readDojoCandidates, drawDojoCandidate } from "./lib/endgame-dojo.mjs";
import { hasRequiredMateProof, NEXT_MOVE_RULE_VERSION } from "./lib/next-move.mjs";
import { invertEngineScore } from "./lib/score-display.mjs";
import { analysisOutputTimeout } from "./lib/analysis-output-timeout.mjs";
import { savedKifuTags, validateSavedKifuTags, withSavedKifuTags } from "./lib/saved-kifu-tags.mjs";
import { createMateWorker } from "./lib/tsume-mate-engine-sync.mjs";
import { IdleAnalysis, macIdleMilliseconds } from "./lib/idle-analysis.mjs";
import { IdleAnalysisOrder } from "./lib/idle-analysis-order.mjs";
import { KifuStrengthStore, KIFU_STRENGTH_ANALYSIS_VERSION, KIFU_STRENGTH_SETTINGS } from "./lib/kifu-strength.mjs";
import { createServer } from "node:http";
import { createAccessAuth } from "./lib/access-auth.mjs";
import { createUserAccounts } from "./lib/user-accounts.mjs";
import { spawn } from "node:child_process";
import { mkdir, readFile, rename, writeFile, stat } from "node:fs/promises";
import { readFileSync, statSync, renameSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { responseEncoding, sendJsonResponse } from "./lib/json-response.mjs";
import { createRequestTimingLog } from "./lib/request-timing.mjs";
import { gzip, brotliCompress, constants as zlibConstants } from "node:zlib";
import { promisify } from "node:util";
import next from "next";
import nextEnv from "@next/env";
import { WebSocketServer, WebSocket } from "ws";
import { Position } from "tsshogi";
import { createPublicResearchStore, handlePublicResearchApi } from "./lib/public-research.mjs";
import { createResearchStore } from "./lib/research-store.mjs";
import { handleResearchApi } from "./lib/research-api.mjs";
import { createTsumeStore } from "./lib/tsume-store.mjs";
import { TsumeService } from "./lib/tsume-service.mjs";
import { TsumeExtractionManager } from "./lib/tsume-extraction.mjs";
import { composeEngineSolve, handleTsumeApi } from "./lib/tsume-api.mjs";
import { TsumeComposeManager } from "./lib/tsume-compose-manager.mjs";
import { TsumeComposeIdle } from "./lib/tsume-compose-idle.mjs";
import { HISSHI_IDLE_WORKERS, HisshiComposeIdle, loadHisshiProblems, visibleHisshiProblems } from "./lib/hisshi-compose-idle.mjs";
import { koushuCommentary } from "./lib/koushu-commentary.mjs";
import { hasVerifiedSingleAnswer, reviewDB } from "./lib/koushu-review.mjs";
import { playableKoushu, readKoushuProblems } from "./lib/koushu-generate.mjs";
import { decorateKoushu } from "./lib/koushu.mjs";
import { KOUSHU_IDLE_THREADS, KoushuComposeIdle } from "./lib/koushu-compose-idle.mjs";
import { forceComposeActive } from "./lib/force-compose.mjs";
import { collectComposeBundle, handleClusterRequest } from "./lib/cluster-compose.mjs";
import { verifyComposition } from "./lib/tsume-compose-verify.mjs";
import { listLegalMoves as listTsumeLegalMoves, parsePosition as parseTsumePosition, validateMatePv } from "./lib/tsume-solver.mjs";
import { TsumeError } from "./lib/tsume-errors.mjs";
import { TsumePublicImportManager } from "./lib/tsume-public-import.mjs";
import { importComposedTsume } from "./lib/tsume-composed.mjs";
import { importClassicTsume } from "./lib/tsume-classic.mjs";
import { UsiReadyGate } from "./lib/usi-ready-gate.mjs";
import { BACKUP_MAX_BYTES, createUserBackupManager } from "./lib/user-backup.mjs";
import { nextMoveAnalysisSettingsForContext } from "./lib/next-move-analysis-settings.mjs";
import { mergeSharedNextProblems, migrateSharedPuzzles, migratePrivateNextProblems } from "./lib/shared-puzzles.mjs";
import { sanitizeOpening } from "./lib/opening-metadata.mjs";
import { validateHistoryMetadata, applyHistoryMetadata } from "./lib/kifu-history-edit.mjs";
import { mergeKifuHistory } from "./lib/kifu-history.mjs";
import { assignTsumeOwners } from "./lib/tsume-owners.mjs";
import { USER_RECORD_KINDS, USER_RECORD_MAX_BYTES, emptyUserRecord, mergeUserRecord } from "./lib/user-records.mjs";

nextEnv.loadEnvConfig(process.cwd());
const lifecycleLog = (event, details = {}) => console.info(`[ServerLifecycle] ${JSON.stringify({time:new Date().toISOString(),event,pid:process.pid,...details})}`);
process.on("uncaughtExceptionMonitor", (error, origin) => lifecycleLog("fatal", {origin,error:error.stack || String(error)}));
process.on("exit", code => lifecycleLog("exit", {code}));
const projectDir = process.cwd();
const dataRoot = process.env.USER_DATA_DIR || join(projectDir, ".data");
const accounts = createUserAccounts(process.env.APP_USERS_FILE || join(dataRoot,"users.sqlite"), { username:process.env.APP_LOGIN_ID, passwordHash:process.env.APP_LOGIN_PASSWORD_HASH });
const accessAuth = createAccessAuth({ accounts, onDeleteAccount: (user) => deleteAccountData(user) });
// 退会した人のデータ（2026-11-28）。すぐには消さず .data/deleted-users/ に30日置き（間違えたときに管理者が戻せる）、そのあと消す
const deletedUsersDir = join(dataRoot, "deleted-users");
const DELETED_USER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
function deleteAccountData(user) {
  if (!user?.id || user.id === "owner") throw new Error("管理者は退会できません。");
  // ほかの要求が途中で利用者の作業場所を作り直さないよう、ここは await を挟まずに続けて行う
  for (const client of wss.clients) if (client.userId === user.id) client.close(1008, "account deleted");
  const engine = userEngines.peek(user.id);
  if (engine) { engine.dispose(); userEngines.engines.delete(user.id); }
  const workspace = workspaces.get(user.id);
  workspaces.delete(user.id);
  if (workspace) workspace.close();
  for (const [id, session] of sessions) if (session.userId === user.id) sessions.delete(id);
  const store = createTsumeStore(sharedTsumeFile);
  try { store.deleteOwnedProblems(user.id); } finally { store.close(); }
  publicResearchStore.removeOwner(user.id);
  const dir = join(dataRoot, "users", user.id);
  mkdirSync(deletedUsersDir, { recursive: true, mode: 0o700 });
  try { renameSync(dir, join(deletedUsersDir, `${user.id}-${Date.now()}`)); } catch (error) { if (error.code !== "ENOENT") throw error; }
  lifecycleLog("account-deleted", { userId: user.id });
}
function purgeDeletedUsers(now = Date.now()) {
  let names = [];
  try { names = readdirSync(deletedUsersDir); } catch (error) { if (error.code !== "ENOENT") console.error(`[Accounts] ${error.message}`); return; }
  for (const name of names) {
    const deletedAt = Number(name.split("-").at(-1));
    if (Number.isFinite(deletedAt) && now - deletedAt >= DELETED_USER_RETENTION_MS) {
      try { rmSync(join(deletedUsersDir, name), { recursive: true, force: true }); console.log(`[Accounts] 退会から30日たったデータを消しました: ${name}`); }
      catch (error) { console.error(`[Accounts] ${error.message}`); }
    }
  }
}
purgeDeletedUsers();
setInterval(() => purgeDeletedUsers(), 24 * 60 * 60 * 1000).unref();
const sharedTsumeFile = process.env.TSUME_DB_FILE || join(dataRoot,"tsume.sqlite");
// 必死問題: 同梱の data/hisshi.json と、未操作時に作った分（全員で共有）
const hisshiFiles = { baseFile: join(projectDir, "data", "hisshi.json"), composedFile: process.env.HISSHI_COMPOSED_FILE || join(dataRoot, "hisshi-composed.json") };
// 好手問題: scripts/generate-koushu.mjs がプロ棋士の棋譜から作る（全員で共有）
const koushuProblemsFile = process.env.KOUSHU_PROBLEMS_FILE || join(dataRoot, "koushu-problems.json");
const sharedNextProblemsFile = process.env.NEXT_MOVE_PROBLEMS_FILE || join(dataRoot,"next-move-problems.json");
const dojoPositionsFile = join(dataRoot,"endgame-dojo.json");
await migrateSharedPuzzles({dataRoot,users:accounts.list(),tsumeFile:sharedTsumeFile,nextProblemsFile:sharedNextProblemsFile});
await migratePrivateNextProblems({dataRoot,users:accounts.list(),nextProblemsFile:sharedNextProblemsFile});
// 実戦詰将棋（利用者の対局から作った詰将棋）を持ち主だけに出す（2026-11-28。lib/tsume-owners.mjs）
try { const owners = await assignTsumeOwners({tsumeFile:sharedTsumeFile,dataRoot,users:accounts.list()}); if (owners.owned || owners.orphan) console.log(`[Tsume] 実戦詰将棋の持ち主を付けました: ${JSON.stringify(owners)}`); }
catch (error) { console.error(`[Tsume] 実戦詰将棋の持ち主を付けられません: ${error.message}`); }
const publicResearchStore = createPublicResearchStore(join(dataRoot,"public-research.sqlite"));
let sharedPublicImport;
let sharedComposedImported = false;
let sharedClassicsImported = false;
const workspaces = new Map();
const idleOrder = new IdleAnalysisOrder(workspaces);
const workspaceFor = (user) => {
  if (!user) throw new Error("ログインが必要です。");
  if (!workspaces.has(user.id)) workspaces.set(user.id, createUserWorkspace(user));
  return workspaces.get(user.id);
};
const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "0.0.0.0";
const port = Number(process.env.PORT || 3000);
const analysisLimitMs = Math.min(60_000, Math.max(1_000, Number(process.env.USI_ANALYSIS_LIMIT_MS || 60_000)));
// Large NNUE files and a 512MB hash can take well over 15 seconds to become
// ready on a cold start.  A solve request waits on readyok; this timer guards a
// genuinely stuck process, rather than acting as part of the search budget.
const engineStartupTimeoutMs = Math.max(3_000, Number(process.env.USI_STARTUP_TIMEOUT_MS || 45_000));
const engineOutputTimeoutMs = Math.max(5_000, Number(process.env.USI_OUTPUT_TIMEOUT_MS || 20_000));
const heartbeatIntervalMs = Math.max(5_000, Number(process.env.WS_HEARTBEAT_INTERVAL_MS || 15_000));
const suisho5NetworkSha256 = "768068f0d534a0603a5d38bcd143de6bbca820d5f1c95a14d40863e5b7892d76";
const evaluationHashes = new Map();
function configuredEvaluationModel(configuration) {
  try {
    const options = configuration.options;
    const configuredPath = configuration.path;
    if (!configuredPath) return null;
    const enginePath = isAbsolute(configuredPath) ? configuredPath : resolve(projectDir, configuredPath);
    const evalFile = resolve(dirname(enginePath), String(options.EvalDir || "eval"), "nn.bin");
    const info = statSync(evalFile, { bigint: true });
    const version = `${info.ino}:${info.size}:${info.ctimeNs}`;
    let cached = evaluationHashes.get(evalFile);
    if (cached?.version !== version) {
      cached = { version, hash: createHash("sha256").update(readFileSync(evalFile)).digest("hex") };
      evaluationHashes.set(evalFile, cached);
    }
    const { hash } = cached;
    return configuration.id !== "current" ? `${configuration.label} NNUE (${hash})` : hash === suisho5NetworkSha256 ? "水匠5 NNUE（やねうら王へ組み込み）" : `NNUE（${evalFile}）`;
  } catch { return null; }
}
const initialProfiles=await engineProfiles(dataRoot,projectDir);
const selectedEngineId=await savedEngineId(dataRoot);
const initialEngineProfile=initialProfiles.find(profile=>profile.id===selectedEngineId&&profile.available)||initialProfiles[0];
const singleKingEngineProfile=initialProfiles.find(profile=>profile.id!=="current"&&profile.available&&profile.supportsSingleKing);
if(initialEngineProfile.id!==selectedEngineId)console.error("選択した将棋ソフトを利用できないため、従来の設定で起動します。");
let switchingEngine=false;
let switchingCandidate=null;
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
// Next.js 16 では app.prepare() の前に getUpgradeHandler() を呼べないため、使うときに取り出す（2026-11-28）
const handleNextUpgrade = (...args) => app.getUpgradeHandler()(...args);

function createUserWorkspace(user) {
  // The original files remain owner's files; other accounts never use legacy paths.
  const userDir = user.id === "owner" ? dataRoot : join(dataRoot,"users",user.id);
  const dataFile = (env, name) => user.id === "owner" ? process.env[env] || join(userDir,name) : join(userDir,name);
  const backupDir = dataFile("BACKUP_DIR","backups");
  const engineContext = (context = {}) => ({ ...context, requestId:`${user.id}:${context.requestId || ""}` });
  const ownEngine = () => userEngines.get(user.id);
  const scopedEngine = {
    // Diagnostics must not reveal another user's current position or engine commands.
    diagnostics: (position) => {
      const own = userEngines.peek(user.id);
      return { ...(own || engine).diagnostics(position), ...(!own ? {connected:false,starting:false,processRunning:false,analyzing:false} : {}), activeSfen:null, commands:[], receivedPv:[] };
    },
    prepareTsume: (context) => ownEngine().prepareTsume(engineContext(context)),
    waitForReady: (context) => ownEngine().waitForReady(engineContext(context)),
    solveTsumeFallback: async (payload) => ({ ...await ownEngine().solveTsumeFallback({...payload,context:engineContext(payload.context),generation:`${user.id}:${payload.generation}`}), generation:payload.generation, commands:[] }),
    cancelTsume: (generation) => userEngines.peek(user.id)?.cancelTsume(`${user.id}:${generation}`),
  };
const historyFile = dataFile("KIFU_HISTORY_FILE","kifu-history-v2.json");
const legacyHistoryFile = dataFile("LEGACY_KIFU_HISTORY_FILE","kifu-history.json");
const savedKifuFile = dataFile("SAVED_KIFU_FILE","saved-analysis-kifu.json");
const nextMoveAnswersFile = dataFile("NEXT_MOVE_ANSWERS_FILE","next-move-answers.json");
const nextMoveProblemsFile = dataFile("NEXT_MOVE_PROBLEMS_FILE","next-move-problems.json");
const nextMoveProgressFile = dataFile("NEXT_MOVE_PROGRESS_FILE","next-move-progress.json");
const backupSettingsFile = dataFile("BACKUP_SETTINGS_FILE","backup-settings.json");
const backupStateFile = dataFile("BACKUP_STATE_FILE","backup-state.json");
const strengthStore = new KifuStrengthStore(join(userDir, "kifu-strength.sqlite"));
const researchDbFile = dataFile("RESEARCH_DB_FILE","research.sqlite");
const researchStore = createResearchStore(researchDbFile);
publicResearchStore.backfillFolderDates(user.id, researchStore);
const tsumeDbFile = sharedTsumeFile;
const tsumeStore = createTsumeStore(tsumeDbFile, {progressFile:join(userDir,"tsume-progress.sqlite"), restoreSharedProblems:user.id === "owner" && user.role === "admin", viewerId:user.id});
if (!sharedClassicsImported) {
  try {
    importClassicTsume(tsumeStore, process.env.TSUME_CLASSIC_FILE);
    sharedClassicsImported = true;
  } catch (error) { console.error(`[Tsume] 古典詰将棋を登録できません: ${error.message}`); }
}
const tsumeService = new TsumeService();
const tsumeCompose = new TsumeComposeManager({ directory: join(userDir, "tsume-compose") });
// 未操作時の作品作成は管理者だけ。解析ソフトの利用は未操作時の解析として扱い、操作が始まったら中断する。
const tsumeComposeIdle = user.id === "owner" ? new TsumeComposeIdle({ stateFile: join(userDir, "tsume-compose", "idle.json"), store: tsumeStore,
  verify: (item, options = {}) => verifyComposition(item, { engineSolve: composeEngineSolve(scopedEngine, { idleAnalysis: true }), ...options }) }) : null;
// 2026-12-03 必死問題の自動作成を休止し、未操作時の枠を好手問題の再解析に回す。
const hisshiAutoCompose = process.env.HISSHI_IDLE_COMPOSE === "1";
const hisshiComposeIdle = tsumeComposeIdle && hisshiAutoCompose ? new HisshiComposeIdle({ ...hisshiFiles, stateFile: join(userDir, "hisshi-compose", "idle.json"),
  enabled: () => Boolean(tsumeComposeIdle.state?.enabled) || forceComposeActive() }) : null;
const koushuComposeIdle = tsumeComposeIdle ? new KoushuComposeIdle({ problemsFile: koushuProblemsFile, stateFile: join(dataRoot, "koushu-generate-state.json"),
  logFile: join(dataRoot, "koushu-generate.log.jsonl"), proFile: join(dataRoot, "pro-kifu.json"), dataRoot, projectDir,
  threads: KOUSHU_IDLE_THREADS + (hisshiAutoCompose ? 0 : HISSHI_IDLE_WORKERS),
  prioritizeReview: !hisshiAutoCompose,
  reviewEnabled: () => idleAnalysis.state.enabled && Boolean(tsumeComposeIdle.state?.enabled),
  enabled: () => Boolean(tsumeComposeIdle.state?.enabled) || forceComposeActive() }) : null;
const tsumeExtraction = new TsumeExtractionManager({ historyFile, dbFile: tsumeDbFile, ownerId: user.id });
if (!sharedComposedImported) {
  sharedComposedImported = true;
  try { const composed = importComposedTsume(tsumeStore, process.env.TSUME_COMPOSED_FILE !== undefined ? { file: process.env.TSUME_COMPOSED_FILE } : {}); if (composed.imported) console.log(`[Tsume] 自動作成の詰将棋を${composed.imported}問登録しました`); }
  catch (error) { console.error(`[Tsume] 自動作成の詰将棋を登録できません: ${error.message}`); }
}
sharedPublicImport ||= new TsumePublicImportManager({ sourceDir:join(dataRoot,"tsume-sources"), dbFile:tsumeDbFile, store:tsumeStore });
const tsumePublicImport = {
  start: input => ({...sharedPublicImport.start(input), counts:tsumeStore.stats()}),
  cancel: () => ({...sharedPublicImport.cancel(), counts:tsumeStore.stats()}),
  getState: () => ({...sharedPublicImport.getState(), counts:tsumeStore.stats()}),
};
const idleAnalysis = new IdleAnalysis({
  stateFile: join(userDir, "idle-analysis.json"), historyFile, settingsFile: backupSettingsFile, problemsFile: nextMoveProblemsFile, progressFile: nextMoveProgressFile, playerName: "", ownerId:user.id,
  dojoFile: dojoPositionsFile, proFile:user.id === "owner" ? join(dataRoot,"pro-kifu.json") : undefined,
  canProcessPro: async () => !(await Promise.all([...workspaces.values()].map(workspace => workspace.idleAnalysis.hasPendingHistory()))).some(Boolean),
  enabledByAdmin: user.id === "owner" ? undefined : () => workspaces.get("owner")?.idleAnalysis.state.enabled === true,
  busyReason: () => (idleOrder.owner && idleOrder.owner !== user.id) ? `idleOrder.owner=${idleOrder.owner}`
    : [...userEngines.engines.values()].some(engine => engine.analyzing && !engine.activeContext?.idleAnalysis) ? "engine.analyzing(user)"
    : [...userEngines.engines.values()].some(engine => [...engine.tsumeJobs].some(job => !job.idle)) ? "tsumeJob(user)"
    : [...sessions.values()].some(s => s.context?.purpose === "next-move-generation" && Date.now() - (s.lastAnalysisRequestAt || 0) < 10_000) ? "next-move-generation"
    : [...workspaces.values()].some(w => w.extracting()) ? "extracting" : "",
  busy() { return Boolean(this.busyReason()); },
  complete: (game, settings, insufficient, side) => {
    nextProgressWrite = nextProgressWrite.catch(() => {}).then(async () => {
      let saved = {}; try { saved = JSON.parse(await readFile(nextMoveProgressFile,"utf8")); } catch (error) { if (error.code !== "ENOENT") throw error; }
      const value = {status:insufficient ? "failed" : "completed",fingerprint:game.fingerprint,analysisSettings:settings,
        history:{positionHash:game.positionHash,side,version:NEXT_MOVE_RULE_VERSION}};
      saved[game.id] = value; if (game.fingerprint) saved[`fingerprint:${game.fingerprint}`] = value;
      await mkdir(dirname(nextMoveProgressFile),{recursive:true}); const temp = `${nextMoveProgressFile}.tmp-${randomUUID()}`; await writeFile(temp,JSON.stringify(saved)); await rename(temp,nextMoveProgressFile);
    }); return nextProgressWrite;
  },
  claim: () => idleOrder.claim(user.id), release: (lane, elapsedMs, worked) => idleOrder.release(user.id, lane, elapsedMs, worked),
  // 有効な作成・再解析を並行して進め、利用者の操作で中断する。
  composeStep: tsumeComposeIdle ? async (signal, onLabel) => {
    let hisshi = null, koushu = null;
    if (hisshiComposeIdle) {
      signal.addEventListener("abort", () => hisshiComposeIdle.abort(), { once: true });
      hisshi = hisshiComposeIdle.step(signal).catch((error) => { console.warn(`[HisshiCompose] ${error.message}`); return false; });
    }
    if (koushuComposeIdle) koushu = koushuComposeIdle.step(signal).catch((error) => { console.warn(`[Koushu] ${error.message}`); return false; });
    const worked = await tsumeComposeIdle.step(signal, onLabel);
    if (worked) return true;
    if (hisshi && hisshiComposeIdle.running) { onLabel(hisshiComposeIdle.current); const done = await hisshi; if (done) return true; }
    else if (await hisshi) return true;
    if (koushu && koushuComposeIdle.running) onLabel(koushuComposeIdle.current);
    return Boolean(await koushu);
  } : undefined,
  analyze: (sfen, settings, signal) => analyzeIdlePosition(user.id, sfen, settings, signal),
  proveMate: async (sfen, options, signal) => {
    signal.throwIfAborted();
    const generation = randomUUID();
    const abort = () => tsumeService.cancel(generation, "idle-paused");
    signal.addEventListener("abort", abort, {once:true});
    try {
      const result = await tsumeService.solve({sfen, options, generation, background:true, idleAnalysis:true});
      signal.throwIfAborted();
      return result;
    } finally { signal.removeEventListener("abort", abort); }
  },
  extract: async (game, ply, signal) => {
      const rows = game.backgroundSource === "pro" ? await readProKifu(join(dataRoot,"pro-kifu.json")) : JSON.parse(await readFile(historyFile, "utf8"));
      if (!rows.some(row => row.id === game.id && !row.deletedAt)) return 0;
      return await new Promise((resolve, reject) => {
        const worker = createMateWorker(new URL("./workers/extract-history-worker.mjs", import.meta.url), { workerData: { game: {...game, positions:[game.positions[ply]]}, sourcePly:ply, dbFile:tsumeDbFile, ownerId: game.backgroundSource === "pro" ? null : user.id, maxPly:21, timeoutMs:15000, nodeLimit:250000, problemLimit:1 } });
        const abort = () => { void worker.terminate(); reject(new DOMException("Paused", "AbortError")); };
        signal.addEventListener("abort", abort, { once:true });
        worker.on("message", message => { if (message.type === "done") resolve(message.created); if (message.type === "error") reject(new Error(message.error)); });
        worker.on("error", reject);
        worker.on("exit", code => { signal.removeEventListener("abort", abort); if (code) reject(new Error("詰将棋の解析を中断しました。")); });
        if (signal.aborted) abort();
      });
  },
});
const userBackups = createUserBackupManager({ backupDir, historyFile, legacyHistoryFile, savedKifuFile, nextMoveAnswersFile, nextMoveProblemsFile, nextMoveProgressFile, settingsFile: backupSettingsFile, stateFile: backupStateFile, researchFile: researchDbFile, tsumeFile: tsumeDbFile, appVersion: JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")).version, researchStore, tsumeStore, composeManager: tsumeCompose, scopeNextProblems: async (rows, restoredHistory) => {
  const histories = await Promise.all(accounts.list().map(async account => {
    const file = account.id === user.id ? null : join(account.id === "owner" ? dataRoot : join(dataRoot,"users",account.id),"kifu-history-v2.json");
    return [account.id, new Set((file ? await readStoredJSON(file, []) : restoredHistory).map(game => game.id).filter(id => typeof id === "string" && id.length))];
  }));
  return rows.filter(row => row.ownerId === user.id || (!row.ownerId && typeof row.sourceId === "string" && row.sourceId && histories.filter(([,ids]) => ids.has(row.sourceId)).length === 1 && histories.find(([,ids]) => ids.has(row.sourceId))?.[0] === user.id)).map(row => ({...row,ownerId:user.id}));
} });
const compressHistory = promisify(gzip);
const compressHistoryBrotli = promisify(brotliCompress);
// 利用者ごとの履歴ファイル → 直近に返した版の本文と圧縮結果
const historyResponseCache = new Map();
let historyWrite = Promise.resolve();
let savedKifuWrite = Promise.resolve();
let nextAnswersWrite = Promise.resolve();
let nextProgressWrite = Promise.resolve();
let userRecordWrites = Promise.resolve();

async function readStoredJSON(file, fallback) {
  let raw;
  try { raw = await readFile(file, "utf8"); }
  catch (error) { if (error?.code === "ENOENT") return fallback; throw error; }
  const value = JSON.parse(raw);
  if (Array.isArray(fallback) ? !Array.isArray(value) : !value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`保存データの形式が不正です: ${file}`);
  }
  return value;
}

async function readKifuHistory(includeDeleted = false) {
  const saved = await readStoredJSON(historyFile, []);
  const seen = new Set();
  return saved.filter((item) => {
    const keys = [
      item.id && `id:${item.id}`,
      item.fingerprint && `fingerprint:${item.fingerprint}`,
      `text:${String(item.text || "").replace(/\s+/g, "")}`,
    ].filter(Boolean);
    if (!keys.length || keys.some((key) => seen.has(key))) return false;
    keys.forEach((key) => seen.add(key));
    return includeDeleted || !item.deletedAt;
  });
}

async function saveKifuHistory(item, metadataOverride, remove = false) {
  historyWrite = historyWrite.catch(() => {}).then(async () => {
    const saved = await readKifuHistory(true);
    if (metadataOverride || remove) {
      const previous = saved.find(entry => entry.id === item.id);
      if (!previous || previous.deletedAt) throw new Error("棋譜が見つかりません。履歴を再読み込みしてください。");
      item = remove ? {...previous, deletedAt:Date.now()} : applyHistoryMetadata(previous, metadataOverride);
    }
    const next = metadataOverride || remove ? saved.map(entry => entry.id === item.id ? item : entry) : mergeKifuHistory(saved, item);
    await mkdir(dirname(historyFile), { recursive: true });
    const temporaryFile = `${historyFile}.tmp-${process.pid}-${randomUUID()}`;
    await writeFile(temporaryFile, JSON.stringify(next, null, 2), "utf8");
    await rename(temporaryFile, historyFile);
    return next.filter(entry => !entry.deletedAt);
  });
  return historyWrite;
}

function sendJSON(res, status, body) {
  sendJsonResponse(res, status, body);
}

async function handleKifuHistory(req, res) {
  if (req.method === "GET") {
    const info = await stat(historyFile, {bigint:true}).catch(error => { if(error.code === "ENOENT") return null; throw error; });
    const etag = info ? `W/"${info.size}-${info.mtimeNs}"` : 'W/"empty"';
    const headers = {"Content-Type":"application/json; charset=utf-8", "Cache-Control":"private, no-cache", "ETag":etag, "Vary":"Accept-Encoding, X-Shogi-User, Cookie"};
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); res.end(); return; }
    // 同じ版（etag）の履歴は読み込み・JSON化・圧縮をやり直さない（6MB超で毎回100ms前後かかっていた）
    let cached = historyResponseCache.get(historyFile);
    if (!cached || cached.etag !== etag) {
      const body = Buffer.from(JSON.stringify(await readKifuHistory()));
      cached = { etag, body, gzip: null, br: null };
      historyResponseCache.set(historyFile, cached);
    }
    const accept = req.headers["accept-encoding"] || "";
    const supported = ["br", "gzip"];
    const encoding = responseEncoding(accept, cached.body.length > 1024 ? supported : []) ?? responseEncoding(accept, supported);
    if (!encoding) { res.writeHead(406, headers); res.end(); return; }
    if (encoding === "br") {
      cached.br ??= await compressHistoryBrotli(cached.body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: cached.body.length } });
      res.writeHead(200, {...headers,"Content-Encoding":"br"}); res.end(cached.br);
    } else if (encoding === "gzip") {
      cached.gzip ??= await compressHistory(cached.body);
      res.writeHead(200, {...headers,"Content-Encoding":"gzip"}); res.end(cached.gzip);
    } else { res.writeHead(200, headers); res.end(cached.body); }
    return;
  }
  if (req.method !== "POST" && req.method !== "PATCH" && req.method !== "DELETE") {
    sendJSON(res, 405, { error: "Method Not Allowed" });
    return;
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > 2_000_000) {
      sendJSON(res, 413, { error: "棋譜データが大きすぎます。" });
      return;
    }
  }
  try {
    const item = JSON.parse(body);
    if (req.method === "DELETE") {
      if (typeof item?.id !== "string" || item.id.length > 100) { sendJSON(res,400,{error:"棋譜IDが不正です。"}); return; }
      const saved = await saveKifuHistory({id:item.id}, undefined, true);
      for (const client of wss.clients) if (client.readyState === WebSocket.OPEN && client.userId === user.id) client.send(JSON.stringify({type:"kifu-history-updated"}));
      sendJSON(res,200,saved);
      return;
    }
    if (req.method === "PATCH") {
      if (typeof item?.id !== "string" || item.id.length > 100) { sendJSON(res, 400, {error:"棋譜IDが不正です。"}); return; }
      let metadata;
      try { metadata = validateHistoryMetadata(item); } catch (error) { sendJSON(res, 400, {error:error.message}); return; }
      const saved = await saveKifuHistory({id:item.id}, metadata);
      for (const client of wss.clients) if (client.readyState === WebSocket.OPEN && client.userId === user.id) client.send(JSON.stringify({type:"kifu-history-updated"}));
      sendJSON(res, 200, saved);
      return;
    }
    if (!item || typeof item.text !== "string" || !item.text.trim() || typeof item.id !== "string") {
      sendJSON(res, 400, { error: "棋譜履歴の形式が不正です。" });
      return;
    }
    if (JSON.stringify(item).includes("\uFFFD")) {
      sendJSON(res, 400, { error: "文字コードが不正な棋譜は保存できません。元ファイルをUTF-8またはCP932で再読込してください。" });
      return;
    }
    const safeItem = {
      id: item.id.slice(0, 100),
      text: item.text.trim(),
      savedAt: Number.isFinite(item.savedAt) ? item.savedAt : Date.now(),
      blackName: typeof item.blackName === "string" ? item.blackName.slice(0, 100) : undefined,
      whiteName: typeof item.whiteName === "string" ? item.whiteName.slice(0, 100) : undefined,
      moves: Number.isFinite(item.moves) ? Math.max(0, Math.floor(item.moves)) : 0,
      source: typeof item.source === "string" ? item.source.slice(0, 200) : undefined,
      fingerprint: typeof item.fingerprint === "string" ? item.fingerprint.slice(0, 500) : undefined,
      playerResult: ["win", "loss", "draw", "unknown"].includes(item.playerResult) ? item.playerResult : undefined,
      opening: sanitizeOpening(item.opening),
      blackStrategy: typeof item.blackStrategy === "string" ? item.blackStrategy.slice(0, 400) : undefined,
      whiteStrategy: typeof item.whiteStrategy === "string" ? item.whiteStrategy.slice(0, 400) : undefined,
      positions: Array.isArray(item.positions) ? item.positions.slice(0, 1000).map((position) => ({
        sfen: typeof position?.sfen === "string" ? position.sfen.slice(0, 500) : "",
        move: typeof position?.move === "string" ? position.move.slice(0, 100) : "局面",
        moveUsi: typeof position?.moveUsi === "string" ? position.moveUsi.slice(0, 20) : undefined,
        last: typeof position?.last === "string" ? position.last.slice(0, 2) : undefined,
        analysis: position?.analysis && typeof position.analysis === "object" ? position.analysis : undefined,
      })).filter((position) => position.sfen) : undefined,
    };
    const saved = await saveKifuHistory(safeItem);
    // Acknowledge persistence without making a phone download the entire archive.
    for (const client of wss.clients) if (client.readyState === WebSocket.OPEN && client.userId === user.id) client.send(JSON.stringify({type:"kifu-history-updated"}));
    sendJSON(res, 200, req.headers.prefer === "return=minimal" ? {saved:true,id:safeItem.id} : saved);
  } catch (error) {
    console.error(`[KIFU history] ${error.message}`);
    sendJSON(res, 500, { error: "棋譜履歴を保存できませんでした。" });
  }
}

async function readSavedKifu() {
  return (await readStoredJSON(savedKifuFile, [])).map(withSavedKifuTags);
}

async function saveAnalyzedKifu(item) {
  savedKifuWrite = savedKifuWrite.catch(() => {}).then(async () => {
    const saved = await readSavedKifu();
    const next = [item, ...saved.filter((entry) => entry.id !== item.id)]
      .sort((a, b) => b.savedAt - a.savedAt);
    await mkdir(dirname(savedKifuFile), { recursive: true });
    const temporaryFile = `${savedKifuFile}.tmp-${process.pid}-${randomUUID()}`;
    await writeFile(temporaryFile, JSON.stringify(next, null, 2), "utf8");
    await rename(temporaryFile, savedKifuFile);
    return next;
  });
  return savedKifuWrite;
}

async function handleSavedKifu(req, res) {
  if (req.method === "GET") {
    sendJSON(res, 200, await readSavedKifu());
    return;
  }
  if (req.method === "DELETE") {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const id = url.searchParams.get("id");
    if (!id) {
      sendJSON(res, 400, { error: "削除する棋譜が指定されていません。" });
      return;
    }
    savedKifuWrite = savedKifuWrite.catch(() => {}).then(async () => {
      const saved = await readSavedKifu();
      const next = saved.filter((item) => item.id !== id);
      if (next.length === saved.length) return saved;
      await mkdir(dirname(savedKifuFile), { recursive: true });
      const temporaryFile = `${savedKifuFile}.tmp-${process.pid}-${randomUUID()}`;
      await writeFile(temporaryFile, JSON.stringify(next, null, 2), "utf8");
      await rename(temporaryFile, savedKifuFile);
      return next;
    });
    sendJSON(res, 200, await savedKifuWrite);
    return;
  }
  if (req.method !== "POST") {
    sendJSON(res, 405, { error: "Method Not Allowed" });
    return;
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (Buffer.byteLength(body) > 2_000_000) {
      sendJSON(res, 413, { error: "保存する棋譜データが大きすぎます。" });
      return;
    }
  }
  try {
    const item = JSON.parse(body);
    if (!item || typeof item.id !== "string" || !Array.isArray(item.positions) || !item.positions.length) {
      sendJSON(res, 400, { error: "保存棋譜の形式が不正です。" });
      return;
    }
    const positions = item.positions.slice(0, 1000).map((position) => ({
      sfen: typeof position?.sfen === "string" ? position.sfen.slice(0, 500) : "",
      move: typeof position?.move === "string" ? position.move.slice(0, 100) : "編集局面",
      moveUsi: typeof position?.moveUsi === "string" ? position.moveUsi.slice(0, 20) : undefined,
      last: typeof position?.last === "string" ? position.last.slice(0, 2) : undefined,
    })).filter((position) => position.sfen);
    if (!positions.length) {
      sendJSON(res, 400, { error: "保存できる局面がありません。" });
      return;
    }
    let tags;
    try { tags = validateSavedKifuTags(item.tags === undefined ? savedKifuTags(item) : item.tags); }
    catch (error) { sendJSON(res, 400, { error: error.message }); return; }
    let metadataOverride;
    try { if (item.metadataOverride !== undefined) metadataOverride = validateHistoryMetadata(item.metadataOverride); }
    catch (error) { sendJSON(res, 400, { error: error.message }); return; }
    const safeItem = {
      ...(metadataOverride ? { metadataOverride } : {}),
      id: item.id.slice(0, 100),
      title: typeof item.title === "string" ? item.title.slice(0, 200) : "保存した棋譜",
      tags,
      savedAt: Number.isFinite(item.savedAt) ? item.savedAt : Date.now(),
      blackName: metadataOverride?.blackName ?? (typeof item.blackName === "string" ? item.blackName.slice(0, 100) : undefined),
      whiteName: metadataOverride?.whiteName ?? (typeof item.whiteName === "string" ? item.whiteName.slice(0, 100) : undefined),
      positions,
    };
    sendJSON(res, 200, await saveAnalyzedKifu(safeItem));
  } catch (error) {
    console.error(`[Saved KIFU] ${error.message}`);
    sendJSON(res, 500, { error: "検討棋譜を保存できませんでした。" });
  }
}

let dojoDrawQueue = Promise.resolve();
async function handleAuthenticatedRequest(req, res) {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (url.pathname === "/api/home-design") {
    if (req.method !== "GET" && req.method !== "POST") { sendJSON(res,405,{error:"Method Not Allowed"}); return; }
    const file=join(userDir,"home-design-user.json");
    (async()=>{
      if(req.method === "GET")return sendJSON(res,200,await readHomeDesign(file));
      let raw="";
      for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>256)return sendJSON(res,413,{error:"設定が大きすぎます。"});}
      let value;try{value=JSON.parse(raw);}catch{return sendJSON(res,400,{error:"設定の形式が不正です。"});}
      if(!value || !HOME_DESIGNS.includes(value.design))return sendJSON(res,400,{error:"ホームのデザインが不正です。"});
      return sendJSON(res,200,await saveHomeDesign(file,value));
    })().catch(()=>{if(!res.headersSent)sendJSON(res,500,{error:"ホームのデザインを読み込み・保存できませんでした。"});});
    return;
  }
  if (url.pathname === "/api/kifu-history") {
    sendJSON(res, 410, { error: "この履歴は初期化されました。" });
    return;
  }
  if (url.pathname === "/api/kifu-history-v2") {
    handleKifuHistory(req, res).catch((error) => {
      console.error(`[KIFU history] ${error.message}`);
      if (!res.headersSent) sendJSON(res, 500, { error: "棋譜履歴を処理できませんでした。" });
      else res.end();
    });
    return;
  }
  if (url.pathname === "/api/kifu-strength") {
    if (req.method !== "GET") return sendJSON(res, 405, { error: "Method Not Allowed" });
    try {
      const [games, settings] = await Promise.all([idleAnalysis.games(historyFile), readStoredJSON(backupSettingsFile, {})]);
      const savedName = JSON.parse(settings["shogi-settings"] || "{}").userPreferences?.playerName;
      const playerName = settings["shogi-player-names-v1"] ?? savedName ?? "";
      res.setHeader("Cache-Control", "private, no-store");
      return sendJSON(res, 200, strengthStore.report(games, playerName, strengthProfile().key));
    } catch (error) {
      console.error(`[KifuStrength] ${error.message}`);
      return sendJSON(res, 500, { error: "棋力分析を読み込めませんでした。" });
    }
  }
  if (url.pathname === "/api/pro-kifu/updates") {
    if (user.id !== "owner" || user.role !== "admin") { sendJSON(res,403,{error:"管理者権限が必要です。"}); return; }
    if (req.method !== "GET") { sendJSON(res,405,{error:"Method Not Allowed"}); return; }
    void readProKifuUpdateLog(dataRoot).then(value=>sendJSON(res,200,value)).catch(()=>sendJSON(res,500,{error:"更新記録を読み込めませんでした。"}));
    return;
  }
  if (url.pathname === "/api/pro-kifu") {
    if(req.method!=="GET"){sendJSON(res,405,{error:"Method Not Allowed"});return;}
    void readProKifu(join(dataRoot,"pro-kifu.json")).then(savedRows=>{
      const rows=savedRows.map(normalizeProKifu);
      const id=url.searchParams.get("id");
      if(id){const game=rows.find(row=>row.id===id);sendJSON(res,game?200:404,game||{error:"棋譜がありません。"});}
      else sendJSON(res,200,rows.map(({text,...metadata})=>metadata));
    }).catch(error=>{console.error('[Pro Kifu]',error.message);if(!res.headersSent)sendJSON(res,500,{error:"プロ棋譜を読み込めませんでした。"});});
    return;
  }
  if (url.pathname === "/api/endgame-dojo/random") {
    if (req.method !== "GET" && req.method !== "POST") return sendJSON(res,405,{error:"Method Not Allowed"});
    dojoDrawQueue = dojoDrawQueue.catch(() => {}).then(async () => {
      const rows = await readDojoCandidates(dojoPositionsFile);
      const lostFile = join(userDir,"endgame-dojo-lost.json");
      let lostIds; try { lostIds=JSON.parse(await readFile(lostFile,"utf8")); } catch(error) { if(error.code!=="ENOENT") throw error; lostIds=[]; }
      if(!Array.isArray(lostIds)||lostIds.some(id=>typeof id!=="string"))throw new Error("対戦結果の保存形式が不正です。");
      if(req.method === "POST") {
        let body=""; for await(const chunk of req){body+=chunk;if(Buffer.byteLength(body)>100000)return sendJSON(res,413,{error:"データが大きすぎます。"});}
        const ids=JSON.parse(body).lostIds;
        if(!Array.isArray(ids)||ids.length>1000||ids.some(id=>typeof id!=="string"||id.length>120))return sendJSON(res,400,{error:"対戦結果が不正です。"});
        const valid=new Set(rows.map(row=>row.id)); const merged=[...new Set([...lostIds,...ids.filter(id=>valid.has(id))])];
        await mkdir(userDir,{recursive:true});const temp=`${lostFile}.${randomUUID()}.tmp`;await writeFile(temp,JSON.stringify(merged));await rename(temp,lostFile);
        return sendJSON(res,200,{saved:true});
      }
      const seenFile = join(userDir,"endgame-dojo-seen.json");
      let saved;
      try { saved = JSON.parse(await readFile(seenFile,"utf8")); }
      catch (error) { if (error.code !== "ENOENT") throw error; saved = []; }
      if (!Array.isArray(saved) || saved.some(id => typeof id !== "string")) throw new Error("出題履歴の保存形式が不正です。");
      const seen = new Set(saved);
      const id = url.searchParams.get("id");
      const source=url.searchParams.get("source")||"all",progress=url.searchParams.get("progress")||"unseen";
      if(!["all","own","pro"].includes(source)||!["unseen","lost","all"].includes(progress))return sendJSON(res,400,{error:"出題条件が不正です。"});
      // 自分の対局の局面だけを出すため、出題元に関係なく自分の棋譜履歴を読む
      const histories=JSON.parse(await readFile(historyFile,"utf8").catch(error=>{if(error.code==="ENOENT")return "[]";throw error;}));
      const result = drawDojoCandidate(id ? rows.filter(row => row.id === id) : rows,url.searchParams.get("exclude") || "",Math.random,seen,{source,progress:id ? "all" : progress,lost:new Set(lostIds),ownIds:new Set(histories.filter(game=>!game.deletedAt).map(game=>game.id))});
      const origin = rows.find(row => row.id === result.position?.id)?.source;
      if (result.position && origin?.type === "pro") {
        const game = (await readProKifu(join(dataRoot,"pro-kifu.json"))).find(row => row.id === origin.id);
        if (game) {
          const {event,blackName,whiteName,blackRank,whiteRank} = normalizeProKifu(game);
          result.position.source = {type:"pro",event:event || "",blackName,whiteName,blackRank,whiteRank};
        }
      }
      if (result.position && origin?.type === "history") {
        const games = histories;
        const game = games.find(item => item.id === origin.id && !item.deletedAt);
        if (game) {
          const header = typeof game.text === "string" ? game.text.split(/\r?\n/).slice(0,100).join("\n") : "";
          const field = pattern => (header.match(pattern)?.[1] || "").trim().slice(0,200);
          const blackName = String(game.metadataOverride?.blackName || game.blackName || field(/^(?:先手|下手)[：:]\s*(.+)$/m)).trim().slice(0,200);
          const whiteName = String(game.metadataOverride?.whiteName || game.whiteName || field(/^(?:後手|上手)[：:]\s*(.+)$/m)).trim().slice(0,200);
          if (blackName && whiteName) result.position.source = {type:"history",event:field(/^(?:棋戦|大会)[：:]\s*(.+)$/m),blackName,whiteName};
        }
      }
      if (!id && url.searchParams.get("draw") === "1" && result.position) {
        seen.add(result.position.id);
        const previous = url.searchParams.get("exclude");
        if (previous) seen.add(previous);
        await mkdir(userDir,{recursive:true});
        const temporary = `${seenFile}.${randomUUID()}.tmp`;
        await writeFile(temporary,JSON.stringify([...seen]));
        await rename(temporary,seenFile);
      }
      sendJSON(res,200,result);
    });
    void dojoDrawQueue.catch(error => {console.error("[EndgameDojo]",error.message);if (!res.headersSent) sendJSON(res,500,{error:"終盤道場の局面を読み込めませんでした。"});});
    return;
  }
  if (url.pathname === "/api/saved-kifu") {
    handleSavedKifu(req, res).catch((error) => {
      console.error(`[Saved KIFU] ${error.message}`);
      if (!res.headersSent) sendJSON(res, 500, { error: "保存棋譜を処理できませんでした。" });
      else res.end();
    });
    return;
  }
  if(url.pathname==="/api/engine-selection"){
    if(user.role!=="admin"){sendJSON(res,403,{error:"管理者権限が必要です。"});return;}
    if(!["GET","POST"].includes(req.method)){sendJSON(res,405,{error:"Method Not Allowed"});return;}
    void (async()=>{
      const profiles=await engineProfiles(dataRoot,projectDir);
      const view=()=>({selected:engine.configuration.id,switching:switchingEngine,profiles:profiles.map(profile=>({id:profile.id,label:engineProfileLabel(profile,profile.id===engine.configuration.id?engine.configuration.engineName:profile.id===initialEngineProfile.id?initialEngineProfile.engineName:undefined,profile.id==='current'?configuredEvaluationModel(profile):undefined),available:profile.available,reason:profile.reason}))});
      if(req.method==="GET"){sendJSON(res,200,view());return;}
      let raw="";for await(const chunk of req){raw+=chunk;if(Buffer.byteLength(raw)>256){sendJSON(res,413,{error:"設定が大きすぎます。"});return;}}
      let input;try{input=JSON.parse(raw);}catch{sendJSON(res,400,{error:"設定の形式が不正です。"});return;}
      const profile=profiles.find(item=>item.id===input?.id);
      if(!profile){sendJSON(res,400,{error:"将棋ソフトが不正です。"});return;}
      if(!profile.available){sendJSON(res,409,{error:profile.reason});return;}
      if(switchingEngine){sendJSON(res,409,{error:"将棋ソフトを切り替え中です。しばらくお待ちください。"});return;}
      if(profile.id===engine.configuration.id){sendJSON(res,200,view());return;}
      switchingEngine=true;
      let candidate;
      try {
        candidate=new UsiEngine(()=>{},profile);switchingCandidate=candidate;
        const ready=candidate.readyGate.wait(engineStartupTimeoutMs+2000,()=>Error("新しい将棋ソフトの起動確認に失敗しました。"));
        candidate.startProcess();await ready;
        await saveEngineId(dataRoot,profile.id);
        pauseIdleAnalysis();
        userEngines.replace(user.id,candidate);engine=candidate;candidate.send=routeEngineMessage;
        for(const session of sessions.values()){session.latestAnalysis=null;session.latestBestmove=null;session.status=null;}
        for(const ws of wss.clients)ws.close(1012,"engine changed");
        sendJSON(res,200,{...view(),switching:false});
      }catch(error){candidate?.dispose();sendJSON(res,503,{error:"切り替えに失敗しました。現在のソフトを継続します。",detail:error.message});}
      finally{switchingEngine=false;switchingCandidate=null;}
    })().catch(error=>{console.error("[Engine selection]",error.message);if(!res.headersSent)sendJSON(res,500,{error:"将棋ソフトの設定を読み込めませんでした。"});});
    return;
  }
  if (url.pathname === "/api/engine-info" && req.method === "GET") {
    const diagnostics = scopedEngine.diagnostics();
    sendJSON(res, 200, { engine: diagnostics, evaluation: diagnostics.evaluationModel || JSON.stringify(diagnostics.options) });
    return;
  }
  if (url.pathname === "/api/public-research" || url.pathname.startsWith("/api/public-research/")) {
    void handlePublicResearchApi(req,res,url,{user:accounts.get(user.id),personalStore:researchStore,publicStore:publicResearchStore})
      .catch(error => { if(!res.headersSent)sendJSON(res,500,{error:"公開研究を処理できませんでした。"});console.error(error); });
    return;
  }
  if (url.pathname === "/api/next-move-answers") {
    (async () => {
      if (req.method === "GET") return sendJSON(res, 200, await readStoredJSON(nextMoveAnswersFile, []));
      if (req.method !== "POST") return sendJSON(res, 405, { error: "Method Not Allowed" });
      let body=""; for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body)>1_000_000) return sendJSON(res,413,{error:"回答履歴が大きすぎます。"}); }
      const value=JSON.parse(body); if (!value || typeof value.id !== "string") return sendJSON(res,400,{error:"回答履歴の形式が不正です。"});
      nextAnswersWrite = nextAnswersWrite.catch(() => {}).then(async () => {
        const saved=await readStoredJSON(nextMoveAnswersFile, []);
        const next=[...saved.filter((item)=>item.id!==value.id),value].slice(-500); await mkdir(dirname(nextMoveAnswersFile),{recursive:true}); const temporary=`${nextMoveAnswersFile}.tmp-${process.pid}-${randomUUID()}`; await writeFile(temporary,JSON.stringify(next,null,2)); await rename(temporary,nextMoveAnswersFile); sendJSON(res,201,value);
      });
      await nextAnswersWrite;
    })().catch((error)=>{ if(!res.headersSent) sendJSON(res,400,{error:"回答履歴を保存できませんでした。"}); }); return;
  }
  if (url.pathname === "/api/idle-analysis") {
    (async () => {
      await idleAnalysis.loaded;
      if (req.method === "GET") return sendJSON(res, 200, idleAnalysis.getState());
      if (req.method !== "POST") return sendJSON(res, 405, {error:"Method Not Allowed"});
      let raw = ""; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 1000) return sendJSON(res,413,{error:"設定が大きすぎます。"}); }
      const value = JSON.parse(raw);
      if (typeof value.enabled !== "boolean") return sendJSON(res,400,{error:"設定が不正です。"});
      return sendJSON(res,200,await idleAnalysis.setEnabled(value.enabled));
    })().catch(error => { if (!res.headersSent) sendJSON(res,400,{error:error.message}); });
    return;
  }
  if (url.pathname === "/api/next-move-problems") {
    (async () => {
      if (req.method === "GET") return sendJSON(res, 200, (await readStoredJSON(nextMoveProblemsFile, [])).filter(item => item.ownerId === user.id && hasRequiredMateProof(item)));
      if (req.method !== "POST") return sendJSON(res, 405, { error: "Method Not Allowed" });
      let raw=""; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw)>5_000_000) return sendJSON(res,413,{error:"問題データが大きすぎます。"}); }
      const value=JSON.parse(raw); const rows=Array.isArray(value) ? value : value?.problems;
      if (!Array.isArray(rows) || !rows.every((item) => item && typeof item.id === "string" && typeof item.sfen === "string")) return sendJSON(res,400,{error:"問題データが不正です。"});
      const merged = await mergeSharedNextProblems(nextMoveProblemsFile, rows.map(row => ({...row,ownerId:user.id})));
      sendJSON(res,201,merged);
    })().catch(()=>{ if(!res.headersSent) sendJSON(res,400,{error:"問題を保存できませんでした。"}); }); return;
  }
  if (url.pathname === "/api/next-move-progress") {
    (async () => {
      if (req.method === "GET") return sendJSON(res,200,await readStoredJSON(nextMoveProgressFile, {}));
      if (req.method === "POST") {
        let raw=""; for await (const chunk of req) { raw+=chunk; if(Buffer.byteLength(raw)>5_000_000) return sendJSON(res,413,{error:"解析状態が大きすぎます。"}); }
        const value=JSON.parse(raw);
        if(!value || typeof value!=="object" || Array.isArray(value)) return sendJSON(res,400,{error:"解析状態の形式が不正です。"});
        nextProgressWrite = nextProgressWrite.catch(() => {}).then(async () => {
          const next={...await readStoredJSON(nextMoveProgressFile, {}),...value};
          await mkdir(dirname(nextMoveProgressFile),{recursive:true});
          const temporary=`${nextMoveProgressFile}.tmp-${process.pid}-${randomUUID()}`;
          await writeFile(temporary,JSON.stringify(next,null,2)); await rename(temporary,nextMoveProgressFile);
          return sendJSON(res,201,next);
        }); await nextProgressWrite; return;
      }
      return sendJSON(res,405,{error:"Method Not Allowed"});
    })().catch(() => { if (!res.headersSent) sendJSON(res,400,{error:"解析状態を保存できませんでした。"}); });
    return;
  }
  if (url.pathname === "/api/backups") {
    (async () => {
      if (req.method === "GET") return sendJSON(res, 200, await userBackups.list());
      if (req.method !== "POST") return sendJSON(res, 405, { error: "Method Not Allowed" });
      let raw="", bytes=0;
      for await (const chunk of req) {
        bytes += Buffer.byteLength(chunk);
        if (bytes>BACKUP_MAX_BYTES+8*1024*1024) return sendJSON(res,413,{error:"バックアップ要求が大きすぎます。"});
        raw += chunk;
      }
      const input=raw?JSON.parse(raw):{};
      if (input.action === "restore") {
        if (input.data && (typeof input.name !== "string" || !/^[a-zA-Z0-9._-]+\.json$/.test(input.name) || input.name.includes(".."))) throw new Error("バックアップ名が不正です。");
        const result = input.data ? await userBackups.restoreData(input.data, input.settings, input.name) : await userBackups.restore(input.name, input.settings);
        publicResearchStore.syncOwner(accounts.get(user.id),researchStore);
        return sendJSON(res, 200, result);
      }
      return sendJSON(res, 201, await userBackups.create(input.settings, false));
    })().catch((error) => { console.error(`[Backup] ${error.message}`); if (!res.headersSent) sendJSON(res, error.status || 400, { error: error.message || "バックアップを処理できませんでした。" }); });
    return;
  }
  if (url.pathname === "/api/backups/status") {
    (async () => {
      if (req.method !== "GET") return sendJSON(res, 405, { error: "Method Not Allowed" });
      return sendJSON(res, 200, await userBackups.getStatus());
    })().catch((error) => { if (!res.headersSent) sendJSON(res, 500, { error: "バックアップ状態を取得できませんでした。" }); });
    return;
  }
  if (url.pathname === "/api/practice-settings") {
    (async () => {
      if (req.method === "GET") return sendJSON(res, 200, await userBackups.getPracticeSettings());
      if (req.method !== "POST") return sendJSON(res, 405, {error:"Method Not Allowed"});
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 9_000_000) return sendJSON(res, 413, {error:"設定が大きすぎます。"}); }
      const body = JSON.parse(raw);
      return sendJSON(res, 200, await userBackups.persistPracticeSettings(body.settings, body.initialize === true));
    })().catch(error => { if (!res.headersSent) sendJSON(res, 400, {error:error.message || "出題・対局設定を保存できませんでした。"}); });
    return;
  }
  if (url.pathname === "/api/backups/settings") {
    (async () => {
      if (req.method !== "POST") return sendJSON(res, 405, { error: "Method Not Allowed" });
      let raw = "";
      for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > 9_000_000) return sendJSON(res, 413, { error: "設定データが大きすぎます。" }); }
      const settings = await userBackups.persistSettings(JSON.parse(raw || "{}"));
      return sendJSON(res, 200, { saved: true, keys: Object.keys(settings).length });
    })().catch((error) => { if (!res.headersSent) sendJSON(res, 400, { error: error.message || "設定を保存できませんでした。" }); });
    return;
  }
  if (url.pathname.startsWith("/api/backups/")) {
    (async () => {
      if (req.method !== "GET") return sendJSON(res, 405, { error: "Method Not Allowed" });
      const name = decodeURIComponent(url.pathname.slice("/api/backups/".length));
      if (!/^[a-zA-Z0-9._-]+\.json$/.test(name) || name.includes("..")) return sendJSON(res, 400, { error: "バックアップ名が不正です。" });
      const file = join(backupDir, name), data = await readFile(file);
      if (data.length > BACKUP_MAX_BYTES) return sendJSON(res, 413, { error: "バックアップが大きすぎます。" });
      res.writeHead(200, { "Content-Type": "application/json", "Content-Disposition": `attachment; filename=\"${name}\"`, "Cache-Control": "no-store" }); res.end(data);
    })().catch((error) => { if (!res.headersSent) sendJSON(res, error.code === "ENOENT" ? 404 : 400, { error: "バックアップを取得できませんでした。" }); });
    return;
  }
  if (url.pathname === "/api/research" || url.pathname.startsWith("/api/research/")) {
    void handleResearchApi(req, res, url, researchStore).then(() => {
      if (req.method === "GET" || res.statusCode >= 300) return;
      publicResearchStore.syncOwner(accounts.get(user.id),researchStore);
    }).catch((error) => console.error(`[Research] ${error.message}`));
    return;
  }
  // 必死・好手の解答記録、PC対局・終盤道場の対局履歴（lib/user-records.mjs）。POST は端末の記録と合わせて保存し、合わせた結果を返す
  if (url.pathname.startsWith("/api/user-records/")) {
    (async () => {
      const kind = url.pathname.slice("/api/user-records/".length).replace(/\/+$/, "");
      if (!USER_RECORD_KINDS[kind]) return sendJSON(res, 404, {error:"記録の種類が不正です。"});
      const file = join(userDir, "user-records", `${kind}.json`);
      const read = async () => { try { return JSON.parse(await readFile(file, "utf8")); } catch (error) { if (error.code === "ENOENT") return emptyUserRecord(kind); throw error; } };
      if (req.method === "GET") return sendJSON(res, 200, {value: mergeUserRecord(kind, await read())});
      if (req.method !== "POST") return sendJSON(res, 405, {error:"Method Not Allowed"});
      let raw = ""; for await (const chunk of req) { raw += chunk; if (Buffer.byteLength(raw) > USER_RECORD_MAX_BYTES) return sendJSON(res, 413, {error:"記録が大きすぎます。"}); }
      const input = JSON.parse(raw || "{}");
      const run = userRecordWrites.catch(() => {}).then(async () => {
        const merged = mergeUserRecord(kind, await read(), input?.value);
        await mkdir(dirname(file), {recursive:true});
        const temporary = `${file}.tmp-${randomUUID()}`;
        await writeFile(temporary, JSON.stringify(merged)); await rename(temporary, file);
        return merged;
      });
      userRecordWrites = run;
      return sendJSON(res, 200, {value: await run});
    })().catch(error => { console.error(`[UserRecords] ${error.message}`); if (!res.headersSent) sendJSON(res, 400, {error:"記録を保存できませんでした。"}); });
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/hisshi/problems") {
    try { const data = await loadHisshiProblems(hisshiFiles); sendJSON(res, 200, { problems: visibleHisshiProblems(data), compose: hisshiComposeIdle?.getState() || null }); }
    catch (error) { console.error(`[Hisshi] ${error.message}`); sendJSON(res, 500, { error: "必死問題を読み込めません" }); }
    return;
  }
  if (req.method === "GET" && url.pathname === "/api/koushu/problems") {
    try {
      const candidates = playableKoushu(await readKoushuProblems(koushuProblemsFile));
      const reviews = reviewDB(dataRoot);
      let verified;
      try {
        verified = candidates.filter(problem => hasVerifiedSingleAnswer(problem, reviews.get(problem)));
      } finally {
        reviews.close();
      }
      const problems = verified.map(decorateKoushu).map(problem => {
        const { source } = problem;
        const commentary = koushuCommentary(problem);
        return {
          ...problem,
          explanation: commentary?.paragraphs,
          explanationAlternative: commentary?.alternative,
          source: source?.type === "pro" ? normalizeProKoushuSource(source) : source,
        };
      });
      sendJSON(res, 200, { problems });
    }
    catch (error) { console.error(`[Koushu] ${error.message}`); sendJSON(res, 500, { error: "好手問題を読み込めません" }); }
    return;
  }
  if (url.pathname === "/api/tsume" || url.pathname.startsWith("/api/tsume/")) {
    void handleTsumeApi(req, res, url, { store: tsumeStore, service: tsumeService, extraction: tsumeExtraction,
      publicImport: tsumePublicImport, engineFallback: scopedEngine, compose: tsumeCompose, composeIdle: tsumeComposeIdle, admin: user.id === "owner" && user.role === "admin" }).catch((error) => console.error(`[Tsume] ${error.message}`));
    return;
  }
  delete req.headers["x-shogi-home-design"];
  if ((req.method === "GET" || req.method === "HEAD") &&
      ["/", "/guide", "/guide/pc", "/guide/sp"].includes(url.pathname)) {
    try {
      req.headers["x-shogi-home-design"] = (await readHomeDesign(join(userDir, "home-design-user.json"))).design;
    } catch (error) {
      console.error("[Home design]", error.message);
    }
  }
  return handle(req, res);
}
  userBackups.startAutomatic({ intervalMs:24 * 60 * 60 * 1000 });
  return { handle:handleAuthenticatedRequest, idleAnalysis, composeIdle:tsumeComposeIdle, strengthStore, strengthGames: () => idleAnalysis.games(historyFile), extracting: () => Boolean(tsumeService.active && !tsumeService.active.job.payload.idleAnalysis) || tsumeExtraction.getState().status === "running" || tsumePublicImport.getState().status === "running", close() { strengthIdleController?.abort(); strengthStore.close(); userBackups.stopAutomatic(); idleAnalysis.close(); hisshiComposeIdle?.abort(); koushuComposeIdle?.abort(); tsumeExtraction.cancel(); tsumePublicImport.cancel(); tsumeCompose.cancel(); tsumeCompose.cancelBatch(); researchStore.close(); tsumeStore.close(); } };
}

// 利用者の解析ソフトの席（docs/cluster.md）。本体の席が埋まったら、設定があれば別のMacでSSH越しに動かす
const engineSeats = engineCapacity();
const remoteEngineHost = engineSeats.remote && engineSeats.remote.slots > 0 ? new RemoteEngineHost({ host: engineSeats.remote.host }) : null;
remoteEngineHost?.start();
function seatProfile(profile, location) {
  const limited = concurrentEngineProfile(profile, location === "remote" ? engineSeats.remote : engineSeats.local);
  return location === "remote" ? { ...limited, options: remoteEngineOptions(limited.options, { projectDir, remoteDir: engineSeats.remote.dir }) } : limited;
}

class UsiEngine {
  constructor(send, configuration=initialEngineProfile, { location = "local", lowPriority = false } = {}) {
    this.send = send;
    this.location = location;
    this.lowPriority = lowPriority;
    this.baseConfiguration = configuration;
    this.configuration=seatProfile(configuration, location);
    this.processConfiguration=this.configuration;
    this.singleKingConfiguration=configuration.supportsSingleKing===false&&singleKingEngineProfile
      ? seatProfile(singleKingEngineProfile, location) : null;
    this.disposed=false;
    this.child = null;
    this.buffer = "";
    this.ready = false;
    this.analyzing = false;
    this.latest = {};
    this.candidates = new Map();
    this.pendingCandidates = new Map();
    this.pendingDepth = null;
    this.pendingLatest = {};
    this.pendingCommitTimer = null;
    this.minimumDepth = -1;
    this.activeDurationMs = analysisLimitMs;
    try {
      const options = this.configuration.options;
      this.configuredMultiPV = Math.max(1, Number(options.MultiPV || 1));
    } catch { this.configuredMultiPV = 1; }
    this.multiPV = this.configuredMultiPV;
    this.currentEngineMultiPV = this.configuredMultiPV;
    this.timer = null;
    this.analysisTimeout = null;
    this.stopReason = null;
    this.activeSFEN = null;
    this.activeRootPosition = null;
    this.activeStartedAt = null;
    this.activeSessionId = null;
    this.activeContext = {};
    this.activeGoCommand = null;
    this.pendingRequest = null;
    this.startupTimeout = null;
    this.stopTimeout = null;
    this.restartingAfterStopTimeout = false;
    this.outputTimeout = null;
    this.commandHistory = [];
    this.tsumeWaiters = new Map();
    this.tsumeQueue=Promise.resolve();
    this.tsumeJobs=new Set();
    this.tsumeOwner=null;
    this.deferredAnalysis=null;
    this.probeWaiters = new Map();
    this.readyGate = new UsiReadyGate();
    this.commandReadyGate = new UsiReadyGate();
    this.commandReady = false;
    this.engineName = "USI engine";
    this.engineAuthor = "";
    this.evaluationModel = configuredEvaluationModel(this.configuration);
    this.singleKingEvaluationModel = this.singleKingConfiguration ? configuredEvaluationModel(this.singleKingConfiguration) : null;
  }

  emit(type, payload = {}) { this.send(this.activeSessionId, { type, sessionId: this.activeSessionId, ...this.activeContext, ...payload }); }

  clearEngineTimers() {
    if (this.startupTimeout) clearTimeout(this.startupTimeout);
    if (this.stopTimeout) clearTimeout(this.stopTimeout);
    if (this.outputTimeout) clearTimeout(this.outputTimeout);
    if (this.pendingCommitTimer) clearTimeout(this.pendingCommitTimer);
    this.startupTimeout = null;
    this.stopTimeout = null;
    this.outputTimeout = null;
    this.pendingCommitTimer = null;
  }

  commitPendingCandidates(complete = false) {
    if (!this.pendingCandidates.has(1) || !Object.keys(this.pendingLatest).length) return false;
    const publishedCount = this.candidates.size;
    const contiguous = [];
    for (let multipv = 1; multipv <= this.multiPV; multipv += 1) {
      const candidate = this.pendingCandidates.get(multipv);
      if (!candidate) break;
      contiguous.push(candidate);
    }
    if (!contiguous.length || (complete && contiguous.length < this.multiPV)) return false;
    // Once a wider candidate set is visible, never replace it with fewer lines.
    if (!complete && this.candidates.size && contiguous.length < this.candidates.size) return false;
    this.candidates = new Map(contiguous.map((candidate) => [candidate.multipv, candidate]));
    this.latest = { ...this.pendingLatest, candidates: contiguous };
    if (String(this.activeContext?.purpose || "").startsWith("next-move-") && !complete) {
      console.info(`[NextMove] ${JSON.stringify({ event: "candidate-commit", problemId: this.activeContext?.problemId || null, requestId: this.activeContext?.requestId || null, purpose: this.activeContext?.purpose || null, sfen: this.activeSFEN, requestedMultiPV: this.multiPV, complete, candidateCount: contiguous.length, candidates: contiguous.map((candidate) => ({ multipv: candidate.multipv, move: candidate.pv?.[0] || null, score: candidate.score || null, pvLength: candidate.pv?.length || 0 })) })}`);
    }
    if (this.pendingCommitTimer) clearTimeout(this.pendingCommitTimer);
    this.pendingCommitTimer = null;
    if (complete) {
      this.pendingCandidates.clear();
      this.pendingDepth = null;
      this.pendingLatest = {};
    }
    if (contiguous.length > publishedCount) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), 150);
    return true;
  }

  schedulePendingCandidateFallback() {
    // Usually all MultiPV lines arrive together. Some positions return fewer root
    // moves, however, so do not leave a new position blank forever waiting for 5.
    if (this.pendingCommitTimer) return;
    this.pendingCommitTimer = setTimeout(() => {
      this.pendingCommitTimer = null;
      this.commitPendingCandidates(false);
    }, 700);
  }

  armOutputTimeout() {
    if (this.outputTimeout) clearTimeout(this.outputTimeout);
    this.outputTimeout = null;
    if (!this.analyzing || this.stopReason) return;
    const timeoutMs = analysisOutputTimeout({ purpose:this.activeContext?.purpose,
      startedAt:this.activeStartedAt, durationMs:this.activeDurationMs,
      stopReason:this.stopReason, silenceMs:engineOutputTimeoutMs });
    this.outputTimeout = setTimeout(() => {
      if (!this.analyzing) return;
      this.emit("error", { code: "engine_timeout", retryable: true, message: `将棋エンジンから${Math.round(engineOutputTimeoutMs / 1000)}秒間応答がありません。解析を停止しました。` });
      this.requestStop("engine-timeout");
    }, timeoutMs);
  }

  requestStop(reason) {
    if (!this.analyzing) return false;
    this.stopReason = reason;
    if (this.commandReady) {
      this.commandReady = false;
      this.commandReadyGate.markStarting();
      clearTimeout(this.analysisTimeout);
      this.analysisTimeout = null;
      this.write("stop");
      const child = this.child;
      this.stopTimeout = setTimeout(() => {
        // The same deadline covers both bestmove and the following readyok.
        console.warn(`[USI] stop handshake timed out: profile=${this.processConfiguration.id} waitingFor=${this.analyzing ? "bestmove" : "readyok"}`);
        this.restartingAfterStopTimeout = true;
        child.kill("SIGKILL");
      }, engineOutputTimeoutMs);
    }
    this.armOutputTimeout();
    return true;
  }

  finishAnalysisStatus() {
    const reason = this.stopReason;
    const purpose = String(this.activeContext?.purpose || "");
    const research = purpose === "research" || purpose === "research-extended";
    const nextMoveSearch = purpose.startsWith("next-move-");
    const limitReached = reason === "research-limit";
    const timedOut = reason === "timeout" || reason === "engine-timeout";
    const engineTimedOut = reason === "engine-timeout";
    const finished = !reason;
    const elapsedMs = this.activeStartedAt ? Date.now() - this.activeStartedAt : null;
    if (research && !this.activeContext?.temporaryResearch) console.info(`[ResearchAnalysis] ${JSON.stringify({ event: "finished", timestamp: new Date().toISOString(), requestId: this.activeContext?.requestId || null, researchId: this.activeContext?.researchId || null, nodeId: this.activeContext?.nodeId || null, sfen: this.activeSFEN, durationMs: this.activeDurationMs, elapsedMs, reason: reason || "engine-finished", limitReached })}`);
    this.stopReason = null;
    const seconds = Math.round(this.activeDurationMs / 1000);
    this.emit("status", {
      phase: engineTimedOut ? "error" : "connected",
      connected: true,
      analyzing: false,
      timedOut: timedOut,
      limitReached,
      finished,
      durationMs: this.activeDurationMs,
      elapsedMs,
      extended: purpose === "research-extended",
      message: engineTimedOut ? "エンジン応答タイムアウト"
        : limitReached ? (purpose === "research-extended" ? "追加解析が終了しました（10分の上限）" : `解析が終了しました（上限${seconds}秒）`)
          : finished || nextMoveSearch ? "解析終了" : reason === "timeout" ? `${seconds}秒解析完了・追加解析できます` : "解析停止",
    });
  }

  startProcess() {
    if (this.disposed || this.child) return;
    this.readyGate.markStarting();
    this.commandReady = false;
    this.commandReadyGate.markStarting();
    const configuration = this.processConfiguration;
    const configuredEnginePath = configuration.path;
    if (!configuredEnginePath) {
      const error = new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"engine-ready" });
      this.readyGate.markUnavailable(error);
      this.commandReadyGate.markUnavailable(error);
      this.emit("error", { message: "USI_ENGINE_PATH が未設定です。Mac上のエンジン実行ファイルを指定してください。" });
      return;
    }
    const enginePath = isAbsolute(configuredEnginePath)
      ? configuredEnginePath
      : resolve(projectDir, configuredEnginePath);
    const args = configuration.args;
    this.buffer = "";
    this.engineName = configuration.engineName || "USI engine";
    this.engineAuthor = "";
    // やねうら王は既定で ./eval/nn.bin を読むため、エンジンの場所をcwdにする（別のMacでは ssh の先で cd する）。
    let launch = { command: enginePath, args: Array.isArray(args) ? args : [], cwd: dirname(enginePath) };
    if (this.location === "remote") {
      try { launch = { ...remoteSpawn({ path: enginePath, args: launch.args }, { host: engineSeats.remote.host, projectDir, remoteDir: engineSeats.remote.dir }), cwd: projectDir }; }
      catch (error) { remoteEngineHost?.markFailed(error.message); this.emit("error", { code: "engine_start_failed", retryable: true, message: error.message }); return; }
    }
    if (this.lowPriority && process.platform === "darwin") {
      launch = { ...launch, command: "/usr/bin/nice", args: ["-n", "19", launch.command, ...launch.args] };
    }
    const child = this.child = spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") console.error(`[USI stdin] ${error.message}`);
    });
    this.child.stdout.on("data", (chunk) => {
      if (this.child === child && this.processConfiguration === configuration && !this.restartingAfterStopTimeout) this.onData(chunk);
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk) => console.error(`[USI] ${chunk}`));
    this.child.on("error", (error) => {
      if (this.location === "remote") remoteEngineHost?.markFailed(error.message);
      this.emit("error", { code: "engine_start_failed", retryable: true, message: `エンジンを起動できません: ${error.message}` });
      this.rejectTsumeWaiters(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"usi-fallback", cause:error }));
      this.readyGate.markUnavailable(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"engine-ready", cause:error }));
      this.commandReadyGate.markUnavailable(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"engine-ready", cause:error }));
      this.child = null;
    });
    this.child.on("exit", (code, signal) => {
      this.clearEngineTimers();
      clearTimeout(this.analysisTimeout);
      this.child = null; this.ready = false; this.commandReady = false; this.analyzing = false;
      if (this.disposed) return;
      if (this.restartingAfterStopTimeout) {
        this.restartingAfterStopTimeout = false;
        clearTimeout(this.timer);
        this.timer = null;
        this.latest = {};
        if (this.pendingRequest) {
          this.activeSessionId = this.pendingRequest.sessionId;
          this.activeContext = this.pendingRequest.context;
          this.stopReason = null;
        }
        this.startProcess();
        return;
      }
      if (configuration !== this.processConfiguration) {
        this.startProcess();
        return;
      }
      console.error(`[USI] engine exited: profile=${configuration.id} location=${this.location} code=${code} signal=${signal}`);
      // ssh は接続できない・切れた時に 255 で終わる。別のMacが眠ったとみなし、次の確認まで新しい割り当てを止める
      if (this.location === "remote") remoteEngineHost?.markFailed(`解析ソフトが終了しました（${signal ?? code}）`);
      this.rejectTsumeWaiters(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"usi-fallback" }));
      this.readyGate.markUnavailable(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"engine-ready" }));
      this.commandReadyGate.markUnavailable(new TsumeError("ENGINE_DISCONNECTED", undefined, { phase:"engine-ready" }));
      this.emit("error", { code: "engine_exited", retryable: true, message: `将棋エンジンが終了しました (${signal ?? code})。再試行してください。` });
    });
    this.startupTimeout = setTimeout(() => {
      if (this.ready || !this.child) return;
      this.emit("error", { code: "engine_start_timeout", retryable: true, message: "将棋エンジンの起動応答がタイムアウトしました。" });
      this.child.kill();
    }, engineStartupTimeoutMs);
    this.write("usi");
    this.emit("status", { phase: "connecting", connected: false, analyzing: false, message: "エンジンを起動中…" });
  }

  write(command) {
    this.commandHistory.push({ timestamp:new Date().toISOString(), command });
    if (this.commandHistory.length > 60) this.commandHistory.splice(0, this.commandHistory.length - 60);
    if (this.child?.stdin.writable) this.child.stdin.write(`${command}\n`);
  }

  setEngineMultiPV(value) {
    const next = Math.max(1, Number(value) || 1);
    if (this.currentEngineMultiPV !== next) {
      this.write(`setoption name MultiPV value ${next}`);
      this.currentEngineMultiPV = next;
    }
    this.multiPV = next;
  }

  onData(chunk) {
    if(this.disposed)return;
    this.buffer += chunk;
    const lines = this.buffer.split(/\r?\n/);
    this.buffer = lines.pop() || "";
    for (const line of lines) this.onLine(line.trim());
  }

  onLine(line) {
    if (line.startsWith("id name ")) { this.engineName = line.slice("id name ".length).trim() || this.engineName; this.processConfiguration.engineName=this.engineName; if (this.location === "remote") this.engineName += `（${engineSeats.remote.host.replace(/^.*@/, "")}で解析）`; }
    if (line.startsWith("id author ")) this.engineAuthor = line.slice("id author ".length).trim();
    if (line === "usiok") {
      try {
        const options = this.processConfiguration.options;
        for (const [name, value] of Object.entries(options)) {
          this.write(`setoption name ${name} value ${value}`);
        }
        this.currentEngineMultiPV = Math.max(1, Number(options.MultiPV) || 1);
        this.multiPV = this.currentEngineMultiPV;
      } catch {
        this.emit("error", { message: "USI_ENGINE_OPTIONS のJSON形式が不正です。" });
      }
      this.write("isready");
      return;
    }
    if (line === "readyok") {
      if (this.startupTimeout) clearTimeout(this.startupTimeout);
      if (this.stopTimeout) clearTimeout(this.stopTimeout);
      this.startupTimeout = null;
      this.stopTimeout = null;
      this.ready = true;
      this.commandReady = true;
      this.readyGate.markReady();
      this.commandReadyGate.markReady();
      this.emit("status", { phase: "connected", connected: true, engineConnected: true, analyzing: this.analyzing, durationMs: this.analyzing ? this.activeDurationMs : undefined, extended: this.activeContext?.purpose === "research-extended", message: this.analyzing ? "解析中" : "将棋エンジン接続済み" });
      if (this.pendingRequest) {
        const request = this.pendingRequest;
        this.pendingRequest = null;
        this.analyze(request.sfen, request.sessionId, request.context, request.minimumDepth, request.durationMs, request.singlePv, request.goCommand, request.requestedMultiPV, request.allowShortDuration);
      } else if (this.stopReason) this.finishAnalysisStatus();
      return;
    }
    if (line.startsWith("info ")) this.parseInfo(line);
    if (line.startsWith("checkmate ")) {
      const payload = line.slice("checkmate ".length).trim();
      if (["nomate", "timeout", "notimplemented", "error"].includes(payload.toLowerCase())) {
        const code = payload.toLowerCase() === "timeout" ? "TIMEOUT" : "ENGINE_PROTOCOL_ERROR";
        this.rejectTsumeWaiters(new TsumeError(code, `USI engine returned checkmate ${payload}`, { ...this.activeContext, phase:"usi-checkmate" }));
      } else {
        this.settleTsumeWaiters({ sfen:this.activeSFEN, sessionId:this.activeSessionId, requestId:this.activeContext?.requestId,
          pv:payload.split(/\s+/).filter(Boolean), nodes:0, depth:0 });
      }
      this.analyzing = false;
      if (this.outputTimeout) clearTimeout(this.outputTimeout);
      if (this.analysisTimeout) clearTimeout(this.analysisTimeout);
      this.outputTimeout = null;
      this.analysisTimeout = null;
      this.emit("status", { phase:"connected", connected:true, analyzing:false, message:"詰将棋解析停止" });
      return;
    }
    if (line.startsWith("bestmove ")) {
      const [, bestmove, ponderWord, ponder] = line.split(/\s+/);
      if (String(this.activeContext?.purpose || "").startsWith("tsume") && ["resign", "win", "none", "(none)", "0000"].includes(String(bestmove || "").toLowerCase())) {
        const error = new TsumeError("ENGINE_PROTOCOL_ERROR", `USI engine returned bestmove ${bestmove}`, { ...this.activeContext, phase:"usi-bestmove" });
        for (const collection of [this.tsumeWaiters,this.probeWaiters]) for (const [id, waiter] of collection) {
          if (waiter.sessionId !== this.activeSessionId) continue;
          clearTimeout(waiter.timer);collection.delete(id);waiter.reject(error);
        }
        console.error(`[Tsume] ${JSON.stringify({ timestamp:new Date().toISOString(), event:"usi-special-bestmove", requestId:this.activeContext?.requestId || null, problemId:this.activeContext?.problemId || null, sfen:this.activeSFEN, bestmove })}`);
      }
      this.analyzing = false;
      if (this.outputTimeout) clearTimeout(this.outputTimeout);
      this.outputTimeout = null;
      if (this.analysisTimeout) clearTimeout(this.analysisTimeout);
      this.analysisTimeout = null;
      this.commitPendingCandidates(false);
      this.flush();
      if (String(this.activeContext?.purpose || "").startsWith("next-move-")) {
        console.info(`[NextMove] ${JSON.stringify({ event: "engine-bestmove", problemId: this.activeContext?.problemId || null, requestId: this.activeContext?.requestId || null, purpose: this.activeContext?.purpose || null, sfen: this.activeSFEN, bestmove, requestedMultiPV: this.multiPV, candidateCount: this.candidates.size, candidates: [...this.candidates.values()].map((candidate) => ({ multipv: candidate.multipv, move: candidate.pv?.[0] || null, score: candidate.score || null, pvLength: candidate.pv?.length || 0 })) })}`);
      }
      const terminal = bestmove === "resign" && this.activeRootPosition && !listTsumeLegalMoves(this.activeRootPosition, false, true).length
        ? this.activeRootPosition.checked ? "checkmate" : "no-legal-moves" : undefined;
      this.emit("bestmove", { bestmove, terminal, ponder: ponderWord === "ponder" ? ponder : undefined, sfen: this.activeSFEN, durationMs: this.activeDurationMs, multiPv: this.multiPV, engineName: this.engineName, engineAuthor: this.engineAuthor });
      if (this.activeContext?.purpose === "tsume-fallback") this.setEngineMultiPV(this.configuredMultiPV);
      if (this.activeContext?.purpose === "next-move-generation") this.setEngineMultiPV(this.configuredMultiPV);
      if (!this.commandReady) {
        // A stopped search is not followed by the next position until the
        // engine explicitly acknowledges isready/readyok. This prevents a
        // late PV/bestmove from the previous tsume request being mixed in.
        this.write("isready");
        return;
      }
      if (this.pendingRequest) {
        const request = this.pendingRequest;
        this.pendingRequest = null;
        this.analyze(request.sfen, request.sessionId, request.context, request.minimumDepth, request.durationMs, request.singlePv, request.goCommand, request.requestedMultiPV, request.allowShortDuration);
        return;
      }
      this.finishAnalysisStatus();
    }
  }

  parseInfo(line) {
    if (line.startsWith("info string ")) return;
    this.armOutputTimeout();
    const tokens = line.split(/\s+/);
    const value = (key) => { const i = tokens.indexOf(key); return i >= 0 ? tokens[i + 1] : undefined; };
    const depth = Number(value("depth"));
    const seldepth = Number(value("seldepth"));
    const nodes = Number(value("nodes"));
    const nps = Number(value("nps"));
    const time = Number(value("time"));
    const multipv = Number(value("multipv") || 1);
    const scoreIndex = tokens.indexOf("score");
    const scoreType = scoreIndex >= 0 ? tokens[scoreIndex + 1] : undefined;
    const scoreValue = scoreIndex >= 0 ? Number(tokens[scoreIndex + 2]) : undefined;
    const pvIndex = tokens.indexOf("pv");
    const pv = pvIndex >= 0 ? tokens.slice(pvIndex + 1) : [];
    const engineScore = scoreType && Number.isFinite(scoreValue)
      ? { type: scoreType, value: scoreValue, bound: tokens[scoreIndex + 3]?.endsWith("bound") ? tokens[scoreIndex + 3] : undefined }
      : undefined;
    // USIの評価値は手番側視点なので、常に先手視点へ統一して配信する。
    const score = engineScore && this.activeSFEN?.split(" ")[1] === "w"
      ? invertEngineScore(engineScore)
      : engineScore;
    if (!Number.isFinite(depth) || !pv.length || multipv < 1 || multipv > this.multiPV) return;
    const rootMove = this.activeRootPosition?.createMoveByUSI(pv[0]);
    if (!rootMove || !this.activeRootPosition.isValidMove(rootMove)) return;
    if (multipv === 1) {
      const sample={ sfen:this.activeSFEN, sessionId:this.activeSessionId, requestId:this.activeContext?.requestId, pv, nodes:Number.isFinite(nodes) ? nodes : 0, depth,
        engineName:this.engineName, scoreType, scoreValue:Number.isFinite(scoreValue) ? scoreValue : null };
      this.settleTsumeWaiters(sample);
      this.settleProbeWaiters(sample);
    }
    // 追加解析では浅い再探索結果へ戻さない。同Depthでも探索量が増えた
    // 完成セットは評価値・読み筋の改善として採用する。
    if (depth < this.minimumDepth) return;
    const committedDepth = this.candidates.get(1)?.depth ?? -1;
    // 遅れて届いた浅い探索結果で、より深い完成済みセットを上書きしない。
    if (depth < committedDepth || (this.pendingDepth !== null && depth < this.pendingDepth)) return;
    if (this.pendingDepth !== depth) {
      // 合法なルート手がMultiPV数より少ない局面では、全候補が揃うことはない。
      // 深さが高速に更新されるたびfallbackタイマーを張り直すと表示が永久に
      // 待たされるため、次の深さへ進んだ時点で直前の候補を即座に公開する。
      if (this.pendingDepth !== null) this.commitPendingCandidates(false);
      if (this.pendingCommitTimer) clearTimeout(this.pendingCommitTimer);
      this.pendingCommitTimer = null;
      this.pendingDepth = depth;
      this.pendingCandidates.clear();
      this.pendingLatest = {};
    }
    this.pendingCandidates.set(multipv, {
      multipv,
      depth: Number.isFinite(depth) ? depth : undefined,
      seldepth: Number.isFinite(seldepth) ? seldepth : undefined,
      score,
      nodes: Number.isFinite(nodes) ? nodes : undefined,
      nps: Number.isFinite(nps) ? nps : undefined,
      pv,
    });
    if (multipv === 1) {
      this.pendingLatest = {
        depth,
        seldepth: Number.isFinite(seldepth) ? seldepth : undefined,
        nodes: Number.isFinite(nodes) ? nodes : undefined,
        nps: Number.isFinite(nps) ? nps : undefined,
        time: Number.isFinite(time) ? time : undefined,
        score,
        pv,
      };
    }
    const complete = Array.from({ length: this.multiPV }, (_, index) => this.pendingCandidates.has(index + 1)).every(Boolean);
    if (complete) this.commitPendingCandidates(true);
    else {
      this.commitPendingCandidates(false);
      this.schedulePendingCandidateFallback();
    }
  }

  diagnostics(position) {
    const configuration = position ? this.configurationForPosition(position, false) : this.processConfiguration;
    if (!configuration) return { available:false };
    return { connected:this.ready, starting:Boolean(this.child && !this.ready), available:Boolean(configuration.path), processRunning:Boolean(this.child), analyzing:this.analyzing, engineName:configuration.engineName, engineAuthor:this.engineAuthor, executable:configuration.path || "", profileId:configuration.id, options:configuration.options,
      evaluationModel:configuration===this.configuration ? this.evaluationModel : this.singleKingEvaluationModel,
      activeSfen:this.activeSFEN, commands:this.commandHistory.slice(-8).map((entry) => entry.command),
      receivedPv:Array.isArray(this.latest?.pv) ? this.latest.pv.slice(0, 20) : [] };
  }

  rejectTsumeWaiters(error) {
    for (const waiter of this.tsumeWaiters.values()) { clearTimeout(waiter.timer); waiter.reject(error); }
    this.tsumeWaiters.clear();
    for (const waiter of this.probeWaiters.values()) { clearTimeout(waiter.timer); waiter.reject(error); }
    this.probeWaiters.clear();
  }

  cancelTsume(generation) {
    for(const job of this.tsumeJobs)if(String(job.generation)===String(generation))job.cancelled=true;
    for (const [id, waiter] of this.tsumeWaiters) {
      if (String(waiter.generation) !== String(generation)) continue;
      clearTimeout(waiter.timer);
      this.tsumeWaiters.delete(id);
      if (this.pendingRequest?.sessionId === waiter.sessionId) this.pendingRequest = null;
      if (waiter.owned && this.activeSessionId === waiter.sessionId && this.analyzing) {
        this.requestStop("tsume-fallback-cancelled");
      }
      waiter.reject(new TsumeError("ABORTED", undefined, { ...waiter.context, phase:"usi-fallback" }));
    }
    for (const [id, waiter] of this.probeWaiters) {
      if (String(waiter.generation) !== String(generation)) continue;
      clearTimeout(waiter.timer);this.probeWaiters.delete(id);
      if (this.pendingRequest?.sessionId === waiter.sessionId) this.pendingRequest = null;
      if (this.activeSessionId === waiter.sessionId && this.analyzing) this.requestStop("tsume-probe-cancelled");
      waiter.reject(new TsumeError("ABORTED", undefined, { ...waiter.context, phase:"usi-guided" }));
    }
  }

  cancelBackgroundTsume() {
    for (const job of [...this.tsumeJobs]) if (job.background) this.cancelTsume(job.generation);
  }

  finishProbe(id, waiter, sample) {
    clearTimeout(waiter.timer);this.probeWaiters.delete(id);
    if (this.activeSessionId === waiter.sessionId && this.analyzing) this.requestStop("tsume-probe-complete");
    waiter.resolve(sample);
  }

  settleProbeWaiters(sample) {
    if (!sample.sfen || !Array.isArray(sample.pv) || !sample.pv[0]) return;
    for (const [id, waiter] of this.probeWaiters) {
      if (waiter.sessionId !== sample.sessionId || waiter.context?.requestId !== sample.requestId
        || waiter.sfen !== sample.sfen) continue;
      waiter.lastSample=sample;
      if(waiter.allowed.size && !waiter.allowed.has(sample.pv[0]))continue;
      waiter.onUpdate?.(sample);
      const mateDistance=Math.abs(Number(sample.scoreValue));
      const mateWithinLimit=sample.scoreType==="mate"&&Number.isFinite(mateDistance)&&mateDistance<=waiter.remainingPly&&(!waiter.mateSign||Math.sign(Number(sample.scoreValue))===waiter.mateSign);
      if (waiter.playForTime || !mateWithinLimit) continue;
      this.finishProbe(id,waiter,sample);
    }
  }

  async probeTsumePosition({ generation, sfen, allowedMoves = [], timeoutMs, remainingPly, context, playForTime = false, onUpdate, attacker = null }) {
    const probeStartedAt=Date.now();
    this.configurationForPosition(Position.newBySFEN(sfen));
    const ready=await this.waitForReady(context);
    context.engineStopReadyMs=(context.engineStopReadyMs||0)+ready.waitedMs;
    if(ready.waitedMs>2_000)console.warn(`[Tsume] ${JSON.stringify({event:"usi-probe-slow-ready",requestId:context.requestId,waitedMs:ready.waitedMs,restarted:ready.restarted})}`);
    if(this.tsumeOwner?.cancelled)throw new TsumeError("ABORTED",undefined,{...context,phase:"usi-queue"});
    const sessionId=`tsume-guided-${context.requestId || randomUUID()}-${randomUUID()}`;
    if(this.tsumeOwner)this.tsumeOwner.sessionId=sessionId;
    const allowed=new Set(allowedMoves);
    return new Promise((resolve,reject)=>{
      // mateSign: 攻方が詰ませる側の評価値の符号（USIの評価値は手番側から見た値）。攻方番なら正、玉方番なら負。
      // 符号を見ないと、玉方番の局面で「玉方が攻方玉を詰ます」読み筋（攻方玉は盤の隅にある）を詰み筋として受け取ってしまう。
      const sideToMove=attacker?Position.newBySFEN(sfen)?.color:null;
      const id=randomUUID(),waiter={generation,sfen,allowed,remainingPly:Math.max(1,Number(remainingPly||1)),lastSample:null,sessionId,context,resolve,reject,playForTime,onUpdate,
        mateSign:sideToMove?(sideToMove===attacker?1:-1):0};
      waiter.timer=setTimeout(()=>{
        if (!this.probeWaiters.has(id)) return;
        if (playForTime && waiter.lastSample?.pv?.[0] && (!allowed.size || allowed.has(waiter.lastSample.pv[0]))) {
          this.finishProbe(id, waiter, waiter.lastSample); return;
        }
        this.probeWaiters.delete(id);
        if (this.pendingRequest?.sessionId===sessionId)this.pendingRequest=null;
        if(this.activeSessionId===sessionId&&this.analyzing)this.requestStop("tsume-probe-timeout");
        console.warn(`[Tsume] ${JSON.stringify({event:"usi-probe-timeout",requestId:context.requestId,sfen,allowedMoves:[...allowed],sample:waiter.lastSample})}`);
        const error=new TsumeError("TIMEOUT",undefined,{...context,phase:"usi-guided"});
        // Keep a real engine PV for diagnostics/UI even when it did not prove
        // the requested mate distance. The caller still returns unknown and
        // never applies this provisional move as a confirmed response.
        error.lastSample=waiter.lastSample;
        reject(error);
      },timeoutMs);
      this.probeWaiters.set(id,waiter);
      // V9 rejects drop moves in searchmoves. The waiter already discards PVs
      // whose first move is not one of the generated legal checking moves.
      // 未操作時の作成が使う場合は idleAnalysis を引き継ぐ。引き継がないと「利用者の解析中」と判定され、自分で自分の作成を中断してしまう。
      this.analyze(sfen,sessionId,{purpose:"tsume-guided",problemId:context.problemId,requestId:context.requestId,generation,idleAnalysis:context.idleAnalysis===true},-1,timeoutMs,true,"go infinite");
      if(this.pendingRequest?.sessionId===sessionId||this.deferredAnalysis?.[1]===sessionId)console.warn(`[Tsume] ${JSON.stringify({event:"usi-probe-not-sent",requestId:context.requestId,ready:this.ready,commandReady:this.commandReady,analyzing:this.analyzing,deferred:Boolean(this.deferredAnalysis),elapsedMs:Date.now()-probeStartedAt})}`);
    });
  }

  settleTsumeWaiters(sample) {
    if (!sample.sfen || !Array.isArray(sample.pv)) return;
    for (const [id, waiter] of this.tsumeWaiters) {
      if (waiter.sessionId !== sample.sessionId || waiter.context?.requestId !== sample.requestId || waiter.sfen !== sample.sfen) continue;
      waiter.lastPv = sample.pv;
      const checked = validateMatePv(waiter.sfen, sample.pv.slice(0, waiter.maxPly), { attacker:waiter.attacker, maxPly:waiter.maxPly });
      if (!checked.valid) continue;
      clearTimeout(waiter.timer); this.tsumeWaiters.delete(id);
      const commands = this.commandHistory.slice(waiter.commandIndex).map((entry) => entry.command);
      const result = { status:"mate", distance:checked.distance, pv:checked.pv, nodes:sample.nodes || 0,
        complete:true, distanceExact:false, selection:"first-proof", source:"usi", solver:"usi-analysis-fallback",
        version:this.engineName, engineName:this.engineName, engineVersion:this.engineName, commands, depth:sample.depth };
      console.info(`[Tsume] ${JSON.stringify({ timestamp:new Date().toISOString(), event:"usi-fallback-result",
        problemId:waiter.context?.problemId || null, requestId:waiter.context?.requestId || null, currentSfen:waiter.sfen,
        connected:this.ready, commands, receivedPv:checked.pv, nodes:sample.nodes || 0, depth:sample.depth })}`);
      waiter.resolve(result);
      if (waiter.owned && this.activeSessionId === waiter.sessionId && this.analyzing) {
        this.requestStop("tsume-fallback-complete");
      }
    }
  }

  async waitForReady(context = {}) {
    const startedAt = Date.now();
    let restarted = false;
    while (!this.ready || !this.commandReady) {
      if(this.disposed)throw new TsumeError("ENGINE_DISCONNECTED", "将棋ソフトを切り替えました。", context);
      if (!this.child) this.startProcess();
      try {
        const gate=this.ready ? this.commandReadyGate : this.readyGate;
        await gate.wait(engineStartupTimeoutMs + 2_000, () => new TsumeError("ENGINE_DISCONNECTED", "USI readyokを待機中にタイムアウトしました", { ...context, phase:"engine-ready" }));
      } catch (error) {
        if (restarted) throw error;
        restarted = true;
        const child = this.child;
        if (child) {
          await new Promise((resolveRestart) => {
            const timer = setTimeout(resolveRestart, 1_000);
            child.once("exit", () => { clearTimeout(timer); resolveRestart(); });
            child.kill();
          });
        }
      }
    }
    return { waitedMs:Date.now() - startedAt, restarted };
  }

  async prepareTsume(context = {}) {
    // 未操作時の作成自身が呼ぶ場合は止めない（止めると自分の作成を中断して、検証が永遠に終わらない）。
    if (!context.idleAnalysis) pauseIdleAnalysis();
    while(this.tsumeOwner && this.tsumeOwner.requestId!==context.requestId)await this.tsumeQueue;
    if (this.tsumeOwner?.sessionId && this.pendingRequest?.sessionId === this.tsumeOwner.sessionId) this.pendingRequest = null;
    if (this.analyzing) this.requestStop("tsume-answer-prepare");
    return this.waitForReady(context);
  }

  async solveTsumeFallback(payload) {
    const context=payload.context||{requestId:randomUUID()};
    const background=context.purpose==="background-answer";
    if(!background)this.cancelBackgroundTsume();
    const job={generation:payload.generation,requestId:context.requestId,cancelled:false,background,idle:context.idleAnalysis===true};
    this.tsumeJobs.add(job);
    const previous=this.tsumeQueue,queuedAt=performance.now();
    let release;
    this.tsumeQueue=new Promise(resolve=>{release=resolve;});
    await previous;
    context.engineQueueWaitMs=performance.now()-queuedAt;
    try{
      if(job.cancelled || ((job.background || job.idle) && this.userAnalysisWaiting()))throw new TsumeError("ABORTED",undefined,{...context,phase:"usi-queue"});
      this.tsumeOwner=job;
      console.info(`[Tsume] ${JSON.stringify({event:"usi-queue-start",requestId:job.requestId,queueWaitMs:context.engineQueueWaitMs})}`);
      return await this.solveTsumeFallbackExclusive({...payload,context});
    }finally{
      if(this.tsumeOwner===job){
        try{
          const ready=await this.prepareTsume(context);
          context.engineStopReadyMs=(context.engineStopReadyMs||0)+ready.waitedMs;
        }finally{
          console.info(`[Tsume] ${JSON.stringify({event:"usi-queue-complete",requestId:job.requestId,stopReadyMs:context.engineStopReadyMs||0})}`);
          this.tsumeOwner=null;this.tsumeJobs.delete(job);release();
        }
      }else{this.tsumeJobs.delete(job);release();}
      const deferred=this.deferredAnalysis;
      if(!this.tsumeJobs.size&&deferred){this.deferredAnalysis=null;this.analyze(...deferred);}
    }
  }

  async solveTsumeFallbackExclusive({ generation, sfen, options = {}, attacker, context = {}, onUpdate }) {
    if (options.liveAnswer) {
      await this.prepareTsume(context);
      const position=parseTsumePosition(sfen);
      const checking=listTsumeLegalMoves(position,true).map(move=>move.usi);
      const sample=await this.probeTsumePosition({generation,sfen,allowedMoves:checking,
        timeoutMs:options.timeoutMs,remainingPly:options.maxPly,context,playForTime:true,onUpdate});
      return {status:"unknown",pv:sample.pv,nodes:Number(sample.nodes||0),depth:sample.depth,
        complete:false,source:"usi",engineName:this.engineName};
    }
    if (options.training) {
      await this.prepareTsume(context);
      const legal = options.allowedMoves ?? listTsumeLegalMoves(parseTsumePosition(sfen)).map(move => move.usi);
      const sample = await this.probeTsumePosition({generation,sfen,allowedMoves:legal,
        timeoutMs:options.timeoutMs,remainingPly:options.maxPly,context,playForTime:true});
      return {status:"practice",pv:[sample.pv[0]],nodes:Number(sample.nodes||0),depth:sample.depth,
        complete:false,exact:false,distanceExact:false,selection:"time-budget-play",source:"usi",engineName:this.engineName};
    }
    const maxPly = Math.max(1, Number(options.maxPly || 11));
    const requestedTimeoutMs = Math.min(20_000, Math.max(options.defense ? 100 : options.quickProbe ? 1_000 : 3_000, Number(options.timeoutMs || 10_000)));
    const readyState = await this.prepareTsume(context);
    context.engineStopReadyMs=readyState.waitedMs;
    const timeoutMs = requestedTimeoutMs;
    const existingPv = this.activeSFEN === sfen && Array.isArray(this.latest?.pv) ? this.latest.pv.slice(0, maxPly) : [];
    const reusable = validateMatePv(sfen, existingPv, { attacker, maxPly });
    if (reusable.valid) {
      const commands = this.commandHistory.slice(-8).map((entry) => entry.command);
      return Promise.resolve({ status:"mate", distance:reusable.distance, pv:reusable.pv, nodes:Number(this.latest?.nodes || 0),
        complete:true, distanceExact:false, selection:"first-proof", source:"usi", solver:"usi-analysis-fallback",
        version:this.engineName, engineName:this.engineName, engineVersion:this.engineName, commands, reusedPv:true });
    }
    const commandIndex=this.commandHistory.length,deadline=Date.now()+timeoutMs;
    let position=parseTsumePosition(sfen),nodes=0,lastDepth=0;
    const pv=[];
    console.info(`[Tsume] ${JSON.stringify({ timestamp:new Date().toISOString(), event:"usi-fallback-start",
      problemId:context.problemId || null, requestId:context.requestId || null, currentSfen:sfen, attacker, maxPly,
      timeoutMs, readyWaitMs:readyState.waitedMs, engineRestarted:readyState.restarted, connected:this.ready, analyzing:this.analyzing, mode:"guided-checks" })}`);
    for(let ply=0;ply<maxPly;ply+=1){
      const legal=listTsumeLegalMoves(position);
      if(!legal.length){
        const terminalStatus=position.checked?"mate":"nomate";
        const commands=this.commandHistory.slice(commandIndex).map((entry)=>entry.command);
        return {status:terminalStatus,distance:position.checked?0:undefined,pv, nodes, complete:true, distanceExact:true, selection:"terminal", source:"usi",
          solver:"usi-guided-check-fallback",version:this.engineName,engineName:this.engineName,engineVersion:this.engineName,commands,depth:lastDepth};
      }
      const attacking=position.color===attacker;
      const allowed=attacking?legal.filter((move)=>{const next=position.clone();return next.doMove(move)&&next.checked;}):legal;
      if(!allowed.length)throw new TsumeError("INVALID_RESPONSE",attacking?"詰将棋局面に王手となる候補手がありません":"玉方の合法手を取得できません",{...context,phase:"usi-guided"});
      const remaining=Math.max(1,deadline-Date.now()),pliesLeft=Math.max(1,maxPly-ply);
      if(remaining<100)throw new TsumeError("TIMEOUT",undefined,{...context,phase:"usi-guided"});
      // A single normal-analysis info line often contains the complete mate
      // sequence. Dividing the budget by every remaining ply made an 11-ply
      // answer receive only a few hundred milliseconds, even though free
      // analysis found the same PV in seconds.
      const probeBudget=Math.max(250,Math.min(8_000,Math.floor(remaining*(attacking?0.75:0.5))));
      let probe;
      try {
        probe=await this.probeTsumePosition({generation,sfen:position.sfen,allowedMoves:attacking?allowed.map((move)=>move.usi):[],
          timeoutMs:Math.min(remaining,probeBudget),remainingPly:pliesLeft,context,attacker});
      } catch (error) {
        const sample=error?.lastSample;
        const first=sample?.pv?.[0];
        if (error?.code==="TIMEOUT"&&first&&allowed.some((move)=>move.usi===first)) {
          return {status:"unknown",reason:"timeout",pv:sample.pv.slice(0,pliesLeft),nodes:Number(sample.nodes||0),depth:Number(sample.depth||0),complete:false,
            source:"usi",solver:"usi-guided-check-fallback",version:this.engineName,engineName:this.engineName,engineVersion:this.engineName};
        }
        throw error;
      }
      // The normal/free-analysis route commonly returns the complete mating PV
      // in its first info line. Preserve that proven line instead of throwing
      // away every move after pv[0] and repeatedly stopping/restarting USI.
      if(attacking){
        const completePv=validateMatePv(position.sfen,(probe.pv||[]).slice(0,pliesLeft),{attacker,maxPly:pliesLeft});
        if(completePv.valid){
          pv.push(...completePv.pv);nodes+=Number(probe.nodes||0);lastDepth=Number(probe.depth||lastDepth);
          console.info(`[Tsume] ${JSON.stringify({timestamp:new Date().toISOString(),event:"usi-guided-pv",problemId:context.problemId||null,
            requestId:context.requestId||null,ply:ply+1,side:"attacker",depth:probe.depth||null,nodes:probe.nodes||0,pv:completePv.pv})}`);
          break;
        }
      }
      const selected=allowed.find((move)=>move.usi===probe.pv?.[0]);
      if(!selected)throw new TsumeError("ENGINE_PROTOCOL_ERROR","USIエンジンが合法な候補手を返しませんでした",{...context,phase:"usi-guided"});
      const next=position.clone();
      if(!next.doMove(selected))throw new TsumeError("ENGINE_PROTOCOL_ERROR","USI指し手を局面へ適用できませんでした",{...context,phase:"usi-guided"});
      pv.push(selected.usi);nodes+=Number(probe.nodes||0);lastDepth=Number(probe.depth||lastDepth);
      console.info(`[Tsume] ${JSON.stringify({timestamp:new Date().toISOString(),event:"usi-guided-move",problemId:context.problemId||null,
        requestId:context.requestId||null,ply:ply+1,side:attacking?"attacker":"defender",move:selected.usi,depth:probe.depth||null,nodes:probe.nodes||0,pv:probe.pv||[]})}`);
      position=next;
      const replies=listTsumeLegalMoves(position);
      if(!replies.length)break;
    }
    const checked=validateMatePv(sfen,pv,{attacker,maxPly});
    if(!checked.valid)throw new TsumeError(Date.now()>=deadline?"TIMEOUT":"INVALID_RESPONSE",`USI読み筋を詰将棋手順として確定できませんでした (${checked.reason})`,{...context,phase:"usi-guided"});
    const commands=this.commandHistory.slice(commandIndex).map((entry)=>entry.command);
    const result={status:"mate",distance:checked.distance,pv:checked.pv,nodes,complete:true,distanceExact:false,selection:"first-proof",source:"usi",
      solver:"usi-guided-check-fallback",version:this.engineName,engineName:this.engineName,engineVersion:this.engineName,commands,depth:lastDepth};
    console.info(`[Tsume] ${JSON.stringify({timestamp:new Date().toISOString(),event:"usi-fallback-result",problemId:context.problemId||null,
      requestId:context.requestId||null,currentSfen:sfen,connected:this.ready,commands,receivedPv:checked.pv,nodes,depth:lastDepth,mode:"guided-checks"})}`);
    return result;
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (Object.keys(this.latest).length) this.emit("analysis", { ...this.latest, sfen: this.activeSFEN, durationMs: this.activeDurationMs, multiPv: this.multiPV, engineName: this.engineName, engineAuthor: this.engineAuthor });
  }

  // 利用者の解析が実行中・待機中のとき、未操作時の自動解析で要求を上書きしてはいけない。
  // 上書きすると利用者の画面は「解析中」のまま、盤面を動かすまで読み筋が届かない。
  userAnalysisWaiting() {
    const waiting = (request) => request && !(request.context ?? request[2])?.idleAnalysis;
    return Boolean(waiting(this.pendingRequest) || waiting(this.deferredAnalysis)
      || (this.analyzing && this.activeContext && !this.activeContext.idleAnalysis));
  }

  configurationForPosition(position, required = true) {
    if (this.configuration.supportsSingleKing !== false || !position ||
        (position.board.findKing("black") && position.board.findKing("white"))) return this.configuration;
    if (!this.singleKingConfiguration && required) throw new TsumeError("ENGINE_DISCONNECTED", "片玉局面に対応する将棋ソフトがありません。つようら王11を導入してください。", { phase:"engine-ready" });
    return this.singleKingConfiguration;
  }

  analyze(sfen, sessionId, context = {}, minimumDepth = -1, durationMs = analysisLimitMs, singlePv = false, goCommand = "go infinite", requestedMultiPV = null, allowShortDuration = false) {
    if(this.disposed)return;
    if (context.idleAnalysis && this.userAnalysisWaiting()) return;
    const rootPosition = Position.newBySFEN(sfen);
    const configuration = this.configurationForPosition(rootPosition);
    if (!context.idleAnalysis) pauseIdleAnalysis();
    const isTsumeRequest = String(context?.purpose || "").startsWith("tsume");
    if (!isTsumeRequest && this.tsumeJobs.size) this.cancelBackgroundTsume();
    if(this.tsumeOwner && sessionId!==this.tsumeOwner.sessionId){
      if (!isTsumeRequest) {
        // The USI process is shared. A live board request must not wait for a
        // background tsume fallback; resume it after the current stop/ready.
        this.deferredAnalysis=[sfen,sessionId,context,minimumDepth,durationMs,singlePv,goCommand,requestedMultiPV,allowShortDuration];
        if (this.tsumeOwner.background) this.requestStop("interactive-priority");
        return;
      }
      this.deferredAnalysis=[sfen,sessionId,context,minimumDepth,durationMs,singlePv,goCommand,requestedMultiPV,allowShortDuration];return;
    }
    const desiredMultiPV = singlePv ? 1 : Math.max(1, Number(requestedMultiPV) || this.configuredMultiPV);
    if (!this.child) this.activeSessionId = sessionId;
    this.startProcess();
    const sameActiveSearch = !String(context?.purpose || "").startsWith("tsume")
      && !String(this.activeContext?.purpose || "").startsWith("tsume")
      && this.activeSFEN === sfen
      && this.currentEngineMultiPV === desiredMultiPV
      && this.activeGoCommand === goCommand;
    const sameRequest = sessionId === this.activeSessionId
      && context.requestId === this.activeContext?.requestId
      && context.analysisSessionId === this.activeContext?.analysisSessionId;
    if (sameActiveSearch && sameRequest && this.stopReason === "research-limit") {
      sessionFor(sessionId).context = context;
      return;
    }
    const stalledNormalSearch = (!context.purpose || context.purpose === "normal") && this.activeStartedAt && Date.now() - this.activeStartedAt >= 7000 && !this.latest?.pv?.length && !this.latest?.candidates?.length;
    if (this.analyzing && sameActiveSearch && sameRequest && !stalledNormalSearch) {
      // Repeated UI updates during the stop/ready handshake must not queue
      // the same position and silently start a fresh timed search.
      if (this.stopReason) return;
      sessionFor(sessionId).context = context;
      this.emit("status", { phase: "analyzing", connected: true, analyzing: true, message: "解析中" });
      this.flush();
      return;
    }
    if (!this.ready || !this.commandReady) { this.pendingRequest = { sfen, sessionId, context, minimumDepth, durationMs, singlePv, goCommand, requestedMultiPV, allowShortDuration }; return; }
    if (this.analyzing) {
      this.pendingRequest = { sfen, sessionId, context, minimumDepth, durationMs, singlePv, goCommand, requestedMultiPV, allowShortDuration };
      this.requestStop("position-change");
      return;
    }
    if (configuration !== this.processConfiguration) {
      // V9 HalfKP can crash on a missing king. Keep the original position and restart with a compatible engine.
      this.pendingRequest = { sfen, sessionId, context, minimumDepth, durationMs, singlePv, goCommand, requestedMultiPV, allowShortDuration };
      this.activeSessionId = sessionId;
      this.activeContext = context;
      this.processConfiguration = configuration;
      this.stopReason = null;
      this.ready = false;
      this.commandReady = false;
      this.readyGate.markStarting();
      this.commandReadyGate.markStarting();
      this.child.kill();
      return;
    }
    this.latest = {};
    this.candidates.clear();
    this.pendingCandidates.clear();
    this.pendingDepth = null;
    this.pendingLatest = {};
    if (this.pendingCommitTimer) clearTimeout(this.pendingCommitTimer);
    this.pendingCommitTimer = null;
    this.minimumDepth = Number.isFinite(Number(minimumDepth)) ? Number(minimumDepth) : -1;
    this.activeSessionId = sessionId;
    this.activeContext = context;
    this.activeSFEN = sfen;
    this.activeRootPosition = rootPosition;
    this.activeGoCommand = goCommand;
    this.setEngineMultiPV(desiredMultiPV);
    if (context.purpose === "tsume-fallback") this.write("usinewgame");
    const history = this.lowPriority && context.positionHistory;
    this.write(history?.moves?.length ? `position sfen ${history.start} moves ${history.moves.join(" ")}` : `position sfen ${sfen}`);
    this.activeStartedAt = Date.now();
    this.write(goCommand);
    this.analyzing = true;
    this.stopReason = null;
    if (this.analysisTimeout) clearTimeout(this.analysisTimeout);
    const explicitMoveTime = /^go movetime\s+\d+$/i.test(goCommand);
    const researchSearch = context?.purpose === "research" || context?.purpose === "research-extended";
    const requestedDurationMs = explicitMoveTime
      ? Math.min(600_000, Math.max(1_000, Number(durationMs) || 1_000))
      : allowShortDuration
        ? Math.min(30_000, Math.max(1_000, Number(durationMs) || 1_000))
        : researchSearch
          ? Math.min(600_000, Math.max(1_000, Number(durationMs) || analysisLimitMs))
        : Math.min(600_000, Math.max(analysisLimitMs, Number(durationMs) || analysisLimitMs));
    this.activeDurationMs = requestedDurationMs;
    this.armOutputTimeout();
    if (researchSearch && !context.temporaryResearch) console.info(`[ResearchAnalysis] ${JSON.stringify({ event: "start", timestamp: new Date(this.activeStartedAt).toISOString(), requestId: context.requestId || null, researchId: context.researchId || null, nodeId: context.nodeId || null, sfen, durationMs: requestedDurationMs, goCommand, engine: this.engineName })}`);
    if (String(context?.purpose || "").startsWith("next-move-")) {
      console.info(`[NextMove] ${JSON.stringify({ event: "analyze-start", problemId: context?.problemId || null, requestId: context?.requestId || null, purpose: context?.purpose || null, sfen, requestedMultiPV: desiredMultiPV, durationMs: requestedDurationMs, goCommand })}`);
    }
    this.analysisTimeout = setTimeout(() => {
      if (!this.analyzing) return;
      this.requestStop(context?.purpose === "research" || context?.purpose === "research-extended" ? "research-limit" : "timeout");
    }, requestedDurationMs + (allowShortDuration ? 1_500 : 0));
    this.emit("status", { phase: "analyzing", connected: true, analyzing: true, durationMs: requestedDurationMs, multiPv: desiredMultiPV, engineName: this.engineName, extended: context?.purpose === "research-extended", message: researchSearch ? context.purpose === "research-extended" ? "追加解析中（最大10分）" : `解析中（上限${Math.round(requestedDurationMs / 1000)}秒）` : requestedDurationMs > analysisLimitMs ? `追加解析中（最大${Math.round(requestedDurationMs / 1000)}秒）` : "解析中" });
  }

  dispose() {
    this.disposed=true;
    this.send=()=>{};
    this.pendingRequest=null;this.deferredAnalysis=null;
    this.clearEngineTimers();clearTimeout(this.analysisTimeout);clearTimeout(this.timer);
    for(const job of this.tsumeJobs)job.cancelled=true;
    const error=new TsumeError("ENGINE_DISCONNECTED","将棋ソフトを切り替えました。",{phase:"engine-switch"});
    this.rejectTsumeWaiters(error);this.readyGate.markUnavailable(error);this.commandReadyGate.markUnavailable(error);
    this.child?.kill();
  }

  stop(sessionId = this.activeSessionId) {
    if(this.deferredAnalysis?.[1]===sessionId)this.deferredAnalysis=null;
    if (this.pendingRequest?.sessionId === sessionId) this.pendingRequest = null;
    if (sessionId && this.activeSessionId && sessionId !== this.activeSessionId) return;
    if (this.analyzing) this.requestStop("manual");
  }
}

await app.prepare();
await mkdir(join(dataRoot, "logs"), { recursive: true });
// 作成ヘルパーへ配るコードは起動時の内容で固定する（起動後に作業ツリーを編集しても、動いているコードと配るコードがずれない）
const clusterBundle = collectComposeBundle(projectDir);
const trackRequestTiming = createRequestTimingLog(join(dataRoot, "logs", "request-timing.log"));
const server = createServer((req, res) => {
  trackRequestTiming(req, res);
  // Preserve UTF-8 characters split across network chunks in every JSON/form reader.
  req.setEncoding("utf8");
  // Compiled UI assets contain no user data; redirecting scripts to login breaks hydration.
  if (["GET", "HEAD"].includes(req.method) && /^\/_next\/static\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:js|css|woff2?|ttf|otf)$/.test(new URL(req.url || "/", "http://localhost").pathname)) {
    handle(req, res);
    return;
  }
  // 複数のMacでの作成分担（docs/cluster.md）。ログインではなく合言葉 CLUSTER_TOKEN で認証する。
  const clusterUrl = new URL(req.url || "/", "http://localhost");
  if (clusterUrl.pathname.startsWith("/api/cluster/")) {
    handleClusterRequest(req, res, clusterUrl, { token: process.env.CLUSTER_TOKEN || "", role: process.env.CLUSTER_ROLE || "primary", bundle: clusterBundle, send: sendJsonResponse,
      composeIdle: () => workspaces.get("owner")?.composeIdle || null,
      engines: () => ({ ...userEngines.status(), remote: remoteEngineHost?.status() || null }), busy: () => Boolean(workspaces.get("owner")?.idleAnalysis.busy()) }).catch((error) => {
      console.error("[Cluster]", error.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    return;
  }
  accessAuth.handle(req, res).then((handled) => {
    if (handled) return;
    return workspaceFor(accessAuth.userFor(req)).handle(req, res);
  }).catch((error) => {
    console.error("[Access]", error.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

const wss = new WebSocketServer({ noServer: true });
const sessions = new Map();
const sessionFor = (sessionId) => {
  if (!sessions.has(sessionId)) sessions.set(sessionId, { id: sessionId, desiredAnalyzing: false, sfen: null, latestAnalysis: null, latestBestmove: null, analysisDurationMs: null, analysisMultiPv: null, lastSeen: Date.now() });
  return sessions.get(sessionId);
};
const sendToSession = (sessionId, message) => {
  if (!sessionId) return;
  const data = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN && client.sessionId === sessionId) client.send(data);
  }
};
let idleWaiter;
let strengthIdleWaiter;
let strengthIdleController;
function pauseIdleAnalysis() {
  strengthIdleController?.abort();
  for (const workspace of workspaces.values()) workspace.idleAnalysis.pause();
}
export function analyzeIdlePosition(userId, sfen, settings, signal, report) {
  const engine = report?.engine ?? userEngines.get(userId);
  return new Promise((resolve, reject) => {
    const sessionId = report ? `${userId}:strength-idle-analysis` : `${userId}:idle-analysis`;
    const requestId = randomUUID();
    const finish = (error, result) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      if (report && strengthIdleWaiter?.requestId === requestId) strengthIdleWaiter = undefined;
      if (!report && idleWaiter?.requestId === requestId) idleWaiter = undefined;
      if (error) reject(error); else resolve(result);
    };
    const cancel = (error) => {
      if (engine.pendingRequest?.context?.requestId === requestId) engine.pendingRequest = null;
      if (engine.activeContext?.requestId === requestId) engine.stop(sessionId);
      finish(error);
    };
    const abort = () => cancel(new DOMException("Paused", "AbortError"));
    const timer = setTimeout(() => cancel(new Error("自動解析がタイムアウトしました。1分後に再試行します。")), settings.durationMs + engineStartupTimeoutMs + 10000);
    const waiter = {sessionId, requestId, latest:{}, finish, exact: Boolean(report)};
    if (report) strengthIdleWaiter = waiter;
    else idleWaiter = waiter;
    signal.addEventListener("abort", abort, {once:true});
    if (signal.aborted) { abort(); return; }
    // 利用者の解析が待機中なら、自動解析は始めずに譲る（待機中の要求を上書きしないため）。
    if (engine.userAnalysisWaiting()) { abort(); return; }
    try {
      engine.analyze(sfen,sessionId,{requestId,purpose:report ? "kifu-strength" : "next-move-generation",positionHistory:report?.history,idleAnalysis:true},-1,settings.durationMs,false,`go movetime ${settings.durationMs}`,settings.multiPv,true);
    } catch (error) { finish(error); }
  });
}
function handleIdleEngineMessage(waiter, message) {
  if (message.type === "analysis" && (!waiter.exact || (message.score && !message.score.bound && message.pv?.length))) waiter.latest = message;
  if (message.type === "error") waiter.finish(new Error(message.message || "解析できませんでした。"));
  if (message.type === "bestmove") {
    const value = {...waiter.latest,...message};
    if (value.terminal === "checkmate") { value.score = {type:"mate",value:value.sfen.split(/\s+/)[1] === "w" ? 1 : -1}; value.pv = []; value.bestmove = ""; }
    if (!value.score || (!value.pv?.length && !value.terminal)) waiter.finish(Object.assign(new Error("解析結果が不足しています。"), {code:"INSUFFICIENT_ANALYSIS"}));
    else waiter.finish(null,{score:value.score,pv:value.pv,bestMove:value.bestmove,candidates:value.candidates || [],alternatives:(value.candidates || []).slice(1).map(c => c.pv?.[0]).filter(Boolean),problemAnalysis:{durationMs:value.durationMs,multiPv:value.multiPv,engineName:value.engineName,engineAuthor:value.engineAuthor}});
  }
}
const routeStrengthEngineMessage = (sessionId, message) => {
  if (strengthIdleWaiter?.sessionId === sessionId && strengthIdleWaiter.requestId === message.requestId) handleIdleEngineMessage(strengthIdleWaiter, message);
};
const routeEngineMessage = (sessionId, message) => {
  if (idleWaiter?.sessionId === sessionId && idleWaiter.requestId === message.requestId) {
    handleIdleEngineMessage(idleWaiter, message);
    return;
  }
  if (sessionId?.endsWith(":idle-analysis")) return;
  if (!sessionId) return;
  const source = sessionFor(sessionId);
  const sharedSFEN = message.sfen || (message.type === "analysis" || message.type === "bestmove" ? source.sfen : null);
  // PCとスマホは別sessionIdになる。同じ局面を表示している端末には、1つの
  // USIエンジンから得た評価値・読み筋を各端末のcontextへ付け替えて共有する。
  const targets = sharedSFEN && (message.type === "analysis" || message.type === "bestmove")
    ? [...sessions.values()].filter((session) => session.sfen === sharedSFEN && session.userId === source.userId)
    : [source];
  for (const session of targets) {
    if (session === source && message.requestId && message.requestId !== session.context?.requestId) continue;
    session.lastSeen = Date.now();
    const routed = { ...message, ...(session === source ? {} : session.context || {}), sessionId: session.id, sfen: sharedSFEN || message.sfen };
    if (message.type === "analysis") session.latestAnalysis = routed;
    if (message.type === "bestmove") {
      session.latestBestmove = routed;
      if (String(routed.purpose || "").startsWith("next-move-")) session.desiredAnalyzing = false;
    }
    if (message.type === "status" || message.type === "error") {
      session.status = routed;
      if (message.type === "status" && (routed.timedOut || routed.limitReached || routed.finished)) session.desiredAnalyzing = false;
    }
    sendToSession(session.id, routed);
  }
};
let engine = new UsiEngine(routeEngineMessage);
const userEngines = new UserEngines((location) => new UsiEngine(routeEngineMessage, engine.baseConfiguration, { location }), "owner", engine,
  { slots: { local: engineSeats.local.slots, remote: engineSeats.remote?.slots || 0 }, remoteAvailable: () => Boolean(remoteEngineHost?.available) });
engine.startProcess();
for (const user of accounts.list()) workspaceFor(user);

let strengthConfiguration;
let strengthEngine;
let strengthNextAccount = 0;
let strengthRetryAt = 0;
function strengthProfile() {
  const base = engine.baseConfiguration;
  if (strengthConfiguration?.base === base) return strengthConfiguration;
  const profile = concurrentEngineProfile(base, { threads: 1, hash: 128 });
  profile.options = { ...profile.options, USI_Ponder: false };
  const stamp = path => {
    try {
      const info = statSync(path, { bigint: true });
      return `${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
    } catch { return "missing"; }
  };
  const evaluationDir = resolve(dirname(base.path || projectDir), String(profile.options.EvalDir || "eval"));
  const key = createHash("sha256").update(JSON.stringify([
    KIFU_STRENGTH_ANALYSIS_VERSION, KIFU_STRENGTH_SETTINGS, profile.id, profile.path, profile.args,
    Object.entries(profile.options).sort(([a], [b]) => a.localeCompare(b)), stamp(base.path),
    stamp(join(evaluationDir, "nn.bin")), stamp(join(evaluationDir, "progress.bin")),
  ])).digest("hex");
  strengthEngine?.dispose();
  strengthEngine = undefined;
  strengthConfiguration = { base, profile, key };
  return strengthConfiguration;
}

// 旧方式の完了印を使わず、全局面の保存結果がない棋譜をアカウントごとに解析待ちへ入れる。
for (const workspace of workspaces.values()) {
  try { workspace.strengthStore.synchronize(await workspace.strengthGames(), strengthProfile().key); }
  catch (error) { console.error(`[KifuStrength] ${error.message}`); }
}

function strengthIdleEnabled() {
  const admin = workspaces.get("owner")?.idleAnalysis;
  return admin?.state.enabled && !admin.loadFailed && !switchingEngine && !forceComposeActive()
    && ![...userEngines.engines.values()].some(value => value.userAnalysisWaiting() || [...value.tsumeJobs].some(job => !job.idle))
    && ![...workspaces.values()].some(workspace => workspace.extracting());
}

async function tickKifuStrength() {
  if (!strengthIdleEnabled()) { strengthIdleController?.abort(); return; }
  if (strengthIdleController || Date.now() < strengthRetryAt || !strengthProfile().profile.path) return;
  const controller = new AbortController();
  strengthIdleController = controller;
  try {
    if (await macIdleMilliseconds() < 300_000 || !strengthIdleEnabled()) return;
    const { profile, key } = strengthProfile();
    const entries = [...workspaces.entries()];
    for (let index = 0; index < entries.length; index += 1) {
      const next = (strengthNextAccount + index) % entries.length;
      const [userId, workspace] = entries[next];
      const games = await workspace.strengthGames();
      controller.signal.throwIfAborted();
      if (!strengthIdleEnabled()) return;
      const analyze = (sfen, history, signal) => {
        strengthEngine ||= new UsiEngine(routeStrengthEngineMessage, profile, { lowPriority: true });
        return analyzeIdlePosition(userId, sfen, KIFU_STRENGTH_SETTINGS, signal, { engine: strengthEngine, history });
      };
      if (await workspace.strengthStore.step(games, key, analyze, controller.signal, workspace.strengthGames)) {
        strengthNextAccount = (next + 1) % entries.length;
        return;
      }
    }
    strengthRetryAt = Date.now() + 10_000;
  } catch (error) {
    if (error.name !== "AbortError") {
      console.warn(`[KifuStrength] ${error.message}`);
      strengthRetryAt = Date.now() + 60_000;
    }
  } finally {
    strengthIdleController = undefined;
  }
}
const strengthIdleTimer = setInterval(async () => {
  const running = strengthIdleController;
  if (running && (await macIdleMilliseconds().catch(() => 0)) < 300_000) running.abort();
  await tickKifuStrength();
}, 2000);
strengthIdleTimer.unref();

server.on("upgrade", (request, socket, head) => {
  if (!accessAuth.authorized(request) || !accessAuth.sameOrigin(request)) {
    socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    return;
  }
  const url = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
  if (url.pathname !== "/ws") { void handleNextUpgrade(request, socket, head).catch(() => socket.destroy()); return; }
  request.userId = accessAuth.userFor(request).id;
  if (url.searchParams.get("userId") && url.searchParams.get("userId") !== request.userId) {
    socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n"); return;
  }
  request.sessionId = `${request.userId}:${(url.searchParams.get("sessionId") || randomUUID()).slice(0,200)}`;
  wss.handleUpgrade(request, socket, head, (ws) => wss.emit("connection", ws, request));
});

wss.on("connection", (ws, request) => {
  ws.accessRequest = request;
  ws.sessionId = request.sessionId;
  ws.userId = request.userId;
  ws.isAlive = true;
  const session = sessionFor(ws.sessionId);
  session.userId = request.userId;
  session.lastSeen = Date.now();
  ws.on("pong", () => { ws.isAlive = true; session.lastSeen = Date.now(); });
  ws.on("error", (error) => console.warn(`[WebSocket] ${JSON.stringify({ event:"error", sessionId:ws.sessionId, code:error.code, message:error.message })}`));
  ws.on("close", (code, reason) => {
    if (![1000, 1001, 1005].includes(code)) console.warn(`[WebSocket] ${JSON.stringify({ event:"close", sessionId:ws.sessionId, code, reason:reason.toString(), lastSeenAgoMs:Date.now()-session.lastSeen })}`);
  });
  ws.send(JSON.stringify({ type: "hello", sessionId: ws.sessionId, heartbeatIntervalMs }));
  const engineError = error => ws.send(JSON.stringify({ type:"error", ...session.context, sessionId:ws.sessionId, code:error.code || "engine_error", retryable:error.retryable !== false, message:error.message }));
  try {
    const engine = userEngines.get(ws.userId);
    if (!engine.activeSessionId) engine.activeSessionId = ws.sessionId;
    engine.startProcess();
    ws.send(JSON.stringify({ type: "status", sessionId: ws.sessionId, phase: engine.analyzing && engine.activeSessionId === ws.sessionId ? "analyzing" : engine.ready ? "connected" : "connecting", connected: true, engineConnected: engine.ready, analyzing: engine.analyzing && engine.activeSessionId === ws.sessionId, message: engine.analyzing && engine.activeSessionId === ws.sessionId ? "解析中" : engine.ready ? "接続済み" : "エンジン接続待ち" }));
  } catch (error) { engineError(error); }
  if (session.latestAnalysis) ws.send(JSON.stringify(session.latestAnalysis));
  if (session.latestBestmove) ws.send(JSON.stringify(session.latestBestmove));
  ws.on("message", (raw) => {
    if (!accessAuth.authorized(request)) { ws.close(1008, "Login expired"); return; }
    try {
      const message = JSON.parse(raw.toString());
      let engine = userEngines.peek(ws.userId);
      session.lastSeen = Date.now();
      if (message.type === "analyze" || (message.type === "resume" && message.analyzing)) session.lastAnalysisRequestAt = Date.now();
      if (message.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", timestamp: Date.now(), sessionId: ws.sessionId }));
      }
      if (message.type === "resume") {
        if (typeof message.sfen === "string") session.sfen = message.sfen;
        session.context = message.context && typeof message.context === "object" ? message.context : {};
        session.desiredAnalyzing = Boolean(message.analyzing);
        if (session.desiredAnalyzing) engine = userEngines.get(ws.userId);
        if (session.latestAnalysis) ws.send(JSON.stringify(session.latestAnalysis));
        if (session.latestBestmove) ws.send(JSON.stringify(session.latestBestmove));
        if (session.desiredAnalyzing && session.sfen && !session.status?.timedOut && !session.status?.limitReached && !session.status?.finished) {
          const settings = nextMoveAnalysisSettingsForContext(session.context?.purpose, session.analysisDurationMs, session.analysisMultiPv);
          if (settings) engine.analyze(session.sfen, ws.sessionId, session.context, undefined, settings.durationMs, false, `go movetime ${settings.durationMs}`, settings.multiPv, true);
          else {
            const requestedDurationMs = Number(session.analysisDurationMs);
            const explicitMoveTime = Number.isFinite(requestedDurationMs) && requestedDurationMs > 0;
            const researchSearch = session.context?.purpose === "research" || session.context?.purpose === "research-extended";
            engine.analyze(session.sfen, ws.sessionId, session.context, undefined, explicitMoveTime ? Math.floor(requestedDurationMs) : undefined,
              false, explicitMoveTime && !researchSearch ? `go movetime ${Math.floor(requestedDurationMs)}` : "go infinite", session.analysisMultiPv, false);
          }
        }
        else if (engine?.activeSessionId === ws.sessionId) engine.stop(ws.sessionId);
      }
      if (message.type === "analyze" && typeof message.sfen === "string") {
        session.sfen = message.sfen;
        session.desiredAnalyzing = true;
        session.latestAnalysis = null;
        session.latestBestmove = null;
        session.status = null;
        session.context = message.context && typeof message.context === "object" ? message.context : {};
        session.analysisDurationMs = Number(message.durationMs) || null;
        session.analysisMultiPv = Number(message.multiPv) || null;
        engine = userEngines.get(ws.userId);
        const nextMoveSettings = nextMoveAnalysisSettingsForContext(session.context.purpose, message.durationMs, message.multiPv);
        if (nextMoveSettings) {
          const settings = nextMoveSettings;
          if (!settings) { ws.send(JSON.stringify({ type: "error", message: "問題作成の解析時間または候補手数が不正です。" })); return; }
          engine.analyze(message.sfen, ws.sessionId, session.context, message.minimumDepth, settings.durationMs, false, `go movetime ${settings.durationMs}`, settings.multiPv, true);
          return;
        }
        const requestedDurationMs = Number(message.durationMs);
        const explicitMoveTime = Number.isFinite(requestedDurationMs) && requestedDurationMs > 0;
        const researchSearch = session.context.purpose === "research" || session.context.purpose === "research-extended";
        engine.analyze(message.sfen, ws.sessionId, session.context, message.minimumDepth, explicitMoveTime ? Math.floor(requestedDurationMs) : undefined,
          false, explicitMoveTime && !researchSearch ? `go movetime ${Math.floor(requestedDurationMs)}` : "go infinite", message.multiPv, false);
      }
      if (message.type === "stop") {
        session.desiredAnalyzing = false;
        engine?.stop(ws.sessionId);
      }
    } catch (error) { engineError(error instanceof SyntaxError ? new Error("不正なWebSocketメッセージです。") : error); }
  });
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!accessAuth.authorized(ws.accessRequest) || ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
  const expiry = Date.now() - 24 * 60 * 60 * 1_000;
  for (const [id, session] of sessions) {
    if (session.lastSeen < expiry && ![...userEngines.engines.values()].some(engine => engine.activeSessionId === id)) sessions.delete(id);
  }
}, heartbeatIntervalMs);
heartbeat.unref();

const proKifuDailyUpdater = !dev && process.env.PRO_KIFU_AUTO_UPDATE !== "0" ? createProKifuDailyUpdater({dataRoot}) : null;
server.listen(port, hostname, () => {
  lifecycleLog("listening", {hostname,port});
  console.log(`> Shogi Analyzer: http://${hostname}:${port}`);
  workspaceFor(accounts.get("owner"));
  proKifuDailyUpdater?.start();
});

let shuttingDown = false;
let shutdownComplete = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  lifecycleLog("shutdown", {signal});
  clearInterval(heartbeat);
  clearInterval(strengthIdleTimer);
  strengthIdleController?.abort();
  strengthEngine?.dispose();
  proKifuDailyUpdater?.stop();
  switchingCandidate?.dispose();
  remoteEngineHost?.stop();
  userEngines.dispose();

  for (const ws of wss.clients) ws.terminate();
  wss.close();
  const finish = () => {
    if (shutdownComplete) return;
    shutdownComplete = true;
    for (const workspace of workspaces.values()) workspace.close();
    publicResearchStore.close();
    accounts.close();
    process.exit(0);
  };
  server.close(finish);
  setTimeout(() => { server.closeAllConnections?.(); finish(); }, 2_000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
