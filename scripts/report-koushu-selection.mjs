import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { playableKoushu, readKoushuProblems } from "../lib/koushu-generate.mjs";
import { hasVerifiedSingleAnswer } from "../lib/koushu-review.mjs";
import { KOUSHU_RULES, KOUSHU_SELECTION_MS, koushuScoreReason, scoreValue } from "../lib/koushu.mjs";

// Diagnose only excluded problems. The same predicate as the API determines the totals.
function exclusionReason(problem, review) {
  const alternatives = Object.entries(problem.evaluated ?? {})
    .filter(([move]) => move !== problem.bestMove)
    .map(([, line]) => line.score);
  const savedReason = koushuScoreReason(problem.bestScore, [problem.secondScore, ...alternatives]);
  if (savedReason) return `saved:${savedReason}`;

  const searches = [review?.root, review?.confirm].filter(Boolean);
  for (const search of searches) {
    const [first, ...others] = search.lines;
    if (new Set(search.lines.map(line => line.pv?.[0]).filter(Boolean)).size < 3) return "review:too-few-moves";
    if (first.pv[0] !== problem.bestMove || search.bestmove !== problem.bestMove) return "review:best-changed";
    if (search.lines.some(line => line.score.bound)) return "review:bound";
    const reason = koushuScoreReason(scoreValue(first.score), others.map(line => scoreValue(line.score)));
    if (reason) return `review:${reason}`;
  }
  for (const [key, search] of Object.entries(review ?? {})) {
    if (key !== "other" && !key.startsWith("alternative_")) continue;
    const score = scoreValue(search.lines[0]?.score);
    if (score !== null && -score >= KOUSHU_RULES.maxAlternativeExclusive) return "branch:alternative-score";
  }
  const longEnough = searches.some(search => search.movetime >= KOUSHU_SELECTION_MS)
    || (problem.analysis?.checkedSingleAnswer === true && problem.analysis.budget?.mainMs >= KOUSHU_SELECTION_MS);
  return longEnough ? "other" : "review:insufficient-time";
}

const dataRoot = process.argv[2] ?? ".data";
const problems = playableKoushu(await readKoushuProblems(join(dataRoot, "koushu-problems.json")));
const db = new DatabaseSync(join(dataRoot, "koushu-review.sqlite"), { readOnly: true });
const report = { candidates: problems.length, reviewedRoot: 0, ready: 0, published: 0, excluded: 0, reasons: {} };
try {
  const get = db.prepare("SELECT data FROM reviews WHERE id = ?");
  db.exec("BEGIN");
  for (const problem of problems) {
    const row = get.get(problem.id);
    const saved = row && JSON.parse(row.data);
    const review = saved?.sfen === problem.sfen && saved.old === problem.bestMove ? saved : null;
    if (review?.root) report.reviewedRoot++;
    if (review?.ready) report.ready++;
    if (hasVerifiedSingleAnswer(problem, review)) {
      report.published++;
    } else {
      report.excluded++;
      const reason = exclusionReason(problem, review);
      report.reasons[reason] = (report.reasons[reason] ?? 0) + 1;
    }
  }
  db.exec("COMMIT");
} finally {
  db.close();
}
console.log(JSON.stringify(report, null, 2));
