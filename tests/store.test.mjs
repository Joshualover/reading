import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createStore, ValidationError, NotFoundError } from "../src/store.mjs";

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reading-store-"));
  const filePath = path.join(dir, "reading-data.json");
  return { dir, filePath, store: createStore(filePath) };
}

test("addBook and recordProgress auto-transition statuses, support note-only logs, and clamp delta near 100%", async () => {
  const { store } = await makeTempStore();
  const book = await store.addBook(
    { title: "返璞归真", author: "C.S. 路易斯", category: "神学", unit: "percent", current: 0 },
    "2026-12-20T08:00:00.000Z"
  );
  assert.equal(book.status, "want");
  assert.equal(book.logs.length, 0);

  const reading = await store.recordProgress(
    book.id,
    { current: 95, note: "读到最后一章前" },
    "2026-12-22T08:00:00.000Z"
  );
  assert.equal(reading.status, "reading");
  assert.equal(reading.logs.length, 1);
  assert.equal(reading.logs[0].delta, 95);

  // Note-only update with unchanged progress creates delta: 0 log
  const noted = await store.recordProgress(
    book.id,
    { current: 95, note: "补充一句亮光" },
    "2026-12-23T08:00:00.000Z"
  );
  assert.equal(noted.logs.length, 2);
  assert.equal(noted.logs[0].delta, 0);
  assert.equal(noted.lastRecordedAt, "2026-12-23T08:00:00.000Z");

  // Unchanged progress with empty note is rejected
  await assert.rejects(() => store.recordProgress(book.id, { current: 95, note: "   " }), ValidationError);

  // Delta +10% from 95% clamps to 100% and completes
  const done = await store.recordProgress(book.id, { delta: 10 }, "2026-12-25T08:00:00.000Z");
  assert.equal(done.current, 100);
  assert.equal(done.status, "completed");
  assert.equal(done.completedAt, "2026-12-25T08:00:00.000Z");
  assert.equal(done.logs.length, 3);
  assert.equal(done.logs[0].delta, 5);

  // Adjusting a completed book back below total reopens it as reading
  const reopened = await store.recordProgress(book.id, { current: 80 }, "2026-12-25T09:00:00.000Z");
  assert.equal(reopened.status, "reading");
  assert.equal(reopened.completedAt, null);
});

test("concurrent recordProgress calls serialize cleanly without lost updates", async () => {
  const { store } = await makeTempStore();
  const book = await store.addBook({ title: "祷告的操练", unit: "chapter", total: 12, current: 2 });
  await Promise.all([
    store.recordProgress(book.id, { delta: 1 }),
    store.recordProgress(book.id, { delta: 1 }),
    store.recordProgress(book.id, { delta: 2 }),
  ]);
  const data = await store.getData();
  const updated = data.books[0];
  assert.equal(updated.current, 6);
  assert.equal(updated.logs.length, 4);
});

test("updateBook clamps current when total shrinks, supports paused status, and throws NotFoundError", async () => {
  const { store } = await makeTempStore();
  const book = await store.addBook({ title: "天路历程", unit: "page", total: 280, current: 150 });
  const shrunk = await store.updateBook(book.id, { total: 120, status: "paused" });
  assert.equal(shrunk.current, 120);
  assert.equal(shrunk.status, "paused");

  await assert.rejects(() => store.updateBook("missing-id", { title: "不存在" }), NotFoundError);
});

test("deleteLog removes footprint without rolling back current progress", async () => {
  const { store } = await makeTempStore();
  const book = await store.addBook({ title: "圣洁", unit: "page", total: 200, current: 20 }, "2026-12-20T08:00:00.000Z");
  const after = await store.recordProgress(book.id, { current: 50 }, "2026-12-21T08:00:00.000Z");
  const cleaned = await store.deleteLog(book.id, after.logs[0].id);
  assert.equal(cleaned.current, 50);
  assert.equal(cleaned.logs.length, 1);
  assert.equal(cleaned.lastRecordedAt, "2026-12-20T08:00:00.000Z");
});

test("importData rejects malformed backup without overwriting existing disk file and imports valid backup", async () => {
  const { store, filePath } = await makeTempStore();
  await store.addBook({ title: "天路历程", unit: "page", total: 280, current: 10 });
  await assert.rejects(() => store.importData({ version: 1, books: [{ title: "" }] }), ValidationError);
  const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
  assert.equal(raw.books.length, 1);
  assert.equal(raw.books[0].title, "天路历程");

  const exported = await store.getData();
  exported.books[0].title = "天路历程（修订版）";
  const reimported = await store.importData(exported);
  assert.equal(reimported.books[0].title, "天路历程（修订版）");
});

test("updateBook snapshots historical log unit/total so export->import succeeds after unit or total changes", async () => {
  const { store } = await makeTempStore();
  const pageBook = await store.addBook({ title: "圣洁", unit: "page", total: 240, current: 150 });
  const switchedToPct = await store.updateBook(pageBook.id, { unit: "percent" });
  assert.equal(switchedToPct.logs[0].unit, "page");
  assert.equal(switchedToPct.logs[0].total, 240);

  const pctBook = await store.addBook({ title: "返璞归真", unit: "percent", current: 42.5 });
  await store.updateBook(pctBook.id, { unit: "chapter", total: 12 });

  const shrinkBook = await store.addBook({ title: "天路历程", unit: "page", total: 240, current: 180 });
  await store.updateBook(shrinkBook.id, { total: 120 });

  const snapshot = await store.getData();
  const roundTripped = await store.importData(snapshot);
  assert.equal(roundTripped.books.length, 3);
});

test("importData sorts chronological logs newest-first and updateBook sets startedAt on want->reading", async () => {
  const { store } = await makeTempStore();
  const imported = await store.importData({
    version: 1,
    books: [
      {
        id: "b1",
        title: "祷告的操练",
        unit: "chapter",
        total: 12,
        current: 5,
        status: "reading",
        createdAt: "2026-12-18T08:00:00.000Z",
        updatedAt: "2026-12-24T08:00:00.000Z",
        lastRecordedAt: "2026-12-24T08:00:00.000Z",
        logs: [
          { id: "old", fromValue: 0, toValue: 2, delta: 2, note: "旧记录", recordedAt: "2026-12-20T08:00:00.000Z" },
          { id: "new", fromValue: 2, toValue: 5, delta: 3, note: "最新记录", recordedAt: "2026-12-24T08:00:00.000Z" },
        ],
      },
    ],
  });
  assert.equal(imported.books[0].logs[0].id, "new");

  const wish = await store.addBook({ title: "认识神", unit: "chapter", total: 22, current: 0 }, "2026-12-10T08:00:00.000Z");
  const started = await store.updateBook(wish.id, { status: "reading" }, "2026-12-25T08:00:00.000Z");
  assert.equal(started.startedAt, "2026-12-25T08:00:00.000Z");

  // Whitespace current with a note keeps current instead of coercing to 0
  const progressed = await store.recordProgress(wish.id, { current: 8 }, "2026-12-25T08:30:00.000Z");
  const noteOnly = await store.recordProgress(wish.id, { current: "   ", note: "第八章亮光" }, "2026-12-25T09:00:00.000Z");
  assert.equal(noteOnly.current, 8);
  await assert.rejects(() => store.recordProgress(wish.id, { current: "   " }), ValidationError);
});

test("store persists, updates, clears, imports, and backfills book cover while rejecting unsafe cover URLs", async () => {
  const { store, filePath } = await makeTempStore();
  const dataUrl =
    "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  const created = await store.addBook({
    title: "返璞归真",
    unit: "percent",
    cover: dataUrl,
  });
  assert.equal(created.cover, dataUrl);

  // Partial update without cover keeps existing cover
  const kept = await store.updateBook(created.id, { author: "C.S. 路易斯" });
  assert.equal(kept.cover, dataUrl);

  // Explicit empty cover clears it
  const cleared = await store.updateBook(created.id, { cover: "" });
  assert.equal(cleared.cover, "");

  // Reject unsafe cover protocol
  await assert.rejects(() => store.updateBook(created.id, { cover: "javascript:alert(1)" }), ValidationError);

  // Legacy disk file without cover property defaults cleanly to ""
  const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
  delete raw.books[0].cover;
  await fs.writeFile(filePath, JSON.stringify(raw));
  const reloaded = await store.getData();
  assert.equal(reloaded.books[0].cover, "");

  // importData validates cover and rejects unsafe cover without overwriting
  await assert.rejects(
    () =>
      store.importData({
        version: 1,
        books: [{ id: "bad", title: "坏封面", unit: "percent", total: 100, current: 0, status: "want", cover: "javascript:evil()" }],
      }),
    ValidationError
  );
});

