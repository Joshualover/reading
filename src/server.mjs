import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore, ValidationError, NotFoundError } from "./store.mjs";

const MAX_BODY_BYTES = 8 * 1024 * 1024; // 8 MB

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

const SESSION_COOKIE_NAME = "reading_session";
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

function safeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  const digestA = crypto.createHash("sha256").update(a, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function deriveSessionToken(passcode) {
  return crypto.createHmac("sha256", "reading-tracker-session-v1").update(passcode, "utf8").digest("hex");
}

function parseCookieValue(cookieHeader, targetName) {
  if (typeof cookieHeader !== "string" || !cookieHeader) {
    return "";
  }
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name === targetName) {
      return part.slice(eqIdx + 1).trim();
    }
  }
  return "";
}

class PayloadTooLargeError extends Error {
  constructor() {
    super("请求数据超过 8MB 上限");
    this.statusCode = 413;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError("请求 JSON 格式无效");
  }
}

export function createAppServer({ store, publicDir, passcode = "" }) {
  const resolvedPublicDir = path.resolve(publicDir);
  const configuredPasscode = typeof passcode === "string" ? passcode.trim() : "";
  const authRequired = configuredPasscode.length > 0;
  const expectedSessionToken = authRequired ? deriveSessionToken(configuredPasscode) : "";

  function isAuthorized(req) {
    if (!authRequired) {
      return true;
    }
    const headerPasscode = req.headers["x-access-passcode"];
    if (typeof headerPasscode === "string" && safeEqualStrings(headerPasscode, configuredPasscode)) {
      return true;
    }
    const cookieToken = parseCookieValue(req.headers.cookie, SESSION_COOKIE_NAME);
    if (cookieToken && safeEqualStrings(cookieToken, expectedSessionToken)) {
      return true;
    }
    return false;
  }

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        return sendJson(res, 400, { error: "URL 编码无效" });
      }

      const method = req.method || "GET";

      // --- REST API ---
      if (pathname.startsWith("/api/")) {
        if (method === "GET" && pathname === "/api/health") {
          return sendJson(res, 200, { status: "ok", authRequired });
        }

        if (method === "POST" && pathname === "/api/auth") {
          const body = await readJsonBody(req);
          if (!authRequired) {
            return sendJson(res, 200, { ok: true, authRequired: false });
          }
          const candidate = typeof body?.passcode === "string" ? body.passcode : "";
          if (!candidate || !safeEqualStrings(candidate, configuredPasscode)) {
            return sendJson(res, 401, { error: "访问口令不正确", authRequired: true });
          }
          const cookieValue = `${SESSION_COOKIE_NAME}=${expectedSessionToken}; HttpOnly; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}; SameSite=Lax`;
          return sendJson(
            res,
            200,
            { ok: true, authRequired: true },
            { "Set-Cookie": cookieValue }
          );
        }

        if (!isAuthorized(req)) {
          return sendJson(res, 401, { error: "请输入访问口令", authRequired: true });
        }

        if (method === "GET" && pathname === "/api/data") {
          const data = await store.getData();
          return sendJson(res, 200, data);
        }

        if (method === "POST" && pathname === "/api/books") {
          const body = await readJsonBody(req);
          const book = await store.addBook(body);
          return sendJson(res, 201, { book });
        }

        if (method === "PUT" && pathname === "/api/data/import") {
          const body = await readJsonBody(req);
          const data = await store.importData(body);
          return sendJson(res, 200, data);
        }

        const progressMatch = pathname.match(/^\/api\/books\/([^/]+)\/progress$/);
        if (method === "POST" && progressMatch) {
          const body = await readJsonBody(req);
          const book = await store.recordProgress(progressMatch[1], body);
          return sendJson(res, 200, { book });
        }

        const logMatch = pathname.match(/^\/api\/books\/([^/]+)\/logs\/([^/]+)$/);
        if (method === "DELETE" && logMatch) {
          const book = await store.deleteLog(logMatch[1], logMatch[2]);
          return sendJson(res, 200, { book });
        }

        const bookMatch = pathname.match(/^\/api\/books\/([^/]+)$/);
        if (bookMatch) {
          const bookId = bookMatch[1];
          if (method === "PATCH") {
            const body = await readJsonBody(req);
            const book = await store.updateBook(bookId, body);
            return sendJson(res, 200, { book });
          }
          if (method === "DELETE") {
            const result = await store.deleteBook(bookId);
            return sendJson(res, 200, result);
          }
        }

        return sendJson(res, 404, { error: "API 接口不存在" });
      }

      // --- Static Assets ---
      if (method !== "GET" && method !== "HEAD") {
        return sendJson(res, 405, { error: "不支持的请求方法" });
      }

      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const fullPath = path.resolve(resolvedPublicDir, relPath);
      if (fullPath !== resolvedPublicDir && !fullPath.startsWith(resolvedPublicDir + path.sep)) {
        return sendJson(res, 404, { error: "文件不存在" });
      }

      let stat;
      try {
        stat = await fs.stat(fullPath);
      } catch {
        return sendJson(res, 404, { error: "文件不存在" });
      }
      if (!stat.isFile()) {
        return sendJson(res, 404, { error: "文件不存在" });
      }

      const ext = path.extname(fullPath).toLowerCase();
      const contentType = MIME_TYPES[ext] || "application/octet-stream";
      const content = await fs.readFile(fullPath);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
      });
      res.end(method === "HEAD" ? undefined : content);
    } catch (err) {
      if (err instanceof ValidationError || err instanceof NotFoundError || err instanceof PayloadTooLargeError) {
        return sendJson(res, err.statusCode, { error: err.message });
      }
      console.error("[reading-server] unexpected error:", err);
      return sendJson(res, 500, { error: "服务器内部错误" });
    }
  });
}

export function gracefulCloseServer(server, fallbackMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(() => {
      server.closeAllConnections?.();
      finish();
    }, fallbackMs);
    timer.unref?.();

    server.close(() => {
      clearTimeout(timer);
      finish();
    });
    server.closeIdleConnections?.();
  });
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const projectRoot = path.resolve(__dirname, "..");
  const dataPath = process.env.DATA_PATH || path.join(projectRoot, "data", "reading-data.json");
  const publicDir = path.join(projectRoot, "public");
  const port =
    process.env.PORT !== undefined && process.env.PORT !== "" ? Number(process.env.PORT) : 3210;
  const host = process.env.HOST || "127.0.0.1";
  const passcode = process.env.ACCESS_PASSCODE || "";
  const shouldOpen = process.argv.includes("--open");

  const store = createStore(dataPath);
  const server = createAppServer({ store, publicDir, passcode });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n收到 ${signal}，正在安全关闭阅读手账服务...`);
    await gracefulCloseServer(server, 3000);
    process.exit(0);
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error(`端口 ${port} 已被占用。若服务已在运行可直接访问 http://${host}:${port}，或使用 PORT=3211 npm start 指定新端口。`);
      process.exit(1);
    }
    throw err;
  });

  server.listen(port, host, () => {
    const actualPort = server.address().port;
    const url = `http://${host}:${actualPort}`;
    console.log(`📖 属灵阅读进度手账已启动: ${url}`);
    console.log(`📁 数据文件位置: ${dataPath}`);
    if (shouldOpen && process.platform === "darwin") {
      execFile("open", [url], () => {});
    }
  });
}
