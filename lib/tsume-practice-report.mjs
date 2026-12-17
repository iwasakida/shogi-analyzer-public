const dayMs = 86_400_000;
const knownOutcomes = new Set(["correct", "wrong", "hint", "answer", "analysis", "skipped"]);
const longMatePly = 13;
const matePlyGroup = matePly => Math.min(matePly, longMatePly);
const sourceGroups = { history: "practical", public: "practical", composed: "tsume", classic: "tsume" };

export function normalizePracticeReportFilters({ source, matePly } = {}) {
  return {
    sources: new Set([source].flat().filter(value => value === "practical" || value === "tsume")),
    matePlies: new Set([matePly].flat().map(Number).filter(ply => Number.isInteger(ply) && ply > 0 && ply <= longMatePly)),
  };
}

export function matchesPracticeReportFilters(record, filters) {
  return (!filters.sources.size || filters.sources.has(sourceGroups[record.sourceType]))
    && (!filters.matePlies.size || filters.matePlies.has(matePlyGroup(record.matePly)));
}
const monthStart = day => `${day.slice(0, 7)}-01`;
const yearStart = day => `${day.slice(0, 4)}-01-01`;
const quarterStart = day => {
  const month = Math.floor((Number(day.slice(5, 7)) - 1) / 3) * 3 + 1;
  return `${day.slice(0, 4)}-${String(month).padStart(2, "0")}-01`;
};
const monthIndex = day => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));
const weekStart = day => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
};
const bucketStarts = { week: weekStart, month: monthStart, quarter: quarterStart, year: yearStart };
const monthsInBucket = { month: 1, quarter: 3, year: 12 };
const nextBucket = (day, unit) => {
  const date = new Date(`${day}T00:00:00Z`);
  if (unit === "week") date.setUTCDate(date.getUTCDate() + 7);
  else date.setUTCMonth(date.getUTCMonth() + monthsInBucket[unit]);
  return date.toISOString().slice(0, 10);
};

function allTimeTrendUnit(firstDay, today) {
  const weeks = (Date.parse(weekStart(today)) - Date.parse(weekStart(firstDay))) / (7 * dayMs);
  if (weeks < 12) return "week";
  const months = monthIndex(today) - monthIndex(firstDay);
  if (months < 12) return "month";
  if (months < 36) return "quarter";
  return "year";
}

function dateFormatter(timeZone) {
  try { return new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }); }
  catch { return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }); }
}

function summarize(records) {
  const outcomes = { correct: 0, wrong: 0, hint: 0, answer: 0, analysis: 0, skipped: 0, unknown: 0 };
  const durations = [];
  let legacy = 0, firstAttempts = 0, firstCorrect = 0;
  for (const record of records) {
    outcomes[record.outcome]++;
    if (record.outcome === "correct" && Number.isFinite(record.elapsedMs)) durations.push(record.elapsedMs);
    legacy += record.legacy;
    if (record.first) {
      firstAttempts++;
      if (record.outcome === "correct") firstCorrect++;
    }
  }
  durations.sort((a, b) => a - b);
  const timed = durations.length;
  const center = Math.floor(timed / 2);
  return {
    attempts: records.length - outcomes.skipped, correct: outcomes.correct, outcomes, timed, legacy, firstAttempts, firstCorrect,
    averageMs: timed ? durations.reduce((sum, value) => sum + value, 0) / timed : null,
    medianMs: timed ? (durations[center] + durations[Math.floor((timed - 1) / 2)]) / 2 : null,
  };
}

function groupBy(records, keyFor) {
  const groups = new Map();
  for (const record of records) {
    const key = keyFor(record);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return groups;
}

export function buildTsumePracticeReport(rows, timeZone, now = Date.now(), options) {
  const date = dateFormatter(timeZone || "Asia/Tokyo");
  const today = date.format(now);
  const filters = normalizePracticeReportFilters(options);
  const seen = new Set();
  const records = rows.flatMap(row => {
    const timestamp = Date.parse(row.answeredAt);
    if (!Number.isFinite(timestamp) || timestamp > now) return [];
    const outcome = knownOutcomes.has(row.outcome) ? row.outcome : row.status === "correct" ? "correct" : "unknown";
    const first = outcome !== "skipped" && !row.legacy && !seen.has(row.problemId);
    if (outcome !== "skipped") seen.add(row.problemId);
    if (!matchesPracticeReportFilters(row, filters)) return [];
    return [{ ...row, timestamp, day: date.format(timestamp), outcome, first }];
  });
  return Object.fromEntries([["all", Infinity], ["30", 30], ["90", 90], ["365", 365]].map(([period, days]) => {
    const selected = records.filter(row => row.timestamp >= now - days * dayMs);
    const graded = selected.filter(row => row.outcome !== "skipped");
    const byMatePly = Array.from(groupBy(selected, row => matePlyGroup(row.matePly)), ([matePly, group]) => ({ matePly, ...summarize(group) }))
      .sort((a, b) => a.matePly - b.matePly);
    const firstDay = period === "all" ? selected[0]?.day ?? today : date.format(now - days * dayMs);
    const unit = period === "all" ? allTimeTrendUnit(firstDay, today) : days === 365 ? "month" : "week";
    const bucketFor = bucketStarts[unit];
    const groups = groupBy(graded, row => bucketFor(row.day));
    const last = bucketFor(today);
    const trend = [];
    for (let day = bucketFor(firstDay); day <= last;) {
      const next = nextBucket(day, unit);
      const endDay = next > today ? today : new Date(Date.parse(next) - dayMs).toISOString().slice(0, 10);
      const { attempts, correct, medianMs, timed } = summarize(groups.get(day) ?? []);
      trend.push({ day, endDay, attempts, correct, medianMs, timed });
      day = next;
    }
    return [period, { summary: summarize(selected), byMatePly, activeDays: new Set(graded.map(row => row.day)).size, trend: { unit, buckets: trend } }];
  }));
}
