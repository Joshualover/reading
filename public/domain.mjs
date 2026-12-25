export const UNITS = ["percent", "page", "chapter"];
export const STATUSES = ["want", "reading", "completed", "paused"];

export function normalizeProgress(unit, value, total) {
  if (!UNITS.includes(unit)) {
    throw new RangeError(`不支持的计量单位: ${unit}`);
  }
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) {
    throw new RangeError("总量必须为大于 0 的数字");
  }
  if (unit !== "percent" && !Number.isInteger(total)) {
    throw new RangeError("总页数或总章数必须为正整数");
  }
  if (
    value === "" ||
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "string" && value.trim() === "")
  ) {
    throw new RangeError("进度数值不能为空");
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new RangeError("进度必须为有效数字");
  }

  let normalized;
  if (unit === "percent") {
    normalized = Math.round(num * 10) / 10;
  } else {
    if (!Number.isInteger(num)) {
      throw new RangeError("页码或章节进度必须为整数");
    }
    normalized = num;
  }

  if (normalized < 0 || normalized > total) {
    throw new RangeError(`进度必须在 0 到 ${total} 之间`);
  }
  return normalized;
}

export function computePercent(current, total) {
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(current)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round((current / total) * 100)));
}

function toUtcDayMs(dateInput, timeZone) {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  return Date.UTC(year, month - 1, day);
}

export function calendarDaysBetween(isoTimestamp, nowDate = new Date(), timeZone = undefined) {
  const thenDay = toUtcDayMs(isoTimestamp, timeZone);
  const nowDay = toUtcDayMs(nowDate, timeZone);
  if (thenDay === null || nowDay === null) {
    return 0;
  }
  return Math.max(0, Math.round((nowDay - thenDay) / 86400000));
}

export function getReminderState(book, reminderDays = 3, nowDate = new Date(), timeZone = undefined) {
  if (!book || book.status !== "reading") {
    return { kind: "none", days: 0, label: "" };
  }
  const baseIso = book.lastRecordedAt || book.startedAt || book.createdAt || book.updatedAt;
  if (!baseIso) {
    return { kind: "none", days: 0, label: "" };
  }
  const days = calendarDaysBetween(baseIso, nowDate, timeZone);
  if (days === 0) {
    return { kind: "today", days: 0, label: "今日已记" };
  }
  if (days === 1) {
    return { kind: "recent", days: 1, label: "昨天记录" };
  }
  if (days < reminderDays) {
    return { kind: "recent", days, label: `${days} 天前记录` };
  }
  return { kind: "overdue", days, label: `${days} 天未记 · 记得接上` };
}

const STATUS_PRIORITY = {
  reading: 0,
  want: 1,
  paused: 2,
  completed: 3,
};

export function sortBooks(books, reminderDays = 3, nowDate = new Date(), timeZone = undefined) {
  return [...(books || [])].sort((a, b) => {
    const prioA = STATUS_PRIORITY[a.status] ?? 99;
    const prioB = STATUS_PRIORITY[b.status] ?? 99;
    if (prioA !== prioB) {
      return prioA - prioB;
    }

    if (a.status === "reading") {
      const remA = getReminderState(a, reminderDays, nowDate, timeZone);
      const remB = getReminderState(b, reminderDays, nowDate, timeZone);
      const overA = remA.kind === "overdue" ? 1 : 0;
      const overB = remB.kind === "overdue" ? 1 : 0;
      if (overA !== overB) {
        return overB - overA;
      }
      if (overA === 1 && remA.days !== remB.days) {
        return remB.days - remA.days;
      }
    }

    if (a.status === "completed") {
      const compA = Date.parse(a.completedAt || a.updatedAt || 0) || 0;
      const compB = Date.parse(b.completedAt || b.updatedAt || 0) || 0;
      return compB - compA;
    }

    const timeA = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
    const timeB = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
    return timeB - timeA;
  });
}

export function computeSummaryStats(books, reminderDays = 3, nowDate = new Date(), timeZone = undefined) {
  let readingCount = 0;
  let overdueCount = 0;
  let wantCount = 0;
  let completedCount = 0;
  let pausedCount = 0;
  let weeklyLogsCount = 0;

  for (const book of books || []) {
    if (book.status === "reading") {
      readingCount += 1;
      if (getReminderState(book, reminderDays, nowDate, timeZone).kind === "overdue") {
        overdueCount += 1;
      }
    } else if (book.status === "want") {
      wantCount += 1;
    } else if (book.status === "completed") {
      completedCount += 1;
    } else if (book.status === "paused") {
      pausedCount += 1;
    }

    for (const log of book.logs || []) {
      if (log?.recordedAt && calendarDaysBetween(log.recordedAt, nowDate, timeZone) <= 6) {
        weeklyLogsCount += 1;
      }
    }
  }

  return {
    readingCount,
    overdueCount,
    wantCount,
    completedCount,
    pausedCount,
    weeklyLogsCount,
  };
}

export function getQuickSteps(unit) {
  if (unit === "percent") return [5, 10];
  if (unit === "page") return [10, 25];
  return [1, 2];
}

export function formatProgressText(book) {
  const pct = computePercent(book.current, book.total);
  if (book.unit === "percent") {
    return `${book.current}%`;
  }
  if (book.unit === "page") {
    return `${book.current} / ${book.total} 页 (${pct}%)`;
  }
  return `第 ${book.current} / ${book.total} 章 (${pct}%)`;
}

export const MAX_COVER_LENGTH = 512 * 1024;

const DATA_IMAGE_RE = /^data:image\/(webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function validateCover(raw) {
  if (raw === undefined || raw === null) {
    return "";
  }
  if (typeof raw !== "string") {
    throw new RangeError("封面格式无效");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.length > MAX_COVER_LENGTH) {
    throw new RangeError("封面图片数据过大，请控制在 512KB 以内");
  }
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new RangeError("封面图片链接格式无效");
    }
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || /\s/.test(trimmed)) {
      throw new RangeError("封面图片链接仅支持 http 或 https 协议");
    }
    return trimmed;
  }
  if (DATA_IMAGE_RE.test(trimmed)) {
    return trimmed.replace(/\s+/g, "");
  }
  throw new RangeError("封面仅支持 http(s) 图片链接或常见图片格式（JPG/PNG/WebP/GIF）");
}
