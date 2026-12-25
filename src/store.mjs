import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { UNITS, STATUSES, normalizeProgress, computePercent, validateCover } from "../public/domain.mjs";

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotFoundError";
    this.statusCode = 404;
  }
}

function createInitialData() {
  return {
    version: 1,
    settings: {
      reminderDays: 3,
    },
    books: [],
  };
}

function roundUnitValue(unit, val) {
  return unit === "percent" ? Math.round(val * 10) / 10 : Math.round(val);
}

function validateTotal(unit, rawTotal) {
  if (unit === "percent") {
    return 100;
  }
  if (rawTotal === "" || rawTotal === null || rawTotal === undefined || typeof rawTotal === "boolean") {
    throw new ValidationError("请填写总页数或总章数");
  }
  const num = Number(rawTotal);
  if (!Number.isInteger(num) || num <= 0 || num > 1_000_000) {
    throw new ValidationError("总页数或总章数必须为大于 0 的整数");
  }
  return num;
}

function normalizeSafeProgress(unit, rawValue, total) {
  try {
    return normalizeProgress(unit, rawValue, total);
  } catch (err) {
    throw new ValidationError(err.message);
  }
}

function validateSafeCover(rawCover) {
  try {
    return validateCover(rawCover);
  } catch (err) {
    throw new ValidationError(err.message);
  }
}

function isBlankInput(val) {
  return val === undefined || val === null || (typeof val === "string" && val.trim() === "");
}

function isValidIsoString(val) {
  return typeof val === "string" && val.length > 0 && !Number.isNaN(Date.parse(val));
}

function sanitizeImportedData(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ValidationError("备份文件格式无效：根节点必须为 JSON 对象");
  }
  if (payload.version !== undefined && payload.version !== 1) {
    throw new ValidationError(`不支持的备份版本号: ${payload.version}`);
  }
  if (!Array.isArray(payload.books)) {
    throw new ValidationError("备份文件缺少有效的 books 数组");
  }

  let reminderDays = 3;
  if (payload.settings !== undefined) {
    if (!payload.settings || typeof payload.settings !== "object") {
      throw new ValidationError("settings 字段格式无效");
    }
    if (payload.settings.reminderDays !== undefined) {
      const rd = Number(payload.settings.reminderDays);
      if (!Number.isInteger(rd) || rd < 1 || rd > 90) {
        throw new ValidationError("reminderDays 必须为 1 到 90 之间的整数");
      }
      reminderDays = rd;
    }
  }

  const seenIds = new Set();
  const books = payload.books.map((raw, idx) => {
    if (!raw || typeof raw !== "object") {
      throw new ValidationError(`第 ${idx + 1} 本书格式无效`);
    }
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title) {
      throw new ValidationError(`第 ${idx + 1} 本书书名不能为空`);
    }
    const unit = raw.unit;
    if (!UNITS.includes(unit)) {
      throw new ValidationError(`《${title}》计量单位无效`);
    }
    const total = validateTotal(unit, unit === "percent" ? 100 : raw.total);
    const current = normalizeSafeProgress(unit, raw.current ?? 0, total);
    const status = raw.status;
    if (!STATUSES.includes(status)) {
      throw new ValidationError(`《${title}》阅读状态无效`);
    }
    const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : crypto.randomUUID();
    if (seenIds.has(id)) {
      throw new ValidationError(`备份中存在重复的书籍 ID: ${id}`);
    }
    seenIds.add(id);

    const nowIso = new Date().toISOString();
    const createdAt = isValidIsoString(raw.createdAt) ? raw.createdAt : nowIso;
    const updatedAt = isValidIsoString(raw.updatedAt) ? raw.updatedAt : createdAt;
    const lastRecordedAt =
      raw.lastRecordedAt === null || raw.lastRecordedAt === undefined
        ? null
        : isValidIsoString(raw.lastRecordedAt)
          ? raw.lastRecordedAt
          : updatedAt;
    const startedAt =
      raw.startedAt === null || raw.startedAt === undefined
        ? null
        : isValidIsoString(raw.startedAt)
          ? raw.startedAt
          : null;
    const completedAt =
      raw.completedAt === null || raw.completedAt === undefined
        ? null
        : isValidIsoString(raw.completedAt)
          ? raw.completedAt
          : null;

    if (raw.logs !== undefined && !Array.isArray(raw.logs)) {
      throw new ValidationError(`《${title}》阅读足迹列表格式无效`);
    }
    const logs = (raw.logs || [])
      .map((log, logIdx) => {
        if (!log || typeof log !== "object") {
          throw new ValidationError(`《${title}》第 ${logIdx + 1} 条阅读足迹无效`);
        }
        const logUnit = log.unit !== undefined ? log.unit : unit;
        if (!UNITS.includes(logUnit)) {
          throw new ValidationError(`《${title}》第 ${logIdx + 1} 条阅读足迹单位无效`);
        }
        const logTotal =
          logUnit === "percent" ? 100 : validateTotal(logUnit, log.total !== undefined ? log.total : total);
        const fromValue = normalizeSafeProgress(logUnit, log.fromValue ?? 0, logTotal);
        const toValue = normalizeSafeProgress(logUnit, log.toValue ?? 0, logTotal);
        const delta = roundUnitValue(logUnit, toValue - fromValue);
        if (!isValidIsoString(log.recordedAt)) {
          throw new ValidationError(`《${title}》第 ${logIdx + 1} 条阅读足迹缺少有效时间`);
        }
        return {
          id: typeof log.id === "string" && log.id.trim() ? log.id.trim() : crypto.randomUUID(),
          unit: logUnit,
          total: logTotal,
          fromValue,
          toValue,
          delta,
          percentSnapshot: computePercent(toValue, logTotal),
          note: typeof log.note === "string" ? log.note.trim() : "",
          recordedAt: log.recordedAt,
        };
      })
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));

    return {
      id,
      title,
      author: typeof raw.author === "string" ? raw.author.trim() : "",
      category: typeof raw.category === "string" ? raw.category.trim() : "",
      cover: validateSafeCover(raw.cover),
      unit,
      total,
      current,
      status,
      createdAt,
      startedAt,
      updatedAt,
      lastRecordedAt,
      completedAt,
      logs,
    };
  });

  return {
    version: 1,
    settings: { reminderDays },
    books,
  };
}

export function createStore(filePath) {
  let queue = Promise.resolve();

  function enqueue(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {});
    return next;
  }

  async function writeAtomic(data) {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
      await fs.rename(tmpPath, filePath);
    } catch (err) {
      await fs.rm(tmpPath, { force: true }).catch(() => {});
      throw err;
    }
  }

  async function readOrInit() {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        settings: {
          reminderDays: parsed?.settings?.reminderDays ?? 3,
        },
        books: Array.isArray(parsed?.books)
          ? parsed.books.map((b) => ({
              ...b,
              cover: typeof b?.cover === "string" ? b.cover : "",
            }))
          : [],
      };
    } catch (err) {
      if (err.code === "ENOENT") {
        const initial = createInitialData();
        await writeAtomic(initial);
        return initial;
      }
      throw err;
    }
  }

  return {
    getData() {
      return enqueue(() => readOrInit());
    },

    addBook(input, nowIso = new Date().toISOString()) {
      return enqueue(async () => {
        const title = typeof input?.title === "string" ? input.title.trim() : "";
        if (!title) {
          throw new ValidationError("请输入书名");
        }
        const unit = input?.unit || "percent";
        if (!UNITS.includes(unit)) {
          throw new ValidationError(`不支持的计量单位: ${unit}`);
        }
        const total = validateTotal(unit, input?.total);
        const hasInitialCurrent = !isBlankInput(input?.current);
        let current = hasInitialCurrent ? normalizeSafeProgress(unit, input.current, total) : 0;
        const note = typeof input?.note === "string" ? input.note.trim() : "";

        let status;
        if (current >= total) {
          status = "completed";
          current = total;
        } else if (input?.status && STATUSES.includes(input.status)) {
          status = current > 0 && input.status === "want" ? "reading" : input.status;
          if (status === "completed") {
            current = total;
          }
        } else if (current > 0 || Boolean(input?.startReading)) {
          status = "reading";
        } else {
          status = "want";
        }

        const logs = [];
        if (current > 0 || note) {
          logs.push({
            id: crypto.randomUUID(),
            unit,
            total,
            fromValue: 0,
            toValue: current,
            delta: current,
            percentSnapshot: computePercent(current, total),
            note,
            recordedAt: nowIso,
          });
        }

        const book = {
          id: crypto.randomUUID(),
          title,
          author: typeof input?.author === "string" ? input.author.trim() : "",
          category: typeof input?.category === "string" ? input.category.trim() : "",
          cover: validateSafeCover(input?.cover),
          unit,
          total,
          current,
          status,
          createdAt: nowIso,
          startedAt: status === "reading" ? nowIso : null,
          updatedAt: nowIso,
          lastRecordedAt: logs.length > 0 ? nowIso : null,
          completedAt: status === "completed" ? nowIso : null,
          logs,
        };

        const data = await readOrInit();
        data.books.push(book);
        await writeAtomic(data);
        return book;
      });
    },

    updateBook(id, patch, nowIso = new Date().toISOString()) {
      return enqueue(async () => {
        const data = await readOrInit();
        const book = data.books.find((b) => b.id === id);
        if (!book) {
          throw new NotFoundError("未找到该书籍");
        }

        if (patch?.title !== undefined) {
          const title = typeof patch.title === "string" ? patch.title.trim() : "";
          if (!title) {
            throw new ValidationError("书名不能为空");
          }
          book.title = title;
        }
        if (patch?.author !== undefined) {
          book.author = typeof patch.author === "string" ? patch.author.trim() : "";
        }
        if (patch?.category !== undefined) {
          book.category = typeof patch.category === "string" ? patch.category.trim() : "";
        }
        if (patch?.cover !== undefined) {
          book.cover = validateSafeCover(patch.cover);
        } else if (book.cover === undefined) {
          book.cover = "";
        }

        const nextUnit = patch?.unit !== undefined ? patch.unit : book.unit;
        if (!UNITS.includes(nextUnit)) {
          throw new ValidationError(`不支持的计量单位: ${nextUnit}`);
        }

        let nextTotal;
        if (nextUnit === "percent") {
          nextTotal = 100;
        } else if (patch?.total !== undefined) {
          nextTotal = validateTotal(nextUnit, patch.total);
        } else if (book.unit === "percent") {
          throw new ValidationError("切换为页码或章节模式时请填写总数量");
        } else {
          nextTotal = book.total;
        }

        if (nextUnit !== book.unit || nextTotal !== book.total) {
          for (const log of book.logs || []) {
            if (!log.unit) log.unit = book.unit;
            if (!log.total) log.total = book.total;
          }
        }

        if (nextUnit !== book.unit) {
          const ratio = book.total > 0 ? book.current / book.total : 0;
          const converted =
            nextUnit === "percent"
              ? Math.round(ratio * 1000) / 10
              : Math.round(ratio * nextTotal);
          book.current = Math.min(nextTotal, Math.max(0, converted));
        } else if (book.current > nextTotal) {
          book.current = nextTotal;
        }

        book.unit = nextUnit;
        book.total = nextTotal;

        const prevStatus = book.status;
        if (patch?.status !== undefined) {
          if (!STATUSES.includes(patch.status)) {
            throw new ValidationError(`不支持的阅读状态: ${patch.status}`);
          }
          book.status = patch.status;
          if (patch.status === "completed") {
            book.current = book.total;
            book.completedAt = book.completedAt || nowIso;
          } else {
            book.completedAt = null;
            if (patch.status === "reading" && prevStatus === "want" && !book.lastRecordedAt) {
              book.startedAt = nowIso;
            }
          }
        } else if (book.current >= book.total && book.status === "reading") {
          book.status = "completed";
          book.completedAt = book.completedAt || nowIso;
        }

        book.updatedAt = nowIso;
        await writeAtomic(data);
        return book;
      });
    },

    recordProgress(id, input, nowIso = new Date().toISOString()) {
      return enqueue(async () => {
        const data = await readOrInit();
        const book = data.books.find((b) => b.id === id);
        if (!book) {
          throw new NotFoundError("未找到该书籍");
        }

        const fromValue = book.current;
        const note = typeof input?.note === "string" ? input.note.trim() : "";
        let toValue;

        if (input?.markCompleted === true) {
          toValue = book.total;
        } else if (!isBlankInput(input?.delta)) {
          const deltaNum = Number(input.delta);
          if (!Number.isFinite(deltaNum)) {
            throw new ValidationError("进度增量必须为有效数字");
          }
          if (book.unit !== "percent" && !Number.isInteger(deltaNum)) {
            throw new ValidationError("页码或章节增量必须为整数");
          }
          const clamped = Math.min(book.total, Math.max(0, roundUnitValue(book.unit, fromValue + deltaNum)));
          toValue = normalizeSafeProgress(book.unit, clamped, book.total);
        } else if (!isBlankInput(input?.current)) {
          toValue = normalizeSafeProgress(book.unit, input.current, book.total);
        } else if (note) {
          toValue = fromValue;
        } else {
          throw new ValidationError("请填写最新阅读进度");
        }

        const delta = roundUnitValue(book.unit, toValue - fromValue);
        const alreadyCompletedNoop = input?.markCompleted === true && book.status === "completed" && delta === 0 && !note;
        if ((delta === 0 && !note && !input?.markCompleted) || alreadyCompletedNoop) {
          throw new ValidationError("进度未发生变化，如需仅记亮光请填写备注");
        }

        book.current = toValue;
        if (toValue >= book.total) {
          book.status = "completed";
          book.completedAt = book.completedAt || nowIso;
        } else if (toValue > 0) {
          book.status = "reading";
          book.completedAt = null;
        } else if (book.status === "completed") {
          book.status = "reading";
          book.completedAt = null;
        }

        const logEntry = {
          id: crypto.randomUUID(),
          unit: book.unit,
          total: book.total,
          fromValue,
          toValue,
          delta,
          percentSnapshot: computePercent(toValue, book.total),
          note,
          recordedAt: nowIso,
        };
        book.logs.unshift(logEntry);
        book.lastRecordedAt = nowIso;
        book.updatedAt = nowIso;

        await writeAtomic(data);
        return book;
      });
    },

    deleteLog(bookId, logId, nowIso = new Date().toISOString()) {
      return enqueue(async () => {
        const data = await readOrInit();
        const book = data.books.find((b) => b.id === bookId);
        if (!book) {
          throw new NotFoundError("未找到该书籍");
        }
        const idx = book.logs.findIndex((l) => l.id === logId);
        if (idx === -1) {
          throw new NotFoundError("未找到该条阅读足迹");
        }
        book.logs.splice(idx, 1);
        book.lastRecordedAt = book.logs[0]?.recordedAt ?? null;
        book.updatedAt = nowIso;
        await writeAtomic(data);
        return book;
      });
    },

    deleteBook(id) {
      return enqueue(async () => {
        const data = await readOrInit();
        const idx = data.books.findIndex((b) => b.id === id);
        if (idx === -1) {
          throw new NotFoundError("未找到该书籍");
        }
        data.books.splice(idx, 1);
        await writeAtomic(data);
        return { ok: true };
      });
    },

    importData(payload) {
      return enqueue(async () => {
        const sanitized = sanitizeImportedData(payload);
        await writeAtomic(sanitized);
        return sanitized;
      });
    },
  };
}
