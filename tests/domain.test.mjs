import test from "node:test";
import assert from "node:assert/strict";
import {
  UNITS,
  STATUSES,
  normalizeProgress,
  computePercent,
  calendarDaysBetween,
  getReminderState,
  sortBooks,
  computeSummaryStats,
  getQuickSteps,
  formatProgressText,
  MAX_COVER_LENGTH,
  validateCover,
} from "../public/domain.mjs";

test("UNITS and STATUSES export expected constants", () => {
  assert.deepEqual(UNITS, ["percent", "page", "chapter"]);
  assert.deepEqual(STATUSES, ["want", "reading", "completed", "paused"]);
});

test("calendarDaysBetween counts local calendar day boundary across midnight", () => {
  const lateNight = "2026-12-24T15:30:00.000Z"; // 23:30 in Asia/Shanghai
  const nextMorning = new Date("2026-12-25T00:00:00.000Z"); // 08:00 next day in Asia/Shanghai
  assert.equal(calendarDaysBetween(lateNight, nextMorning, "Asia/Shanghai"), 1);
});

test("getReminderState labels today, recent, overdue for reading books and ignores paused/want/completed", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  assert.deepEqual(
    getReminderState({ status: "reading", lastRecordedAt: "2026-12-25T01:00:00.000Z" }, 3, now, "Asia/Shanghai"),
    { kind: "today", days: 0, label: "今日已记" }
  );
  assert.deepEqual(
    getReminderState({ status: "reading", lastRecordedAt: "2026-12-24T08:00:00.000Z" }, 3, now, "Asia/Shanghai"),
    { kind: "recent", days: 1, label: "昨天记录" }
  );
  assert.deepEqual(
    getReminderState({ status: "reading", lastRecordedAt: "2026-12-23T08:00:00.000Z" }, 3, now, "Asia/Shanghai"),
    { kind: "recent", days: 2, label: "2 天前记录" }
  );
  assert.deepEqual(
    getReminderState({ status: "reading", lastRecordedAt: "2026-12-21T08:00:00.000Z" }, 3, now, "Asia/Shanghai"),
    { kind: "overdue", days: 4, label: "4 天未记 · 记得接上" }
  );
  assert.equal(
    getReminderState({ status: "paused", lastRecordedAt: "2026-12-01T08:00:00.000Z" }, 3, now, "Asia/Shanghai").kind,
    "none"
  );
});

test("sortBooks surfaces overdue reading books first, then active reading, want, paused, completed", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  const books = [
    { id: "done", status: "completed", updatedAt: "2026-12-25T03:00:00.000Z", completedAt: "2026-12-25T03:00:00.000Z" },
    { id: "paused", status: "paused", updatedAt: "2026-12-25T02:00:00.000Z" },
    { id: "today", status: "reading", lastRecordedAt: "2026-12-25T01:00:00.000Z", updatedAt: "2026-12-25T01:00:00.000Z" },
    { id: "overdue", status: "reading", lastRecordedAt: "2026-12-20T01:00:00.000Z", updatedAt: "2026-12-20T01:00:00.000Z" },
    { id: "want", status: "want", updatedAt: "2026-12-24T01:00:00.000Z" },
  ];
  assert.deepEqual(
    sortBooks(books, 3, now, "Asia/Shanghai").map((b) => b.id),
    ["overdue", "today", "want", "paused", "done"]
  );
});

test("normalizeProgress, formatProgressText, getQuickSteps, and computeSummaryStats match spec", () => {
  assert.equal(normalizeProgress("percent", 42.56, 100), 42.6);
  assert.equal(normalizeProgress("chapter", 6, 12), 6);
  assert.throws(() => normalizeProgress("page", 250, 240), RangeError);
  assert.throws(() => normalizeProgress("page", -1, 240), RangeError);
  assert.throws(() => normalizeProgress("chapter", 1.5, 12), RangeError);
  assert.equal(formatProgressText({ unit: "page", current: 86, total: 240 }), "86 / 240 页 (36%)");
  assert.equal(formatProgressText({ unit: "chapter", current: 6, total: 12 }), "第 6 / 12 章 (50%)");
  assert.equal(formatProgressText({ unit: "percent", current: 45, total: 100 }), "45%");
  assert.deepEqual(getQuickSteps("percent"), [5, 10]);
  assert.deepEqual(getQuickSteps("page"), [10, 25]);
  assert.deepEqual(getQuickSteps("chapter"), [1, 2]);
  assert.equal(computePercent(6, 12), 50);

  const now = new Date("2026-12-25T04:00:00.000Z");
  const summary = computeSummaryStats(
    [
      {
        status: "reading",
        lastRecordedAt: "2026-12-20T01:00:00.000Z",
        logs: [{ recordedAt: "2026-12-20T01:00:00.000Z" }],
      },
      {
        status: "completed",
        logs: [{ recordedAt: "2026-12-10T01:00:00.000Z" }],
      },
    ],
    3,
    now,
    "Asia/Shanghai"
  );
  assert.equal(summary.readingCount, 1);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.completedCount, 1);
  assert.equal(summary.weeklyLogsCount, 1);
});

test("normalizeProgress rejects whitespace-only string instead of coercing to 0", () => {
  assert.throws(() => normalizeProgress("page", "   ", 240), RangeError);
});

test("getReminderState uses startedAt before createdAt when a wishlist book starts reading", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  const newlyStarted = {
    status: "reading",
    createdAt: "2026-12-10T04:00:00.000Z",
    startedAt: "2026-12-25T02:00:00.000Z",
    lastRecordedAt: null,
  };
  assert.deepEqual(getReminderState(newlyStarted, 3, now, "Asia/Shanghai"), {
    kind: "today",
    days: 0,
    label: "今日已记",
  });
});

test("validateCover accepts empty, http(s), and safe image data URLs while rejecting unsafe protocols or >512KB strings", () => {
  assert.equal(validateCover(undefined), "");
  assert.equal(validateCover("   "), "");
  assert.equal(validateCover("https://example.com/cover.jpg"), "https://example.com/cover.jpg");
  const tinyPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  assert.equal(validateCover(tinyPng), tinyPng);

  assert.throws(() => validateCover("javascript:alert(1)"), RangeError);
  assert.throws(() => validateCover("data:text/html;base64,PHNjcmlwdD4="), RangeError);
  assert.throws(() => validateCover(`data:image/jpeg;base64,${"A".repeat(MAX_COVER_LENGTH)}`), RangeError);
});

