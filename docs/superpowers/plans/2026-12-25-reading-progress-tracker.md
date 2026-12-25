# 属灵阅读进度手账 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建一个零第三方依赖、数据落盘本地 JSON 的「温润书斋 · 双栏直改式」阅读进度网页应用，支持按百分比/页码/章节添加书籍、一秒快捷更新进度、自动留存阅读足迹，以及超过 3 天未记录的温和防忘提醒。

**Architecture:** 采用 Node.js v22 标准库（`node:http`、`node:fs/promises`、`node:crypto`、`node:test`）构建轻量本地服务与串行化原子 JSON 存储（`data/reading-data.json`）；前端采用零构建步骤的原生 ES Modules 单页应用，与后端共享纯函数领域模块 `public/domain.mjs`，确保进度换算、自然日防忘提醒与排序逻辑前后端完全一致。

**Tech Stack:** Node.js v22+ (ESM, `node:http`, `node:fs/promises`, `node:test`), HTML5, CSS3, Vanilla JavaScript (ES Modules).

**Spec:** `docs/superpowers/specs/2026-12-25-reading-progress-tracker-design.md`

## Global Constraints

- 运行环境为 macOS 本地 **Node.js >= 22.0.0**，**零第三方运行时 npm 依赖**（`package.json` 不含 `dependencies`）。
- 持久化文件路径为 `data/reading-data.json`，所有写入必须通过同目录临时文件 + `fs.rename` 原子替换完成。
- 计量单位限定为 `"percent" | "page" | "chapter"`；状态限定为 `"want" | "reading" | "completed" | "paused"`。
- 视觉与文案必须遵循「温润书斋」温和护眼基调（底色 `#FAF6EF`、主色 `#7C5C3E`、已记绿 `#257942`、提醒琥珀 `#B25E09`）；提醒徽章仅对 `status === "reading"` 生效，满 3 个本地自然日文案固定为 `N 天未记 · 记得接上`，当天固定为 `今日已记`，`paused` 书籍免打扰。
- 所有用户输入（书名、作者、分类、一句亮光备注，例如 `<约翰福音 15:5>`）必须按纯文本安全渲染，禁止未转义拼接 `innerHTML`。

## Review Focus

1. **临近读完时点击快捷步进按钮**（例如进度在 `95%` 时点击 `+10%`，或在 `235 / 240 页` 时点击 `+10 页`）：按 `delta` 步进应自动钳制到 `total` 并自动流转为 `"completed"`，而不是报“超出总页数”错误（见 Task 2）。
2. **连续快速点击快捷按钮**（50ms 内连点两次 `+5%`）：存储层必须串行化并发写入，确保最终进度累加 `+10%` 且保留两条足迹，绝不因并发读写覆盖或临时文件冲突丢数据（见 Task 2）。
3. **跨午夜的自然日提醒计算**（前一晚 `23:30` 记录进度，次日早上 `08:00` 打开页面）：按本地时区自然日计算应为 `1 天`（`昨天记录`）而非不足 24 小时的 `0 天`，满 3 个自然日准确触发 `3 天未记 · 记得接上`（见 Task 1）。
4. **导入损坏或结构非法的备份 JSON**：服务端必须拦截并返回 HTTP 400，且原有的 `data/reading-data.json` 数据毫发无损（见 Task 2、Task 3）。
5. **书名或亮光备注包含尖括号与引号**（如 `<约翰福音 15:5> & "葡萄树"`）：前端渲染时必须原样显示文本，绝不截断标签或触发脚本执行（见 Task 4）。

---

## File Structure

- `package.json` — ESM 配置、`npm start` / `npm run open` / `npm test` 脚本。
- `.gitignore` — 忽略 `data/`、`.superpowers/`、`.DS_Store`。
- `public/domain.mjs` — 前后端共享的纯函数领域逻辑（数值校验换算、自然日差值、防忘提醒计算、列表排序、统计概览、文案格式化）。
- `src/store.mjs` — 串行化原子 JSON 文件存储，封装书籍增删改、进度更新与足迹生成、足迹删除、备份校验导入。
- `src/server.mjs` — Node HTTP 静态资源与 REST API 服务（默认 `127.0.0.1:3210`，支持 `--open`）。
- `start.command` — macOS Finder 可双击启动并自动打开浏览器的脚本。
- `public/index.html` — 「温润书斋 · 双栏直改式」语义化页面骨架与新增/编辑 `<dialog>`。
- `public/styles.css` — 暖纸护眼主题、双栏响应式布局、书卡与时间线样式。
- `public/ui-helpers.mjs` — 纯文本安全 DOM 构造与卡片/足迹状态视图辅助函数（供浏览器与单测复用）。
- `public/app.mjs` — 前端状态管理、API 调用、行内一秒更新、滑块联动与 JSON 导入导出。
- `tests/domain.test.mjs`、`tests/store.test.mjs`、`tests/server.test.mjs`、`tests/ui.test.mjs` — 基于 `node:test` 的分层自动化测试。

---

### Task 1: 项目初始化与共享领域逻辑 (`public/domain.mjs`)

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `public/domain.mjs`
- Test: `tests/domain.test.mjs`

**Interfaces:**
- Produces (`public/domain.mjs`):
  - `UNITS = ["percent", "page", "chapter"]`
  - `STATUSES = ["want", "reading", "completed", "paused"]`
  - `normalizeProgress(unit, value, total)` -> `number`（非法时抛 `RangeError`；`percent` 保留最多 1 位小数，`page`/`chapter` 取整数）
  - `computePercent(current, total)` -> `number` (`0..100` 四舍五入整数)
  - `calendarDaysBetween(isoTimestamp, nowDate = new Date(), timeZone = undefined)` -> `number`
  - `getReminderState(book, reminderDays = 3, nowDate = new Date(), timeZone = undefined)` -> `{ kind: "none" | "today" | "recent" | "overdue", days: number, label: string }`
  - `sortBooks(books, reminderDays = 3, nowDate = new Date(), timeZone = undefined)` -> `Book[]`
  - `computeSummaryStats(books, reminderDays = 3, nowDate = new Date(), timeZone = undefined)` -> `{ readingCount, overdueCount, wantCount, completedCount, pausedCount, weeklyLogsCount }`
  - `getQuickSteps(unit)` -> `number[]` (`percent: [5, 10]`, `page: [10, 25]`, `chapter: [1, 2]`)
  - `formatProgressText(book)` -> `string`

- [ ] **Step 1: 初始化 Git 仓库（若未初始化）并创建 `package.json` 与 `.gitignore`**

`package.json` 设置 `"type": "module"`, `"scripts": { "start": "node src/server.mjs", "open": "node src/server.mjs --open", "test": "node --test" }`, `"engines": { "node": ">=22.0.0" }`。`.gitignore` 包含 `data/`、`.superpowers/`、`.DS_Store`。

- [ ] **Step 2: 编写 `tests/domain.test.mjs` 失败测试（含跨午夜自然日边界）**

```js
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeProgress,
  computePercent,
  calendarDaysBetween,
  getReminderState,
  sortBooks,
  computeSummaryStats,
  getQuickSteps,
  formatProgressText,
} from "../public/domain.mjs";

test("calendarDaysBetween counts local calendar day boundary across midnight", () => {
  const lateNight = "2026-12-24T15:30:00.000Z"; // 23:30 in Asia/Shanghai
  const nextMorning = new Date("2026-12-25T00:00:00.000Z"); // 08:00 next day in Asia/Shanghai
  assert.equal(calendarDaysBetween(lateNight, nextMorning, "Asia/Shanghai"), 1);
});

test("getReminderState labels today, recent, overdue for reading books and ignores paused", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  assert.deepEqual(
    getReminderState({ status: "reading", lastRecordedAt: "2026-12-25T01:00:00.000Z" }, 3, now, "Asia/Shanghai"),
    { kind: "today", days: 0, label: "今日已记" }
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
    { id: "today", status: "reading", lastRecordedAt: "2026-12-25T01:00:00.000Z", updatedAt: "2026-12-25T01:00:00.000Z" },
    { id: "overdue", status: "reading", lastRecordedAt: "2026-12-20T01:00:00.000Z", updatedAt: "2026-12-20T01:00:00.000Z" },
    { id: "want", status: "want", updatedAt: "2026-12-24T01:00:00.000Z" },
  ];
  assert.deepEqual(
    sortBooks(books, 3, now, "Asia/Shanghai").map((b) => b.id),
    ["overdue", "today", "want", "done"]
  );
});

test("normalizeProgress, formatProgressText, getQuickSteps, and computeSummaryStats match spec", () => {
  assert.equal(normalizeProgress("percent", 42.56, 100), 42.6);
  assert.equal(normalizeProgress("chapter", 6, 12), 6);
  assert.throws(() => normalizeProgress("page", 250, 240), RangeError);
  assert.equal(formatProgressText({ unit: "page", current: 86, total: 240 }), "86 / 240 页 (36%)");
  assert.equal(formatProgressText({ unit: "chapter", current: 6, total: 12 }), "第 6 / 12 章 (50%)");
  assert.equal(formatProgressText({ unit: "percent", current: 45, total: 100 }), "45%");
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
```

- [ ] **Step 3: 运行测试确认失败**

Run: `node --test tests/domain.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `public/domain.mjs`)

- [ ] **Step 4: 实现 `public/domain.mjs`**

用 `Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })` 提取本地日历 `YYYY-MM-DD` 再转为 UTC 零点毫秒差除以 `86400000`，确保跨时区与跨午夜计算精确无误。

- [ ] **Step 5: 运行测试确认全部通过并提交**

Run: `node --test tests/domain.test.mjs`
Expected: PASS

```bash
git add package.json .gitignore public/domain.mjs tests/domain.test.mjs docs/
git commit -m "feat: add project config and shared reading domain logic"
```

---

### Task 2: 原子 JSON 存储与阅读足迹引擎 (`src/store.mjs`)

**Files:**
- Create: `src/store.mjs`
- Test: `tests/store.test.mjs`

**Interfaces:**
- Consumes: `UNITS`, `STATUSES`, `normalizeProgress`, `computePercent` from `../public/domain.mjs`
- Produces (`src/store.mjs`):
  - `class ValidationError extends Error` (`statusCode = 400`)
  - `class NotFoundError extends Error` (`statusCode = 404`)
  - `createStore(filePath)` -> `{ getData(), addBook(input, nowIso?), updateBook(id, patch, nowIso?), recordProgress(id, input, nowIso?), deleteLog(bookId, logId, nowIso?), deleteBook(id), importData(payload) }`

- [ ] **Step 1: 编写 `tests/store.test.mjs` 失败测试（含步进钳制完成、并发写入串行化与非法导入保护）**

```js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createStore, ValidationError } from "../src/store.mjs";

async function makeTempStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "reading-store-"));
  return { dir, filePath: path.join(dir, "reading-data.json"), store: createStore(path.join(dir, "reading-data.json")) };
}

test("addBook and recordProgress auto-transition statuses and clamp delta near 100%", async () => {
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

  // Delta +10% from 95% clamps to 100% and completes
  const done = await store.recordProgress(book.id, { delta: 10 }, "2026-12-25T08:00:00.000Z");
  assert.equal(done.current, 100);
  assert.equal(done.status, "completed");
  assert.equal(done.completedAt, "2026-12-25T08:00:00.000Z");
  assert.equal(done.logs.length, 2);
  assert.equal(done.logs[0].delta, 5);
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
  assert.equal(updated.logs.length, 4); // 1 initial + 3 increments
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

test("importData rejects malformed backup without overwriting existing disk file", async () => {
  const { store, filePath } = await makeTempStore();
  await store.addBook({ title: "天路历程", unit: "page", total: 280, current: 10 });
  await assert.rejects(() => store.importData({ version: 1, books: [{ title: "" }] }), ValidationError);
  const raw = JSON.parse(await fs.readFile(filePath, "utf8"));
  assert.equal(raw.books.length, 1);
  assert.equal(raw.books[0].title, "天路历程");
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/store.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/store.mjs`)

- [ ] **Step 3: 实现 `src/store.mjs`**

使用内部 `let queue = Promise.resolve()` 包装所有写操作保证串行化；写入时生成 `${filePath}.${crypto.randomUUID()}.tmp` 写入格式化 JSON 后 `fs.rename` 覆盖 `filePath`。支持 `note` 单独提交（`delta: 0`）并拒绝进度与备注均未变化的空提交。

- [ ] **Step 4: 运行测试确认全部通过并提交**

Run: `node --test tests/store.test.mjs`
Expected: PASS

```bash
git add src/store.mjs tests/store.test.mjs
git commit -m "feat: add serialized atomic JSON store and footprint engine"
```

---

### Task 3: 本地 HTTP 服务、REST API 与启动脚本 (`src/server.mjs`, `start.command`)

**Files:**
- Create: `src/server.mjs`
- Create: `start.command`
- Test: `tests/server.test.mjs`

**Interfaces:**
- Consumes: `createStore`, `ValidationError`, `NotFoundError` from `./store.mjs`
- Produces (`src/server.mjs`):
  - `createAppServer({ store, publicDir })` -> `http.Server`
  - REST Endpoints:
    - `GET /api/data` -> `200 { version, settings, books }`
    - `POST /api/books` -> `201 { book }`
    - `PATCH /api/books/:id` -> `200 { book }`
    - `POST /api/books/:id/progress` -> `200 { book }`
    - `DELETE /api/books/:id/logs/:logId` -> `200 { book }`
    - `DELETE /api/books/:id` -> `200 { ok: true }`
    - `PUT /api/data/import` -> `200 { version, settings, books }`

- [ ] **Step 1: 编写 `tests/server.test.mjs` 失败测试**

```js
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
  const store = createStore(path.join(dir, "reading-data.json"));
  const server = createAppServer({ store, publicDir });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return { baseUrl: `http://127.0.0.1:${port}`, close: () => new Promise((r) => server.close(r)) };
}

test("REST API lifecycle: create book, update progress, delete log, reject bad import, serve static", async (t) => {
  const srv = await startTestServer();
  t.after(() => srv.close());

  const htmlRes = await fetch(`${srv.baseUrl}/`);
  assert.equal(htmlRes.status, 200);

  const createRes = await fetch(`${srv.baseUrl}/api/books`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "认识神", author: "巴刻", unit: "chapter", total: 22, current: 1 }),
  });
  assert.equal(createRes.status, 201);
  const { book } = await createRes.json();
  assert.equal(book.status, "reading");

  const progRes = await fetch(`${srv.baseUrl}/api/books/${book.id}/progress`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ delta: 2, note: "第三章读毕" }),
  });
  assert.equal(progRes.status, 200);
  const updated = (await progRes.json()).book;
  assert.equal(updated.current, 3);
  assert.equal(updated.logs[0].note, "第三章读毕");

  const badImport = await fetch(`${srv.baseUrl}/api/data/import`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ invalid: true }),
  });
  assert.equal(badImport.status, 400);

  const checkRes = await fetch(`${srv.baseUrl}/api/data`);
  const data = await checkRes.json();
  assert.equal(data.books[0].current, 3);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/server.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `src/server.mjs`)

- [ ] **Step 3: 实现 `src/server.mjs` 与可执行脚本 `start.command`**

`src/server.mjs` 校验静态文件路径始终位于 `publicDir` 内（阻止 `..` 路径穿越），在直接作为主模块运行时（`import.meta.url === pathToFileURL(process.argv[1]).href`）监听 `127.0.0.1:${process.env.PORT || 3210}`，若传入 `--open` 则在 macOS 下调用 `open` 打开该地址。`start.command` `cd` 到脚本所在目录并执行 `node src/server.mjs --open`，赋予 `chmod +x`。

- [ ] **Step 4: 运行全部测试确认通过并提交**

Run: `npm test`
Expected: PASS (domain + store + server suites)

```bash
git add src/server.mjs start.command tests/server.test.mjs
git commit -m "feat: add local HTTP API server and macOS launch script"
```

---

### Task 4: 「温润书斋」双栏直改前端界面 (`public/*`)

**Files:**
- Create: `public/index.html`
- Create: `public/styles.css`
- Create: `public/ui-helpers.mjs`
- Create: `public/app.mjs`
- Test: `tests/ui.test.mjs`

**Interfaces:**
- Consumes: `./domain.mjs` 与 Task 3 的 `/api/*` REST 接口
- Produces (`public/ui-helpers.mjs`):
  - `filterAndSortBooks(books, { statusFilter, query, reminderDays, nowDate })` -> `Book[]`
  - `formatFootprintDelta(bookUnit, log)` -> `string`（例如 `"32% → 45% (+13%)"`、`"第 5 章 → 第 6 章 (+1 章)"`、`"第 6 章 · 批注"`）
  - `escapeText(raw)` / DOM 纯文本节点构造校验

- [ ] **Step 1: 编写 `tests/ui.test.mjs` 失败测试（含筛选搜索与尖括号纯文本转义）**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { filterAndSortBooks, formatFootprintDelta, escapeHtml } from "../public/ui-helpers.mjs";

test("filterAndSortBooks filters by status and search query across title, author, category", () => {
  const now = new Date("2026-12-25T04:00:00.000Z");
  const books = [
    { id: "1", title: "返璞归真", author: "路易斯", category: "神学", status: "reading", lastRecordedAt: "2026-12-20T00:00:00.000Z", updatedAt: "2026-12-20T00:00:00.000Z" },
    { id: "2", title: "祷告的操练", author: "傅士德", category: "灵修", status: "reading", lastRecordedAt: "2026-12-25T01:00:00.000Z", updatedAt: "2026-12-25T01:00:00.000Z" },
    { id: "3", title: "天路历程", author: "本仁约翰", category: "传记", status: "want", updatedAt: "2026-12-24T00:00:00.000Z" },
  ];
  assert.deepEqual(
    filterAndSortBooks(books, { statusFilter: "reading", query: "灵修", reminderDays: 3, nowDate: now }).map((b) => b.id),
    ["2"]
  );
});

test("formatFootprintDelta and escapeHtml safely format progress changes and scripture brackets", () => {
  assert.equal(formatFootprintDelta("percent", { fromValue: 32, toValue: 45, delta: 13 }), "32% → 45% (+13%)");
  assert.equal(formatFootprintDelta("chapter", { fromValue: 6, toValue: 6, delta: 0 }), "第 6 章 · 批注");
  assert.equal(escapeHtml('<约翰福音 15:5> & "葡萄树"'), "&lt;约翰福音 15:5&gt; &amp; &quot;葡萄树&quot;");
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/ui.test.mjs`
Expected: FAIL (`ERR_MODULE_NOT_FOUND` for `public/ui-helpers.mjs`)

- [ ] **Step 3: 实现 `public/ui-helpers.mjs`、`public/index.html`、`public/styles.css` 与 `public/app.mjs`**

实现要点：
1. **色调与双栏布局**：`#FAF6EF` 暖纸底色、`#7C5C3E` 胡桃木主色、`#257942` 已记绿、`#B25E09` 温和琥珀提醒；左栏（58%）状态筛选标签 + 搜索框 + 书单卡片；右栏（42%）选中书籍详情、常驻进度/滑块/亮光录入框与「阅读足迹」时间线；窄屏自动单列折叠。
2. **一秒低阻力打卡**：左栏书卡根据 `getQuickSteps(book.unit)` 渲染快捷步进按钮与 `✓ 读完` 按钮，点击即刻请求 `POST /api/books/:id/progress` 并刷新卡片与右侧足迹；书卡上的 `精确更新…` 可就地展开输入框与一句话备注，无需弹窗。
3. **新增/编辑弹窗 (`<dialog>`)**：支持书名、作者、常用属灵分类快捷点选 chip（`灵修`、`神学`、`传记`、`研经`、`护教`）或自由输入、单位切换（选 `百分比` 时自动隐藏总数量输入框并固定为 `100`）、初始进度与「立即设为在读」开关。
4. **安全渲染与备份**：全程使用 DOM API (`createElement` + `textContent`) 或经 `escapeHtml` 严格转义；顶部提供 `导出备份`（下载 `reading-backup-YYYY-MM-DD.json`）与 `导入备份`（选文件调用 `PUT /api/data/import`）。

- [ ] **Step 4: 运行全量测试套件验证通过并提交**

Run: `npm test`
Expected: PASS (all 4 test suites green)

```bash
git add public/ tests/ui.test.mjs
git commit -m "feat: build warm two-column reading tracker UI and backup flow"
```
