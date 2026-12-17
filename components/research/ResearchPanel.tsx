"use client";
import { accountStorage } from "../../lib/browser-account.mjs";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { displayPv } from "../../lib/shogi-notation";
import type { ResearchNode, ResearchProject, ResearchSaveState, ResearchSourcePosition } from "../../lib/research-types";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { formatEngineScore, formatMateScore } from "../../lib/score-display.mjs";

type AnalysisInput = { score?: { type: "cp" | "mate"; value: number }; bestmove?: string; pv?: string[]; depth?: number; seldepth?: number; nodes?: number; nps?: number; time?: number; candidates?: { multipv?: number; depth?: number; pv: string[]; japanese?: string[]; score?: { type: "cp" | "mate"; value: number } }[] };
type Tab = "tree" | "ai";
type SheetState = "peek" | "half" | "full";
const sheetStates: SheetState[] = ["peek", "half", "full"];
type MemoPopupPosition = { left: number; top: number };
type MemoPopupDrag = { pointerId: number; startX: number; startY: number; left: number; top: number; width: number; height: number; current: MemoPopupPosition };

const memoPopupPositionKey = "shogi-analyzer:research-memo-popup-position:v1";

function clampMemoPopupPosition(left: number, top: number, width: number, height: number): MemoPopupPosition {
  const gap = 8;
  return {
    left: Math.round(Math.min(Math.max(gap, left), Math.max(gap, window.innerWidth - width - gap))),
    top: Math.round(Math.min(Math.max(gap, top), Math.max(gap, window.innerHeight - height - gap))),
  };
}

function storeMemoPopupPosition(position: MemoPopupPosition) {
  try { accountStorage.setItem(memoPopupPositionKey, JSON.stringify(position)); }
  catch { /* ストレージを利用できない環境でもドラッグ操作は維持する。 */ }
}

function japanesePv(sfen: string, moves: string[]) {
  return displayPv(sfen, moves);
}

function evaluation(node: ResearchNode) {
  if (node.analysis.evaluationMate !== null) return formatMateScore(node.analysis.evaluationMate);
  if (node.analysis.evaluationCp === null) return "";
  if (Math.abs(node.analysis.evaluationCp) < 80) return "互角";
  return `${node.analysis.evaluationCp > 0 ? "+" : ""}${node.analysis.evaluationCp}`;
}

const hasPositionMemo = (node: ResearchNode) => {
  const title = node.title.trim();
  return Boolean(node.comment.trim() || (title && !(node.parentId === null && title === "開始局面")));
};

function TreeNode({ project, node, selectedId, collapsed, onToggle, onSelect }: { project: ResearchProject; node: ResearchNode; selectedId: string; collapsed: Set<string>; onToggle: (id: string) => void; onSelect: (id: string) => void }) {
  const children = node.childIds.map((id) => project.nodes[id]).filter(Boolean).sort((a, b) => Number(b.id === node.mainChildId) - Number(a.id === node.mainChildId));
  return <div className="research-tree-branch">
    <div className={`research-tree-node ${selectedId === node.id ? "selected" : ""} ${node.isMainLine ? "main" : ""}`}>
      <button className="tree-fold" onClick={() => onToggle(node.id)} disabled={!children.length}>{children.length ? collapsed.has(node.id) ? "▸" : "▾" : "·"}</button>
      <button className="tree-select" onClick={() => onSelect(node.id)}>
        <span>{node.parentId ? node.ply : "ROOT"}</span><strong>{node.moveDisplay || "研究開始局面"}</strong>
        {children.length > 1 && <i>分岐{children.length}</i>}{node.comment && <i title="コメントあり">●</i>}{node.isImportant && <i title="重要局面">★</i>}{evaluation(node) && <em>{evaluation(node)}</em>}
      </button>
    </div>
    {!collapsed.has(node.id) && children.length > 0 && <div className="research-tree-children">{children.map((child) => <TreeNode key={child.id} project={project} node={child} selectedId={selectedId} collapsed={collapsed} onToggle={onToggle} onSelect={onSelect} />)}</div>}
  </div>;
}

type VariationRoute = "main" | "selected";

function VariationBranch({ project, node, selectedId, mainLine, selectedPath, collapsed, onToggle, onSelect }: { project: ResearchProject; node: ResearchNode; selectedId: string; mainLine: Set<string>; selectedPath: Set<string>; collapsed: Set<string>; onToggle: (id: string) => void; onSelect: (id: string) => void }) {
  const children = node.childIds.map((id) => project.nodes[id]).filter(Boolean).sort((a, b) => Number(b.id === node.mainChildId) - Number(a.id === node.mainChildId) || a.order - b.order);
  const routes = children.map((child): VariationRoute | undefined => {
    if (mainLine.has(child.id)) return "main";
    if (selectedPath.has(child.id)) return "selected";
  });
  const selectedBranch = routes.indexOf("selected");
  const expanded = children.length > 0 && !collapsed.has(node.id);
  const pointerStart = useRef<{ x: number; y: number } | null>(null), dragged = useRef(false);
  return <div className="variation-sequence">
    <div className="variation-position" data-continues={expanded || undefined} data-route={routes[0] || (selectedBranch >= 0 ? "selected" : undefined)}>
      <button data-variation-node={node.id} aria-current={node.id === selectedId ? "step" : undefined} className={`variation-card ${node.id === selectedId ? "selected" : ""} ${mainLine.has(node.id) ? "main" : ""} ${node.turn}`} onPointerDown={(event) => { pointerStart.current = { x: event.clientX, y: event.clientY }; dragged.current = false; }} onPointerMove={(event) => { const start = pointerStart.current; if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 7) dragged.current = true; }} onClick={() => { if (dragged.current) { dragged.current = false; return; } onSelect(node.id); }} title={node.comment || node.sfen}>
        <span>{node.parentId ? node.moveDisplay || node.moveUsi : "開始局面"}</span>
        {children.length > 1 && <b>{children.length}</b>}
        {(node.comment || node.isImportant) && <i>{node.isImportant ? "★" : "●"}</i>}
      </button>
      {children.length > 0 && <button className="variation-fold" onClick={() => onToggle(node.id)} aria-label={collapsed.has(node.id) ? "分岐を開く" : "分岐を閉じる"}>{collapsed.has(node.id) ? `＋${children.length}` : "−"}</button>}
    </div>
    {expanded && <div className={`variation-continuations ${children.length > 1 ? "branched" : ""}`}>
      {children.map((child, index) => <div className="variation-child" key={child.id} data-route={routes[index]}>
        {children.length > 1 && <span className="variation-junction" aria-hidden="true"
          data-upper={index <= selectedBranch ? "selected" : undefined}
          data-lower={index < selectedBranch ? "selected" : undefined} />}
        <VariationBranch project={project} node={child} selectedId={selectedId} mainLine={mainLine} selectedPath={selectedPath} collapsed={collapsed} onToggle={onToggle} onSelect={onSelect} />
      </div>)}
    </div>}
  </div>;
}

function VariationMap({ project, selectedId, mainLine, path, collapsed, zoom, active, onZoom, onToggle, onSelect }: { project: ResearchProject; selectedId: string; mainLine: Set<string>; path: ResearchNode[]; collapsed: Set<string>; zoom: number; active: boolean; onZoom: (zoom: number) => void; onToggle: (id: string) => void; onSelect: (id: string) => void }) {
  const maxPly = useMemo(() => Object.values(project.nodes).reduce((max, node) => Math.max(max, node.ply), project.startPly), [project.nodes, project.startPly]);
  const visualScale = zoom * .85;
  const scrollRef = useRef<HTMLDivElement>(null);
  const currentNode = project.nodes[selectedId];
  const selectedPath = new Set(path.map((node) => node.id));
  useEffect(() => {
    if (!active && !window.matchMedia("(min-width: 901px)").matches) return;
    let secondFrame = 0, settleTimer = 0;
    const centerSelected = () => {
      const container = scrollRef.current, card = container?.querySelector<HTMLElement>(`[data-variation-node="${selectedId}"]`); if (!container || !card) return;
      const viewport = container.getBoundingClientRect(), target = card.getBoundingClientRect();
      const left = container.scrollLeft + target.left + target.width / 2 - viewport.left - viewport.width / 2;
      const top = container.scrollTop + target.top + target.height / 2 - viewport.top - viewport.height / 2;
      container.scrollTo({
        left: Math.max(0, Math.min(container.scrollWidth - container.clientWidth, left)),
        top: Math.max(0, Math.min(container.scrollHeight - container.clientHeight, top)),
        behavior: "auto",
      });
    };
    // display:none だったタブの再表示、祖先分岐の展開、縮尺レイアウトの順に追従する。
    const frame = window.requestAnimationFrame(() => { centerSelected(); secondFrame = window.requestAnimationFrame(centerSelected); });
    settleTimer = window.setTimeout(centerSelected, 120);
    return () => { window.cancelAnimationFrame(frame); if (secondFrame) window.cancelAnimationFrame(secondFrame); if (settleTimer) window.clearTimeout(settleTimer); };
  }, [selectedId, collapsed, zoom, active]);
  return <div className="variation-map-shell">
    <div className="variation-map-toolbar"><strong>変化マップ</strong><span className="variation-current" aria-live="polite">現在　{currentNode?.parentId ? `${currentNode.ply}手目 ${currentNode.moveDisplay || currentNode.moveUsi}` : "開始局面"}</span><span>拡大率</span><button onClick={() => onZoom(Math.max(.7, zoom - .1))} aria-label="変化マップを縮小">−</button><b>{Math.round(zoom * 100)}%</b><button onClick={() => onZoom(Math.min(1.4, zoom + .1))} aria-label="変化マップを拡大">＋</button><small>← → 手順移動　↑ ↓ 分岐選択</small></div>
    <div className="variation-map-legend">
      <span data-route="main">本線</span>
      <span data-route="selected">選んだ変化</span>
    </div>
    <div className="variation-map-scroll" ref={scrollRef} data-current-node={selectedId}>
      <div className="variation-map-canvas" style={{ transform: `scale(${visualScale})`, transformOrigin: "top left", width: `${100 / visualScale}%` }}>
        <div className="variation-ply-header">{Array.from({ length: maxPly - project.startPly + 1 }, (_, index) => <span key={index}>{index === 0 ? "開始" : `${project.startPly + index}手目`}</span>)}</div>
        <VariationBranch project={project} node={project.nodes[project.rootNodeId]} selectedId={selectedId} mainLine={mainLine} selectedPath={selectedPath} collapsed={collapsed} onToggle={onToggle} onSelect={onSelect} />
      </div>
    </div>
  </div>;
}

function collectMainLine(project: ResearchProject) {
  const mainLine = new Set<string>();
  let node: ResearchNode | undefined = project.nodes[project.rootNodeId];
  while (node && !mainLine.has(node.id)) {
    mainLine.add(node.id);
    node = node.mainChildId ? project.nodes[node.mainChildId] : undefined;
  }
  return mainLine;
}

function initialFolds(project: ResearchProject, mainLine: Set<string>) {
  return new Set(Object.values(project.nodes).flatMap((node) =>
    node.parentId && node.childIds.length && !mainLine.has(node.id) && (project.nodes[node.parentId]?.childIds.length ?? 0) > 1 ? [node.id] : [],
  ));
}

export function ResearchPanel({ project, selectedNode, saveState, error, analysis, analyzing, analysisFailure, onRetryAnalysis, path, forwardNode, startEditing, startSourcePositions, startSourceIndex, canStepStartBack, canStepStartForward, onBeginStartEdit, onStepStart, onChooseStart, onSaveStart, onCancelStart, onSelect, onPatchNode, onSetMain, onDeleteNode, previewing, previewStep, previewLength, onStepPreview, onPreviewCandidate, onClearPreview, onAddCandidate, onOpenList, pvLength = 8 }: {
  pvLength?: number; project: ResearchProject; selectedNode: ResearchNode; saveState: ResearchSaveState; error: string; analysis: AnalysisInput; analyzing: boolean;
  analysisFailure: string; onRetryAnalysis: () => void;
  path: ResearchNode[]; forwardNode: ResearchNode | null;
  startEditing: boolean; startSourcePositions: ResearchSourcePosition[]; startSourceIndex: number; canStepStartBack: boolean; canStepStartForward: boolean;
  onBeginStartEdit: () => void; onStepStart: (delta: number) => void; onChooseStart: (sourceIndex: number) => void; onSaveStart: () => void; onCancelStart: () => void;
  onSelect: (id: string) => void; onPatchNode: (id: string, patch: Partial<ResearchNode>, delayed?: boolean) => void;
  onSetMain: (id: string, enabled: boolean) => void; onDeleteNode: (id: string, subtree: boolean) => void | Promise<unknown>; previewing: boolean; previewStep: number; previewLength: number; onStepPreview: (delta: number) => void; onPreviewCandidate: (pv: string[]) => void; onClearPreview: () => void; onAddCandidate: (pv: string[], line: boolean) => void; onOpenList: () => void;
}) {
  const mainLine = useMemo(() => collectMainLine(project), [project]);
  const [tab, setTab] = useState<Tab>("tree"), [mapOnly, setMapOnly] = useState(false), [collapsed, setCollapsed] = useState(() => initialFolds(project, mainLine)), [zoom, setZoom] = useState(1), [deleting, setDeleting] = useState(false), [memoPopupNodeId, setMemoPopupNodeId] = useState<string | null>(hasPositionMemo(selectedNode) ? selectedNode.id : null), [memoPopupHost, setMemoPopupHost] = useState<HTMLElement | null>(null), [memoEditing, setMemoEditing] = useState(false), [memoTitleDraft, setMemoTitleDraft] = useState(selectedNode.title), [memoCommentDraft, setMemoCommentDraft] = useState(selectedNode.comment), [memoImportantDraft, setMemoImportantDraft] = useState(selectedNode.isImportant), [memoPopupPosition, setMemoPopupPosition] = useState<MemoPopupPosition | null>(null), [viewActionsHost, setViewActionsHost] = useState<HTMLElement | null>(null), [otherActionsHost, setOtherActionsHost] = useState<HTMLElement | null>(null), [mapActionNodeId, setMapActionNodeId] = useState<string | null>(null), [mapActionPosition, setMapActionPosition] = useState<MemoPopupPosition | null>(null), [mapActionConfirm, setMapActionConfirm] = useState(false), [mapDeleteError, setMapDeleteError] = useState("");
  const memoPopupRef = useRef<HTMLElement>(null), memoPopupDragRef = useRef<MemoPopupDrag | null>(null), memoButtonRef = useRef<HTMLButtonElement>(null), memoOriginalRef = useRef({ title:selectedNode.title, comment:selectedNode.comment, isImportant:selectedNode.isImportant });
  const [memoAutoHidden, setMemoAutoHidden] = useState(false);
  const mapActionRef = useRef<HTMLDivElement>(null), mapActionButtonRef = useRef<HTMLButtonElement>(null);
  // スマホではパネルを盤面下のボトムシートとして表示し、つまみで高さを3段階に切り替える。
  const [sheet, setSheet] = useState<SheetState>("peek");
  // スマホでは変化マップを縮小表示から始める。
  useEffect(() => { if (window.matchMedia("(max-width: 720px)").matches) setZoom(.7); }, []);
  const sheetDragRef = useRef<{ pointerId: number; startY: number } | null>(null);
  const shiftSheet = (delta: number) => setSheet((old) => sheetStates[Math.max(0, Math.min(sheetStates.length - 1, sheetStates.indexOf(old) + delta))]);
  const startSheetDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    sheetDragRef.current = { pointerId: event.pointerId, startY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const finishSheetDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sheetDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const dy = event.clientY - drag.startY;
    if (Math.abs(dy) < 10) setSheet((old) => old === "peek" ? "half" : old === "half" ? "full" : "peek");
    else shiftSheet(dy < 0 ? 1 : -1);
  };
  const projectIdAtOpen = useRef(project.id);
  const startSourceListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!startEditing) return;
    const list = startSourceListRef.current;
    const selected = list?.querySelector<HTMLButtonElement>('[aria-current="step"]');
    if (!list || !selected) return;
    if (list.contains(document.activeElement)) selected.focus({ preventScroll: true });
    const row = selected.getBoundingClientRect(), viewport = list.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  }, [startEditing, startSourceIndex]);

  useEffect(() => {
    setMemoPopupHost(document.getElementById("research-memo-popup-host"));
    try {
      const stored = JSON.parse(accountStorage.getItem(memoPopupPositionKey) || "null") as Partial<MemoPopupPosition> | null;
      if (stored && Number.isFinite(stored.left) && Number.isFinite(stored.top)) setMemoPopupPosition({ left: Number(stored.left), top: Number(stored.top) });
    } catch { /* 保存値が壊れている場合は従来の初期位置を使う。 */ }
    setViewActionsHost(document.getElementById("research-view-actions"));
    setOtherActionsHost(document.getElementById("research-other-actions"));
  }, []);
  useEffect(() => {
    const keepInsideViewport = () => {
      const popup = memoPopupRef.current;
      setMemoPopupPosition((old) => {
        if (!old || !popup) return old;
        const rect = popup.getBoundingClientRect(), next = clampMemoPopupPosition(old.left, old.top, rect.width, rect.height);
        if (next.left === old.left && next.top === old.top) return old;
        storeMemoPopupPosition(next);
        return next;
      });
    };
    const frame = window.requestAnimationFrame(keepInsideViewport);
    window.addEventListener("resize", keepInsideViewport);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener("resize", keepInsideViewport); };
  }, [memoPopupHost, memoPopupNodeId, memoEditing]);
  useEffect(() => {
    setMemoPopupNodeId(memoAutoHidden || mapActionNodeId === selectedNode.id ? null : hasPositionMemo(selectedNode) ? selectedNode.id : null);
    setMemoEditing(false);
    setMemoTitleDraft(selectedNode.title);
    setMemoCommentDraft(selectedNode.comment);
    setMemoImportantDraft(selectedNode.isImportant);
    memoOriginalRef.current = { title:selectedNode.title, comment:selectedNode.comment, isImportant:selectedNode.isImportant };
  }, [selectedNode.id, mapActionNodeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!mapActionNodeId) return;
    if (projectIdAtOpen.current !== project.id || !project.nodes[mapActionNodeId] || selectedNode.id !== mapActionNodeId) { setMapActionNodeId(null); setMapActionConfirm(false); return; }
    const place = () => {
      const anchor = document.querySelector<HTMLElement>(`[data-variation-node="${CSS.escape(mapActionNodeId)}"]`), rect = anchor?.getBoundingClientRect();
      if (!rect) { setMapActionNodeId(null); return; }
      const width = Math.min(248, window.innerWidth - 16), height = mapActionRef.current?.offsetHeight || 104;
      setMapActionPosition({ left: Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))), top: Math.round(Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - height - 8))) });
    };
    let frame = requestAnimationFrame(() => { place(); frame = requestAnimationFrame(place); });
    const reposition = () => place();
    const outside = (event: PointerEvent) => { if ((event.target as Element | null)?.closest(".research-map-action-menu,[data-variation-node]")) return; setMapActionNodeId(null); };
    const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") { setMapActionNodeId(null); setMapActionConfirm(false); document.querySelector<HTMLElement>(`[data-variation-node="${CSS.escape(mapActionNodeId)}"]`)?.focus({preventScroll:true}); } };
    window.addEventListener("resize", reposition); document.addEventListener("scroll", reposition, true); document.addEventListener("pointerdown", outside, true); window.addEventListener("keydown", keydown);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", reposition); document.removeEventListener("scroll", reposition, true); document.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", keydown); };
  }, [mapActionNodeId, project.id, project.nodes, project.rootNodeId, selectedNode.id]);
  useEffect(() => {
    if (!mapActionNodeId || mapActionConfirm) return;
    const frame = requestAnimationFrame(() => mapActionButtonRef.current?.focus({preventScroll:true}));
    return () => cancelAnimationFrame(frame);
  }, [mapActionNodeId, mapActionConfirm]);
  useEffect(() => {
    if (!memoEditing) return;
    const blockOutsideMemoEdit = (event: PointerEvent) => {
      if ((event.target as Element | null)?.closest(".research-comment-popup")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("pointerdown", blockOutsideMemoEdit, true);
    return () => document.removeEventListener("pointerdown", blockOutsideMemoEdit, true);
  }, [memoEditing]);
  useEffect(()=>{if(deleting&&saveState!=="saving")setDeleting(false);},[deleting,saveState]);
  useEffect(() => {
    setCollapsed(initialFolds(project, mainLine));
  // 開いたときは本線と一本道を展開する。
  }, [project.id, project.rootNodeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // 現在局面が折りたたまれた枝の内側に隠れないよう、祖先をすべて展開する。
    setCollapsed((old) => {
      const next = new Set(old); let cursor = project.nodes[selectedNode.id];
      while (cursor?.parentId) { next.delete(cursor.parentId); cursor = project.nodes[cursor.parentId]; }
      return next;
    });
  }, [project.nodes, selectedNode.id]);
  const selectTreeNode = (id: string) => {
    if (memoEditing) return;
    setMapActionNodeId(null); setMapActionConfirm(false);
    setCollapsed((old) => { const next = new Set(old); next.delete(id); return next; });
    onSelect(id);
  };
  const activateMapNode = (id: string) => {
    if (memoEditing) return;
    setMapActionNodeId(null); setMapActionConfirm(false); setMapDeleteError("");
    setCollapsed((old) => { const next = new Set(old); next.delete(id); return next; });
    onSelect(id);
    { projectIdAtOpen.current = project.id; setMemoPopupNodeId(null); setMapActionNodeId(id); }
  };
  useEffect(() => {
    const orderedChildren = (node: ResearchNode) => node.childIds.map((id) => project.nodes[id]).filter(Boolean).sort((a, b) => Number(b.id === node.mainChildId) - Number(a.id === node.mainChildId) || a.order - b.order);
    const keydown = (event: KeyboardEvent) => {
      // 読み筋プレビュー中の矢印操作は親画面側で処理する。
      if (previewing || memoEditing) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || target?.matches("input,textarea,select")) return;
      if (startEditing && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        if (saveState !== "saving") onStepStart(event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1);
        return;
      }
      if (!startEditing && event.key === "ArrowRight") {
        const children = orderedChildren(selectedNode); if (!children.length) return;
        event.preventDefault(); setCollapsed((old) => { const next = new Set(old); next.delete(selectedNode.id); return next; }); onSelect(children[0].id); return;
      }
      if (!startEditing && event.key === "ArrowLeft" && selectedNode.parentId) { event.preventDefault(); onSelect(selectedNode.parentId); return; }
      if (!startEditing && (event.key === "ArrowDown" || event.key === "ArrowUp") && selectedNode.parentId) {
        const parent = project.nodes[selectedNode.parentId]; if (!parent) return;
        const siblings = orderedChildren(parent), current = siblings.findIndex((node) => node.id === selectedNode.id);
        const nextIndex = event.key === "ArrowDown" ? current + 1 : current - 1;
        if (current < 0 || nextIndex < 0 || nextIndex >= siblings.length) return;
        event.preventDefault(); setCollapsed((old) => { const next = new Set(old); next.delete(parent.id); return next; }); onSelect(siblings[nextIndex].id);
      }
    };
    window.addEventListener("keydown", keydown); return () => window.removeEventListener("keydown", keydown);
  }, [project, selectedNode, startEditing, previewing, memoEditing, onSelect, onStepStart, saveState]);
  const deleteSelected = (node = selectedNode) => {
    if (deleting || !node.parentId) return;
    const descendants = new Set<string>(), visit = (id: string) => { const node = project.nodes[id]; if (!node) return; for (const childId of node.childIds) if (!descendants.has(childId)) { descendants.add(childId); visit(childId); } };
    visit(node.id);
    if (!window.confirm(descendants.size ? `選択中の1手だけを削除し、続く${descendants.size}局面を直前の局面へつなぎ直しますか？` : `選択中の「${node.moveDisplay || `${node.ply}手目`}」を削除しますか？`)) return;
    setDeleting(true);
    try { onDeleteNode(node.id, false); }
    catch { setDeleting(false); }
  };
  const deleteFromMapMenu = async () => {
    const targetId = mapActionNodeId, target = targetId ? project.nodes[targetId] : null;
    if (!target || !target.parentId || project.id !== projectIdAtOpen.current || selectedNode.id !== target.id || deleting) { setMapActionNodeId(null); setMapActionConfirm(false); return; }
    setDeleting(true);
    setMapDeleteError("");
    try { const result = await onDeleteNode(target.id, true); if (result === false) setMapDeleteError("削除を保存できませんでした。内容を保持しています。再試行してください。"); else { setMapActionNodeId(null); setMapActionConfirm(false); } }
    catch { setMapDeleteError("削除を保存できませんでした。内容を保持しています。再試行してください。"); }
    finally { setDeleting(false); }
  };
  const tabs: { id: Tab; label: string }[] = [{id:"tree",label:"棋譜・分岐"},{id:"ai",label:"AI"}];
  const candidateDepth = analysis.candidates?.find((candidate) => candidate.multipv === 1)?.depth;
  const coherentCandidates = (analysis.candidates || []).filter((candidate) => candidateDepth === undefined || candidate.depth === candidateDepth).sort((a, b) => (a.multipv || 99) - (b.multipv || 99));
  const bestCandidate = coherentCandidates[0];
  const bestMoves = bestCandidate ? bestCandidate.japanese || japanesePv(selectedNode.sfen, bestCandidate.pv) : [];
  const beginMemoEdit = () => {
    setMemoAutoHidden(false);
    memoOriginalRef.current = { title:selectedNode.title, comment:selectedNode.comment, isImportant:selectedNode.isImportant };
    setMemoPopupNodeId(selectedNode.id);
    setMemoTitleDraft(selectedNode.title);
    setMemoCommentDraft(selectedNode.comment);
    setMemoImportantDraft(selectedNode.isImportant);
    setMemoEditing(true);
  };
  const closeMemo = () => {
    setMemoAutoHidden(true);
    setMemoPopupNodeId(null);
    setMemoEditing(false);
    window.requestAnimationFrame(() => memoButtonRef.current?.focus({preventScroll:true}));
  };
  const cancelMemoEdit = () => {
    const original = memoOriginalRef.current;
    onPatchNode(selectedNode.id, original);
    setMemoTitleDraft(original.title);
    setMemoCommentDraft(original.comment);
    setMemoImportantDraft(original.isImportant);
    closeMemo();
  };
  const saveMemoEdit = () => {
    onPatchNode(selectedNode.id, { title: memoTitleDraft, comment: memoCommentDraft, isImportant: memoImportantDraft });
    closeMemo();
  };
  const startMemoPopupDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    const popup = memoPopupRef.current;
    if (!popup) return;
    const rect = popup.getBoundingClientRect(), current = { left: rect.left, top: rect.top };
    memoPopupDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top, width: rect.width, height: rect.height, current };
    setMemoPopupPosition(current);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  const moveMemoPopup = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = memoPopupDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = clampMemoPopupPosition(drag.left + event.clientX - drag.startX, drag.top + event.clientY - drag.startY, drag.width, drag.height);
    drag.current = next;
    setMemoPopupPosition(next);
  };
  const finishMemoPopupDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = memoPopupDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    memoPopupDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    storeMemoPopupPosition(drag.current);
  };
  const memoPopupStyle: CSSProperties | undefined = memoPopupPosition ? { left: memoPopupPosition.left, top: memoPopupPosition.top } : undefined;
  const memoVisible = !memoAutoHidden && (memoPopupNodeId === selectedNode.id
    ? hasPositionMemo(selectedNode) || memoEditing
    : memoPopupNodeId !== null && mapActionNodeId !== selectedNode.id && hasPositionMemo(selectedNode));
  const memoPopup = memoVisible ? <aside ref={memoPopupRef} style={memoPopupStyle} className={`research-comment-popup ${memoPopupPosition ? "positioned" : ""} ${selectedNode.isImportant ? "important" : ""}`} role="region" aria-live="polite" aria-label="この局面のメモ">
    <div className="research-comment-popup-header" onPointerDown={startMemoPopupDrag} onPointerMove={moveMemoPopup} onPointerUp={finishMemoPopupDrag} onPointerCancel={finishMemoPopupDrag} title="ドラッグして移動"><strong>{selectedNode.isImportant ? "★ 重要局面メモ" : "局面メモ"}</strong><button type="button" onClick={closeMemo} aria-label="局面メモを閉じる">×</button></div>
    <small>{selectedNode.parentId ? `${selectedNode.ply}手目 ${selectedNode.moveDisplay || selectedNode.moveUsi}` : "研究開始局面"}</small>
    {memoEditing && memoPopupNodeId === selectedNode.id ? <form className="research-comment-popup-editor" onSubmit={(event) => { event.preventDefault(); saveMemoEdit(); }}>
      <label>短い見出し<input autoFocus value={memoTitleDraft} onChange={(event) => { setMemoTitleDraft(event.target.value); onPatchNode(selectedNode.id, { title:event.target.value }, true); }} placeholder="例：本命の変化" /></label>
      <label>局面コメント<textarea value={memoCommentDraft} onChange={(event) => { setMemoCommentDraft(event.target.value); onPatchNode(selectedNode.id, { comment:event.target.value }, true); }} placeholder="この局面で考えたことを記録…" /></label>
      <label className="research-comment-popup-important"><input type="checkbox" checked={memoImportantDraft} onChange={(event) => { setMemoImportantDraft(event.target.checked); onPatchNode(selectedNode.id, { isImportant:event.target.checked }, true); }} />重要局面にする</label>
      <div><button type="button" onClick={cancelMemoEdit}>キャンセル</button><button type="submit" className="primary">保存</button></div>
    </form> : <>
      {selectedNode.title.trim() && !(selectedNode.parentId === null && selectedNode.title.trim() === "開始局面") && <b>{selectedNode.title}</b>}
      {selectedNode.comment.trim() && <p>{selectedNode.comment}</p>}
      <button type="button" onClick={beginMemoEdit}>メモを編集</button>
    </>}
  </aside> : null;
  const mapActionNode = mapActionNodeId ? project.nodes[mapActionNodeId] : null;
  const continuationIndex = mapActionNode?.analysis.bookContinuation;
  const continuationTarget = continuationIndex === undefined ? undefined
    : continuationIndex === -1 ? project.nodes[project.rootNodeId]
    : Object.values(project.nodes).find((node) => node.analysis.bookEntry === continuationIndex);
  const continuation = continuationTarget?.positionKey === mapActionNode?.positionKey && continuationTarget?.childIds.length ? continuationTarget : undefined;
  const mapActionMenu = projectIdAtOpen.current === project.id && mapActionNode && mapActionNodeId === selectedNode.id ? <div ref={mapActionRef} style={mapActionPosition || { left: 8, top: 8 }} className="research-map-action-menu" role={mapActionConfirm ? "alertdialog" : "menu"} aria-label={mapActionConfirm ? "手順削除の確認" : "局面の操作"}>
    <strong>{mapActionNode.parentId ? `${mapActionNode.ply}手目「${mapActionNode.moveDisplay || mapActionNode.moveUsi}」` : "開始局面"}</strong>
    {continuation && !mapActionConfirm && <button type="button" role="menuitem" onClick={() => selectTreeNode(continuation.id)}>合流先の続きを見る</button>}
    {!mapActionNode.parentId ? <button ref={mapActionButtonRef} type="button" role="menuitem" onClick={() => { setMapActionNodeId(null); setTab("tree"); onBeginStartEdit(); }}>開始局面を編集</button> : mapActionConfirm ? <><p>すべての手順・分岐を削除します。</p>{mapDeleteError && <p role="alert">{mapDeleteError}</p>}<div><button type="button" disabled={deleting} onClick={() => { setMapActionNodeId(null); setMapActionConfirm(false); }}>{deleting ? "削除中…" : "キャンセル"}</button><button type="button" className="danger" disabled={deleting} onClick={() => void deleteFromMapMenu()}>{deleting ? "削除中…" : "削除"}</button></div></> : <button ref={mapActionButtonRef} type="button" role="menuitem" onClick={() => setMapActionConfirm(true)}>この手以降の手順を削除</button>}
  </div> : null;
  return <section className={`research-panel panel sheet-${sheet} ${mapOnly ? "map-only" : ""} ${!analyzing && !coherentCandidates.length && !analysisFailure && !previewing ? "ai-closed" : ""}`}>
    {memoPopupHost && memoPopup ? createPortal(memoPopup, memoPopupHost) : null}
    {mapActionMenu && createPortal(mapActionMenu, document.body)}
    {viewActionsHost ? createPortal(<><button className="research-map-toggle" aria-pressed={mapOnly} onClick={() => { setMapOnly((value) => !value); setTab("tree"); }}>{mapOnly ? "通常表示" : "変化マップ表示"}</button><button ref={memoButtonRef} className={`research-memo-button ${hasPositionMemo(selectedNode) ? "has-memo" : ""}`} onClick={() => { setMemoAutoHidden(false); if (hasPositionMemo(selectedNode)) setMemoPopupNodeId(selectedNode.id); else beginMemoEdit(); }}>メモ<span aria-hidden="true">●</span></button></>, viewActionsHost) : null}
    {otherActionsHost && !startEditing ? createPortal(<>
        {selectedNode.parentId && <div className="node-actions" aria-label="選択中の手順を編集"><button disabled={deleting} className={selectedNode.isMainLine ? "active" : ""} onClick={() => onSetMain(selectedNode.id, !selectedNode.isMainLine)}>{selectedNode.isMainLine ? "分岐に戻す" : "本線にする"}</button><button disabled={deleting} onClick={() => void deleteSelected()}>{deleting ? "削除中…" : "1手だけ削除"}</button></div>}
    </>, otherActionsHost) : null}
    <div className="panel-title research-title"><div><h2>{project.name}</h2></div><button onClick={onOpenList}>研究一覧</button></div>
    <div className={`research-save-state ${saveState}`}>{saveState === "saving" ? "保存中…" : saveState === "error" ? "保存失敗" : saveState === "temporary" ? "一時検討" : "保存済み"}</div>
    <div className="research-line-nav"><button disabled={path.length < 2} onClick={() => selectTreeNode(project.rootNodeId)}>|‹</button><button disabled={path.length < 2} onClick={() => selectTreeNode(path[path.length - 2]?.id)}>← 戻る</button><strong>{selectedNode.ply}手目</strong><button disabled={!forwardNode} onClick={() => forwardNode && selectTreeNode(forwardNode.id)}>進む →</button></div>
    {!startEditing && <button type="button" className="research-sheet-handle" aria-label={sheet === "peek" ? "パネルを広げる" : sheet === "half" ? "パネルを全画面にする" : "パネルを縮める"} aria-expanded={sheet !== "peek"} onPointerDown={startSheetDrag} onPointerUp={finishSheetDrag} onPointerCancel={() => { sheetDragRef.current = null; }} onKeyDown={(event) => { if (event.key === "ArrowUp") { event.preventDefault(); shiftSheet(1); } if (event.key === "ArrowDown") { event.preventDefault(); shiftSheet(-1); } if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSheet((old) => old === "peek" ? "half" : old === "half" ? "full" : "peek"); } }}>
      <i aria-hidden="true" />
      <span className="research-sheet-position"><small>{selectedNode.parentId ? `${selectedNode.ply}手目` : "開始局面"}・{selectedNode.turn === "black" ? "先手番" : "後手番"}</small><strong>{selectedNode.parentId ? selectedNode.moveDisplay || selectedNode.moveUsi : project.name}</strong></span>
      {bestCandidate ? <span className="research-sheet-best"><small>最善</small><strong>{bestMoves[0] || "—"}</strong><em>{formatEngineScore(bestCandidate.score)}</em></span> : evaluation(selectedNode) ? <span className="research-sheet-best"><small>評価</small><em>{evaluation(selectedNode)}</em></span> : null}
    </button>}
    {!startEditing && sheet === "peek" && <p className="research-peek-reading" tabIndex={bestMoves.length ? 0 : undefined} aria-label="最善手の読み筋">
      {bestMoves.slice(0,pvLength).map((move, index) => <span key={index}>{move}</span>)}{bestMoves.length > pvLength ? "…" : ""}
    </p>}
    <nav className="research-tabs" aria-label="研究情報の表示">{tabs.map((item) => <button key={item.id} aria-pressed={tab === item.id} className={tab === item.id ? "active" : ""} onClick={() => { setTab(item.id); setSheet((old) => old === "peek" ? "half" : old); }}>{item.label}</button>)}</nav>
    <div className={`research-tab research-tab-tree ${tab === "tree" ? "active" : ""}`}>
      {startEditing ? <div className="start-position-editor"><header><strong>開始局面を編集中</strong><span>棋譜から開始局面にする手を選んでください。</span></header>{startSourcePositions.length > 0 ? <div ref={startSourceListRef} className="start-source-kifu" aria-label="開始局面の候補">{startSourcePositions.map((position, sourceIndex) => { const fields = position.sfen.split(/\s+/); const ply = Math.max(0, Number(fields[3] || 1) - 1); return <button type="button" key={`${position.sfen}-${sourceIndex}`} aria-current={startSourceIndex === sourceIndex ? "step" : undefined} className={startSourceIndex === sourceIndex ? "active" : ""} onClick={() => onChooseStart(sourceIndex)}><span>{ply}</span><strong>{position.move || (ply ? `${ply}手目` : "開始局面")}</strong></button>; })}</div> : <p className="empty">開始局面までの元棋譜が保存されていません。</p>}{(() => { const chosen = startSourcePositions[startSourceIndex]; const fields = chosen?.sfen.split(/\s+/) || []; const ply = chosen ? Math.max(0, Number(fields[3] || 1) - 1) : 0; return <p className="start-position-selected" aria-live="polite"><b>選択中：</b>{ply}手目 ／ {chosen?.move || "開始局面"} ／ {fields[1] === "w" ? "後手番" : "先手番"}</p>; })()}{error && <p className="start-position-error" role="alert">{error}</p>}<div className="start-position-nav"><button type="button" disabled={!canStepStartBack || saveState === "saving"} onClick={() => onStepStart(-1)}>← 1手戻る</button><button type="button" disabled={!canStepStartForward || saveState === "saving"} onClick={() => onStepStart(1)}>1手進む →</button></div><div className="start-position-actions"><button type="button" disabled={saveState === "saving"} onClick={onCancelStart}>キャンセル</button><button type="button" className="primary" disabled={saveState === "saving"} onClick={onSaveStart}>{saveState === "saving" ? "保存中…" : "この局面を開始局面にする"}</button></div></div> : <>
        <VariationMap project={project} selectedId={selectedNode.id} mainLine={mainLine} path={path} collapsed={collapsed} zoom={zoom} active={tab === "tree"} onZoom={setZoom} onToggle={(id) => { setMapActionNodeId(null); setMapActionConfirm(false); setCollapsed((old) => { const next = new Set(old); if (next.has(id)) next.delete(id); else next.add(id); return next; }); }} onSelect={activateMapNode} />
      </>}
    </div>
    <div className={`research-tab research-tab-ai ${tab === "ai" ? "active" : ""}`}>
      {previewing && <div className="research-preview-notice"><span>読み筋をプレビュー中　{previewStep}/{Math.max(0, previewLength - 1)}手</span><div><button onClick={() => onStepPreview(-1)} disabled={previewStep <= 0}>← 1手戻る</button><button onClick={() => onStepPreview(1)} disabled={previewStep >= previewLength - 1}>1手進む →</button><button onClick={onClearPreview}>プレビュー終了</button></div></div>}
      {analysisFailure && <div className="research-ai-error" role="alert"><span>{analysisFailure}</span><button type="button" onClick={onRetryAnalysis}>再試行</button></div>}
      {coherentCandidates.length ? <div className="research-ai-candidates"><div className="research-ai-heading"><strong>候補手・読み筋</strong><span>MULTI PV・最善順・評価値は先手基準</span></div>{coherentCandidates.map((candidate, index) => { const pv = candidate.pv.slice(0, pvLength); const moves = candidate.japanese || japanesePv(selectedNode.sfen, candidate.pv), shownMoves = moves.slice(0, pvLength); return <article className={index === 0 ? "best" : ""} key={`${candidate.pv[0]}-${index}`}><span className="research-ai-rank">{index + 1}</span><strong className="research-ai-score">{formatEngineScore(candidate.score)}</strong><p tabIndex={0} aria-label="読み筋" onKeyDown={(event) => event.stopPropagation()}><b>{shownMoves[0] || candidate.pv[0]}</b>{shownMoves.length > 1 ? `　${shownMoves.slice(1).join(" ")}` : ""}{moves.length > pvLength ? " …" : ""}</p><div><button onClick={() => onPreviewCandidate(pv)}>この局面へ</button><button onClick={() => onAddCandidate(pv, false)}>この手を指す</button><button onClick={() => onAddCandidate(pv, true)}>{pvLength}手まで追加</button></div></article>; })}</div> : !analysisFailure && <p className="empty">{analyzing ? "解析中… 候補手を待っています" : "AI検討を開始すると候補手を表示します"}</p>}
    </div>
  </section>;
}
