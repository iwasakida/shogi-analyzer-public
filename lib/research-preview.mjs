import { InitialPositionSFEN } from 'tsshogi';

const positionKey = sfen => String(sfen || '').trim().split(/\s+/).slice(0, 3).join(' ');
export const startsFromInitialPosition = sfen => positionKey(sfen) === positionKey(InitialPositionSFEN.STANDARD);

export function researchPreview(project) {
  if (!startsFromInitialPosition(project.startSfen)) return null;
  const visited = new Set();
  let node = project.nodes?.[project.rootNodeId];
  while (node && !visited.has(node.id)) {
    visited.add(node.id);
    const children = (node.childIds || []).filter(id => project.nodes[id]);
    if (children.length > 1) return {sfen: node.sfen, ply: node.ply};
    node = children.length ? project.nodes[children[0]] : null;
  }
  return null;
}
