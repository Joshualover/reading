import { sortBooks } from "./domain.mjs";

export const STATUS_LABELS = {
  want: "想读",
  reading: "在读",
  completed: "已读完",
  paused: "暂搁",
};

export const UNIT_LABELS = {
  percent: "百分比 (%)",
  page: "页码 (页)",
  chapter: "章节 (章)",
};

export const PRESET_CATEGORIES = ["灵修", "神学", "传记", "研经", "护教", "教会历史"];

export function escapeHtml(raw) {
  return String(raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function filterAndSortBooks(
  books,
  { statusFilter = "all", query = "", reminderDays = 3, nowDate = new Date(), timeZone = undefined } = {}
) {
  const sorted = sortBooks(books || [], reminderDays, nowDate, timeZone);
  const trimmedQuery = String(query || "").trim().toLowerCase();

  return sorted.filter((book) => {
    if (statusFilter && statusFilter !== "all" && book.status !== statusFilter) {
      return false;
    }
    if (!trimmedQuery) {
      return true;
    }
    const latestNote = book.logs?.[0]?.note || "";
    const haystack = `${book.title || ""} ${book.author || ""} ${book.category || ""} ${latestNote}`.toLowerCase();
    return haystack.includes(trimmedQuery);
  });
}

function formatUnitValue(unit, val) {
  if (unit === "percent") return `${val}%`;
  if (unit === "page") return `${val} 页`;
  return `第 ${val} 章`;
}

function formatUnitDelta(unit, delta) {
  const sign = delta > 0 ? "+" : "";
  if (unit === "percent") return `${sign}${delta}%`;
  if (unit === "page") return `${sign}${delta} 页`;
  return `${sign}${delta} 章`;
}

export function formatFootprintDelta(bookUnit, log) {
  const effectiveUnit = log?.unit || bookUnit;
  const { fromValue, toValue, delta } = log;
  if (delta === 0) {
    return `${formatUnitValue(effectiveUnit, toValue)} · 批注`;
  }
  return `${formatUnitValue(effectiveUnit, fromValue)} → ${formatUnitValue(effectiveUnit, toValue)} (${formatUnitDelta(effectiveUnit, delta)})`;
}

export function buildProgressPayload(rawCurrent, rawNote) {
  const trimmedCurrent = String(rawCurrent ?? "").trim();
  const payload = { note: String(rawNote ?? "") };
  if (trimmedCurrent !== "") {
    payload.current = Number(trimmedCurrent);
  }
  return payload;
}

export function buildBookPatch(originalBook, formValues) {
  const unit = formValues.unit;
  const patch = {
    title: formValues.title,
    author: formValues.author,
    category: formValues.category,
    unit,
    ...(unit !== "percent" ? { total: Number(formValues.total) } : {}),
  };
  if (formValues.cover !== undefined) {
    patch.cover = formValues.cover;
  }
  if (formValues.status && formValues.status !== originalBook?.status) {
    patch.status = formValues.status;
  }
  return patch;
}

export function getCoverFallbackText(title) {
  const cleaned = String(title ?? "")
    .trim()
    .replace(/^[\s《》「」『』"'“”‘’（()）[\]【】·\-:：]+/u, "")
    .replace(/[\s《》「」『』"'“”‘’（()）[\]【】·\-:：]+$/u, "");
  const chars = Array.from(cleaned).slice(0, 2).join("");
  return chars || "书";
}

export function computeCoverDimensions(srcWidth, srcHeight, maxWidth = 280, maxHeight = 400) {
  if (!Number.isFinite(srcWidth) || !Number.isFinite(srcHeight) || srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxWidth, height: maxHeight };
  }
  const scale = Math.min(1, maxWidth / srcWidth, maxHeight / srcHeight);
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export function shouldHandleCoverPaste({ dialogOpen, itemTypes = [], activeTagName = "", isDropzoneFocused = false }) {
  if (!dialogOpen) return false;
  const hasImage = itemTypes.some((t) => typeof t === "string" && t.startsWith("image/"));
  if (!hasImage) return false;
  if (isDropzoneFocused) return true;
  const isTextInput = activeTagName === "INPUT" || activeTagName === "TEXTAREA";
  const hasText = itemTypes.some((t) => t === "text/plain");
  if (isTextInput && hasText) return false;
  return true;
}

export function createCoverTaskGuard() {
  let token = 0;
  let active = false;
  return {
    begin() {
      token += 1;
      active = true;
      return token;
    },
    isCurrent(candidate) {
      return active && candidate === token;
    },
    finish(candidate) {
      if (candidate === token) {
        active = false;
      }
    },
    invalidate() {
      token += 1;
      active = false;
    },
    isBusy() {
      return active;
    },
  };
}

export function formatQuickStepLabel(unit, step) {
  if (unit === "percent") return `+${step}%`;
  if (unit === "page") return `+${step} 页`;
  return `+${step} 章`;
}

export function formatDateTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}
