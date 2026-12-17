// 自動作成した詰将棋（作品）を問題集へ登録する。
// 問題は data/tsume-composed-<手数>.json（3・5・7・9）に保存してある。作り方は docs/tsume-compose/README.md。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getTsumeProvider } from "./tsume-providers.mjs";
import { normalizePositionKey, validateMatePv } from "./tsume-solver.mjs";

export const COMPOSED_PROVIDER_ID = "self-composed-3";
export const composedTsumeDir = fileURLToPath(new URL("../data/", import.meta.url));
export const composedTsumeFile = join(composedTsumeDir, "tsume-composed-3.json");

const readFile = (file) => {
  if (!file || !existsSync(file)) return [];
  const data = JSON.parse(readFileSync(file, "utf8"));
  const matePly = Number(data?.matePly || 3);
  return Array.isArray(data?.problems) ? data.problems.map((item, index) => ({ ...item, matePly: Number(item.matePly || matePly), number: item.number ?? index + 1 })) : [];
};

/** file を渡すとその1ファイルだけ、省略すると data/tsume-composed-*.json をすべて読む */
export function loadComposedTsume(file) {
  if (file !== undefined) return readFile(file);
  if (!existsSync(composedTsumeDir)) return [];
  return readdirSync(composedTsumeDir).filter((name) => /^tsume-composed-\d+\.json$/.test(name)).sort()
    .flatMap((name) => readFile(join(composedTsumeDir, name)));
}

/** 未登録の問題だけを追加する。何度呼んでも同じ結果になる。 */
export function importComposedTsume(store, { file, problems = loadComposedTsume(file) } = {}) {
  const provider = getTsumeProvider(COMPOSED_PROVIDER_ID);
  if (!provider || !problems.length) return { imported: 0, skipped: 0, upToDate: true };
  // ファイルの問題（局面と番号）と登録済みが一致していれば何もしない。
  // 収録対象外の作品は出題から外し、問題と挑戦記録は残す。
  const wanted = problems.map((item, index) => {
    try { return store.isComposeExcluded?.(item.sfen) ? "" : `${normalizePositionKey(item.sfen)}#${item.number ?? index + 1}#${item.matePly || 3}`; } catch { return ""; }
  }).filter(Boolean).sort().join("\n");
  if (store.providerSignature(provider.id) === wanted) return { imported: 0, skipped: 0, upToDate: true };
  let imported = 0, skipped = 0, removed = 0;
  const base = Date.parse("2026-11-02T00:00:00.000Z");
  store.transaction(() => {
    const validKeys = [];
    problems.forEach((item, index) => {
      let checked = null;
      const matePly = Number(item.matePly || 3);
      try { checked = validateMatePv(item.sfen, item.solution, { maxPly: matePly }); } catch {}
      if (!checked?.valid || checked.distance !== matePly) { skipped += 1; return; }
      validKeys.push(normalizePositionKey(item.sfen));
      if (store.isComposeExcluded?.(item.sfen)) { skipped += 1; return; }
      store.upsertProblem({
        sfen: item.sfen, attacker: "black", matePly, sourceType: "composed",
        sourceId: item.id, sourceName: provider.name, sourcePly: item.number ?? index + 1, providerId: provider.id,
        engineName: "tsshogi-compose", engineVersion: String(item.composeVersion || provider.importerVersion),
        conditions: { composed: true, hideAttackerKing: true, attackerKing: item.attackerKing, score: item.score, tags: item.tags || [], labels: item.labels || [] },
        solution: item.solution, verifiedStatus: "verified",
        createdAt: new Date(base - index * 1000).toISOString(),
      });
      imported += 1;
    });
    removed = store.retireProviderProblems(provider.id, validKeys);
  });
  return { imported, skipped, removed, upToDate: false };
}
