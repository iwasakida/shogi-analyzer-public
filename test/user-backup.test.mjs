import test from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResearchStore } from "../lib/research-store.mjs";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { createUserBackupManager } from "../lib/user-backup.mjs";
import { TsumeComposeManager } from "../lib/tsume-compose-manager.mjs";

const START = "lnsgkgsnl/1r5b1/p1ppppppp/9/9/9/P1PPPPPPP/1B5R1/LNSGKGSNL b - 1";

test("作品作成履歴はバックアップから安全に統合する", async () => {
  const f = await fixture("user-backup-compose-");
  try {
    const compose = new TsumeComposeManager({ directory: join(f.dir, "compose") });
    compose.state = { id: "12345678-1234-1234-1234-123456789abc", status: "running", ply: 3, candidates: [{ sfen: "example" }] };
    const make = (manager) => createUserBackupManager({ backupDir: f.paths.backups, historyFile: f.paths.history, legacyHistoryFile: f.paths.legacy, savedKifuFile: f.paths.saved, nextMoveAnswersFile: f.paths.answers, nextMoveProblemsFile: f.paths.problems, nextMoveProgressFile: f.paths.progress, settingsFile: f.paths.settings, stateFile: f.paths.state, researchStore: f.research, tsumeStore: f.tsume, composeManager: manager });
    const created = await make(compose).create({}, false);
    const restored = new TsumeComposeManager({ directory: join(f.dir, "restored-compose") });
    await make(restored).restore(created.name, {});
    assert.equal(restored.listJobs().length, 1);
    assert.equal(restored.selectJob(compose.state.id).status, "interrupted");
    assert.equal(restored.getState().candidates[0].sfen, "example");
  } finally { f.close(); }
});
async function fixture(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  const paths = Object.fromEntries(["history", "legacy", "saved", "answers", "problems", "progress", "settings", "state", "backups"].map((name) => [name, join(dir, `${name}${name === "backups" ? "" : ".json"}`)]));
  for (const key of ["history", "legacy", "saved", "answers", "problems", "progress"]) await writeFile(paths[key], JSON.stringify(key === "progress" ? { n1: { status: "solved" } } : []));
  const research = createResearchStore(join(dir, "research.sqlite")), tsume = createTsumeStore(join(dir, "tsume.sqlite"));
  const manager = createUserBackupManager({ backupDir: paths.backups, historyFile: paths.history, legacyHistoryFile: paths.legacy, savedKifuFile: paths.saved, nextMoveAnswersFile: paths.answers, nextMoveProblemsFile: paths.problems, nextMoveProgressFile: paths.progress, settingsFile: paths.settings, stateFile: paths.state, appVersion: "test", researchStore: research, tsumeStore: tsume });
  return { dir, paths, research, tsume, manager, close: () => { research.close(); tsume.close(); } };
}

test("一括バックアップは設定・次の一手進捗・研究コメント・棋譜・詰将棋進捗を復元する", async () => {
  const f = await fixture("user-backup-" );
  try {
    const folder = f.research.createFolder("親"), project = f.research.create({ name: "研究", startSfen: START, folderId: folder.id });
    f.research.updateNode(project.id, project.rootNodeId, { comment: "重要メモ" });
    f.tsume.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1", attacker: "black", matePly: 1, sourceType: "history", sourceName: "履歴", solution: ["R*5b"], verifiedStatus: "verified" });
    await writeFile(f.paths.history, JSON.stringify([{ id: "h1", text: "棋譜", moves: ["7g7f"] }]));
    await writeFile(f.paths.legacy, JSON.stringify([{ id: "legacy", text: "旧履歴" }]));
    await writeFile(f.paths.saved, JSON.stringify([{ id: "s1", positions: [{ sfen: START }] }]));
    await f.manager.persistSettings({ "shogi-settings": "{\"multiPv\":3}", "shogi-secret-token": "do-not-backup" });
    const created = await f.manager.create({}, false);
    const backup = f.manager.validate(JSON.parse(await readFile(join(f.paths.backups, created.name), "utf8")));
    assert.equal(backup.counts.history, 1);
    assert.equal(backup.counts.legacyHistory, 1);
    assert.equal(backup.counts.nextProgressKeys, 1);
    assert.equal(backup.research.nodes.find((node) => node.id === project.rootNodeId).comment, "重要メモ");
    assert.equal(backup.settings["shogi-settings"], "{\"multiPv\":3}");
    assert.equal("shogi-secret-token" in backup.settings, false);

    await writeFile(f.paths.history, "[]"); await writeFile(f.paths.progress, "{}");
    f.research.deleteProject(project.id);
    f.tsume.importData({ ...f.tsume.exportData(), problems: [], progress: [] });
    await f.manager.restore(created.name, {});
    assert.equal(JSON.parse(await readFile(f.paths.history, "utf8"))[0].text, "棋譜");
    assert.equal(JSON.parse(await readFile(f.paths.legacy, "utf8"))[0].text, "旧履歴");
    assert.equal(Object.keys(JSON.parse(await readFile(f.paths.progress, "utf8"))).length, 1);
    assert.equal(JSON.parse(await readFile(f.paths.settings, "utf8"))["shogi-settings"], "{\"multiPv\":3}");
    assert.equal(f.research.exportData().nodes.find((node) => node.id === project.rootNodeId).comment, "重要メモ");
    assert.equal(f.tsume.list({ includePending: true }).length, 1);
    const broken = JSON.parse(await readFile(join(f.paths.backups, created.name), "utf8")); broken.checksum = "bad";
    await writeFile(join(f.paths.backups, "broken.json"), JSON.stringify(broken));
    await assert.rejects(() => f.manager.restore("broken.json"));
    assert.ok((await f.manager.list()).some(row => row.name === created.name));
    await writeFile(join(f.paths.backups, created.name), JSON.stringify(broken));
    assert.ok(!(await f.manager.list()).some(row => row.name === created.name));
    await writeFile(join(f.paths.backups, created.name), JSON.stringify(backup));
    assert.ok((await f.manager.list()).some(row => row.name === created.name));
  } finally { f.close(); }
});

test("初期version 1の復元は収録されていない次の一手の問題と回答を保持する", async () => {
  const f = await fixture("user-backup-v1-");
  try {
    await writeFile(f.paths.answers, '[{"id":"answer"}]');
    await writeFile(f.paths.problems, '[{"id":"problem"}]');
    const backup = { version:1, createdAt:new Date().toISOString(), settings:{}, history:[], savedKifu:[], research:f.research.exportData(), tsume:f.tsume.exportData(),
      counts:{ history:0, savedKifu:0, researchFolders:0, researchProjects:0, researchNodes:0, tsumeProblems:0, tsumeProgress:0 } };
    const canonical = JSON.stringify(backup, (_, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))) : value);
    backup.checksum = createHash("sha256").update(canonical).digest("hex");
    await f.manager.restoreData(backup, {});
    assert.deepEqual(JSON.parse(await readFile(f.paths.answers)), [{id:"answer"}]);
    assert.deepEqual(JSON.parse(await readFile(f.paths.problems)), [{id:"problem"}]);
    await assert.rejects(f.manager.restoreData({...backup, nextProblems:[]}, {}));
  } finally { f.close(); }
});

test("自動バックアップは初回・期限到来時の変更・再起動時に作成し、期限前と変更なしでは作らない", async () => {
  const f = await fixture("user-backup-schedule-");
  try {
    const intervalMs = 24 * 60 * 60 * 1000, startedAt = Date.now();
    const first = await f.manager.checkAutomatic({ nowMs: startedAt, intervalMs, startup: true });
    assert.ok(first);
    const rebootedBeforeDue = createUserBackupManager({ backupDir: f.paths.backups, historyFile: f.paths.history, legacyHistoryFile: f.paths.legacy, savedKifuFile: f.paths.saved, nextMoveAnswersFile: f.paths.answers, nextMoveProblemsFile: f.paths.problems, nextMoveProgressFile: f.paths.progress, settingsFile: f.paths.settings, stateFile: f.paths.state, appVersion: "test", researchStore: f.research, tsumeStore: f.tsume });
    assert.equal(await rebootedBeforeDue.checkAutomatic({ nowMs: Date.parse(first.createdAt) + intervalMs - 1, intervalMs, startup: true }), null);
    assert.equal(await f.manager.checkAutomatic({ nowMs: startedAt + intervalMs - 1, intervalMs }), null);
    const scheduled = createUserBackupManager({ backupDir: f.paths.backups, historyFile: f.paths.history, legacyHistoryFile: f.paths.legacy, savedKifuFile: f.paths.saved, nextMoveAnswersFile: f.paths.answers, nextMoveProblemsFile: f.paths.problems, nextMoveProgressFile: f.paths.progress, settingsFile: f.paths.settings, stateFile: f.paths.state, appVersion: "test", researchStore: f.research, tsumeStore: f.tsume });
    const shortInterval = 60_000;
    scheduled.startAutomatic({ intervalMs: shortInterval });
    let scheduledStatus = await scheduled.getStatus();
    for (let attempt = 0; attempt < 100 && scheduledStatus.automaticRunning; attempt += 1) { await new Promise((resolve) => setTimeout(resolve, 2)); scheduledStatus = await scheduled.getStatus(); }
    assert.ok(Math.abs(Date.parse(scheduledStatus.nextCheckAt) - Date.parse(first.createdAt) - shortInterval) <= 5);
    await writeFile(f.paths.history, JSON.stringify([{ id: "new", text: "更新" }]));
    const dueAt = Date.parse(first.createdAt) + intervalMs + 1;
    const second = await rebootedBeforeDue.checkAutomatic({ nowMs: dueAt, intervalMs });
    assert.ok(second);
    const noChangeAt = Date.parse(second.createdAt) + intervalMs + 1;
    assert.equal(await f.manager.checkAutomatic({ nowMs: noChangeAt, intervalMs }), null);

    const restarted = createUserBackupManager({ backupDir: f.paths.backups, historyFile: f.paths.history, legacyHistoryFile: f.paths.legacy, savedKifuFile: f.paths.saved, nextMoveAnswersFile: f.paths.answers, nextMoveProblemsFile: f.paths.problems, nextMoveProgressFile: f.paths.progress, settingsFile: f.paths.settings, stateFile: f.paths.state, appVersion: "test", researchStore: f.research, tsumeStore: f.tsume });
    assert.ok(await restarted.checkAutomatic({ nowMs: noChangeAt, intervalMs, startup: true }));
  } finally { f.close(); }
});

test("世代整理は管理対象の自動バックアップだけ最新30件にする", async () => {
  const f = await fixture("user-backup-retention-");
  try {
    await f.manager.create({}, false);
    await writeFile(join(f.paths.backups, "backup-20200101000000000-auto.json"), "legacy-auto");
    await writeFile(join(f.paths.backups, "backup-20200101000000000-manual.json"), "manual");
    for (let i = 0; i < 31; i += 1) await f.manager.create({}, true);
    const names = await readdir(f.paths.backups);
    assert.equal(names.filter((name) => name.includes("-scheduled-auto-")).length, 30);
    assert.ok(names.includes("backup-20200101000000000-auto.json"));
    assert.ok(names.includes("backup-20200101000000000-manual.json"));
  } finally { f.close(); }
});

test("保存対象を欠く旧自動世代は有効扱いせず、新しい完全世代を作る", async () => {
  const f = await fixture("user-backup-incomplete-");
  try {
    await writeFile(f.paths.legacy, JSON.stringify([{ id: "old", text: "旧棋譜" }]));
    await f.manager.persistSettings({ "shogi-settings": "{\"soundEnabled\":false}" });
    const olderManager = createUserBackupManager({ backupDir: f.paths.backups, historyFile: f.paths.history, savedKifuFile: f.paths.saved, nextMoveAnswersFile: f.paths.answers, nextMoveProblemsFile: f.paths.problems, researchStore: f.research, tsumeStore: f.tsume });
    const incomplete = await olderManager.create({}, true);
    const incompleteData = JSON.parse(await readFile(join(f.paths.backups, incomplete.name), "utf8"));
    assert.throws(() => f.manager.validate(incompleteData));
    const complete = await f.manager.checkAutomatic({ startup: true });
    assert.ok(complete);
    assert.ok((await readdir(f.paths.backups)).includes(incomplete.name));
    const data = f.manager.validate(JSON.parse(await readFile(join(f.paths.backups, complete.name), "utf8")));
    assert.equal(data.legacyHistory.length, 1);
    assert.equal(data.settings["shogi-settings"], "{\"soundEnabled\":false}");
  } finally { f.close(); }
});

test("バックアップ失敗では既存世代を保持し、エラー理由を状態に残す", async () => {
  const f = await fixture("user-backup-failure-");
  try {
    const first = await f.manager.checkAutomatic({ startup: true });
    await writeFile(f.paths.history, "{broken");
    await assert.rejects(() => f.manager.checkAutomatic({ nowMs: Date.parse(first.createdAt) + 24 * 60 * 60 * 1000 + 1 }));
    assert.ok((await readdir(f.paths.backups)).includes(first.name));
    const status = await f.manager.getStatus();
    assert.equal(status.lastResult.ok, false);
    assert.match(status.lastResult.error, /JSON|position|Unexpected/i);
  } finally { f.close(); }
});

test("復元時にフォルダと研究分岐を親ノードから順に挿入する", async () => {
  const f = await fixture("user-backup-order-");
  const restored = createResearchStore(join(f.dir, "restored.sqlite"));
  try {
    const parentFolder = f.research.createFolder("親");
    const childFolder = f.research.createFolder("子", parentFolder.id);
    const project = f.research.create({ name: "分岐あり", startSfen: START, folderId: childFolder.id });
    f.research.createNode(project.id, { parentId: project.rootNodeId, moveUsi: "7g7f", moveDisplay: "▲７六歩", sfen: START, ply: 1, turn: "white" });
    const data = f.research.exportData();
    const projectRow = data.projects[0], parentNode = data.nodes.find((node) => node.id === project.rootNodeId), childNode = data.nodes.find((node) => node.parent_id === parentNode.id);
    parentNode.id = "z-root"; parentNode.child_ids_json = '["a-child"]'; parentNode.main_child_id = "a-child";
    childNode.id = "a-child"; childNode.parent_id = "z-root";
    projectRow.root_node_id = "z-root"; projectRow.last_selected_node_id = "a-child";
    const folderParent = data.folders.find((folder) => folder.parent_id === null), folderChild = data.folders.find((folder) => folder.parent_id !== null);
    folderParent.id = "z-folder-parent"; folderChild.id = "a-folder-child"; folderChild.parent_id = "z-folder-parent"; projectRow.folder_id = "a-folder-child";
    data.folders.reverse(); data.nodes.reverse();
    restored.importData(data);
    const actual = restored.exportData();
    assert.deepEqual(actual.folders, [...data.folders].sort((a, b) => a.id.localeCompare(b.id)));
    assert.deepEqual(actual.projects, data.projects);
    assert.deepEqual(actual.nodes, [...data.nodes].sort((a, b) => a.id.localeCompare(b.id)));
  } finally { restored.close(); f.close(); }
});
