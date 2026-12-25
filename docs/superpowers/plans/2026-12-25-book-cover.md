# 书籍封面信息功能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为「属灵阅读手账」增加三合一书籍封面录入（本地选图/拖拽、`Cmd+V` 截图粘贴、`http(s)://` 链接）与书卡/详情书封展示（含书斋风文字回退封面），且单文件 JSON 备份完整保留封面。

**Architecture:** 在共享领域层 `public/domain.mjs` 统一校验安全的 `cover` 字符串（`""`、`http(s)://` 或 `<=512KB` 的 `data:image/*;base64`）；存储层 `src/store.mjs` 在新增、编辑、读取旧数据与导入备份时兼容并持久化 `book.cover`，服务端 `src/server.mjs` 将 JSON 请求体上限扩容至 `8MB`；前端通过 `<canvas>` 将本地/剪贴板图片等比缩略至 `280×400` 以内的高质轻量 Data URL，并在左栏书卡与右栏详情渲染带 `onerror` 文字回退的圆角书封。

**Tech Stack:** Node.js v22+ (`node:http`, `node:fs/promises`, `node:test`), HTML5 `<canvas>`, Clipboard/Drag-and-Drop API, Vanilla ES Modules.

**Spec:** `docs/superpowers/specs/2026-12-25-book-cover-design.md`

## Global Constraints

- 保持**零第三方运行时 npm 依赖**。
- `book.cover` 仅允许 `""`、`http://...`、`https://...` 或 `data:image/(webp|jpeg|jpg|png|gif);base64,...`，单张字符串最大长度 `512 * 1024`（512 KB）。
- 服务端 `MAX_BODY_BYTES` 设为 `8 * 1024 * 1024`（8 MB）。
- 历史无 `cover` 字段的旧书籍数据必须无缝兼容（默认 `""`）。

## Review Focus

1. **危险协议封面 URI 注入**（如 `javascript:alert(1)` 或 `data:text/html;base64,...`）：必须在 `validateCover` 层直接拦截抛错并返回 HTTP 400（Task 1）。
2. **超大未压缩图片直传后端**（超过 `512 KB` 字符串）：`validateCover` 拦截抛错，保护 `reading-data.json` 读写性能（Task 1）。
3. **带多张封面的备份文件超过旧 1MB 请求体限制**：服务端扩容至 `8 MB`，大于 1MB 且小于 8MB 的合法备份导入返回 HTTP 200（Task 1）。
4. **旧版无 `cover` 字段的数据读取与局部编辑**：编辑书名/分类但未修改封面时保留原封面，点击移除封面传 `cover: ""` 时清空封面（Task 1 & Task 2）。
5. **带书名号标题的文字回退封面与小图不放大原则**：`《返璞归真》` 提取为 `"返璞"`；`120×180` 小图缩略计算保持原尺寸不拉伸模糊（Task 2）。

---

### Task 1: 封面字段安全校验、存储兼容与服务端 8MB 扩容

**Files:**
- Modify: `public/domain.mjs`
- Modify: `src/store.mjs`
- Modify: `src/server.mjs`
- Test: `tests/domain.test.mjs`, `tests/store.test.mjs`, `tests/server.test.mjs`

**Interfaces:**
- Produces (`public/domain.mjs`):
  - `MAX_COVER_LENGTH = 512 * 1024`
  - `validateCover(raw)` -> `string`（合法返回裁剪后的字符串，非法抛 `RangeError`）
- Updates (`src/store.mjs`):
  - `book.cover: string` on `addBook`, `updateBook`, `readOrInit`, `importData`
- Updates (`src/server.mjs`):
  - `MAX_BODY_BYTES = 8 * 1024 * 1024`

- [ ] **Step 1: 在 `tests/domain.test.mjs`、`tests/store.test.mjs`、`tests/server.test.mjs` 编写失败测试**
- [ ] **Step 2: 运行 `npm test` 确认新测试按预期失败（RED）**
- [ ] **Step 3: 实现 `validateCover`、存储层 `cover` 字段持久化/兼容与服务端 `8MB` 请求体扩容**
- [ ] **Step 4: 运行 `npm test` 确认全部通过并提交（GREEN）**

---

### Task 2: 三合一封面录入（上传/拖拽/`Cmd+V`/链接）、`<canvas>` 缩略与双栏书封展示

**Files:**
- Modify: `public/ui-helpers.mjs`
- Modify: `public/index.html`
- Modify: `public/styles.css`
- Modify: `public/app.mjs`
- Test: `tests/ui.test.mjs`

**Interfaces:**
- Consumes: `validateCover`, `MAX_COVER_LENGTH` from `./domain.mjs`
- Produces (`public/ui-helpers.mjs`):
  - `getCoverFallbackText(title)` -> `string`
  - `computeCoverDimensions(srcWidth, srcHeight, maxWidth = 280, maxHeight = 400)` -> `{ width: number, height: number }`
  - `buildBookPatch(originalBook, formValues)` updated to carry `cover`

- [ ] **Step 1: 在 `tests/ui.test.mjs` 编写失败测试（含书名号提取、等比缩放不放大、`buildBookPatch` 携带 `cover`）**
- [ ] **Step 2: 运行 `node --test tests/ui.test.mjs` 确认失败（RED）**
- [ ] **Step 3: 实现 `public/ui-helpers.mjs`、弹窗三合一封面控件与 `<canvas>` 压缩、左栏书卡（`54×76px`）与右栏详情（`72×102px`）书封组件（含 `onerror` 文字书封回退）**
- [ ] **Step 4: 运行 `npm test` 确认全套测试通过并提交（GREEN）**
