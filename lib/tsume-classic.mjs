import { readFileSync } from "node:fs";

export function importClassicTsume(store, file = new URL("../data/tsume-classics.json", import.meta.url)) {
  if (!file) return;
  const works = JSON.parse(readFileSync(file, "utf8"));
  store.transaction(() => {
    for (const { title, number, url, sfen, solution } of works) {
      store.upsertProblem({
        sfen, solution, matePly: solution.length,
        sourceType: "classic", sourceName: title, sourcePly: number, sourceId: url,
        verifiedStatus: "provider-trusted",
      });
    }
  });
}
