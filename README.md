# 📖 属灵阅读手账（温润书斋 · 阅读进度追踪）

配合 macOS 上 **Readest** 等电子书阅读器使用的个人属灵书籍阅读进度网页应用。采用 **Node.js v22 标准库 + 原生 ES Modules 前端（零第三方 npm 依赖）** 构建，支持 Mac 本地开箱即跑与 **Debian NAS Docker** 局域网部署。

## 功能特点

- **灵活计量单位**：每本书支持任选按 **百分比（`%`）**、**页码（`页`）** 或 **章节（`章`）** 追踪进度，内置常用属灵分类标签与 `想读 / 在读 / 已读完 / 暂搁` 四种状态。
- **三合一书籍封面**：支持本地选图/拖拽、在弹窗内直接按 **`Cmd+V` 粘贴截图**（自动通过 `<canvas>` 等比缩略为高质轻量图）或贴入 `http(s)://` 封面链接；未设封面自动渲染书斋风文字封面。
- **一秒低阻力打卡**：左栏书卡自带行内快捷步进按钮（`+5%`、`+10 页`、`+1 章`、`✓ 读完`）与行内精确更新，右栏提供滑块联动、一句读后亮光备注与完整的**阅读足迹时间线**。
- **温和防忘提醒**：在读书籍若跨本地自然日满 3 天未记录，卡片会温和提示 `N 天未记 · 记得接上`（「暂搁」书籍免打扰）。
- **单文件备份与迁移**：所有书单、足迹与缩略封面统一原子落盘在 `data/reading-data.json`，一键导出单个 `.json` 文件即可完整备份或跨设备迁移。

---

## 一、Mac 本地运行

环境要求：**Node.js >= 22.0.0**（无需 `npm install`）。

```bash
# 启动并自动在默认浏览器打开 http://127.0.0.1:3210
npm run open

# 或仅在终端启动服务
npm start

# 运行全套自动化测试
npm test
```

也可以在 macOS Finder 中直接双击项目根目录的 `start.command` 一键启动。

---

## 二、部署到 Debian NAS（`192.168.70.134`）

项目不含任何第三方 npm 依赖，在 Debian 系统上通过 Docker Compose 本地构建只需 1–2 秒。

### 1. 首次在 Debian NAS 上部署

SSH 登录到 `192.168.70.134` 后执行：

```bash
# 1. 拉取项目代码（可放在你常用的 docker 目录，例如 /opt/reading 或 ~/docker/reading）
git clone https://github.com/Joshualover/reading.git
cd reading

# 2. 构建并后台启动容器（自动挂载 ./data 持久化目录并设置开机自启）
docker compose up -d --build
```

启动完成后，在同一局域网的 Mac、手机或平板浏览器直接访问：
- **http://192.168.70.134:3210**

（健康检查探针地址：`http://192.168.70.134:3210/api/health`）

### 2. 把 Mac 上已记录的阅读数据迁移到 NAS（3 秒完成）

1. 在 Mac 本地打开 `http://127.0.0.1:3210`，点击右上角 **「导出备份」** 下载 `reading-backup-YYYY-MM-DD.json`（内含全部书籍、阅读足迹与封面图片）；
2. 打开 NAS 页面 `http://192.168.70.134:3210`，点击右上角 **「导入备份」** 选择刚下载的 `.json` 文件即可完整恢复。

### 3. 开启可选访问口令（`ACCESS_PASSCODE`）

默认情况下局域网直开免密，保持最低记录阻力。如果后期做公网穿透或希望加一层口令保护，编辑 `docker-compose.yml` 取消注释并修改口令：

```yaml
    environment:
      - HOST=0.0.0.0
      - PORT=3210
      - TZ=Asia/Shanghai
      - ACCESS_PASSCODE=你的访问口令
```

然后执行 `docker compose up -d` 生效。开启后首次打开网页会弹出温润书斋风口令解锁框，验证通过后当前浏览器会自动记住 30 天（`HttpOnly` 会话 Cookie）。

### 4. 日后在 Debian NAS 上升级版本

`./data` 目录挂载在宿主机上，重建容器不会影响已有阅读数据：

```bash
cd reading
git pull
docker compose up -d --build
```
