import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createStore } from "../src/store.mjs";
import { createAppServer } from "../src/server.mjs";

async function startTestServer() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reading-srv-"));
  const publicDir = path.join(dir, "public");
  await fs.mkdir(publicDir);
  await fs.writeFile(path.join(publicDir, "index.html"), "<!doctype html><title>Reading</title>");
  await fs.writeFile(path.join(dir, "secret.txt"), "top-secret");
  const store = createStore(path.join(dir, "reading-data.json"));
  const server = createAppServer({ store, publicDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

test("REST API lifecycle: create, patch, progress, delete log, delete book, import validation, and static security", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const htmlRes = await fetch(`${srv.baseUrl}/`);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get("content-type") || "", /text\/html/);

  // Path traversal attempt must not leak parent directory file
  const traversalRes = await fetch(`${srv.baseUrl}/..%2fsecret.txt`);
  assert.equal(traversalRes.status, 404);

  // Invalid JSON returns 400
  const badJsonRes = await fetch(`${srv.baseUrl}/api/books`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  assert.equal(badJsonRes.status, 400);

  // Create book
  const createRes = await fetch(`${srv.baseUrl}/api/books`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "认识神", author: "巴刻", unit: "chapter", total: 22, current: 1 }),
  });
  assert.equal(createRes.status, 201);
  const { book } = await createRes.json();
  assert.equal(book.status, "reading");

  // Patch book metadata
  const patchRes = await fetch(`${srv.baseUrl}/api/books/${book.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category: "神学" }),
  });
  assert.equal(patchRes.status, 200);
  assert.equal((await patchRes.json()).book.category, "神学");

  // Record progress
  const progRes = await fetch(`${srv.baseUrl}/api/books/${book.id}/progress`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delta: 2, note: "第三章读毕" }),
  });
  assert.equal(progRes.status, 200);
  const updated = (await progRes.json()).book;
  assert.equal(updated.current, 3);
  assert.equal(updated.logs.length, 2);
  assert.equal(updated.logs[0].note, "第三章读毕");

  // Delete single log
  const delLogRes = await fetch(`${srv.baseUrl}/api/books/${book.id}/logs/${updated.logs[0].id}`, {
    method: "DELETE",
  });
  assert.equal(delLogRes.status, 200);
  assert.equal((await delLogRes.json()).book.logs.length, 1);

  // Reject malformed import without wiping existing data
  const badImport = await fetch(`${srv.baseUrl}/api/data/import`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invalid: true }),
  });
  assert.equal(badImport.status, 400);

  const checkRes = await fetch(`${srv.baseUrl}/api/data`);
  const data = await checkRes.json();
  assert.equal(data.books.length, 1);
  assert.equal(data.books[0].current, 3);

  // Delete book
  const delBookRes = await fetch(`${srv.baseUrl}/api/books/${book.id}`, { method: "DELETE" });
  assert.equal(delBookRes.status, 200);
  const afterDel = await (await fetch(`${srv.baseUrl}/api/data`)).json();
  assert.equal(afterDel.books.length, 0);

  // Multi-cover backup payload > 1MB (e.g. ~1.4MB) imports cleanly under 8MB cap
  const sampleCover = `data:image/jpeg;base64,${"A".repeat(300 * 1024)}`;
  const multiBooks = Array.from({ length: 5 }, (_, idx) => ({
    id: `b-${idx}`,
    title: `属灵书籍 ${idx + 1}`,
    unit: "percent",
    total: 100,
    current: 20,
    status: "reading",
    cover: sampleCover,
    createdAt: "2026-12-25T08:00:00.000Z",
    updatedAt: "2026-12-25T08:00:00.000Z",
    logs: [],
  }));
  const largeImportRes = await fetch(`${srv.baseUrl}/api/data/import`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, settings: { reminderDays: 3 }, books: multiBooks }),
  });
  assert.equal(largeImportRes.status, 200);
  const afterLargeImport = await (await fetch(`${srv.baseUrl}/api/data`)).json();
  assert.equal(afterLargeImport.books[0].cover, sampleCover);

  // Unsafe cover over HTTP returns 400
  const unsafeCoverRes = await fetch(`${srv.baseUrl}/api/books`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "测试", unit: "percent", cover: "data:image/svg+xml;base64,PHN2Zz4=" }),
  });
  assert.equal(unsafeCoverRes.status, 400);
});
