import {
  MAX_COVER_LENGTH,
  computePercent,
  computeSummaryStats,
  formatProgressText,
  getQuickSteps,
  getReminderState,
  validateCover,
} from "./domain.mjs";
import {
  PRESET_CATEGORIES,
  STATUS_LABELS,
  UNIT_LABELS,
  buildBookPatch,
  buildProgressPayload,
  computeCoverDimensions,
  createCoverTaskGuard,
  filterAndSortBooks,
  formatDateTime,
  formatFootprintDelta,
  formatQuickStepLabel,
  getCoverFallbackText,
  shouldHandleCoverPaste,
} from "./ui-helpers.mjs";

const coverTaskGuard = createCoverTaskGuard();

const state = {
  books: [],
  settings: { reminderDays: 3 },
  statusFilter: "all",
  query: "",
  selectedBookId: null,
  expandedInlineBookId: null,
  editingBookId: null,
  dialogCover: "",
};

const els = {
  summaryBar: document.getElementById("summary-bar"),
  statusTabs: document.getElementById("status-tabs"),
  searchInput: document.getElementById("search-input"),
  bookList: document.getElementById("book-list"),
  detailPane: document.getElementById("detail-pane"),
  btnAddBook: document.getElementById("btn-add-book"),
  btnExport: document.getElementById("btn-export"),
  btnImport: document.getElementById("btn-import"),
  fileImport: document.getElementById("file-import"),
  dialog: document.getElementById("book-dialog"),
  form: document.getElementById("book-form"),
  dialogTitle: document.getElementById("dialog-title"),
  dialogError: document.getElementById("dialog-error"),
  btnDialogClose: document.getElementById("btn-dialog-close"),
  btnDialogCancel: document.getElementById("btn-dialog-cancel"),
  btnDialogSubmit: document.getElementById("btn-dialog-submit"),
  fTitle: document.getElementById("f-title"),
  fAuthor: document.getElementById("f-author"),
  fCategory: document.getElementById("f-category"),
  categoryPresets: document.getElementById("category-presets"),
  dialogCoverPreview: document.getElementById("dialog-cover-preview"),
  coverDropzone: document.getElementById("cover-dropzone"),
  fCoverFile: document.getElementById("f-cover-file"),
  fCoverUrl: document.getElementById("f-cover-url"),
  btnClearCover: document.getElementById("btn-clear-cover"),
  totalFieldWrap: document.getElementById("total-field-wrap"),
  totalFieldLabel: document.getElementById("total-field-label"),
  fTotal: document.getElementById("f-total"),
  initialCurrentWrap: document.getElementById("initial-current-wrap"),
  currentFieldLabel: document.getElementById("current-field-label"),
  fCurrent: document.getElementById("f-current"),
  editStatusWrap: document.getElementById("edit-status-wrap"),
  fStatus: document.getElementById("f-status"),
  startReadingWrap: document.getElementById("start-reading-wrap"),
  fStartReading: document.getElementById("f-start-reading"),
  initialNoteWrap: document.getElementById("initial-note-wrap"),
  fNote: document.getElementById("f-note"),
  authDialog: document.getElementById("auth-dialog"),
  authForm: document.getElementById("auth-form"),
  fPasscode: document.getElementById("f-passcode"),
  authError: document.getElementById("auth-error"),
  btnAuthSubmit: document.getElementById("btn-auth-submit"),
  toast: document.getElementById("toast"),
};

let toastTimer = null;
function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

let pendingAuthPromise = null;
let resolvePendingAuth = null;

function promptAuthUnlock() {
  if (pendingAuthPromise) {
    return pendingAuthPromise;
  }
  pendingAuthPromise = new Promise((resolve) => {
    resolvePendingAuth = resolve;
  });
  els.authError.hidden = true;
  els.fPasscode.value = "";
  if (!els.authDialog.open) {
    els.authDialog.showModal();
  }
  els.fPasscode.focus();
  return pendingAuthPromise;
}

async function apiRequest(url, options = {}, allowAuthRetry = true) {
  const res = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const payload = await res.json().catch(() => ({}));
  if (res.status === 401 && payload.authRequired && url !== "/api/auth" && allowAuthRetry) {
    await promptAuthUnlock();
    return apiRequest(url, options, false);
  }
  if (!res.ok) {
    throw new Error(payload.error || `请求失败 (${res.status})`);
  }
  return payload;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function populateBookCoverElement(container, title, coverSrc) {
  container.replaceChildren();
  const renderFallback = () => {
    container.replaceChildren(el("div", "cover-fallback", getCoverFallbackText(title)));
  };

  let safeSrc = "";
  try {
    safeSrc = validateCover(coverSrc);
  } catch {
    safeSrc = "";
  }

  if (!safeSrc) {
    renderFallback();
    return container;
  }

  const img = document.createElement("img");
  img.alt = title ? `${title} 封面` : "书籍封面";
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.addEventListener("error", renderFallback, { once: true });
  img.src = safeSrc;
  container.appendChild(img);
  return container;
}

function createBookCoverNode(title, coverSrc, sizeClass = "cover-sm") {
  const box = el("div", `book-cover ${sizeClass}`);
  return populateBookCoverElement(box, title, coverSrc);
}

async function compressImageBlobToDataUrl(blob) {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("无法读取该图片文件"));
      image.src = objectUrl;
    });

    const { width, height } = computeCoverDimensions(img.naturalWidth, img.naturalHeight, 280, 400);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#faf6ef";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let dataUrl = canvas.toDataURL("image/webp", 0.82);
    if (!dataUrl.startsWith("data:image/webp") || dataUrl.length > MAX_COVER_LENGTH) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    }
    if (dataUrl.length > MAX_COVER_LENGTH) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.62);
    }
    return validateCover(dataUrl);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function ensureValidSelection(visibleBooks) {
  if (state.selectedBookId && state.books.some((b) => b.id === state.selectedBookId)) {
    return;
  }
  state.selectedBookId = visibleBooks[0]?.id || state.books[0]?.id || null;
}

function upsertBookInState(updatedBook) {
  const idx = state.books.findIndex((b) => b.id === updatedBook.id);
  if (idx === -1) {
    state.books.push(updatedBook);
  } else {
    state.books[idx] = updatedBook;
  }
  state.selectedBookId = updatedBook.id;
}

function renderSummary() {
  const stats = computeSummaryStats(state.books, state.settings.reminderDays);
  els.summaryBar.replaceChildren();

  const items = [
    { text: `在读 ${stats.readingCount} 本`, cls: "summary-pill" },
    {
      text: stats.overdueCount > 0 ? `待接上 ${stats.overdueCount} 本` : "无漏记提醒",
      cls: stats.overdueCount > 0 ? "summary-pill has-overdue" : "summary-pill",
    },
    { text: `已读完 ${stats.completedCount} 本`, cls: "summary-pill" },
    { text: `近 7 日记录 ${stats.weeklyLogsCount} 次`, cls: "summary-pill" },
  ];

  for (const item of items) {
    els.summaryBar.appendChild(el("span", item.cls, item.text));
  }
}

function renderTabs() {
  const stats = computeSummaryStats(state.books, state.settings.reminderDays);
  const tabs = [
    { key: "all", label: `全部 (${state.books.length})` },
    { key: "reading", label: `在读 (${stats.readingCount})` },
    { key: "want", label: `想读 (${stats.wantCount})` },
    { key: "completed", label: `已读完 (${stats.completedCount})` },
    { key: "paused", label: `暂搁 (${stats.pausedCount})` },
  ];

  els.statusTabs.replaceChildren();
  for (const tab of tabs) {
    const btn = el("button", tab.key === state.statusFilter ? "tab-btn active" : "tab-btn", tab.label);
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(tab.key === state.statusFilter));
    btn.addEventListener("click", () => {
      state.statusFilter = tab.key;
      renderAll();
    });
    els.statusTabs.appendChild(btn);
  }
}

function buildReminderBadge(book) {
  const rem = getReminderState(book, state.settings.reminderDays);
  if (rem.kind === "today") return el("span", "badge badge-today", rem.label);
  if (rem.kind === "overdue") return el("span", "badge badge-overdue", rem.label);
  if (rem.kind === "recent") return el("span", "badge badge-recent", rem.label);
  return null;
}

async function handleQuickProgress(book, payload, triggerBtn) {
  if (triggerBtn) triggerBtn.disabled = true;
  try {
    const { book: updated } = await apiRequest(`/api/books/${encodeURIComponent(book.id)}/progress`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    upsertBookInState(updated);
    if (state.expandedInlineBookId === book.id && !payload.keepInlineOpen) {
      state.expandedInlineBookId = null;
    }
    renderAll();
    showToast(
      updated.status === "completed"
        ? `🎉 《${updated.title}》已读完！`
        : `已记录《${updated.title}》：${formatProgressText(updated)}`
    );
  } catch (err) {
    showToast(err.message);
  } finally {
    if (triggerBtn) triggerBtn.disabled = false;
  }
}

function renderBookList(visibleBooks) {
  els.bookList.replaceChildren();

  if (state.books.length === 0) {
    const empty = el("div", "empty-card");
    empty.appendChild(el("h3", "", "书斋尚静，添加第一本属灵书籍吧"));
    empty.appendChild(
      el(
        "p",
        "",
        "支持按照 Readest 底部的百分比、页码或章节记录。每次合上书只需点一下快捷按钮，就能留下安静清晰的阅读足迹。"
      )
    );
    const btn = el("button", "btn btn-primary", "+ 添加第一本书");
    btn.type = "button";
    btn.addEventListener("click", () => openAddDialog());
    empty.appendChild(btn);
    els.bookList.appendChild(empty);
    return;
  }

  if (visibleBooks.length === 0) {
    const noMatch = el("div", "empty-card");
    noMatch.appendChild(el("h3", "", "当前筛选条件下没有书籍"));
    noMatch.appendChild(el("p", "", "可以切换上方的状态标签或清空搜索词查看全部书单。"));
    els.bookList.appendChild(noMatch);
    return;
  }

  for (const book of visibleBooks) {
    const card = el("article", book.id === state.selectedBookId ? "book-card selected" : "book-card");
    card.addEventListener("click", (e) => {
      if (e.target.closest("button, input, form, label")) return;
      state.selectedBookId = book.id;
      renderAll();
    });

    const mainLayout = el("div", "card-main-layout");
    mainLayout.appendChild(createBookCoverNode(book.title, book.cover, "cover-sm"));

    const bodyCol = el("div", "card-body-col");

    // Top row
    const top = el("div", "card-top");
    const titleWrap = el("div");
    titleWrap.appendChild(el("div", "book-title", `《${book.title}》`));

    const meta = el("div", "book-meta");
    if (book.author) meta.appendChild(el("span", "", book.author));
    if (book.category) meta.appendChild(el("span", "badge badge-category", book.category));
    if (!book.author && !book.category) meta.appendChild(el("span", "", UNIT_LABELS[book.unit]));
    titleWrap.appendChild(meta);

    const badges = el("div", "card-badges");
    const remBadge = buildReminderBadge(book);
    if (remBadge) badges.appendChild(remBadge);
    badges.appendChild(el("span", `badge badge-status-${book.status}`, STATUS_LABELS[book.status]));

    top.append(titleWrap, badges);
    bodyCol.appendChild(top);

    // Progress bar
    const pct = computePercent(book.current, book.total);
    const progRow = el("div", "progress-row");
    const labels = el("div", "progress-labels");
    labels.appendChild(el("span", "progress-readout", formatProgressText(book)));
    if (book.completedAt && book.status === "completed") {
      labels.appendChild(el("span", "", `读毕于 ${formatDateTime(book.completedAt).split(" ")[0]}`));
    }
    const track = el("div", "progress-track");
    const fill = el("div", book.status === "completed" ? "progress-fill is-completed" : "progress-fill");
    fill.style.width = `${pct}%`;
    track.appendChild(fill);
    progRow.append(labels, track);
    bodyCol.appendChild(progRow);

    // Latest note snippet
    const latestNote = book.logs?.[0]?.note;
    if (latestNote) {
      bodyCol.appendChild(el("div", "latest-note", `“${latestNote}”`));
    }

    // Inline 1-second actions
    const actions = el("div", "quick-actions");
    if (book.status !== "completed") {
      for (const step of getQuickSteps(book.unit)) {
        const chip = el("button", "chip-btn", formatQuickStepLabel(book.unit, step));
        chip.type = "button";
        chip.addEventListener("click", () => handleQuickProgress(book, { delta: step }, chip));
        actions.appendChild(chip);
      }
    }

    const expandBtn = el(
      "button",
      "chip-btn",
      state.expandedInlineBookId === book.id ? "收起输入" : "精确更新…"
    );
    expandBtn.type = "button";
    expandBtn.addEventListener("click", () => {
      state.expandedInlineBookId = state.expandedInlineBookId === book.id ? null : book.id;
      state.selectedBookId = book.id;
      renderAll();
    });
    actions.appendChild(expandBtn);

    if (book.status !== "completed") {
      const doneBtn = el("button", "chip-btn chip-complete", "✓ 读完");
      doneBtn.type = "button";
      doneBtn.addEventListener("click", () => handleQuickProgress(book, { markCompleted: true }, doneBtn));
      actions.appendChild(doneBtn);
    }

    bodyCol.appendChild(actions);
    mainLayout.appendChild(bodyCol);
    card.appendChild(mainLayout);

    // Expanded inline form right inside the card
    if (state.expandedInlineBookId === book.id) {
      const inlineForm = el("form", "inline-editor");
      const numInput = document.createElement("input");
      numInput.type = "number";
      numInput.min = "0";
      numInput.max = String(book.total);
      numInput.step = book.unit === "percent" ? "0.1" : "1";
      numInput.value = String(book.current);
      numInput.setAttribute("aria-label", "最新进度数值");

      const noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.maxLength = 240;
      noteInput.placeholder = "当前章节或一句亮光（选填）";

      const saveBtn = el("button", "btn btn-primary btn-sm", "保存");
      saveBtn.type = "submit";

      inlineForm.addEventListener("submit", (e) => {
        e.preventDefault();
        handleQuickProgress(book, buildProgressPayload(numInput.value, noteInput.value), saveBtn);
      });

      inlineForm.append(numInput, noteInput, saveBtn);
      card.appendChild(inlineForm);
    }

    els.bookList.appendChild(card);
  }
}

function renderDetailPane() {
  els.detailPane.replaceChildren();
  const book = state.books.find((b) => b.id === state.selectedBookId);

  if (!book) {
    const placeholder = el("div", "empty-card");
    placeholder.appendChild(el("h3", "", "阅读足迹与亮光面板"));
    placeholder.appendChild(
      el("p", "", "在左侧选择或添加一本书后，这里会展示该书每一次进度推进的时间线，也可以随时写下一句读后亮光。")
    );
    els.detailPane.appendChild(placeholder);
    return;
  }

  const card = el("div", "detail-card");

  // Header
  const header = el("div", "detail-header");
  const headerLeft = el("div", "detail-header-left");
  headerLeft.appendChild(createBookCoverNode(book.title, book.cover, "cover-lg"));
  const info = el("div");
  info.appendChild(el("div", "detail-title", `《${book.title}》`));
  const metaLine = [book.author, book.category, UNIT_LABELS[book.unit]].filter(Boolean).join(" · ");
  info.appendChild(el("div", "book-meta", metaLine));
  headerLeft.appendChild(info);

  const badgeWrap = el("div", "card-badges");
  const remBadge = buildReminderBadge(book);
  if (remBadge) badgeWrap.appendChild(remBadge);
  badgeWrap.appendChild(el("span", `badge badge-status-${book.status}`, STATUS_LABELS[book.status]));
  header.append(headerLeft, badgeWrap);
  card.appendChild(header);

  // Metadata actions
  const actionRow = el("div", "detail-actions");
  const editBtn = el("button", "btn btn-ghost btn-sm", "编辑信息");
  editBtn.type = "button";
  editBtn.addEventListener("click", () => openEditDialog(book));
  actionRow.appendChild(editBtn);

  if (book.status !== "completed") {
    const togglePauseBtn = el(
      "button",
      "btn btn-ghost btn-sm",
      book.status === "paused" ? "恢复在读" : "设为暂搁"
    );
    togglePauseBtn.type = "button";
    togglePauseBtn.addEventListener("click", async () => {
      try {
        const nextStatus = book.status === "paused" ? "reading" : "paused";
        const { book: updated } = await apiRequest(`/api/books/${encodeURIComponent(book.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        });
        upsertBookInState(updated);
        renderAll();
        showToast(nextStatus === "paused" ? "已设为暂搁（暂停未记提醒）" : "已恢复为在读");
      } catch (err) {
        showToast(err.message);
      }
    });
    actionRow.appendChild(togglePauseBtn);
  }

  const delBtn = el("button", "btn btn-danger-ghost btn-sm", "删除书籍");
  delBtn.type = "button";
  delBtn.addEventListener("click", async () => {
    if (!window.confirm(`确定要删除《${book.title}》及其全部阅读足迹吗？此操作不可撤销。`)) return;
    try {
      await apiRequest(`/api/books/${encodeURIComponent(book.id)}`, { method: "DELETE" });
      state.books = state.books.filter((b) => b.id !== book.id);
      if (state.selectedBookId === book.id) state.selectedBookId = null;
      renderAll();
      showToast(`已删除《${book.title}》`);
    } catch (err) {
      showToast(err.message);
    }
  });
  actionRow.appendChild(delBtn);
  card.appendChild(actionRow);

  // Persistent check-in panel
  const checkinForm = el("form", "checkin-panel");
  checkinForm.appendChild(el("h3", "", "记录最新进度与亮光"));

  const sliderRow = el("div", "slider-row");
  const rangeInput = document.createElement("input");
  rangeInput.type = "range";
  rangeInput.min = "0";
  rangeInput.max = String(book.total);
  rangeInput.step = book.unit === "percent" ? "0.5" : "1";
  rangeInput.value = String(book.current);
  rangeInput.setAttribute("aria-label", "拖动滑块调整进度");

  const numInput = document.createElement("input");
  numInput.type = "number";
  numInput.min = "0";
  numInput.max = String(book.total);
  numInput.step = book.unit === "percent" ? "0.1" : "1";
  numInput.value = String(book.current);
  numInput.setAttribute("aria-label", "输入当前进度");

  rangeInput.addEventListener("input", () => {
    numInput.value = rangeInput.value;
  });
  numInput.addEventListener("input", () => {
    if (numInput.value !== "") rangeInput.value = numInput.value;
  });

  const suffixText =
    book.unit === "percent" ? "%" : book.unit === "page" ? `/ ${book.total} 页` : `/ ${book.total} 章`;
  sliderRow.append(rangeInput, numInput, el("span", "unit-suffix", suffixText));
  checkinForm.appendChild(sliderRow);

  const noteRow = el("div", "note-input-row");
  const noteInput = document.createElement("input");
  noteInput.type = "text";
  noteInput.maxLength = 240;
  noteInput.placeholder = "当前章节位置或一句读后亮光（选填）";
  const submitBtn = el("button", "btn btn-primary btn-sm", "保存记录");
  submitBtn.type = "submit";
  noteRow.append(noteInput, submitBtn);
  checkinForm.appendChild(noteRow);

  checkinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    handleQuickProgress(book, buildProgressPayload(numInput.value, noteInput.value), submitBtn);
  });
  card.appendChild(checkinForm);

  // Footprint timeline
  const timelineSec = el("div", "timeline-section");
  timelineSec.appendChild(el("h3", "", `阅读足迹 (${book.logs?.length || 0})`));

  if (!book.logs || book.logs.length === 0) {
    timelineSec.appendChild(
      el("p", "book-meta", "还没有进度推进记录。每次点左侧快捷按钮或在上方保存，都会自动留下一条足迹。")
    );
  } else {
    const list = el("div", "timeline-list");
    for (const log of book.logs) {
      const item = el("div", "timeline-item");
      const top = el("div", "timeline-top");
      top.appendChild(el("span", "timeline-delta", formatFootprintDelta(book.unit, log)));

      const rightMeta = el("div", "book-meta");
      rightMeta.appendChild(el("span", "timeline-time", formatDateTime(log.recordedAt)));
      const logDelBtn = el("button", "log-del-btn", "删除");
      logDelBtn.type = "button";
      logDelBtn.title = "删除此条误记足迹（不回退当前进度）";
      logDelBtn.addEventListener("click", async () => {
        if (!window.confirm("仅删除这条历史足迹记录，不会回退书籍当前进度。确定删除吗？")) return;
        try {
          const { book: updated } = await apiRequest(
            `/api/books/${encodeURIComponent(book.id)}/logs/${encodeURIComponent(log.id)}`,
            { method: "DELETE" }
          );
          upsertBookInState(updated);
          renderAll();
          showToast("已删除该条足迹");
        } catch (err) {
          showToast(err.message);
        }
      });
      rightMeta.appendChild(logDelBtn);
      top.appendChild(rightMeta);
      item.appendChild(top);

      if (log.note) {
        item.appendChild(el("div", "timeline-note", log.note));
      }
      list.appendChild(item);
    }
    timelineSec.appendChild(list);
  }

  card.appendChild(timelineSec);
  els.detailPane.appendChild(card);
}

function renderAll() {
  const visibleBooks = filterAndSortBooks(state.books, {
    statusFilter: state.statusFilter,
    query: state.query,
    reminderDays: state.settings.reminderDays,
  });
  ensureValidSelection(visibleBooks);
  renderSummary();
  renderTabs();
  renderBookList(visibleBooks);
  renderDetailPane();
}

// --- Add / Edit Dialog ---
function getSelectedDialogUnit() {
  return els.form.querySelector('input[name="unit"]:checked')?.value || "percent";
}

function syncDialogUnitFields() {
  const unit = getSelectedDialogUnit();
  if (unit === "percent") {
    els.totalFieldWrap.hidden = true;
    els.fTotal.required = false;
    els.currentFieldLabel.textContent = "当前已读进度 (%)";
    els.fCurrent.step = "0.1";
    els.fCurrent.max = "100";
  } else {
    els.totalFieldWrap.hidden = false;
    els.fTotal.required = true;
    els.totalFieldLabel.textContent = unit === "page" ? "总页数 *" : "总章数 *";
    els.fTotal.placeholder = unit === "page" ? "例如：240" : "例如：12";
    els.currentFieldLabel.textContent = unit === "page" ? "当前已读页码" : "当前已读章数";
    els.fCurrent.step = "1";
    els.fCurrent.removeAttribute("max");
  }
}

function syncDialogCoverPreview() {
  populateBookCoverElement(els.dialogCoverPreview, els.fTitle.value, state.dialogCover);
  els.btnClearCover.hidden = !state.dialogCover;
  if (state.dialogCover.startsWith("data:image/")) {
    els.fCoverUrl.placeholder = "已设置本地图片封面（粘贴链接可替换）";
  } else {
    els.fCoverUrl.placeholder = "或粘贴 https:// 封面图片链接…";
  }
}

function syncCoverBusyState() {
  const busy = coverTaskGuard.isBusy();
  els.btnDialogSubmit.disabled = busy;
  els.btnDialogSubmit.textContent = busy ? "正在处理封面…" : "保存书籍";
}

function invalidatePendingCoverTask() {
  coverTaskGuard.invalidate();
  syncCoverBusyState();
}

async function applyCoverImageFile(file, sourceLabel = "已选入并压缩封面图片") {
  if (!file || !file.type.startsWith("image/")) {
    showToast("请选择有效的图片文件");
    return;
  }
  const token = coverTaskGuard.begin();
  syncCoverBusyState();
  try {
    const compressed = await compressImageBlobToDataUrl(file);
    if (!coverTaskGuard.isCurrent(token) || !els.dialog.open) {
      return;
    }
    state.dialogCover = compressed;
    els.fCoverUrl.value = "";
    syncDialogCoverPreview();
    showToast(sourceLabel);
  } catch (err) {
    if (coverTaskGuard.isCurrent(token) && els.dialog.open) {
      showToast(err.message || "封面处理失败");
    }
  } finally {
    coverTaskGuard.finish(token);
    syncCoverBusyState();
  }
}

function openAddDialog() {
  invalidatePendingCoverTask();
  state.editingBookId = null;
  state.dialogCover = "";
  els.dialogTitle.textContent = "添加书籍";
  els.form.reset();
  els.fCurrent.value = "0";
  els.fStartReading.checked = true;
  els.initialCurrentWrap.hidden = false;
  els.startReadingWrap.hidden = false;
  els.initialNoteWrap.hidden = false;
  els.editStatusWrap.hidden = true;
  els.dialogError.hidden = true;
  syncDialogUnitFields();
  syncDialogCoverPreview();
  els.dialog.showModal();
  els.fTitle.focus();
}

function openEditDialog(book) {
  invalidatePendingCoverTask();
  state.editingBookId = book.id;
  state.dialogCover = book.cover || "";
  els.dialogTitle.textContent = "编辑书籍信息";
  els.form.reset();
  els.fTitle.value = book.title;
  els.fAuthor.value = book.author || "";
  els.fCategory.value = book.category || "";
  els.fCoverUrl.value = /^https?:\/\//i.test(state.dialogCover) ? state.dialogCover : "";
  const radio = els.form.querySelector(`input[name="unit"][value="${book.unit}"]`);
  if (radio) radio.checked = true;
  if (book.unit !== "percent") {
    els.fTotal.value = String(book.total);
  }
  els.fStatus.value = book.status;
  els.initialCurrentWrap.hidden = true;
  els.startReadingWrap.hidden = true;
  els.initialNoteWrap.hidden = true;
  els.editStatusWrap.hidden = false;
  els.dialogError.hidden = true;
  syncDialogUnitFields();
  syncDialogCoverPreview();
  els.dialog.showModal();
  els.fTitle.focus();
}

function initCategoryPresets() {
  els.categoryPresets.replaceChildren();
  for (const cat of PRESET_CATEGORIES) {
    const btn = el("button", "preset-chip", cat);
    btn.type = "button";
    btn.addEventListener("click", () => {
      els.fCategory.value = cat;
    });
    els.categoryPresets.appendChild(btn);
  }
}

els.form.querySelectorAll('input[name="unit"]').forEach((radio) => {
  radio.addEventListener("change", syncDialogUnitFields);
});

els.btnAddBook.addEventListener("click", openAddDialog);
els.btnDialogClose.addEventListener("click", () => els.dialog.close());
els.btnDialogCancel.addEventListener("click", () => els.dialog.close());
els.dialog.addEventListener("close", () => invalidatePendingCoverTask());

els.fTitle.addEventListener("input", () => {
  if (!state.dialogCover) syncDialogCoverPreview();
});

els.coverDropzone.addEventListener("click", (e) => {
  if (e.target === els.fCoverFile) return;
  els.fCoverFile.click();
});
els.coverDropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.fCoverFile.click();
  }
});

els.fCoverFile.addEventListener("change", () => {
  const file = els.fCoverFile.files?.[0];
  if (file) applyCoverImageFile(file);
  els.fCoverFile.value = "";
});

els.coverDropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.coverDropzone.classList.add("dragover");
});
els.coverDropzone.addEventListener("dragleave", (e) => {
  if (!els.coverDropzone.contains(e.relatedTarget)) {
    els.coverDropzone.classList.remove("dragover");
  }
});
els.coverDropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.coverDropzone.classList.remove("dragover");
  const file = e.dataTransfer?.files?.[0];
  if (file) applyCoverImageFile(file, "已拖入并压缩封面图片");
});

document.addEventListener("paste", (e) => {
  const items = Array.from(e.clipboardData?.items || []);
  const itemTypes = items.map((item) => item.type);
  const activeEl = document.activeElement;
  if (
    !shouldHandleCoverPaste({
      dialogOpen: els.dialog.open && !els.authDialog.open,
      itemTypes,
      activeTagName: activeEl?.tagName || "",
      isDropzoneFocused: activeEl === els.coverDropzone,
    })
  ) {
    return;
  }
  const imgItem = items.find((item) => item.type.startsWith("image/"));
  const file = imgItem?.getAsFile();
  if (!file) return;
  e.preventDefault();
  applyCoverImageFile(file, "已从剪贴板粘贴封面图片");
});

els.fCoverUrl.addEventListener("input", () => {
  invalidatePendingCoverTask();
  const urlVal = els.fCoverUrl.value.trim();
  if (urlVal) {
    state.dialogCover = urlVal;
  } else if (!/^data:image\//i.test(state.dialogCover)) {
    state.dialogCover = "";
  }
  syncDialogCoverPreview();
});

els.btnClearCover.addEventListener("click", () => {
  invalidatePendingCoverTask();
  state.dialogCover = "";
  els.fCoverUrl.value = "";
  els.fCoverFile.value = "";
  syncDialogCoverPreview();
});

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (coverTaskGuard.isBusy()) return;
  els.dialogError.hidden = true;
  const unit = getSelectedDialogUnit();

  try {
    const validatedCover = validateCover(state.dialogCover);
    if (state.editingBookId) {
      const originalBook = state.books.find((b) => b.id === state.editingBookId);
      const patch = buildBookPatch(originalBook, {
        title: els.fTitle.value,
        author: els.fAuthor.value,
        category: els.fCategory.value,
        cover: validatedCover,
        unit,
        total: els.fTotal.value,
        status: els.fStatus.value,
      });
      const { book } = await apiRequest(`/api/books/${encodeURIComponent(state.editingBookId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      upsertBookInState(book);
      els.dialog.close();
      renderAll();
      showToast(`已更新《${book.title}》`);
    } else {
      const payload = {
        title: els.fTitle.value,
        author: els.fAuthor.value,
        category: els.fCategory.value,
        cover: validatedCover,
        unit,
        ...(unit !== "percent" ? { total: Number(els.fTotal.value) } : {}),
        current: els.fCurrent.value === "" ? 0 : Number(els.fCurrent.value),
        startReading: els.fStartReading.checked,
        note: els.fNote.value,
      };
      const { book } = await apiRequest("/api/books", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      upsertBookInState(book);
      if (state.statusFilter !== "all" && state.statusFilter !== book.status) {
        state.statusFilter = "all";
      }
      els.dialog.close();
      renderAll();
      showToast(`已添加《${book.title}》`);
    }
  } catch (err) {
    els.dialogError.textContent = err.message;
    els.dialogError.hidden = false;
  }
});

// --- Search & Backup Export / Import ---
els.searchInput.addEventListener("input", () => {
  state.query = els.searchInput.value;
  renderAll();
});

els.btnExport.addEventListener("click", async () => {
  try {
    const data = await apiRequest("/api/data");
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const today = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reading-backup-${today}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("已导出阅读备份 JSON");
  } catch (err) {
    showToast(err.message);
  }
});

els.btnImport.addEventListener("click", () => {
  els.fileImport.value = "";
  els.fileImport.click();
});

els.fileImport.addEventListener("change", async () => {
  const file = els.fileImport.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (
      state.books.length > 0 &&
      !window.confirm(`导入备份将用文件中的 ${parsed?.books?.length ?? 0} 本书覆盖当前列表，是否继续？`)
    ) {
      return;
    }
    const imported = await apiRequest("/api/data/import", {
      method: "PUT",
      body: JSON.stringify(parsed),
    });
    state.books = imported.books || [];
    state.settings = imported.settings || { reminderDays: 3 };
    state.selectedBookId = null;
    renderAll();
    showToast(`成功导入 ${state.books.length} 本书籍记录`);
  } catch (err) {
    showToast(err.message || "备份文件格式无效");
  }
});

els.authDialog.addEventListener("cancel", (e) => {
  e.preventDefault();
});

els.authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  els.authError.hidden = true;
  els.btnAuthSubmit.disabled = true;
  try {
    await apiRequest(
      "/api/auth",
      {
        method: "POST",
        body: JSON.stringify({ passcode: els.fPasscode.value }),
      },
      false
    );
    els.authDialog.close();
    const resolver = resolvePendingAuth;
    pendingAuthPromise = null;
    resolvePendingAuth = null;
    showToast("已解锁阅读手账");
    if (resolver) resolver();
  } catch (err) {
    els.authError.textContent = err.message || "访问口令不正确";
    els.authError.hidden = false;
    els.fPasscode.select();
  } finally {
    els.btnAuthSubmit.disabled = false;
  }
});

// --- Bootstrap ---
async function init() {
  initCategoryPresets();
  try {
    const data = await apiRequest("/api/data");
    state.books = data.books || [];
    state.settings = data.settings || { reminderDays: 3 };
    renderAll();
  } catch (err) {
    els.summaryBar.textContent = `加载失败：${err.message}`;
  }
}

init();
