import test from "node:test";
import assert from "node:assert/strict";
import {
  STATUS_LABELS,
  filterAndSortBooks,
  formatFootprintDelta,
  formatQuickStepLabel,
  buildProgressPayload,
  buildBookPatch,
  getCoverFallbackText,
  computeCoverDimensions,
  shouldHandleCoverPaste,
  createCoverTaskGuard,
  escapeHtml,
} from "../public/ui-helpers.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

test("buildProgressPayload omits blank current input, and buildBookPatch omits unchanged status while preserving unit snapshot formatting", () => {
  assert.deepEqual(buildProgressPayload("", "只记一句亮光"), { note: "只记一句亮光" });
  assert.deepEqual(buildProgressPayload("   ", "只记一句亮光"), { note: "只记一句亮光" });
  assert.deepEqual(buildProgressPayload("45", "第三章"), { current: 45, note: "第三章" });

  const original = { id: "1", title: "圣洁", author: "莱尔", category: "神学", unit: "page", total: 240, status: "reading" };
  const patchUnchangedStatus = buildBookPatch(original, {
    title: "圣洁",
    author: "莱尔",
    category: "神学",
    unit: "page",
    total: "120",
    status: "reading",
  });
  assert.equal("status" in patchUnchangedStatus, false);
  assert.equal(patchUnchangedStatus.total, 120);

  const patchChangedStatus = buildBookPatch(original, {
    title: "圣洁",
    author: "莱尔",
    category: "神学",
    unit: "page",
    total: "120",
    status: "paused",
  });
  assert.equal(patchChangedStatus.status, "paused");

  // Historical log carrying its own unit snapshot renders with log.unit
  assert.equal(
    formatFootprintDelta("percent", { unit: "page", fromValue: 0, toValue: 150, delta: 150 }),
    "0 页 → 150 页 (+150 页)"
  );
});

test("getCoverFallbackText, computeCoverDimensions, and buildBookPatch cover handling work as expected", () => {
  assert.equal(getCoverFallbackText("《返璞归真》"), "返璞");
  assert.equal(getCoverFallbackText("  圣洁 "), "圣洁");
  assert.equal(getCoverFallbackText("A"), "A");
  assert.equal(getCoverFallbackText("《》"), "书");

  // Large image scales down preserving aspect ratio within 280x400
  assert.deepEqual(computeCoverDimensions(600, 900, 280, 400), { width: 267, height: 400 });
  // Small image is not upscaled
  assert.deepEqual(computeCoverDimensions(120, 180, 280, 400), { width: 120, height: 180 });

  const original = { id: "1", title: "圣洁", unit: "percent", total: 100, status: "reading", cover: "https://a.com/1.jpg" };
  const patchClear = buildBookPatch(original, {
    title: "圣洁",
    author: "",
    category: "",
    unit: "percent",
    status: "reading",
    cover: "",
  });
  assert.equal(patchClear.cover, "");
});

test("index.html keeps #f-cover-file outside #cover-dropzone to prevent click bubbling recursion", async () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const html = await fs.readFile(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const dropzoneMatch = html.match(/<div[^>]*id="cover-dropzone"[^>]*>([\s\S]*?)<\/div>/);
  assert.ok(dropzoneMatch, "cover-dropzone exists");
  assert.equal(
    dropzoneMatch[1].includes('id="f-cover-file"'),
    false,
    "#f-cover-file must not be nested inside #cover-dropzone"
  );
});

test("shouldHandleCoverPaste handles document-level paste when dialog is open without hijacking rich-text input paste", () => {
  // Screenshot paste (image only) works even when focus fell to BODY or an INPUT
  assert.equal(
    shouldHandleCoverPaste({ dialogOpen: true, itemTypes: ["image/png"], activeTagName: "BODY", isDropzoneFocused: false }),
    true
  );
  assert.equal(
    shouldHandleCoverPaste({ dialogOpen: true, itemTypes: ["image/png"], activeTagName: "INPUT", isDropzoneFocused: false }),
    true
  );
  // Rich copy carrying both text/plain and image/png inside a text INPUT lets normal text paste win
  assert.equal(
    shouldHandleCoverPaste({
      dialogOpen: true,
      itemTypes: ["text/plain", "image/png"],
      activeTagName: "INPUT",
      isDropzoneFocused: false,
    }),
    false
  );
  // Unless user explicitly focused the cover dropzone
  assert.equal(
    shouldHandleCoverPaste({
      dialogOpen: true,
      itemTypes: ["text/plain", "image/png"],
      activeTagName: "DIV",
      isDropzoneFocused: true,
    }),
    true
  );
  // Closed dialog never intercepts paste
  assert.equal(
    shouldHandleCoverPaste({ dialogOpen: false, itemTypes: ["image/png"], activeTagName: "BODY", isDropzoneFocused: false }),
    false
  );
});

test("createCoverTaskGuard invalidates stale async image compressions across cancel/reopen", () => {
  const guard = createCoverTaskGuard();
  const t1 = guard.begin();
  assert.equal(guard.isCurrent(t1), true);
  assert.equal(guard.isBusy(), true);

  guard.invalidate();
  assert.equal(guard.isCurrent(t1), false);
  assert.equal(guard.isBusy(), false);

  const t2 = guard.begin();
  const t3 = guard.begin();
  assert.equal(guard.isCurrent(t2), false);
  assert.equal(guard.isCurrent(t3), true);
  guard.finish(t3);
  assert.equal(guard.isBusy(), false);
});

