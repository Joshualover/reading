# Debian NAS（192.168.70.134）Docker 部署支持 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为「属灵阅读手账」补齐容器健康检查、容器 PID 1 优雅退出、可选环境变量访问口令保护、局域网移动端细节微调，以及面向 Debian NAS（`192.168.70.134`）开箱即用的 `Dockerfile`、`docker-compose.yml` 与迁移部署文档 `README.md`。

**Architecture:** 在 `src/server.mjs` 增加始终公开的 `GET /api/health`、`SIGTERM/SIGINT` 优雅关闭，以及基于 SHA-256 + `crypto.timingSafeEqual` 与 30 天 `HttpOnly` HMAC Cookie 的可选 `ACCESS_PASSCODE` 门禁（未配置时完全免密）；前端 `public/app.mjs` 在收到 `401` 时自动弹出温润书斋风口令解锁框；容器层基于 `node:22-alpine` 零联网 `npm install` 秒级构建，并用 Node v22 内置 `fetch` 执行容器健康检查。

**Tech Stack:** Node.js v22+ (`node:http`, `node:crypto`, `node:test`), Docker (`node:22-alpine`), Docker Compose, Vanilla ES Modules.

**Spec:** `docs/superpowers/specs/2026-12-25-nas-docker-deploy-design.md`

## Global Constraints

- 保持**零第三方运行时 npm 依赖**。
- `ACCESS_PASSCODE` 为空或未设置时，绝不拦截任何 API、绝不弹出登录框。
- 开启 `ACCESS_PASSCODE` 时，`GET /api/health` 与静态资源必须保持免鉴权可访问，其余 `/api/*` 读写接口必须鉴权。
- `.dockerignore` 与 `.gitignore` 必须排除 `data/`，防止本地个人阅读记录被打入镜像。

## Review Focus

1. **开启口令后容器健康检查不被 401 误杀**：`GET /api/health` 在开启 `ACCESS_PASSCODE` 时依然返回 `200 { status: "ok", authRequired: true }`（Task 1）。
2. **所有业务读写接口均受口令保护而静态页面可加载**：开启口令后未登录访问 `GET /api/data`、`POST /api/books`、`PUT /api/data/import` 均返回 `401`，访问 `/` 返回 `200`（Task 1）。
3. **不等长或含中文的错误口令绝不触发 `timingSafeEqual` 长度异常 500**：对比前先做 SHA-256 定长摘要，任何长度错误口令均稳定返回 `401`（Task 1）。
4. **验证口令后下发 `HttpOnly` HMAC Cookie（不泄露明文口令）**：携带返回的 Cookie 或 `X-Access-Passcode` 头即可正常读写数据（Task 1）。
5. **Docker 部署套件防踩坑校验**：`.dockerignore` 排除 `data/` 与 `.git`、`docker-compose.yml` 挂载 `./data:/app/data` 并监听 `0.0.0.0:3210`、窄屏移动端取消右栏 `sticky`（Task 2）。

---

### Task 1: 服务端 `/api/health`、可选 `ACCESS_PASSCODE` 鉴权与 `SIGTERM` 优雅退出

**Files:**
- Modify: `src/server.mjs`
- Test: `tests/server.test.mjs`

**Interfaces:**
- Updates (`src/server.mjs`):
  - `createAppServer({ store, publicDir, passcode = "" })` -> `http.Server`
  - `GET /api/health` -> `200 { status: "ok", authRequired: boolean }`
  - `POST /api/auth` (`{ passcode }`) -> `200 { ok: true, authRequired: boolean }` + `Set-Cookie: reading_session=...; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax` (or `401`)
  - CLI registers `SIGTERM` / `SIGINT` graceful `server.close` and reads `process.env.ACCESS_PASSCODE`

- [ ] **Step 1: 在 `tests/server.test.mjs` 编写健康检查与口令门禁失败测试（含不等长口令、Cookie 会话、请求头鉴权与静态页面放行）**
- [ ] **Step 2: 运行 `node --test tests/server.test.mjs` 确认失败（RED）**
- [ ] **Step 3: 在 `src/server.mjs` 实现 `/api/health`、可选 `ACCESS_PASSCODE` 鉴权与 `SIGTERM`/`SIGINT` 优雅关闭**
- [ ] **Step 4: 运行 `npm test` 确认全部通过并提交（GREEN）**

---

### Task 2: 前端解锁弹窗、移动端适配与 Debian NAS Docker 部署套件

**Files:**
- Modify: `public/index.html`
- Modify: `public/styles.css`
- Modify: `public/app.mjs`
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `docker-compose.yml`
- Create: `README.md`
- Test: `tests/deploy.test.mjs`

**Interfaces:**
- Consumes: `POST /api/auth` 与 `/api/*` `401 { authRequired: true }` from Task 1
- Produces:
  - `#auth-dialog` unlock flow in `public/index.html` & `public/app.mjs`
  - `Dockerfile`, `.dockerignore`, `docker-compose.yml`, `README.md`

- [ ] **Step 1: 编写 `tests/deploy.test.mjs` 失败测试（校验 Docker 配置文件不打包 `data/`、健康检查路径、挂载配置与 `#auth-dialog` 结构）**
- [ ] **Step 2: 运行 `node --test tests/deploy.test.mjs` 确认失败（RED）**
- [ ] **Step 3: 实现前端口令解锁弹窗、窄屏样式微调、`Dockerfile`、`.dockerignore`、`docker-compose.yml` 与含 `192.168.70.134` 部署及迁移说明的 `README.md`**
- [ ] **Step 4: 运行 `npm test` 确认全套测试通过并提交（GREEN）**
