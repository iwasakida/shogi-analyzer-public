import { Position, Record, exportKIF } from "tsshogi";
import type { ResearchNode, ResearchProject } from "./research-types";
// @ts-expect-error Existing ESM helper is shared with the browser and node tests.
import { formatMateScore } from "./score-display.mjs";

export type ResearchExportScope = "main" | "current" | "all";

function nodeComment(node: ResearchNode): string {
  const lines: string[] = [];
  if (node.title) lines.push(`見出し: ${node.title}`);
  if (node.comment) lines.push(node.comment);
  if (node.tags.length) lines.push(`タグ: ${node.tags.join("、")}`);
  if (node.analysis.evaluationMate !== null) lines.push(`評価: ${formatMateScore(node.analysis.evaluationMate)}`);
  else if (node.analysis.evaluationCp !== null) lines.push(`評価値: ${node.analysis.evaluationCp > 0 ? "+" : ""}${node.analysis.evaluationCp}`);
  if (node.analysis.bestMoveUsi) lines.push(`最善手: ${node.analysis.bestMoveUsi}`);
  if (node.analysis.principalVariation.length) lines.push(`読み筋: ${node.analysis.principalVariation.join(" ")}`);
  return lines.join("\n");
}

function orderedChildren(project: ResearchProject, node: ResearchNode): ResearchNode[] {
  return node.childIds.map((id) => project.nodes[id]).filter(Boolean).sort((a, b) => Number(b.id === node.mainChildId) - Number(a.id === node.mainChildId));
}

export function exportResearchKif(project: ResearchProject, selectedNodeId: string, scope: ResearchExportScope): string {
  const initial = Position.newBySFEN(project.startSfen);
  if (!initial) throw new Error("研究の開始局面を復元できませんでした。");
  const record = new Record(initial);
  record.first.comment = `研究名: ${project.name}\n${project.description}${project.tags.length ? `\nタグ: ${project.tags.join("、")}` : ""}`;

  const append = (node: ResearchNode) => {
    if (!node.moveUsi) return false;
    const move = record.position.createMoveByUSI(node.moveUsi);
    if (!move || !record.append(move)) return false;
    record.current.comment = nodeComment(node);
    return true;
  };

  if (scope === "current") {
    const path: ResearchNode[] = [];
    let cursor = project.nodes[selectedNodeId];
    while (cursor?.parentId) { path.unshift(cursor); cursor = project.nodes[cursor.parentId]; }
    for (const node of path) if (!append(node)) break;
  } else if (scope === "main") {
    let cursor = project.nodes[project.rootNodeId];
    while (cursor?.mainChildId) {
      const child = project.nodes[cursor.mainChildId]; if (!child || !append(child)) break; cursor = child;
    }
  } else {
    const walk = (node: ResearchNode) => {
      for (const child of orderedChildren(project, node)) {
        if (!append(child)) continue;
        walk(child);
        record.goBack();
      }
    };
    walk(project.nodes[project.rootNodeId]);
    record.goto(0);
  }
  return exportKIF(record, { comment: `研究: ${project.name}` });
}

export function downloadKif(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename.replace(/[\\/:*?"<>|]/g, "_") + ".kif"; anchor.click();
  URL.revokeObjectURL(url);
}
