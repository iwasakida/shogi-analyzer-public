import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import Database from "better-sqlite3";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createResearchStore } from "../lib/research-store.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { TsumeComposeManager } from "../lib/tsume-compose-manager.mjs";
import { createUserBackupManager } from "../lib/user-backup.mjs";

const backupPath = process.argv[2];
if (!backupPath) throw new Error("使い方: node scripts/verify-user-backup-restore.mjs <backup.json>");
const backup = JSON.parse(await readFile(backupPath, "utf8"));
const root = await mkdtemp(join(tmpdir(), "shogi-backup-restore-"));
const researchPath = join(root, "research.sqlite"), tsumePath = join(root, "tsume.sqlite");
const names = { history: "kifu-history-v2.json", legacy: "kifu-history.json", saved: "saved-analysis-kifu.json", answers: "next-move-answers.json", problems: "next-move-problems.json", progress: "next-move-progress.json", settings: "backup-settings.json" };
const paths = Object.fromEntries(Object.entries(names).map(([key, name]) => [key, join(root, name)]));
const progressPath = join(root, "tsume-progress.sqlite");
const research = createResearchStore(researchPath), tsume = createTsumeStore(tsumePath, { progressFile:progressPath });
const builtInProviders = tsume.exportData().providers;
try {
  const composeManager = new TsumeComposeManager({ directory:join(root, "compose") });
  const manager = createUserBackupManager({ composeManager, backupDir: join(root, "backups"), historyFile: paths.history, legacyHistoryFile: paths.legacy, savedKifuFile: paths.saved, nextMoveAnswersFile: paths.answers, nextMoveProblemsFile: paths.problems, nextMoveProgressFile: paths.progress, settingsFile: paths.settings, researchFile: researchPath, tsumeFile: tsumePath, appVersion: "restore-check", researchStore: research, tsumeStore: tsume });
  manager.validate(backup);
  await manager.restoreData(backup, {}, basename(backupPath));
  const restoredResearch = research.exportData(), restoredTsume = tsume.exportData();
  assert.deepEqual(restoredResearch, {
    ...backup.research,
    folders:backup.research.folders.map(row=>({parent_id:null, tags_json:"[]", ...row})),
    projects:backup.research.projects.map(row=>({board_flipped:null, ...row})),
  });
  // Shared provider rows already on the destination take precedence during a personal restore.
  const expectedProviders = new Map([...backup.tsume.providers, ...builtInProviders].map(row => [row.id, row]));
  assert.deepEqual(restoredTsume.providers, [...expectedProviders.values()].sort((a,b)=>a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const key of ["problems", "progress", "imports", "composeExclusions"]) assert.deepEqual(restoredTsume[key], backup.tsume[key] ?? []);
  // Verification history gets local row IDs when merged into another DB.
  const verificationContent = rows => rows.map(({id,...entry})=>JSON.stringify(entry)).sort();
  assert.deepEqual(verificationContent(restoredTsume.composeVerifications), [...new Set(verificationContent(backup.tsume.composeVerifications ?? []))]);
  for (const [key, expected] of [["history", backup.history], ["saved", backup.savedKifu], ["answers", backup.nextAnswers], ["problems", backup.nextProblems]]) if (expected !== undefined) assert.deepEqual(JSON.parse(await readFile(paths[key], "utf8")), expected);
  if (backup.version >= 2) {
    assert.deepEqual(JSON.parse(await readFile(paths.legacy, "utf8")), backup.legacyHistory);
    assert.deepEqual(JSON.parse(await readFile(paths.progress, "utf8")), backup.nextProgress);
    assert.deepEqual(JSON.parse(await readFile(paths.settings, "utf8")), backup.settings);
  }
  const nodeOwners = new Map(restoredResearch.nodes.map(node => [node.id,node.research_id]));
  assert.ok(restoredResearch.projects.every(project => nodeOwners.get(project.root_node_id) === project.id), "研究ルートとノードIDの対応");
  assert.ok(restoredResearch.nodes.every((node) => !node.parent_id || nodeOwners.get(node.parent_id) === node.research_id), "研究分岐の親子ID対応");
  if (backup.compose) {
    const restored = composeManager.exportData();
    const interrupted = item => ["running","cancelling"].includes(item.status) ? { ...item, status:"interrupted" } : item;
    assert.deepEqual(new Map(restored.jobs.map(job => [job.id, job])), new Map(backup.compose.jobs.map(job => [job.id, interrupted(job)])));
    if (backup.compose.batch) assert.deepEqual(restored.batch, interrupted(backup.compose.batch));
  }
  const problemIds = new Set(restoredTsume.problems.map(problem => problem.id));
  const progressWithoutProblem = restoredTsume.progress.filter(progress => !problemIds.has(progress.problem_id)).length;
  for (const file of [researchPath, tsumePath, progressPath]) {
    const db = new Database(file, { readonly: true });
    assert.equal(db.pragma("integrity_check")[0].integrity_check, "ok");
    assert.deepEqual(db.pragma("foreign_key_check"), []);
    db.close();
  }
  console.log(JSON.stringify({ ok: true, backup: basename(backupPath), version: backup.version, counts: backup.counts, settingsKeys: Object.keys(backup.settings || {}).length, researchCommentNodes: restoredResearch.nodes.filter((node) => node.comment).length, sqlite: "integrity_check=ok; foreign_key_check=0", progressWithoutProblem, isolatedRestore: true }, null, 2));
} finally {
  research.close(); tsume.close();
  await rm(root, { recursive: true, force: true });
}
