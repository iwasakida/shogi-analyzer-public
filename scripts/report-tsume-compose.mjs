// node scripts/report-tsume-compose.mjs [directory [fromISO toISO]]
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function summarizeStage(report, event) {
  const key = `${event.pipelineVersion || 'unknown'}:${event.strategyVersion ? event.strategyVersion + ":" : ""}${event.ply || 'unknown'}`;
  const row = (report.groups[key] ||= { stages: {}, generation: {}, reasons: {}, solverMs: 0, solverNodes: 0, publicationMs: 0 });
  row.stages[event.stage] = (row.stages[event.stage] || 0) + 1;
  const reason = value => { if (value) row.reasons[value] = (row.reasons[value] || 0) + 1; };
  if (event.stage === 'phase-summary') for (const [name, value] of Object.entries(event.stats || {})) row.generation[name] = (row.generation[name] || 0) + value;
  if (event.stage === 'quality-selection') for (const [name, count] of Object.entries(event.exclusions || {})) row.reasons[`selection:${name}`] = (row.reasons[`selection:${name}`] || 0) + count;
  if (event.stage === 'finalize') {
    reason(`finalize:${event.status}`);
    for (const diagnostic of event.diagnostics || []) {
      reason(`${diagnostic.stage}:${diagnostic.reason || diagnostic.status}`);
      if (diagnostic.stage === 'solver') { row.solverMs += diagnostic.ms || 0; row.solverNodes += diagnostic.nodes || 0; }
    }
  }
  if (event.stage === 'publication-verification') {
    row.publicationMs += event.ms || 0;
    reason(`publication:${event.status}`);
    for (const value of [...(event.failures || []), ...(event.pending || [])]) reason(`publication:${value}`);
  }
}
export async function reportStages(directory, { from = -Infinity, to = Infinity } = {}) {
  const report = { directory, files: 0, events: 0, malformedLines: 0, groups: {} };
  const review = { decisions: {}, outcomes: {}, composeMs: 0, reviewMs: 0, recheckMs: 0 };
  const openReviews = new Set();
  let timed = false;
  for (const name of (await readdir(directory)).filter(name => name.endsWith('.jsonl')).sort()) {
    report.files++;
    const lines = createInterface({ input: createReadStream(join(directory, name)), crlfDelay: Infinity });
    for await (const line of lines) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line), at = Date.parse(event.at);
        const bucket = { "compose-time": "composeMs", "review-end": "reviewMs", "recheck-time": "recheckMs" }[event.stage];
        const started = Date.parse(event.startedAt);
        if (bucket && Number.isFinite(started) && Number.isFinite(at)) {
          const overlap = Math.min(to, at) - Math.max(from, started);
          if (overlap > 0) { timed = true; review[bucket] += overlap; }
        }
        if (at < to && event.reviewId) {
          if (event.stage === "review-start" && at >= from) openReviews.add(event.reviewId);
          if (event.stage === "review-end") openReviews.delete(event.reviewId);
        }
        if (at < from || at >= to) continue;
        summarizeStage(report, event); report.events++;
        if (event.stage === "review-decision") {
          const key = !event.due ? "not-due" : event.nextReview ? "selected" : "no-candidate";
          review.decisions[key] = (review.decisions[key] || 0) + 1;
        } else if (event.stage === "review-end") {
          review.outcomes[event.outcome] = (review.outcomes[event.outcome] || 0) + 1;
        }
      }
      catch { report.malformedLines++; }
    }
  }
  const total = review.composeMs + review.reviewMs;
  report.review = { ...review, unfinishedAtEnd: openReviews.size, timed,
    shareOfComposeAndReview: total ? review.reviewMs / total : null,
    shareOfLocalWork: timed ? review.reviewMs / Math.max(1, total + review.recheckMs) : null };
  return report;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , directory = '.data/tsume-compose/stages', from, to] = process.argv;
    const bounds = from || to ? { from: Date.parse(from), to: Date.parse(to) } : {};
    if ((from || to) && !(bounds.from < bounds.to)) throw new Error("Expected a start and end time in ISO 8601 format.");
    console.log(JSON.stringify(await reportStages(directory, bounds), null, 2));
  }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
