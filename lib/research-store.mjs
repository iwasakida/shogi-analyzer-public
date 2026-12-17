import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { researchPreview, startsFromInitialPosition } from "./research-preview.mjs";

const json = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};
const textArray = (value) => Array.isArray(value) ? value.filter((item) => typeof item === "string").slice(0, 50) : [];
const now = () => new Date().toISOString();
const positionKey = (sfen) => String(sfen || "").trim().split(/\s+/).slice(0, 3).join(" ");
const sfenPly = (sfen) => Math.max(0, Number(String(sfen || "").split(" ")[3] || 1) - 1);
const sourceThroughStart = (source, startSfen, startPly) => {
  const positions = Array.isArray(source) ? source.filter((item) => item && typeof item.sfen === "string") : [];
  const startKey = positionKey(startSfen);
  // SFEN末尾の手数番号は編集経路によってずれることがあるため、盤面・手番・持ち駒で照合する。
  const exact = positions.findIndex((item) => positionKey(item.sfen) === startKey);
  if (exact >= 0) return positions.slice(0, exact + 1).map((item, index) => index === exact ? { ...item, sfen: startSfen } : item);
  if (positions.length > 1) {
    // 照合不能でも保存済み手順を全消去しない。開始手数以前で最も近い局面までを残し、
    // 現在の開始局面を明示的な末尾として保持する。
    let closest = -1;
    for (let index = 0; index < positions.length; index += 1) {
      if (sfenPly(positions[index].sfen) <= startPly) closest = index;
    }
    const preserved = positions.slice(0, Math.max(0, closest) + 1);
    return [...preserved, { sfen: startSfen, move: "現在の開始局面" }];
  }
  return [{ sfen: startSfen, move: "現在の開始局面" }];
};
const SCHEMA_VERSION = 3;
const storeError = (message, status = 400, code = "RESEARCH_ERROR") => Object.assign(new Error(message), { status, code });

export function createResearchStore(filename) {
  mkdirSync(dirname(filename), { recursive: true });
  const db = new Database(filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_folders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      parent_id TEXT REFERENCES research_folders(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS research_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      root_node_id TEXT NOT NULL,
      start_sfen TEXT NOT NULL,
      start_ply INTEGER NOT NULL DEFAULT 0,
      source_name TEXT NOT NULL DEFAULT '',
      source_kifu_json TEXT NOT NULL DEFAULT '[]',
      source_info_json TEXT NOT NULL DEFAULT '{}',
      tags_json TEXT NOT NULL DEFAULT '[]',
      schema_version INTEGER NOT NULL DEFAULT 3,
      last_selected_node_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS research_nodes (
      id TEXT PRIMARY KEY,
      research_id TEXT NOT NULL REFERENCES research_projects(id) ON DELETE CASCADE,
      parent_id TEXT REFERENCES research_nodes(id) ON DELETE CASCADE,
      move_usi TEXT,
      move_display TEXT,
      title TEXT NOT NULL DEFAULT '',
      sfen TEXT NOT NULL,
      ply INTEGER NOT NULL,
      turn TEXT NOT NULL CHECK(turn IN ('black','white')),
      child_ids_json TEXT NOT NULL DEFAULT '[]',
      main_child_id TEXT,
      branch_name TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      position_key TEXT NOT NULL DEFAULT '',
      comment TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      is_important INTEGER NOT NULL DEFAULT 0,
      is_main_line INTEGER NOT NULL DEFAULT 0,
      analysis_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS research_nodes_project ON research_nodes(research_id);
    CREATE INDEX IF NOT EXISTS research_nodes_parent ON research_nodes(parent_id);
  `);
  const columns = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
  const folderColumns = columns("research_folders");
  if (!folderColumns.has("tags_json")) db.exec("ALTER TABLE research_folders ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'");
  if (!folderColumns.has("parent_id")) db.exec("ALTER TABLE research_folders ADD COLUMN parent_id TEXT REFERENCES research_folders(id) ON DELETE RESTRICT");
  db.exec(`
    CREATE INDEX IF NOT EXISTS research_folders_parent ON research_folders(parent_id);
    CREATE TRIGGER IF NOT EXISTS research_folder_no_self_insert
    BEFORE INSERT ON research_folders WHEN NEW.parent_id IS NOT NULL AND NEW.parent_id=NEW.id
    BEGIN SELECT RAISE(ABORT,'FOLDER_CYCLE'); END;
    CREATE TRIGGER IF NOT EXISTS research_folder_no_cycle_update
    BEFORE UPDATE OF parent_id ON research_folders WHEN NEW.parent_id IS NOT NULL
    BEGIN
      SELECT CASE WHEN NEW.parent_id=NEW.id THEN RAISE(ABORT,'FOLDER_CYCLE') END;
      SELECT CASE WHEN EXISTS(
        WITH RECURSIVE descendants(id) AS (
          SELECT id FROM research_folders WHERE parent_id=OLD.id
          UNION
          SELECT f.id FROM research_folders f JOIN descendants d ON f.parent_id=d.id
        ) SELECT 1 FROM descendants WHERE id=NEW.parent_id
      ) THEN RAISE(ABORT,'FOLDER_CYCLE') END;
    END;
  `);
  const projectColumns = columns("research_projects");
  if (!projectColumns.has("folder_id")) db.exec("ALTER TABLE research_projects ADD COLUMN folder_id TEXT REFERENCES research_folders(id) ON DELETE SET NULL");
  if (!projectColumns.has("schema_version")) db.exec("ALTER TABLE research_projects ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1");
  if (!projectColumns.has("last_selected_node_id")) db.exec("ALTER TABLE research_projects ADD COLUMN last_selected_node_id TEXT");
  if (!projectColumns.has("board_flipped")) db.exec("ALTER TABLE research_projects ADD COLUMN board_flipped INTEGER");
  const nodeColumns = columns("research_nodes");
  if (!nodeColumns.has("branch_name")) db.exec("ALTER TABLE research_nodes ADD COLUMN branch_name TEXT NOT NULL DEFAULT ''");
  if (!nodeColumns.has("sort_order")) db.exec("ALTER TABLE research_nodes ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0");
  if (!nodeColumns.has("position_key")) db.exec("ALTER TABLE research_nodes ADD COLUMN position_key TEXT NOT NULL DEFAULT ''");
  const migratePositionKey = db.prepare("UPDATE research_nodes SET position_key=? WHERE id=?");
  for (const row of db.prepare("SELECT id,sfen FROM research_nodes WHERE position_key='' OR position_key IS NULL").all()) migratePositionKey.run(positionKey(row.sfen), row.id);
  // Previous versions are kept in place and upgraded non-destructively on first open.
  db.prepare("UPDATE research_projects SET schema_version=? WHERE schema_version<?").run(SCHEMA_VERSION, SCHEMA_VERSION);

  const projectRow = (row, nodeCount = 0) => ({
    id: row.id, folderId: row.folder_id || null, name: row.name, description: row.description, rootNodeId: row.root_node_id,
    startSfen: row.start_sfen, startPly: row.start_ply, boardFlipped: row.board_flipped === null ? null : Boolean(row.board_flipped), sourceName: row.source_name,
    sourceKifu: sourceThroughStart(json(row.source_kifu_json, []), row.start_sfen, row.start_ply), sourceInfo: json(row.source_info_json, {}),
    tags: json(row.tags_json, []), nodeCount, branchCount: Number(row.branch_count || 0), analyzedNodeCount: Number(row.analyzed_node_count || 0),
    schemaVersion: Number(row.schema_version || SCHEMA_VERSION), lastSelectedNodeId: row.last_selected_node_id || null, createdAt: row.created_at, updatedAt: row.updated_at,
  });
  const nodeRow = (row) => ({
    id: row.id, researchId: row.research_id, parentId: row.parent_id, moveUsi: row.move_usi,
    moveDisplay: row.move_display, title: row.title, sfen: row.sfen, positionKey: row.position_key || positionKey(row.sfen), ply: row.ply, moveNumber: row.ply, turn: row.turn,
    childIds: json(row.child_ids_json, []), mainChildId: row.main_child_id,
    branchName: row.branch_name || "", order: Number(row.sort_order || 0),
    comment: row.comment, tags: json(row.tags_json, []), isImportant: Boolean(row.is_important),
    isMainLine: Boolean(row.is_main_line), analysis: {
      evaluationCp: null, evaluationMate: null, bestMoveUsi: null, candidates: [], principalVariation: [], savedAt: null,
      history: [], ...json(row.analysis_json, {}),
    }, createdAt: row.created_at, updatedAt: row.updated_at,
  });
  const touch = db.prepare("UPDATE research_projects SET updated_at = ? WHERE id = ?");
  const folderExists = (id) => Boolean(id && db.prepare("SELECT 1 FROM research_folders WHERE id=?").get(id));
  const requireFolder = (id) => {
    if (id === null || id === undefined || id === "") return null;
    if (!folderExists(id)) throw storeError("移動先フォルダーが見つかりません。", 404, "FOLDER_NOT_FOUND");
    return id;
  };
  const descendantFolderIds = (id, includeSelf = false) => {
    if (!folderExists(id)) return [];
    const rows = db.prepare(`WITH RECURSIVE descendants(id) AS (
      SELECT id FROM research_folders WHERE parent_id=?
      UNION SELECT f.id FROM research_folders f JOIN descendants d ON f.parent_id=d.id
    ) SELECT id FROM descendants`).all(id).map((row) => row.id);
    return includeSelf ? [id, ...rows] : rows;
  };

  const api = {
    exportData() {
      return db.transaction(() => ({
        folders: db.prepare("SELECT * FROM research_folders ORDER BY id").all(),
        projects: db.prepare("SELECT * FROM research_projects ORDER BY id").all(),
        nodes: db.prepare("SELECT * FROM research_nodes ORDER BY id").all(),
      }))();
    },
    importData(data) {
      if (!data || !Array.isArray(data.folders) || !Array.isArray(data.projects) || !Array.isArray(data.nodes)) throw storeError("研究バックアップの構造が不正です。", 400, "BACKUP_INVALID");
      const columnsFor = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name));
      const insertRows = (table, rows) => {
        const columns = [...columnsFor(table)];
        const insert = db.prepare(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((column) => `@${column}`).join(",")})`);
        for (const row of rows) insert.run(Object.fromEntries(columns.map((column) => [column, row[column] ?? (column === "tags_json" ? "[]" : null)])));
      };
      const parentFirst = (rows, ownerKey) => {
        const byId = new Map(rows.map((row) => [row.id, row])), children = new Map(), roots = [];
        for (const row of rows) {
          if (!row.parent_id) { roots.push(row); continue; }
          const parent = byId.get(row.parent_id);
          if (!parent || (ownerKey && parent[ownerKey] !== row[ownerKey])) throw storeError("研究バックアップの親子関係が不正です。", 400, "BACKUP_INVALID");
          const siblings = children.get(row.parent_id) || []; siblings.push(row); children.set(row.parent_id, siblings);
        }
        const ordered = [], queue = [...roots];
        for (let cursor = 0; cursor < queue.length; cursor += 1) { const row = queue[cursor]; ordered.push(row); queue.push(...(children.get(row.id) || [])); }
        if (ordered.length !== rows.length) throw storeError("研究バックアップに循環した分岐があります。", 400, "BACKUP_INVALID");
        return ordered;
      };
      db.transaction(() => {
        db.prepare("DELETE FROM research_nodes").run(); db.prepare("DELETE FROM research_projects").run(); db.prepare("UPDATE research_folders SET parent_id=NULL WHERE parent_id IS NOT NULL").run();
        db.prepare("DELETE FROM research_folders").run();
        insertRows("research_folders", parentFirst(data.folders)); insertRows("research_projects", data.projects); insertRows("research_nodes", parentFirst(data.nodes, "research_id"));
      })();
    },
    listFolders() {
      return db.prepare(`SELECT f.*,
        (SELECT COUNT(*) FROM research_projects p WHERE p.folder_id=f.id) project_count,
        (SELECT COUNT(*) FROM research_folders c WHERE c.parent_id=f.id) child_folder_count
        FROM research_folders f ORDER BY f.name COLLATE NOCASE`).all()
        .map((row) => ({ id: row.id, parentId:row.parent_id || null, name: row.name, tags:json(row.tags_json,[]),
          projectCount:Number(row.project_count || 0), childFolderCount:Number(row.child_folder_count || 0),
          createdAt: row.created_at, updatedAt: row.updated_at }));
    },
    createFolder(name, parentId = null) {
      const id = randomUUID(), timestamp = now();
      const resolvedParentId = requireFolder(parentId);
      db.prepare("INSERT INTO research_folders(id,name,parent_id,created_at,updated_at) VALUES(?,?,?,?,?)").run(id, name, resolvedParentId, timestamp, timestamp);
      return api.listFolders().find((folder) => folder.id === id);
    },
    updateFolder(id, patch) {
      const current = db.prepare("SELECT * FROM research_folders WHERE id=?").get(id);
      if (!current) return null;
      const next = typeof patch === "string" ? { name:patch } : patch || {};
      const name = typeof next.name === "string" ? next.name : current.name;
      const parentId = Object.prototype.hasOwnProperty.call(next, "parentId") ? requireFolder(next.parentId) : current.parent_id || null;
      if (parentId === id || descendantFolderIds(id).includes(parentId)) throw storeError("フォルダーを自分自身または配下のフォルダーへ移動できません。", 409, "FOLDER_CYCLE");
      try { db.prepare("UPDATE research_folders SET name=?,parent_id=?,tags_json=?,updated_at=? WHERE id=?").run(name, parentId, JSON.stringify(next.tags ? textArray(next.tags) : json(current.tags_json,[])), now(), id); }
      catch (error) { if (/FOLDER_CYCLE/.test(String(error?.message))) throw storeError("フォルダーを自分自身または配下のフォルダーへ移動できません。", 409, "FOLDER_CYCLE"); throw error; }
      return api.listFolders().find((folder) => folder.id === id);
    },
    deleteFolder(id) {
      const folder = db.prepare("SELECT 1 FROM research_folders WHERE id=?").get(id); if (!folder) return false;
      const projects = Number(db.prepare("SELECT COUNT(*) count FROM research_projects WHERE folder_id=?").get(id).count || 0);
      const children = Number(db.prepare("SELECT COUNT(*) count FROM research_folders WHERE parent_id=?").get(id).count || 0);
      if (projects || children) throw storeError(`このフォルダーには${children ? `${children}個のサブフォルダー` : ""}${children && projects ? "と" : ""}${projects ? `${projects}件の研究` : ""}があります。先に別の場所へ移動してください。`, 409, "FOLDER_NOT_EMPTY");
      return db.prepare("DELETE FROM research_folders WHERE id=?").run(id).changes > 0;
    },
    list(options = {}) {
      let projects = db.prepare(`SELECT p.*, COUNT(n.id) node_count, SUM(CASE WHEN json_array_length(n.child_ids_json)>1 THEN 1 ELSE 0 END) branch_count, SUM(CASE WHEN n.analysis_json<>'{}' THEN 1 ELSE 0 END) analyzed_node_count FROM research_projects p LEFT JOIN research_nodes n ON n.research_id=p.id GROUP BY p.id ORDER BY p.updated_at DESC`).all()
        .map((row) => projectRow(row, row.node_count));
      if (Object.prototype.hasOwnProperty.call(options, "folderId")) {
        const folderId = options.folderId || null;
        const allowed = folderId && options.includeDescendants ? new Set(descendantFolderIds(folderId, true)) : null;
        projects = projects.filter((project) => allowed ? allowed.has(project.folderId) : project.folderId === folderId);
      }
      const query = String(options.query || "").trim().toLowerCase();
      if (query) projects = projects.filter((project) => `${project.name} ${project.description} ${project.sourceName} ${project.sourceInfo?.blackName || ""} ${project.sourceInfo?.whiteName || ""} ${project.tags.join(" ")}`.toLowerCase().includes(query));
      return projects.map(project => {
        if (!project.branchCount || !startsFromInitialPosition(project.startSfen)) return project;
        const preview = researchPreview(api.get(project.id));
        return preview ? {...project, preview} : project;
      });
    },
    descendantFolderIds,
    get(id) {
      const row = db.prepare("SELECT * FROM research_projects WHERE id = ?").get(id);
      if (!row) return null;
      const nodes = {};
      for (const node of db.prepare("SELECT * FROM research_nodes WHERE research_id = ?").all(id)) nodes[node.id] = nodeRow(node);
      return { ...projectRow(row, Object.keys(nodes).length), nodes };
    },
    create(input) {
      const id = randomUUID(), rootId = randomUUID(), timestamp = now();
      const folderId = requireFolder(input.folderId);
      const turn = String(input.startSfen).split(" ")[1] === "w" ? "white" : "black";
      db.transaction(() => {
        db.prepare(`INSERT INTO research_projects(id,name,description,root_node_id,start_sfen,start_ply,source_name,source_kifu_json,source_info_json,tags_json,schema_version,last_selected_node_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, input.name, input.description || "", rootId, input.startSfen, input.startPly || 0, input.sourceName || "", JSON.stringify(input.sourceKifu || []), JSON.stringify(input.sourceInfo || {}), JSON.stringify(textArray(input.tags)), SCHEMA_VERSION, rootId, timestamp, timestamp);
        db.prepare("UPDATE research_projects SET folder_id=?,board_flipped=? WHERE id=?").run(folderId, typeof input.boardFlipped === "boolean" ? Number(input.boardFlipped) : null, id);
        const insertNode = db.prepare(`INSERT INTO research_nodes(id,research_id,parent_id,move_usi,move_display,title,sfen,ply,turn,child_ids_json,main_child_id,branch_name,sort_order,position_key,comment,tags_json,is_important,is_main_line,analysis_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const initialNodes = input.initialBook?.nodes ?? [];
        const continuationTargets = new Set(initialNodes.map((node) => node.continuation).filter(Number.isInteger));
        const nodeIds = initialNodes.map(() => randomUUID());
        const children = new Map();
        const orders = initialNodes.map(({ parent }, index) => {
          const siblings = children.get(parent) ?? [];
          siblings.push(nodeIds[index]);
          children.set(parent, siblings);
          return siblings.length - 1;
        });
        const rootChildren = children.get(-1) ?? [];
        insertNode.run(rootId, id, null, null, null, "開始局面", input.startSfen, input.startPly || 0, turn, JSON.stringify(rootChildren), rootChildren[0] ?? null, "", 0, positionKey(input.startSfen), input.initialBook?.rootComment ?? "", "[]", 0, 1, "{}", timestamp, timestamp);
        initialNodes.forEach((node, index) => {
          const childIds = children.get(index) ?? [];
          const analysis = {
            bookEntry: continuationTargets.has(index) ? index : undefined,
            bookContinuation: node.continuation,
          };
          insertNode.run(nodeIds[index], id, node.parent === -1 ? rootId : nodeIds[node.parent], node.moveUsi, node.moveDisplay, "", node.sfen, node.ply, node.turn, JSON.stringify(childIds), childIds[0] ?? null, "", orders[index], positionKey(node.sfen), node.comment, "[]", 0, Number(orders[index] === 0), JSON.stringify(analysis), timestamp, timestamp);
        });
      })();
      let parentId = rootId;
      for (const position of input.initialLine || []) {
        if (!position?.moveUsi || !position?.sfen) continue;
        const result = api.createNode(id, { parentId, moveUsi: position.moveUsi, moveDisplay: position.move || position.moveUsi, sfen: position.sfen, ply: Number(String(position.sfen).split(" ")[3] || 1) - 1, turn: String(position.sfen).split(" ")[1] === "w" ? "white" : "black" });
        if (result?.node) parentId = result.node.id;
      }
      return api.get(id);
    },
    updateProject(id, patch) {
      const current = api.get(id); if (!current) return null;
      const timestamp = now();
      const sourceInfo = patch.sourceInfo && typeof patch.sourceInfo === "object" ? { ...current.sourceInfo, ...patch.sourceInfo } : current.sourceInfo;
      const folderId = patch.folderId === undefined ? current.folderId : requireFolder(patch.folderId);
      const boardFlipped = typeof patch.boardFlipped === "boolean" ? patch.boardFlipped : current.boardFlipped;
      db.prepare(`UPDATE research_projects SET name=?,description=?,source_info_json=?,tags_json=?,folder_id=?,board_flipped=?,updated_at=? WHERE id=?`)
        .run(typeof patch.name === "string" ? patch.name : current.name, typeof patch.description === "string" ? patch.description : current.description, JSON.stringify(sourceInfo), JSON.stringify(patch.tags ? textArray(patch.tags) : current.tags), folderId, boardFlipped === null ? null : Number(boardFlipped), timestamp, id);
      return api.get(id);
    },
    moveProjects(ids, folderId) {
      const target = requireFolder(folderId), uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string"))];
      if (!uniqueIds.length) throw storeError("移動する研究を選択してください。", 400, "NO_PROJECTS_SELECTED");
      const update = db.prepare("UPDATE research_projects SET folder_id=?,updated_at=? WHERE id=?"), timestamp=now();
      let moved=0;
      db.transaction(()=>{for(const id of uniqueIds)moved+=update.run(target,timestamp,id).changes;})();
      if (!moved) throw storeError("移動する研究が見つかりません。", 404, "RESEARCH_NOT_FOUND");
      return { moved, folderId:target };
    },
    resetStart(id, input) {
      const project = api.get(id); if (!project) return null;
      const timestamp = now(), turn = String(input.sfen).split(" ")[1] === "w" ? "white" : "black";
      db.transaction(() => {
        db.prepare("DELETE FROM research_nodes WHERE research_id=? AND id<>?").run(id, project.rootNodeId);
        db.prepare(`UPDATE research_nodes SET parent_id=NULL,move_usi=NULL,move_display=NULL,title='開始局面',sfen=?,position_key=?,ply=?,turn=?,child_ids_json='[]',main_child_id=NULL,is_main_line=1,updated_at=? WHERE id=?`)
          .run(input.sfen, positionKey(input.sfen), input.ply, turn, timestamp, project.rootNodeId);
        const sourceKifu = sourceThroughStart(input.sourceKifu || project.sourceKifu, input.sfen, input.ply);
        db.prepare("UPDATE research_projects SET start_sfen=?,start_ply=?,source_kifu_json=?,updated_at=? WHERE id=?").run(input.sfen, input.ply, JSON.stringify(sourceKifu), timestamp, id);
      })();
      return api.get(id);
    },
    deleteProject(id) { return db.prepare("DELETE FROM research_projects WHERE id = ?").run(id).changes > 0; },
    selectNode(id, nodeId) {
      const exists = db.prepare("SELECT 1 FROM research_nodes WHERE id=? AND research_id=?").get(nodeId, id);
      if (!exists) return null;
      db.prepare("UPDATE research_projects SET last_selected_node_id=? WHERE id=?").run(nodeId, id);
      return api.get(id);
    },
    createNode(researchId, input) {
      const parent = db.prepare("SELECT * FROM research_nodes WHERE id=? AND research_id=?").get(input.parentId, researchId);
      if (!parent) return null;
      const children = json(parent.child_ids_json, []);
      for (const childId of children) {
        const child = db.prepare("SELECT * FROM research_nodes WHERE id=?").get(childId);
        if (child?.move_usi === input.moveUsi) return { project: api.get(researchId), node: nodeRow(child), existing: true };
      }
      const id = randomUUID(), timestamp = now(), childIds = [...children, id];
      db.transaction(() => {
        db.prepare(`INSERT INTO research_nodes(id,research_id,parent_id,move_usi,move_display,title,sfen,ply,turn,child_ids_json,main_child_id,branch_name,sort_order,position_key,comment,tags_json,is_important,is_main_line,analysis_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(id, researchId, parent.id, input.moveUsi, input.moveDisplay, input.title || "", input.sfen, input.ply, input.turn, "[]", null, input.branchName || "", children.length, positionKey(input.sfen), "", "[]", 0, children.length === 0 ? 1 : 0, "{}", timestamp, timestamp);
        db.prepare("UPDATE research_nodes SET child_ids_json=?,main_child_id=COALESCE(main_child_id,?),updated_at=? WHERE id=?").run(JSON.stringify(childIds), id, timestamp, parent.id);
        db.prepare("UPDATE research_projects SET last_selected_node_id=? WHERE id=?").run(id, researchId);
        touch.run(timestamp, researchId);
      })();
      return { project: api.get(researchId), node: api.get(researchId).nodes[id], existing: false };
    },
    createLine(researchId, parentId, moves) {
      let currentId = parentId;
      let last = null;
      for (const move of moves) {
        const result = api.createNode(researchId, { ...move, parentId: currentId });
        if (!result) break;
        last = result.node;
        currentId = result.node.id;
      }
      return last ? { project: api.get(researchId), node: last } : null;
    },
    updateNode(researchId, nodeId, patch) {
      const row = db.prepare("SELECT * FROM research_nodes WHERE id=? AND research_id=?").get(nodeId, researchId); if (!row) return null;
      const current = nodeRow(row), timestamp = now();
      const analysis = patch.analysis && typeof patch.analysis === "object" ? { ...current.analysis, ...patch.analysis } : current.analysis;
      db.prepare(`UPDATE research_nodes SET title=?,branch_name=?,comment=?,tags_json=?,is_important=?,analysis_json=?,updated_at=? WHERE id=?`)
        .run(typeof patch.title === "string" ? patch.title : current.title, typeof patch.branchName === "string" ? patch.branchName : current.branchName, typeof patch.comment === "string" ? patch.comment : current.comment, JSON.stringify(patch.tags ? textArray(patch.tags) : current.tags), typeof patch.isImportant === "boolean" ? Number(patch.isImportant) : Number(current.isImportant), JSON.stringify(analysis), timestamp, nodeId);
      touch.run(timestamp, researchId); return api.get(researchId);
    },
    setMain(researchId, nodeId, enabled) {
      const node = db.prepare("SELECT * FROM research_nodes WHERE id=? AND research_id=?").get(nodeId, researchId); if (!node || !node.parent_id) return null;
      const timestamp = now();
      db.transaction(() => {
        db.prepare("UPDATE research_nodes SET is_main_line=0 WHERE parent_id=?").run(node.parent_id);
        db.prepare("UPDATE research_nodes SET main_child_id=?,updated_at=? WHERE id=?").run(enabled ? nodeId : null, timestamp, node.parent_id);
        if (enabled) db.prepare("UPDATE research_nodes SET is_main_line=1,updated_at=? WHERE id=?").run(timestamp, nodeId);
        touch.run(timestamp, researchId);
      })();
      return api.get(researchId);
    },
    deleteNode(researchId, nodeId, subtree = true) {
      const node = db.prepare("SELECT * FROM research_nodes WHERE id=? AND research_id=?").get(nodeId, researchId); if (!node || !node.parent_id) return null;
      const parent = db.prepare("SELECT * FROM research_nodes WHERE id=?").get(node.parent_id); if (!parent) return null;
      const timestamp = now(), parentChildren = json(parent.child_ids_json, []).filter((id) => id !== nodeId);
      db.transaction(() => {
        if (subtree) db.prepare("DELETE FROM research_nodes WHERE id=?").run(nodeId);
        else {
          const children = json(node.child_ids_json, []);
          db.prepare("UPDATE research_nodes SET parent_id=? WHERE parent_id=?").run(parent.id, nodeId);
          db.prepare("DELETE FROM research_nodes WHERE id=?").run(nodeId);
          parentChildren.push(...children);
        }
        db.prepare("UPDATE research_nodes SET child_ids_json=?,main_child_id=CASE WHEN main_child_id=? THEN ? ELSE main_child_id END,updated_at=? WHERE id=?")
          .run(JSON.stringify(parentChildren), nodeId, parentChildren[0] || null, timestamp, parent.id);
        db.prepare("UPDATE research_projects SET last_selected_node_id=?,updated_at=? WHERE id=?").run(parent.id, timestamp, researchId);
      })();
      return api.get(researchId);
    },
    duplicateFolder(id) {
      const folders=api.listFolders(),source=folders.find(folder=>folder.id===id);
      if(!source)return null;
      const projects=api.list(),copies=new Map();
      return db.transaction(()=>{
        const copyFolder=(folder,parentId)=>{
          const copy=api.createFolder(folder.id===id?`${folder.name}（複製）`:folder.name,parentId);
          api.updateFolder(copy.id,{tags:folder.tags});
          copies.set(folder.id,copy.id);
          for(const child of folders.filter(item=>item.parentId===folder.id))copyFolder(child,copy.id);
          return copy;
        };
        const root=copyFolder(source,source.parentId);
        for(const project of projects.filter(item=>copies.has(item.folderId))){
          const copy=api.duplicate(project.id);
          api.updateNode(copy.id,copy.rootNodeId,api.get(project.id).nodes[project.rootNodeId]);
          api.updateProject(copy.id,{name:project.name,folderId:copies.get(project.folderId)});
        }
        return api.listFolders().find(folder=>folder.id===root.id);
      })();
    },
    duplicate(id) {
      const source = api.get(id); if (!source) return null;
      const copy = api.create({ name: `${source.name}（複製）`, folderId: source.folderId, boardFlipped: source.boardFlipped, description: source.description, startSfen: source.startSfen, startPly: source.startPly, sourceName: source.sourceName, sourceKifu: source.sourceKifu, sourceInfo: source.sourceInfo, tags: source.tags });
      const idMap = new Map([[source.rootNodeId, copy.rootNodeId]]), ordered = Object.values(source.nodes).filter((node) => node.id !== source.rootNodeId).sort((a,b)=>a.ply-b.ply);
      for (const node of ordered) {
        const result = api.createNode(copy.id, { ...node, parentId: idMap.get(node.parentId) });
        idMap.set(node.id, result.node.id);
        api.updateNode(copy.id, result.node.id, node);
        if (node.isMainLine) api.setMain(copy.id, result.node.id, true);
      }
      return api.get(copy.id);
    },
    copyPublished(source, folderId) {
      return db.transaction(() => {
        const copy = api.create({ ...source, name: `${source.name}（複製）`, folderId });
        const nodes = Object.values(source.nodes);
        const ids = new Map(nodes.map(node => [node.id, node.id === source.rootNodeId ? copy.rootNodeId : randomUUID()]));
        const timestamp = now();
        // Set parent links after inserting every node so the stored sibling order is preserved.
        db.prepare("DELETE FROM research_nodes WHERE id=?").run(copy.rootNodeId);
        const insert = db.prepare(`INSERT INTO research_nodes
          (id,research_id,move_usi,move_display,title,sfen,ply,turn,child_ids_json,main_child_id,
           branch_name,sort_order,position_key,comment,tags_json,is_important,is_main_line,analysis_json,created_at,updated_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const link = db.prepare("UPDATE research_nodes SET parent_id=? WHERE id=?");
        for (const node of nodes) {
          insert.run(ids.get(node.id), copy.id, node.moveUsi, node.moveDisplay, node.title, node.sfen,
            node.ply, node.turn, JSON.stringify(node.childIds.map(id => ids.get(id))), ids.get(node.mainChildId) ?? null,
            node.branchName || "", node.order ?? 0, positionKey(node.sfen), node.comment, JSON.stringify(node.tags || []),
            Number(node.isImportant), Number(node.isMainLine), JSON.stringify(node.analysis || {}), timestamp, timestamp);
        }
        for (const node of nodes) if (node.parentId) link.run(ids.get(node.parentId), ids.get(node.id));
        return api.get(copy.id);
      })();
    },
    close() { db.close(); },
  };
  return api;
}
