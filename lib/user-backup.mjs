import { PLAYER_NAMES_KEY, practiceSettingsOnly, validatePracticeSettings } from "./practice-settings.mjs";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const VERSION = 2;
// 1回分のバックアップの上限。詰将棋のDBが育ち、64MBでは2026-11-26から自動バックアップが作れなくなったため256MBにした。
export const BACKUP_MAX_BYTES = 256 * 1024 * 1024;
const MAX_BYTES = BACKUP_MAX_BYTES;
const AUTO_MARKER = "-scheduled-auto-";
const SECRET_KEY = /token|secret|password|credential|api.?key|auth/i;
const canonical = (value) => JSON.stringify(value, (_, current) => current && typeof current === "object" && !Array.isArray(current) ? Object.fromEntries(Object.entries(current).sort(([a], [b]) => a.localeCompare(b))) : current);
const checksum = (value) => createHash("sha256").update(canonical(value)).digest("hex");
const safeName = (name) => typeof name === "string" && /^[a-zA-Z0-9._-]+\.json$/.test(name) && basename(name) === name;
const missing = (error) => error?.code === "ENOENT";
const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(file, "utf8")); } catch (error) { if (missing(error)) return fallback; throw error; } };
const readArray = async (file) => { if (!file) return []; const value = await readJson(file, []); if (!Array.isArray(value)) throw new Error(`${basename(file)} の形式が不正です。`); return value; };
const readProgress = async (file) => { const value = file ? await readJson(file, {}) : {}; if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("次の一手の進捗データの形式が不正です。"); return value; };
// 設定ファイルは大きくなりうるため、更新されていなければ前回の読み込み結果を使う
const settingsReadCache = new Map();
const readSettings = async (file) => {
  if (!file) return {};
  const info = await stat(file, { bigint: true }).catch(() => null);
  const version = info ? `${info.size}:${info.mtimeNs}` : null;
  const cached = settingsReadCache.get(file);
  if (version && cached?.version === version) return { ...cached.value };
  const value = await readJson(file, {});
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("保存設定の形式が不正です。");
  const settings = Object.fromEntries(Object.entries(value).filter(([key, item]) => !SECRET_KEY.test(key) && typeof item === "string"));
  if (version) settingsReadCache.set(file, { version, value: settings });
  return { ...settings };
};
const contentOf = (data) => ({ settings: data.settings, history: data.history, legacyHistory: data.legacyHistory, savedKifu: data.savedKifu, nextAnswers: data.nextAnswers, nextProblems: data.nextProblems, nextProgress: data.nextProgress, research: data.research, tsume: data.tsume, compose: data.compose });
const counts = (data) => ({ history: data.history.length, legacyHistory: data.legacyHistory.length, savedKifu: data.savedKifu.length, nextAnswers: data.nextAnswers.length, nextProblems: data.nextProblems.length, nextProgressKeys: Object.keys(data.nextProgress || {}).length, settings: Object.keys(data.settings || {}).length, researchFolders: data.research.folders.length, researchProjects: data.research.projects.length, researchNodes: data.research.nodes.length, tsumeProblems: data.tsume.problems.length, tsumeProgress: data.tsume.progress.length });
const legacyCounts = (data) => ({ history: data.history.length, savedKifu: data.savedKifu.length, ...(data.nextProblems ? { nextAnswers:data.nextAnswers.length, nextProblems:data.nextProblems.length } : {}), researchFolders: data.research.folders.length, researchProjects: data.research.projects.length, researchNodes: data.research.nodes.length, tsumeProblems: data.tsume.problems.length, tsumeProgress: data.tsume.progress.length });
const cleanSettings = (value = {}) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("設定データの形式が不正です。");
  const settings = Object.fromEntries(Object.entries(value).filter(([key, item]) => !SECRET_KEY.test(key) && typeof item === "string"));
  if (Buffer.byteLength(JSON.stringify(settings)) > 8 * 1024 * 1024) throw new Error("ブラウザ設定の保存量が上限を超えています。");
  return settings;
};
const mirrorPlayerNames = settings => {
  if (settings[PLAYER_NAMES_KEY] !== undefined && settings["shogi-settings"]) {
    try { const legacy = JSON.parse(settings["shogi-settings"]); if (legacy && typeof legacy === "object" && !Array.isArray(legacy)) { legacy.userPreferences = {...legacy.userPreferences, playerName:settings[PLAYER_NAMES_KEY]}; settings["shogi-settings"] = JSON.stringify(legacy); } } catch {}
  }
  return settings;
};

export function createUserBackupManager({ backupDir, historyFile, legacyHistoryFile, savedKifuFile, nextMoveAnswersFile, nextMoveProblemsFile, nextMoveProgressFile, settingsFile, stateFile, researchFile, tsumeFile, appVersion = "unknown", researchStore, tsumeStore, composeManager, scopeNextProblems }) {
  const retention = 30;
  let writeQueue = Promise.resolve();
  let settingsQueue = Promise.resolve();
  let timer = null;
  let automaticRunning = false;
  let nextCheckAt = null;
  let lastCheckAt = null;
  const files = async () => (await readdir(backupDir).catch(() => [])).filter(safeName).sort().reverse();
  const collect = async (settings) => {
    await settingsQueue;
    const persistedSettings = await readSettings(settingsFile);
    const selectedSettings = mirrorPlayerNames(settings && Object.keys(settings).length ? {...cleanSettings(settings), ...practiceSettingsOnly(persistedSettings)} : persistedSettings);
    return {
      version: VERSION,
      appVersion,
      createdAt: new Date().toISOString(),
      manifest: {
        json: [historyFile, legacyHistoryFile, savedKifuFile, nextMoveAnswersFile, nextMoveProblemsFile, nextMoveProgressFile, settingsFile].filter(Boolean).map((file) => basename(file)),
        sqlite: [researchFile, tsumeFile].filter(Boolean).map((file) => `${basename(file)} (論理エクスポート)`),
        browser: "直近に同期されたブラウザのlocalStorage設定",
        excluded: ["解析エンジン・評価関数", "一時ファイル・ログ", "再生成可能な探索キャッシュ", "詰将棋公開元の再取得可能な原本データ"],
      },
      settings: selectedSettings,
      history: await readArray(historyFile),
      legacyHistory: await readArray(legacyHistoryFile),
      savedKifu: await readArray(savedKifuFile),
      nextAnswers: await readArray(nextMoveAnswersFile),
      nextProblems: await readArray(nextMoveProblemsFile),
      nextProgress: await readProgress(nextMoveProgressFile),
      research: researchStore.exportData(),
      tsume: tsumeStore.exportData(),
      ...(composeManager ? { compose: composeManager.exportData() } : {}),
    };
  };
  const writeState = async (state) => {
    if (!stateFile) return;
    const temporary = `${stateFile}.tmp-${randomUUID()}`;
    try { await mkdir(dirname(stateFile), { recursive: true }); await writeFile(temporary, JSON.stringify(state, null, 2), { flag: "wx" }); await rename(temporary, stateFile); }
    finally { await unlink(temporary).catch(() => {}); }
  };
  const metadataCache = new Map();
  const metadata = async name => {
    const file = join(backupDir, name);
    const info = await stat(file, { bigint:true });
    const version = `${info.ino}:${info.ctimeNs}:${info.size}`;
    const cached = metadataCache.get(name);
    if (cached?.version === version) return cached.value;
    const bytes = await readFile(file);
    let data;
    try { data = validate(JSON.parse(bytes.toString("utf8"))); }
    catch {
      metadataCache.set(name, { version, value:null });
      return null;
    }
    const value = { name, createdAt:data.createdAt, appVersion:data.appVersion || null, counts:data.counts, checksum:data.checksum, sizeBytes:bytes.length, snapshotDigest:data.snapshotDigest };
    metadataCache.set(name, { version, value });
    return value;
  };
  const latest = async (automatic = false) => {
    for (const name of await files()) {
      if (automatic && !name.includes(AUTO_MARKER)) continue;
      try { const info = await metadata(name); if (info) return info; } catch {}
    }
    return null;
  };
  const write = async (data, automatic = false) => {
    const payload = { ...data, counts: counts(data) };
    payload.snapshotDigest = checksum(contentOf(payload));
    payload.checksum = checksum(payload);
    const stamp = payload.createdAt.replace(/[-:.TZ]/g, "").slice(0, 17);
    const name = `backup-${stamp}-${automatic ? `scheduled-auto-${randomUUID().slice(0, 8)}` : `manual-${randomUUID().slice(0, 8)}`}.json`;
    const target = join(backupDir, name), temporary = `${target}.part-${randomUUID()}`;
    const body = JSON.stringify(payload, null, 2);
    if (Buffer.byteLength(body) > MAX_BYTES) throw new Error(`バックアップが${MAX_BYTES / 1024 / 1024}MBを超えています。`);
    await mkdir(backupDir, { recursive: true });
    try {
      await writeFile(temporary, body, { flag: "wx" });
      const verified = validate(JSON.parse(await readFile(temporary, "utf8")));
      if (verified.checksum !== payload.checksum) throw new Error("バックアップ検証に失敗しました。");
      await rename(temporary, target);
    } finally { await unlink(temporary).catch(() => {}); }
    if (automatic) {
      const generations = (await files()).filter((item) => item.includes(AUTO_MARKER));
      for (const old of generations.slice(retention)) { await unlink(join(backupDir, old)).catch(() => {}); metadataCache.delete(old); }
    }
    return { name, createdAt: payload.createdAt, counts: payload.counts, checksum: payload.checksum, sizeBytes: Buffer.byteLength(body) };
  };
  const enqueue = (operation) => {
    const run = writeQueue.then(operation);
    writeQueue = run.catch(() => {});
    return run;
  };
  const writeSettings = async (value) => {
    if (!settingsFile) return cleanSettings(value);
    const settings = mirrorPlayerNames(cleanSettings(value));
    await mkdir(dirname(settingsFile), { recursive: true });
    const temporary = `${settingsFile}.tmp-${randomUUID()}`;
    try { await writeFile(temporary, JSON.stringify(settings, null, 2), { flag: "wx" }); await rename(temporary, settingsFile); }
    finally { await unlink(temporary).catch(() => {}); }
    return settings;
  };
  const persistSettings = (value) => {
    const run = settingsQueue.then(async () => writeSettings({...cleanSettings(value), ...practiceSettingsOnly(await readSettings(settingsFile))}));
    settingsQueue = run.catch(() => {});
    return run;
  };
  const getPracticeSettings = async () => practiceSettingsOnly(await readSettings(settingsFile));
  const persistPracticeSettings = (value, initialize = false) => {
    validatePracticeSettings(value);
    const run = settingsQueue.then(async () => {
      const original = await readSettings(settingsFile);
      const saved = {...original, ...practiceSettingsOnly(original)};
      const patch = initialize ? Object.fromEntries(Object.entries(value).filter(([key]) => saved[key] === undefined)) : value;
      return practiceSettingsOnly(await writeSettings({...saved, ...patch}));
    });
    settingsQueue = run.catch(() => {});
    return run;
  };
  const create = (settings = {}, automatic = false) => enqueue(async () => {
    const kind = automatic ? "自動" : "手動";
    try {
      if (settings && Object.keys(settings).length) await persistSettings(settings);
      const result = await write(await collect(settings), automatic);
      await writeState({ lastResult: { ok: true, at: result.createdAt, kind, name: result.name, error: null } }).catch(() => {});
      return result;
    } catch (error) {
      await writeState({ lastResult: { ok: false, at: new Date().toISOString(), kind, error: error.message } }).catch(() => {});
      throw error;
    }
  });
  const validate = (data) => {
    const earlyV1 = data?.version === 1 && !Object.hasOwn(data, "nextAnswers") && !Object.hasOwn(data, "nextProblems");
    const validArrays = data && (earlyV1 || (Array.isArray(data.nextAnswers) && Array.isArray(data.nextProblems))) && [data.history, data.savedKifu, data.research?.folders, data.research?.projects, data.research?.nodes, data.tsume?.problems, data.tsume?.progress, data.tsume?.providers, data.tsume?.imports].every(Array.isArray);
    const requiredJson = [historyFile, legacyHistoryFile, savedKifuFile, nextMoveAnswersFile, nextMoveProblemsFile, nextMoveProgressFile, settingsFile].filter(Boolean).map((file) => basename(file));
    const requiredSqlite = [researchFile, tsumeFile].filter(Boolean).map((file) => `${basename(file)} (論理エクスポート)`);
    const targetsComplete = data?.version !== VERSION || (Array.isArray(data.manifest?.json) && requiredJson.every((file) => data.manifest.json.includes(file)) && Array.isArray(data.manifest?.sqlite) && requiredSqlite.every((file) => data.manifest.sqlite.includes(file)));
    if (!validArrays || ![1, VERSION].includes(data.version) || !data.counts || !targetsComplete || (data.version === VERSION && (!Array.isArray(data.legacyHistory) || !data.nextProgress || typeof data.nextProgress !== "object" || Array.isArray(data.nextProgress))) || checksum({ ...data, checksum: undefined }) !== data.checksum) throw new Error("バックアップの形式またはチェックサムが不正です。");
    const actual = data.version === 1 ? legacyCounts(data) : counts(data);
    if (canonical(actual) !== canonical(data.counts)) throw new Error("バックアップ件数が不正です。");
    if (data.version === VERSION && data.snapshotDigest !== checksum(contentOf(data))) throw new Error("バックアップ内容の指紋が不正です。");
    return data;
  };
  const list = async () => {
    const result = [];
    for (const name of await files()) {
      try {
        const info = await metadata(name);
        if (!info) continue;
        const { snapshotDigest, ...summary } = info;
        result.push(summary);
      } catch {}
    }
    return result;
  };
  const checkAutomatic = async ({ nowMs = Date.now(), intervalMs = 24 * 60 * 60 * 1000, startup = false } = {}) => enqueue(async () => {
    if (lastCheckAt !== null && nowMs - lastCheckAt < intervalMs) return null;
    try {
      const previous = await latest(true);
      const overdue = !previous || nowMs - Date.parse(previous.createdAt) >= intervalMs;
      if (!overdue) return null;
      lastCheckAt = nowMs;
      const snapshot = await collect({});
      const digest = checksum(contentOf(snapshot));
      if (!startup && previous && digest === previous.snapshotDigest) {
        await writeState({ lastResult: { ok: true, skipped: true, at: new Date(nowMs).toISOString(), kind: "自動", error: null } }).catch(() => {});
        return null;
      }
      const result = await write(snapshot, true);
      await writeState({ lastResult: { ok: true, at: result.createdAt, kind: "自動", name: result.name, error: null } }).catch(() => {});
      return result;
    } catch (error) {
      await writeState({ lastResult: { ok: false, at: new Date().toISOString(), kind: "自動", error: error.message } }).catch(() => {});
      throw error;
    }
  });
  let stopped = false;
  // 退会したときに止める（止めたあとは予定を入れ直さない）
  const stopAutomatic = () => { stopped = true; if (timer) clearTimeout(timer); timer = null; };
  const startAutomatic = ({ intervalMs = 24 * 60 * 60 * 1000, onError = (error) => console.error(`[Backup] ${error.message}`) } = {}) => {
    if (timer || automaticRunning || stopped) return;
    const run = async (startup) => {
      if (stopped) return;
      automaticRunning = true;
      try { await checkAutomatic({ intervalMs, startup }); }
      catch (error) {
        await writeState({ lastResult: { ok: false, at: new Date().toISOString(), kind: "自動", error: error.message } }).catch(() => {});
        onError(error);
      }
      const nowMs = Date.now(), previous = await latest(true);
      const dueAt = previous ? Date.parse(previous.createdAt) + intervalMs : nowMs + intervalMs;
      const runAt = dueAt > nowMs ? dueAt : nowMs + intervalMs;
      const delay = Math.max(1, runAt - Date.now());
      nextCheckAt = new Date(runAt).toISOString();
      if (stopped) { automaticRunning = false; return; }
      timer = setTimeout(() => { timer = null; void run(false); }, delay);
      automaticRunning = false;
      timer.unref?.();
    };
    void run(true);
  };
  const getStatus = async () => {
    const recent = await latest();
    const latestAuto = await latest(true);
    const savedState = stateFile ? await readJson(stateFile, {}) : {};
    return {
      backupDirectory: backupDir,
      retention,
      intervalMs: 24 * 60 * 60 * 1000,
      lastSuccessfulAt: recent?.createdAt || null,
      lastAutomaticAt: latestAuto?.createdAt || null,
      nextCheckAt,
      lastResult: savedState.lastResult || null,
      automaticRunning,
    };
  };
  const restoreData = (data, settings, name = "uploaded.json") => enqueue(async () => {
    validate(data);
    const before = await collect(settings);
    await write(before, false);
    const staged = [[historyFile, data.history], [savedKifuFile, data.savedKifu]];
    if (data.nextProblems) {
      const rows = scopeNextProblems ? await scopeNextProblems(data.nextProblems, data.history) : data.nextProblems;
      staged.push([nextMoveAnswersFile, data.nextAnswers], [nextMoveProblemsFile, rows]);
    }
    if (legacyHistoryFile && data.version === VERSION) staged.push([legacyHistoryFile, data.legacyHistory]);
    if (nextMoveProgressFile && data.version === VERSION) staged.push([nextMoveProgressFile, data.nextProgress]);
    if (settingsFile && data.version === VERSION) staged.push([settingsFile, data.settings]);
    const filesToReplace = staged.filter(([file]) => file).map(([file, value]) => [file, `${file}.restore-${randomUUID()}`, value]);
    try {
      for (const [, temporary, value] of filesToReplace) { await mkdir(join(temporary, ".."), { recursive: true }); await writeFile(temporary, JSON.stringify(value, null, 2), { flag: "wx" }); }
      await researchStore.importData(data.research); await tsumeStore.importData(data.tsume);
      for (const [file, temporary] of filesToReplace) await rename(temporary, file);
      if (composeManager && data.compose) composeManager.importData(data.compose);
    } catch (error) {
      for (const [, temporary] of filesToReplace) await unlink(temporary).catch(() => {});
      await researchStore.importData(before.research); await tsumeStore.importData(before.tsume);
      for (const [file, value] of [[historyFile, before.history], [legacyHistoryFile, before.legacyHistory], [savedKifuFile, before.savedKifu], [nextMoveAnswersFile, before.nextAnswers], [nextMoveProblemsFile, before.nextProblems], [nextMoveProgressFile, before.nextProgress], [settingsFile, before.settings]].filter(([target]) => target)) {
        const temporary = `${file}.rollback-${randomUUID()}`;
        await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, file);
      }
      throw error;
    }
    return { name, createdAt: data.createdAt, counts: data.counts, settings: data.settings };
  });
  const restore = async (name, settings) => {
    if (!safeName(name)) throw new Error("バックアップ名が不正です。");
    return restoreData(JSON.parse(await readFile(join(backupDir, name), "utf8")), settings, name);
  };
  return { create, list, restore, restoreData, validate, persistSettings, getPracticeSettings, persistPracticeSettings, getStatus, checkAutomatic, startAutomatic, stopAutomatic };
}
