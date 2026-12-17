import { applyHistoryMetadata } from "./kifu-history-edit.mjs";
export function mergeKifuHistory(saved, item) {
  const text = String(item.text || "").replace(/\s+/g, "");
  const previous = saved.find(entry => entry.id === item.id || item.fingerprint && entry.fingerprint === item.fingerprint || String(entry.text || "").replace(/\s+/g, "") === text);
  // Deleted entries block stale sync; importing the file again creates a newer savedAt.
  if (previous?.deletedAt && Number(item.savedAt || 0) <= previous.deletedAt) return saved;
  // Older tabs must not erase the classification metadata during analysis saves.
  if (previous?.opening && !item.opening) item = { ...item, opening: previous.opening, blackStrategy: previous.blackStrategy, whiteStrategy: previous.whiteStrategy };
  item = applyHistoryMetadata(item, previous?.metadataOverride);
  const deleted = saved.filter(entry => entry.deletedAt && entry !== previous);
  return [...deleted, ...[item, ...saved.filter((entry) => {
    if (entry.deletedAt) return false;
    if (entry.id === item.id) return false;
    if (item.fingerprint && entry.fingerprint === item.fingerprint) return false;
    return String(entry.text || "").replace(/\s+/g, "") !== text;
  })].sort((a, b) => b.savedAt - a.savedAt)];
}
