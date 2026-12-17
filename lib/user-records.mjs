// 利用者ごとの記録をサーバーに置く（2026-11-28）。
// 必死・好手の解答記録と、PCとの対局・終盤道場の対局履歴は、以前は端末（localStorage）にしかなく、
// スマホとPCで別々になり、端末を変えると消えていた。サーバーの .data/users/<id>/user-records/<種類>.json（持ち主は .data/user-records/）に置き、
// 端末の記録と合わせて（マージして）保存する。サーバー（server.mjs の /api/user-records/<種類>）と画面（lib/user-records-client.mjs）の両方から使う。

// 種類 → 端末の保存キー（lib/browser-account.mjs の accountStorage）と記録の形
export const USER_RECORD_KINDS = {
  "hisshi-history": { storageKey: "shogi-analyzer:hisshi:history-v1", shape: "answers" },
  "koushu-history": { storageKey: "shogi-analyzer:koushu:history-v1", shape: "answers" },
  "pc-match-history": { storageKey: "shogi-pc-match-history-v1", shape: "games" },
  "dojo-match-history": { storageKey: "shogi-endgame-dojo-history-v1", shape: "games" },
};
export const USER_RECORD_MAX_BYTES = 4 * 1024 * 1024;
const MAX_ANSWERS = 20_000;
const MAX_GAMES = 20;

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** 解答記録（問題ID → {status, at, ...}）。同じ問題は解答日時 at が新しいほうを残す */
export function mergeAnswers(...values) {
  const merged = {};
  for (const value of values) {
    if (!isObject(value)) continue;
    for (const [id, entry] of Object.entries(value)) {
      if (typeof id !== "string" || id.length > 200 || !isObject(entry)) continue;
      const current = merged[id];
      if (!current || String(entry.at || "") > String(current.at || "")) merged[id] = entry;
    }
  }
  const ids = Object.keys(merged);
  if (ids.length <= MAX_ANSWERS) return merged;
  ids.sort((a, b) => String(merged[b].at || "").localeCompare(String(merged[a].at || "")));
  return Object.fromEntries(ids.slice(0, MAX_ANSWERS).map((id) => [id, merged[id]]));
}

/** 対局履歴（{version:1, games:[...]}）。同じ対局（id）は手数が多いほう・終局したほうを残し、開始日時の新しい順に20局 */
export function mergeGames(...values) {
  const byId = new Map(), order = [];
  const deletedIds = new Set();
  for (const value of values) if (isObject(value) && Array.isArray(value.deletedIds)) {
    for (const id of value.deletedIds) if (typeof id === "string" && id && id.length <= 200) deletedIds.add(id);
  }
  for (const value of values) {
    if (!isObject(value) || !Array.isArray(value.games)) continue;
    for (const game of value.games) {
      if (!isObject(game) || typeof game.id !== "string" || !game.id || game.id.length > 200 || deletedIds.has(game.id)) continue;
      const current = byId.get(game.id);
      if (!current) { byId.set(game.id, game); order.push(game.id); continue; }
      const length = (item) => (Array.isArray(item.moves) ? item.moves.length : 0) + (item.result ? 10_000 : 0);
      if (length(game) > length(current)) byId.set(game.id, game);
    }
  }
  // 開始日時がない古い記録は、元の並びのまま後ろに置く
  const games = order.map((id, index) => ({ game: byId.get(id), index }))
    .sort((a, b) => String(b.game.startedAt || "").localeCompare(String(a.game.startedAt || "")) || a.index - b.index)
    .slice(0, MAX_GAMES).map(({ game }) => game);
  return deletedIds.size ? { version: 1, games, deletedIds: [...deletedIds] } : { version: 1, games };
}

export function mergeUserRecord(kind, ...values) {
  const definition = USER_RECORD_KINDS[kind];
  if (!definition) throw new Error("記録の種類が不正です。");
  return definition.shape === "answers" ? mergeAnswers(...values) : mergeGames(...values);
}

export function emptyUserRecord(kind) {
  return USER_RECORD_KINDS[kind]?.shape === "games" ? { version: 1, games: [] } : {};
}
