import test from "node:test";
import assert from "node:assert/strict";
import {
  STATUS_LABELS,
  filterAndSortBooks,
  formatFootprintDelta,
  formatQuickStepLabel,
  escapeHtml,
} from "../public/ui-helpers.mjs";

test("filterAndSortBooks filters by status and search query across title, author, category", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  const books = [
    {
      id: "1",
      title: "返璞归真",
      author: "路易斯",
      category: "神学",
      status: "reading",
      lastRecordedAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    },
    {
      id: "2",
      title: "祷告的操练",
      author: "傅士德",
      category: "灵修",
      status: "reading",
      lastRecordedAt: "2026-12-25T01:00:00.000Z",
      updatedAt: "2026-12-25T01:00:00.000Z",
    },
    {
      id: "3",
      title: "天路历程",
      author: "本仁约翰",
      category: "传记",
      status: "want",
      updatedAt: "2026-12-24T00:00:00.000Z",
    },
  ];
  assert.deepEqual(
    filterAndSortBooks(books, { statusFilter: "reading", query: "灵修", reminderDays: 3, nowDate: now }).map(
      (b) => b.id
    ),
    ["2"]
  );
  assert.deepEqual(
    filterAndSortBooks(books, { statusFilter: "all", query: "", reminderDays: 3, nowDate: now }).map((b) => b.id),
    ["1", "2", "3"]
  );
});

test("formatFootprintDelta, formatQuickStepLabel, STATUS_LABELS, and escapeHtml format accurately and safely", () => {
  assert.equal(STATUS_LABELS.paused, "暂搁");
  assert.equal(formatQuickStepLabel("percent", 5), "+5%");
  assert.equal(formatQuickStepLabel("page", 10), "+10 页");
  assert.equal(formatQuickStepLabel("chapter", 1), "+1 章");

  assert.equal(formatFootprintDelta("percent", { fromValue: 32, toValue: 45, delta: 13 }), "32% → 45% (+13%)");
  assert.equal(formatFootprintDelta("page", { fromValue: 50, toValue: 80, delta: 30 }), "50 页 → 80 页 (+30 页)");
  assert.equal(formatFootprintDelta("chapter", { fromValue: 6, toValue: 6, delta: 0 }), "第 6 章 · 批注");
  assert.equal(formatFootprintDelta("chapter", { fromValue: 8, toValue: 6, delta: -2 }), "第 8 章 → 第 6 章 (-2 章)");

  assert.equal(escapeHtml('<约翰福音 15:5> & "葡萄树"'), "&lt;约翰福音 15:5&gt; &amp; &quot;葡萄树&quot;");
});
