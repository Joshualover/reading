# Debian NAS（192.168.70.134）Docker 部署支持简短设计文档

- **日期**：2026-12-25
- **规模**：小功能增量（Small Change）

## 1. 初衷（Intent & Why）
为后期把「属灵阅读手账」迁移部署到家庭局域网 Debian NAS（`192.168.70.134`）提供开箱即用的 Docker Compose 容器化方案，实现 Mac、手机、平板在局域网统一访问与记录，同时确保升级容器不丢数据。

## 2. 目标、非目标与反目标（Goals, Non-Goals & Anti-Goals）
- **目标**：提供零构建依赖的轻量 `Dockerfile`（基于 `node:22-alpine`）、`.dockerignore` 与 `docker-compose.yml`（默认监听 `0.0.0.0:3210`、挂载 `./data:/app/data`、`TZ=Asia/Shanghai`、自动重启与健康检查）；服务端新增 `GET /api/health`、`SIGTERM` 容器优雅退出，以及可选的 `ACCESS_PASSCODE` 访问口令保护；新增 `README.md` 涵盖 Mac 本地使用、Debian NAS 部署/更新命令及「导出/导入 JSON」三秒迁移指南。
- **非目标**：当前不在本机远程连接操作 `192.168.70.134`，也不捆绑复杂反向代理或云端同步。
- **反目标**：未配置 `ACCESS_PASSCODE` 时不得增加任何登录步骤；配置口令后不得阻塞 `/api/health` 导致容器健康检查失败；容器不能因忽略 `SIGTERM` 导致 `docker compose restart` 卡死 10 秒，也不能因宿主机 `./data` 挂载目录权限导致 `EACCES` 写入失败。

## 3. 约束条件（Constraints）
- 保持**零第三方运行时 npm 依赖**，`docker build` 无需执行联网 `npm install`。
- `ACCESS_PASSCODE` 采用 `crypto.timingSafeEqual` 校验并签发 30 天 `HttpOnly; SameSite=Lax` 会话 Cookie（同时支持 `X-Access-Passcode` 请求头）。

## 4. 方案选型（Approaches）
- **方案 2（用户按推荐选定）**：精简 `Dockerfile` + `docker-compose.yml` 在 Debian NAS 本地秒级构建启动，免受海外镜像仓库拉取网络波动影响。
- **方案 1（已放弃）**：额外配置 GitHub Actions 发布 `ghcr.io` 双架构镜像，对零依赖秒构建的 Debian 环境属多余复杂度。

## 5. 默认约定（Decisions & Author Calls）
- **用户已定**：Debian 系统 NAS（`192.168.70.134`），采用推荐的 Docker 本地构建方案。
- **默认细节（Author Calls）**：默认访问地址为 `http://192.168.70.134:3210`；`docker-compose.yml` 中预留注释好的 `# ACCESS_PASSCODE=your-passcode`（默认关闭免密，取消注释即可开启温润书斋风口令解锁弹窗）；补齐移动端触屏视口与按钮间距微调，方便手机浏览器在局域网顺手打卡。

## 6. 留给实现者（Left to the Builder）
- 口令解锁弹窗的 DOM 样式细节、Cookie HMAC 签名推导方式与 `README.md` 排版结构。
