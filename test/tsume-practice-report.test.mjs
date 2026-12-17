import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { createTsumeStore } from "../lib/tsume-store.mjs";
import { buildTsumePracticeReport } from "../lib/tsume-practice-report.mjs";

test("練習レポートは過去の結果と新しい挑戦を集計し、利用者別に保存・復元する", t => {
  const dir = mkdtempSync(join(tmpdir(), "shogi-practice-report-"));
  const shared = join(dir, "problems.sqlite");
  const ownerFile = join(dir, "owner.sqlite");
  const owner = createTsumeStore(shared, { progressFile: ownerFile, viewerId: "owner" });
  const guest = createTsumeStore(shared, { progressFile: join(dir, "guest.sqlite"), viewerId: "guest", restoreSharedProblems: false });
  t.after(() => { guest.close(); owner.close(); rmSync(dir, { recursive: true, force: true }); });

  const one = owner.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1", matePly: 1, sourceType: "public" });
  const three = owner.upsertProblem({ sfen: "l2g4l/1ks6/1p1g2Bpp/p1pps4/4p+r1Pn/P2P2P1K/B2S3gP/4G4/L1R5L w S3N5Pp 108", matePly: 3, sourceType: "public" });
  const privateProblem = owner.upsertProblem({ sfen: "4k1l2/1+R2b4/4p1n2/p1p1spp1L/1n6p/P1PSPP+b2/3P1nN1P/3G2GL1/L4KS+r1 b GPgs5p 117", matePly: 5, sourceType: "history", ownerId: "owner" });
  owner.updateProgress(one.id, { status: "correct", attempt: true, elapsedMs: 1200 });
  owner.updateProgress(three.id, { status: "wrong", attempt: true, elapsedMs: 1000 });
  owner.updateProgress(three.id, { status: "correct", attempt: true, elapsedMs: 3400 });
  const db = new Database(ownerFile);
  db.prepare("UPDATE tsume_progress SET updated_at=?").run(new Date(Date.now() - 60 * 86_400_000).toISOString());
  db.close();

  const submit = (store, problem, id, status, elapsedMs) => store.updateProgress(problem.id, {
    status, attempt: true, elapsedMs, practiceAttempt: { id, status, elapsedMs },
  });
  submit(owner, one, "first", "correct", 2800);
  submit(owner, one, "first", "wrong", 5000);
  submit(owner, one, "second", "wrong", 3500);
  assert.equal(submit(guest, privateProblem, "first", "correct", 900), null);
  assert.deepEqual(guest.practiceReport().all, []);
  submit(guest, one, "first", "correct", 600);
  assert.deepEqual(guest.practiceReport().all, [{ matePly: 1, attempts: 1, correct: 1, timed: 1, totalMs: 600, legacy: 0 }]);

  const report = owner.practiceReport();
  assert.deepEqual(report.all, [
    { matePly: 1, attempts: 3, correct: 2, timed: 2, totalMs: 4000, legacy: 1 },
    { matePly: 3, attempts: 1, correct: 1, timed: 0, totalMs: 0, legacy: 1 },
  ]);
  assert.deepEqual(report[30], [{ matePly: 1, attempts: 2, correct: 1, timed: 1, totalMs: 2800, legacy: 0 }]);
  assert.deepEqual(report[90], report.all);
  const backup = owner.exportData();
  owner.importData(backup);
  assert.deepEqual(owner.practiceReport(), report);
  const beforeSkip = owner.get(three.id);
  owner.updateProgress(three.id, { practiceAttempt: { id: "skip", status: "wrong", outcome: "skipped" } });
  assert.deepEqual(owner.get(three.id), beforeSkip);
  assert.deepEqual(owner.practiceReport(), report);
  assert.equal(owner.practiceReportDetails("Asia/Tokyo").periods.all.summary.outcomes.skipped, 1);
  const { practiceAttempts, ...oldBackup } = backup;
  owner.importData(oldBackup);
  assert.equal(owner.practiceReport().all[0].legacy, 1);
  assert.equal(practiceAttempts.length, 4);
});

test("週ごとの推移は端末の時刻を使い、見送りと旧履歴は初回正解率に含めない", () => {
  const now = Date.parse("2026-12-07T06:00:00Z");
  const row = (problemId, outcome, answeredAt, elapsedMs = null, legacy = 0) => ({
    problemId, outcome, answeredAt, elapsedMs, legacy, status: outcome === "correct" ? "correct" : "wrong", matePly: 3,
  });
  const rows = [
    row("old", null, "2026-10-01T12:00:00Z", null, 1),
    row("first", "skipped", "2026-12-06T14:30:00Z"),
    row("first", "correct", "2026-12-06T15:30:00Z", 3000),
    row("second", "hint", "2026-12-06T16:00:00Z"),
    row("second", "correct", "2026-12-06T17:00:00Z", 9000),
    row("old", "correct", "2026-12-06T18:00:00Z", 12000),
  ];
  const recent = buildTsumePracticeReport(rows, "Asia/Tokyo", now)[30];
  assert.equal(recent.activeDays, 1);
  assert.equal(recent.summary.attempts, 4);
  assert.equal(recent.summary.averageMs, 8000);
  assert.equal(recent.summary.medianMs, 9000);
  assert.equal(recent.summary.outcomes.skipped, 1);
  assert.equal(recent.summary.firstAttempts, 2);
  assert.equal(recent.summary.firstCorrect, 1);
  assert.deepEqual(recent.trend.buckets.at(-1), { day: "2026-12-07", endDay: "2026-12-07", attempts: 4, correct: 3, medianMs: 9000, timed: 3 });
  assert.equal(recent.trend.buckets.at(-2).endDay, "2026-12-06");
  assert.equal(buildTsumePracticeReport(rows, "UTC", now)[30].trend.buckets.at(-1).attempts, 0);
});

test("旧版に保存した不正解を内訳不明として引き継ぐ", t => {
  const dir = mkdtempSync(join(tmpdir(), "shogi-old-practice-report-"));
  const shared = join(dir, "problems.sqlite");
  const file = join(dir, "progress.sqlite");
  const oldStore = createTsumeStore(shared, { progressFile: file, viewerId: "owner" });
  const problem = oldStore.upsertProblem({ sfen: "3lkl3/3p1p3/4G4/9/9/9/9/9/4K4 b R 1", matePly: 1,
    sourceType: "public", verifiedStatus: "provider-trusted" });
  oldStore.updateProgress(problem.id, { status: "wrong", practiceAttempt: { id: "old", status: "wrong" } });
  oldStore.close();
  const db = new Database(file);
  db.exec("ALTER TABLE tsume_practice_attempts DROP COLUMN outcome");
  db.exec("ALTER TABLE tsume_practice_attempts DROP COLUMN source_type");
  db.close();

  const store = createTsumeStore(shared, { progressFile: file, viewerId: "owner" });
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const original = store.practiceReportDetails("Asia/Tokyo", { source: "practical" });
  assert.equal(original.review[0].outcome, "unknown");
  assert.equal(original.periods.all.summary.attempts, 1);
  store.updateProgress(problem.id, { status: "wrong", practiceAttempt: { id: "new", status: "wrong", outcome: "answer" } });
  const report = store.practiceReportDetails("Asia/Tokyo");
  assert.equal(report.periods.all.summary.outcomes.unknown, 1);
  assert.equal(report.periods.all.summary.outcomes.answer, 1);
  assert.equal(report.review[0].outcome, "answer");
});

test("出題元を絞り込み、13手以上の回数・正解率・解答時間をまとめる", () => {
  const answeredAt = "2026-12-06T12:00:00Z";
  const now = Date.parse("2026-12-07T06:00:00Z");
  const row = (problemId, matePly, sourceType, status, elapsedMs) => ({
    problemId, matePly, sourceType, status, elapsedMs, answeredAt, legacy: 0,
  });
  const rows = [
    row("a", 13, "classic", "correct", 3000), row("b", 37, "composed", "correct", 9000),
    row("c", 17, "classic", "wrong", null), row("d", 13, "history", "wrong", null),
    row("e", 11, "public", "correct", 1000), row("f", 17, null, "wrong", null),
  ];
  const all = buildTsumePracticeReport(rows, "Asia/Tokyo", now).all;
  assert.deepEqual(all.byMatePly.map(({ matePly, attempts }) => ({ matePly, attempts })), [{ matePly: 11, attempts: 1 }, { matePly: 13, attempts: 5 }]);
  const tsume = buildTsumePracticeReport(rows, "Asia/Tokyo", now, { source: "tsume", matePly: "13" }).all;
  assert.equal(tsume.summary.attempts, 3);
  assert.equal(tsume.summary.correct, 2);
  assert.equal(tsume.summary.averageMs, 6000);
  assert.equal(tsume.trend.buckets.find(bucket => bucket.attempts > 0).correct, 2);
  const practical = buildTsumePracticeReport(rows, "Asia/Tokyo", now, { source: "practical", matePly: "13" }).all;
  assert.equal(practical.summary.attempts, 1);
  assert.equal(practical.summary.correct, 0);
  const multiple = buildTsumePracticeReport(rows, "Asia/Tokyo", now, { source: ["practical", "tsume"], matePly: ["11", "13"] }).all;
  assert.equal(multiple.summary.attempts, 5);
  assert.equal(multiple.summary.correct, 3);
});

test("全期間の折れ線には古い挑戦も入り、期間に応じて集計の単位が変わる", () => {
  const now = Date.parse("2026-12-07T06:00:00Z");
  const attempt = (problemId, answeredAt) => ({ problemId, answeredAt, matePly: 1, status: "correct", outcome: "correct", elapsedMs: 1000, legacy: 0 });
  const latest = attempt("latest", "2026-12-06T12:00:00Z");
  for (const [unit, answeredAt, firstBucket, firstEndDay] of [
    ["week", "2026-11-01T12:00:00Z", "2026-10-26", "2026-11-01"],
    ["month", "2026-01-03T12:00:00Z", "2026-01-01", "2026-01-31"],
    ["quarter", "2025-02-04T12:00:00Z", "2025-01-01", "2025-03-31"],
    ["year", "2022-03-01T12:00:00Z", "2022-01-01", "2022-12-31"],
  ]) {
    const { trend } = buildTsumePracticeReport([attempt("early", answeredAt), latest], "Asia/Tokyo", now).all;
    assert.equal(trend.unit, unit);
    assert.equal(trend.buckets[0].day, firstBucket);
    assert.equal(trend.buckets[0].endDay, firstEndDay);
    assert.equal(trend.buckets.at(-1).endDay, "2026-12-07");
    assert.equal(trend.buckets[0].attempts, 1);
    assert.equal(trend.buckets.reduce((sum, bucket) => sum + bucket.attempts, 0), 2);
  }
});
