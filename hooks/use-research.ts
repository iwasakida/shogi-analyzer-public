"use client";
import { accountStorage, accountFetch } from "../lib/browser-account.mjs";

import { useCallback, useEffect, useRef, useState } from "react";
import { writeBrowserStorage } from "../lib/browser-storage";
import type { ResearchCreateInput, ResearchFolder, ResearchNode, ResearchProject, ResearchProjectSummary, ResearchSaveState } from "../lib/research-types";

const API = "/api/research";
const pendingKey = (researchId: string, nodeId: string) => `research-draft:${researchId}:${nodeId}`;
const normalizeProject = (value: ResearchProject): ResearchProject => ({
  ...value,
  folderId: value.folderId || null,
  sourceInfo: value.sourceInfo || {},
  schemaVersion: value.schemaVersion || 1,
  branchCount: value.branchCount || 0,
  analyzedNodeCount: value.analyzedNodeCount || 0,
  lastSelectedNodeId: value.lastSelectedNodeId || null,
  nodes: Object.fromEntries(Object.entries(value.nodes || {}).map(([id, node], index) => [id, {
    ...node,
    positionKey: node.positionKey || node.sfen.trim().split(/\s+/).slice(0, 3).join(" "),
    moveNumber: node.moveNumber ?? node.ply,
    branchName: node.branchName || "",
    order: node.order ?? index,
    childIds: Array.isArray(node.childIds) ? node.childIds : [],
    tags: Array.isArray(node.tags) ? node.tags : [],
    analysis: Object.assign(
      { evaluationCp: null, evaluationMate: null, bestMoveUsi: null, candidates: [], principalVariation: [], savedAt: null, history: [] },
      node.analysis || {},
      { history: Array.isArray(node.analysis?.history) ? node.analysis.history : [] },
    ),
  }])) as ResearchProject["nodes"],
});
const normalizeFolder = (folder: ResearchFolder): ResearchFolder => ({
  ...folder, parentId:folder.parentId || null, projectCount:Number(folder.projectCount || 0), childFolderCount:Number(folder.childFolderCount || 0),
});
type ResearchMove = Pick<ResearchNode, "moveUsi" | "moveDisplay" | "sfen" | "ply" | "turn">;
type PublicResearchSession = { project: ResearchProject; changed: boolean };
const temporaryId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

function addTemporaryLine(project: ResearchProject, parentId: string, moves: ResearchMove[]) {
  const nodes = { ...project.nodes };
  let parent = nodes[parentId];
  let changed = false;
  for (const move of moves) {
    if (!parent) return null;
    const existing = parent.childIds.map(id => nodes[id]).find(node => node?.moveUsi === move.moveUsi);
    if (existing) { parent = existing; continue; }
    const id = temporaryId(), timestamp = new Date().toISOString();
    const node: ResearchNode = {
      ...move, id, researchId: project.id, parentId: parent.id, title: "", branchName: "",
      positionKey: move.sfen.trim().split(/\s+/).slice(0, 3).join(" "), moveNumber: move.ply,
      childIds: [], mainChildId: null, comment: "", tags: [], order: parent.childIds.length,
      isImportant: false, isMainLine: parent.childIds.length === 0, createdAt: timestamp, updatedAt: timestamp,
      analysis: { evaluationCp: null, evaluationMate: null, bestMoveUsi: null, candidates: [], principalVariation: [], savedAt: null, history: [] },
    };
    nodes[parent.id] = { ...parent, childIds: [...parent.childIds, id], mainChildId: parent.mainChildId ?? id };
    nodes[id] = parent = node;
    changed = true;
  }
  return moves.length && parent ? { project: changed ? { ...project, nodes } : project, node: parent, changed } : null;
}

async function request<T>(path = "", init?: RequestInit): Promise<T> {
  const response = await accountFetch(`${API}${path}`, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...init?.headers } });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "研究データを保存できませんでした。");
  return result as T;
}

export function useResearch() {
  const [projects, setProjects] = useState<ResearchProjectSummary[]>([]);
  const [folders, setFolders] = useState<ResearchFolder[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const listRequest = useRef(0);
  const [project, setProject] = useState<ResearchProject | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<ResearchSaveState>("idle");
  const [error, setError] = useState("");
  const timers = useRef<Map<string, number>>(new Map());
  const pendingPatches = useRef<Map<string, Record<string, unknown>>>(new Map());
  const projectWrites = useRef(new Map<string, Promise<ResearchProject>>());
  const deleteInFlight = useRef(false);
  const startResetInFlight = useRef(false);
  const publicSession = useRef<PublicResearchSession | null>(null);
  const [publicChanged, setPublicChanged] = useState(false);
  const temporary = project?.id === publicSession.current?.project.id ? publicSession.current : null;
  const updateTemporary = (session: PublicResearchSession, next: ResearchProject, changed = true) => {
    if (publicSession.current !== session) return;
    session.project = next;
    setProject(next);
    if (changed && !session.changed) {
      session.changed = true;
      setPublicChanged(true);
    }
  };
  const close = useCallback(() => {
    publicSession.current = null;
    setPublicChanged(false);
    setProject(null);
    setSelectedNodeId(null);
  }, []);
  const openPublic = (source: ResearchProject) => {
    const id = `preview-${temporaryId()}`;
    const next = normalizeProject({
      ...source, id, folderId: null,
      nodes: Object.fromEntries(Object.entries(source.nodes).map(([nodeId, node]) => [nodeId, { ...node, researchId: id }])),
    });
    publicSession.current = { project: next, changed: false };
    setPublicChanged(false);
    setProject(next);
    setSelectedNodeId(next.rootNodeId);
    setError("");
    return next;
  };

  const refresh = useCallback(async () => {
    const generation = ++listRequest.current;
    setListLoading(true);
    try {
      const [nextProjects,nextFolders] = await Promise.all([request<ResearchProjectSummary[]>(),request<ResearchFolder[]>("/folders")]);
      if(!Array.isArray(nextProjects)||!Array.isArray(nextFolders))throw new Error("研究一覧を取得できませんでした。");
      if(nextFolders.some((folder)=>!Object.prototype.hasOwnProperty.call(folder,"parentId")||!Object.prototype.hasOwnProperty.call(folder,"childFolderCount")))throw new Error("階層フォルダーAPIが旧バージョンです。サーバーを再起動してください。");
      if(generation!==listRequest.current)return;
      setProjects(nextProjects);setFolders(nextFolders.map(normalizeFolder));setListError("");setError("");
    } catch (cause) { if(generation===listRequest.current){const message=cause instanceof Error?cause.message:"研究一覧を取得できませんでした。";setListError(message);setError(message);} }
    finally { if(generation===listRequest.current)setListLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const mainLeaf = (value: ResearchProject) => { let node = value.nodes[value.rootNodeId]; while (node?.mainChildId && value.nodes[node.mainChildId]) node = value.nodes[node.mainChildId]; return node?.id || value.rootNodeId; };
  const restoreDrafts = (value: ResearchProject) => {
    const nodes = { ...value.nodes };
    for (const node of Object.values(nodes)) {
      const draft = accountStorage.getItem(pendingKey(value.id, node.id));
      if (draft !== null) nodes[node.id] = { ...node, comment: draft };
    }
    return { ...value, nodes };
  };

  const open = async (id: string) => {
    try {
      await projectWrites.current.get(id);
      const next = restoreDrafts(normalizeProject(await request<ResearchProject>(`/${id}`)));
      const restoredId = next.lastSelectedNodeId && next.nodes[next.lastSelectedNodeId] ? next.lastSelectedNodeId : mainLeaf(next);
      setProject(next); setSelectedNodeId(restoredId); writeBrowserStorage("research:last-open", `${next.id}:${restoredId}`); setError(""); return next;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "研究を開けませんでした。"); return null; }
  };
  const create = async (input: ResearchCreateInput) => {
    try {
      const next = normalizeProject(await request<ResearchProject>(input.initialBook ? "/book-import" : "", { method: "POST", body: JSON.stringify(input) }));
      const selected = input.initialBook ? next.rootNodeId : mainLeaf(next);
      setProject(next); setSelectedNodeId(selected); writeBrowserStorage("research:last-open", `${next.id}:${selected}`); await refresh(); setError(""); return next;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "研究を作成できませんでした。"); return null; }
  };
  // A delayed node response must not undo a newer flip or reopen another project.
  const receiveProject = (next: ResearchProject) => setProject(current => current?.id === next.id ? normalizeProject({...next, boardFlipped:current.boardFlipped}) : current);
  const replace = (next: ResearchProject) => { receiveProject(next); void refresh(); setSaveState("saved"); };
  const patchProject = (patch: Partial<Pick<ResearchProject, "name" | "description" | "sourceInfo" | "tags" | "boardFlipped">>, delayed = false) => {
    if (!project) return;
    if (temporary) {
      updateTemporary(temporary, { ...temporary.project, ...patch }, Object.keys(patch).some(key => key !== "boardFlipped"));
      return;
    }
    setProject({ ...project, ...patch }); setSaveState("saving");
    setProjects(current => current.map(item => item.id === project.id ? {...item, ...patch} : item));
    const key = `project:${project.id}`;
    pendingPatches.current.set(key, { ...(pendingPatches.current.get(key) || {}), ...patch });
    const run = async () => {
      const outgoing = pendingPatches.current.get(key) || patch; pendingPatches.current.delete(key); timers.current.delete(key);
      const writing = (projectWrites.current.get(project.id) || Promise.resolve()).catch(() => undefined).then(() => request<ResearchProject>(`/${project.id}`, { method: "PATCH", body: JSON.stringify(outgoing) }));
      projectWrites.current.set(project.id, writing);
      try {
        const next = await writing;
        if (projectWrites.current.get(project.id) === writing) {
          setProject(current => current?.id === next.id ? normalizeProject({...next, ...pendingPatches.current.get(key)}) : current);
          void refresh(); setSaveState("saved");
        }
      }
      catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "研究を保存できませんでした。"); }
      finally { if (projectWrites.current.get(project.id) === writing) projectWrites.current.delete(project.id); }
    };
    const oldTimer = timers.current.get(key); if (oldTimer) window.clearTimeout(oldTimer);
    if (delayed) timers.current.set(key, window.setTimeout(() => void run(), 700)); else void run();
  };
  const updateProject = async (id: string, patch: Partial<Pick<ResearchProject, "name" | "sourceInfo" | "folderId" | "tags">>) => {
    try {
      const next = normalizeProject(await request<ResearchProject>(`/${id}`, { method: "PATCH", body: JSON.stringify(patch) }));
      receiveProject(next);
      await refresh(); setSaveState("saved"); setError("");
    } catch (cause) {
      setSaveState("error"); setError(cause instanceof Error ? cause.message : "研究情報を保存できませんでした。"); throw cause;
    }
  };
  const patchNode = async (nodeId: string, patch: Partial<ResearchNode>, delayed = false) => {
    if (!project) return;
    if (temporary) {
      const draft = temporary.project, node = draft.nodes[nodeId];
      if (!node) return;
      const changed = Object.keys(patch).some(key => key !== "analysis" &&
        JSON.stringify(patch[key as keyof ResearchNode]) !== JSON.stringify(node[key as keyof ResearchNode]));
      updateTemporary(temporary, { ...draft, nodes: { ...draft.nodes, [nodeId]: { ...node, ...patch } } }, changed);
      return;
    }
    const node = project.nodes[nodeId]; if (!node) return;
    setProject({ ...project, nodes: { ...project.nodes, [nodeId]: { ...node, ...patch } } }); setSaveState("saving");
    if (typeof patch.comment === "string") writeBrowserStorage(pendingKey(project.id, nodeId), patch.comment);
    const key = `node:${project.id}:${nodeId}`;
    pendingPatches.current.set(key, { ...(pendingPatches.current.get(key) || {}), ...patch });
    const run = async () => {
      const outgoing = pendingPatches.current.get(key) || patch; pendingPatches.current.delete(key); timers.current.delete(key);
      try {
        const next = await request<ResearchProject>(`/${project.id}/nodes/${nodeId}`, { method: "PATCH", body: JSON.stringify(outgoing) });
        accountStorage.removeItem(pendingKey(project.id, nodeId)); replace(next);
      } catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "局面を保存できませんでした。"); }
    };
    const oldTimer = timers.current.get(key); if (oldTimer) window.clearTimeout(oldTimer);
    if (delayed) timers.current.set(key, window.setTimeout(() => void run(), 700)); else await run();
  };
  const addNode = async (input: { parentId: string; moveUsi: string; moveDisplay: string; sfen: string; ply: number; turn: "black" | "white" }) => {
    if (!project) return null;
    if (temporary) return applyTemporaryLine(temporary, input.parentId, [input]);
    try {
      const result = await request<{ project: ResearchProject; node: ResearchNode }>(`/${project.id}/nodes`, { method: "POST", body: JSON.stringify(input) });
      receiveProject(result.project); setSelectedNodeId(result.node.id); setSaveState("saved"); return result.node;
    } catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "分岐を追加できませんでした。"); return null; }
  };
  const applyTemporaryLine = (session: PublicResearchSession, parentId: string, moves: ResearchMove[]) => {
    if (publicSession.current !== session) return null;
    const result = addTemporaryLine(session.project, parentId, moves);
    if (!result) return null;
    if (result.changed) updateTemporary(session, result.project);
    setSelectedNodeId(result.node.id);
    return result.node;
  };
  const addLine = async (parentId: string, moves: { moveUsi: string; moveDisplay: string; sfen: string; ply: number; turn: "black" | "white" }[]) => {
    if (!project) return null;
    if (temporary) return applyTemporaryLine(temporary, parentId, moves);
    try {
      const result = await request<{ project: ResearchProject; node: ResearchNode }>(`/${project.id}/line`, { method: "POST", body: JSON.stringify({ parentId, moves }) });
      receiveProject(result.project); setSelectedNodeId(result.node.id); setSaveState("saved"); return result.node;
    } catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "読み筋を追加できませんでした。"); return null; }
  };
  const setMain = async (nodeId: string, enabled: boolean) => {
    if (!project) return;
    if (temporary) {
      const draft = temporary.project, node = draft.nodes[nodeId], parent = node?.parentId ? draft.nodes[node.parentId] : null;
      if (!parent) return;
      const nodes = { ...draft.nodes, [parent.id]: { ...parent, mainChildId: enabled ? nodeId : null } };
      for (const id of parent.childIds) nodes[id] = { ...nodes[id], isMainLine: enabled && id === nodeId };
      updateTemporary(temporary, { ...draft, nodes });
      return;
    }
    try { replace(await request<ResearchProject>(`/${project.id}/nodes/${nodeId}/main-line`, { method: "POST", body: JSON.stringify({ enabled }) })); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "本線を変更できませんでした。"); }
  };
  const resetStart = async (sfen: string, ply: number, sourceKifu?: ResearchProject["sourceKifu"]) => {
    if (!project || startResetInFlight.current) return null;
    if (temporary) {
      const draft = temporary.project, root = draft.nodes[draft.rootNodeId];
      const next = { ...draft, startSfen: sfen, startPly: ply, sourceKifu: sourceKifu ?? draft.sourceKifu,
        nodes: { [root.id]: { ...root, sfen, ply, moveNumber: ply, positionKey: sfen.trim().split(/\s+/).slice(0, 3).join(" "),
          turn: sfen.split(" ")[1] === "w" ? "white" as const : "black" as const, childIds: [], mainChildId: null } } };
      updateTemporary(temporary, next);
      setSelectedNodeId(root.id);
      return next;
    }
    startResetInFlight.current = true; setSaveState("saving"); setError("");
    try {
      const next = await request<ResearchProject>(`/${project.id}/start-position`, { method: "POST", body: JSON.stringify({ sfen, ply, sourceKifu }) });
      receiveProject(next); setSelectedNodeId(next.rootNodeId); await refresh(); setSaveState("saved"); return normalizeProject(next);
    } catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "開始局面を変更できませんでした。"); return null; }
    finally { startResetInFlight.current = false; }
  };
  const deleteNode = async (nodeId: string, subtree: boolean) => {
    if (!project || deleteInFlight.current) return false;
    const current = temporary?.project ?? project;
    const node = current.nodes[nodeId]; if (!node?.parentId) return;
    const fallbackId = node.parentId;
    const removedIds = new Set<string>([nodeId]);
    if (subtree) {
      const visit = (id: string) => { for (const childId of current.nodes[id]?.childIds || []) if (!removedIds.has(childId)) { removedIds.add(childId); visit(childId); } };
      visit(nodeId);
    }
    if (temporary) {
      const nodes = { ...current.nodes }, parent = nodes[fallbackId];
      const childIds = parent.childIds.filter(id => id !== nodeId);
      if (!subtree) {
        childIds.push(...node.childIds);
        for (const id of node.childIds) nodes[id] = { ...nodes[id], parentId: fallbackId };
      }
      const mainChildId = parent.mainChildId === nodeId ? childIds[0] ?? null : parent.mainChildId;
      nodes[fallbackId] = { ...parent, childIds, mainChildId };
      for (const id of childIds) nodes[id] = { ...nodes[id], isMainLine: id === mainChildId };
      for (const id of removedIds) delete nodes[id];
      updateTemporary(temporary, { ...current, nodes });
      setSelectedNodeId(fallbackId);
      return true;
    }
    deleteInFlight.current=true;setSaveState("saving"); setError("");
    try {
      const next = await request<ResearchProject>(`/${project.id}/nodes/${nodeId}?mode=${subtree ? "subtree" : "node"}`, { method: "DELETE" });
      for (const id of Array.from(removedIds)) {
        const key = `node:${project.id}:${id}`, timer = timers.current.get(key);
        if (timer) window.clearTimeout(timer);
        timers.current.delete(key); pendingPatches.current.delete(key); accountStorage.removeItem(pendingKey(project.id, id));
      }
      const normalized = normalizeProject(next), selected = normalized.nodes[fallbackId] ? fallbackId : normalized.rootNodeId;
      receiveProject(normalized); setSelectedNodeId(selected); setSaveState("saved");
      writeBrowserStorage("research:last-open", `${normalized.id}:${selected}`); void refresh();
      return true;
    } catch (cause) { setSaveState("error"); setError(cause instanceof Error ? cause.message : "分岐を削除できませんでした。"); return false; }
    finally { deleteInFlight.current=false; }
  };
  const remove = async (id: string) => { await request(`/${id}`, { method: "DELETE" }); if (project?.id === id) { setProject(null); setSelectedNodeId(null); } await refresh(); };
  const duplicate = async (id: string) => { const next = await request<ResearchProject>(`/${id}/duplicate`, { method: "POST" }); setProject(next); setSelectedNodeId(next.rootNodeId); await refresh(); return next; };
  const duplicateFolder = async (id:string) => { await request(`/folders/${id}/duplicate`,{method:"POST"}); await refresh(); };
  const createFolder = async (name: string, parentId: string | null = null) => {
    try {
      const folder=normalizeFolder(await request<ResearchFolder>("/folders",{method:"POST",body:JSON.stringify({name,parentId})}));
      if(folder.parentId!==parentId){
        // A custom dev server started before the hierarchy migration can accept the
        // request while silently discarding parentId. Remove that empty ghost folder
        // immediately instead of making it look as though creation succeeded.
        await request(`/folders/${folder.id}`,{method:"DELETE"}).catch(()=>undefined);
        throw new Error("階層フォルダーAPIが旧バージョンです。サーバーを再起動して、もう一度作成してください。");
      }
      await refresh();setError("");return folder;
    }
    catch(cause){setError(cause instanceof Error?cause.message:"フォルダーを作成できませんでした。");throw cause;}
  };
  const renameFolder = async (id: string, name: string) => {
    try {await request<ResearchFolder>(`/folders/${id}`,{method:"PATCH",body:JSON.stringify({name})});await refresh();setError("");}
    catch(cause){setError(cause instanceof Error?cause.message:"フォルダー名を変更できませんでした。");throw cause;}
  };
  const tagFolder = async (id:string,tags:string[]) => {
    await request<ResearchFolder>(`/folders/${id}`,{method:"PATCH",body:JSON.stringify({tags})});await refresh();
  };
  const moveFolder = async (id:string,parentId:string|null) => {
    try {const folder=normalizeFolder(await request<ResearchFolder>(`/folders/${id}`,{method:"PATCH",body:JSON.stringify({parentId})}));if(folder.parentId!==parentId)throw new Error("フォルダーの移動結果を確認できませんでした。サーバーを再起動してください。");await refresh();setError("");}
    catch(cause){setError(cause instanceof Error?cause.message:"フォルダーを移動できませんでした。");throw cause;}
  };
  const deleteFolder = async (id: string) => {
    try {await request(`/folders/${id}`,{method:"DELETE"});await refresh();setError("");}
    catch(cause){setError(cause instanceof Error?cause.message:"フォルダーを削除できませんでした。");throw cause;}
  };
  const moveProjects = async (projectIds:string[],folderId:string|null) => {
    try {await request<{moved:number}>("/batch-move",{method:"POST",body:JSON.stringify({projectIds,folderId})});setProject(current=>current&&projectIds.includes(current.id)?{...current,folderId}:current);await refresh();setError("");}
    catch(cause){setError(cause instanceof Error?cause.message:"研究を移動できませんでした。");throw cause;}
  };
  const select = (id: string) => {
    if (!project?.nodes[id]) return;
    if (temporary) { setSelectedNodeId(id); return; }
    const draft = accountStorage.getItem(pendingKey(project.id, id));
    if (draft !== null) setProject({ ...project, nodes: { ...project.nodes, [id]: { ...project.nodes[id], comment: draft } } });
    setSelectedNodeId(id);
    writeBrowserStorage("research:last-open", `${project.id}:${id}`);
    void request(`/${project.id}/selection`, { method: "POST", body: JSON.stringify({ nodeId: id }) }).catch(() => {});
  };
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (saveState === "saving" || saveState === "error") { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [saveState]);
  return { projects, folders, listLoading, listError, project, selectedNodeId, selectedNode: selectedNodeId ? project?.nodes[selectedNodeId] || null : null, saveState: temporary ? "temporary" as const : saveState, publicChanged: Boolean(temporary && publicChanged), error, setError, refresh, open, openPublic, create, patchProject, updateProject, patchNode, addNode, addLine, setMain, resetStart, deleteNode, remove, duplicate, duplicateFolder, createFolder, renameFolder, tagFolder, moveFolder, deleteFolder, moveProjects, select, close };
}
