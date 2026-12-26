const STORAGE_KEY = "tiling_tauri_columns_v2";
const MIN_PANE_W = 280;
const DEFAULT_PANE_W = 560;
const ACCENTS = ["#e5b84b", "#72c7a2", "#79a8ff", "#d69ad0"];

const invoke = window.__TAURI__?.core?.invoke;

const state = {
  columns: [],
  activeId: null,
  accent: ACCENTS[0],
};

const ribbonEl = document.getElementById("ribbon");
const chipsEl = document.getElementById("chips");
const countEl = document.getElementById("col-count");
const formEl = document.getElementById("open-form");
const inputEl = document.getElementById("url-input");

const paneRegistry = new Map();
let syncScheduled = false;
let lastErrorText = "";

function setStatusError(message) {
  lastErrorText = String(message || "");
  countEl.textContent = lastErrorText
    ? `ERR: ${lastErrorText.slice(0, 48)}`
    : `${state.columns.length} КОЛ.`;
  countEl.title = lastErrorText;
}

function normalizeUrl(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.includes(".") && !value.includes(" ")) return `https://${value}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || "PAGE";
  } catch {
    return "PAGE";
  }
}

function clampPaneWidth(value) {
  const max = Math.max(MIN_PANE_W, window.innerWidth - 24);
  return Math.min(max, Math.max(MIN_PANE_W, Math.round(Number(value) || DEFAULT_PANE_W)));
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The app remains usable when storage is unavailable.
  }
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.columns) && saved.columns.length) {
      state.columns = saved.columns
        .filter((column) => column && typeof column.id === "string" && typeof column.url === "string")
        .map((column) => ({
          id: column.id,
          title: String(column.title || getHostname(column.url)).slice(0, 80),
          url: column.url,
          width: clampPaneWidth(column.width),
          status: "init",
        }));
    }
    if (saved?.activeId && state.columns.some((column) => column.id === saved.activeId)) {
      state.activeId = saved.activeId;
    }
    if (ACCENTS.includes(saved?.accent)) state.accent = saved.accent;
  } catch {
    state.columns = [];
  }

  if (!state.columns.length) {
    const url = "https://example.com";
    state.columns = [{
      id: crypto.randomUUID(),
      title: getHostname(url).toUpperCase(),
      url,
      width: DEFAULT_PANE_W,
      status: "init",
    }];
  }
  state.activeId ||= state.columns[0].id;
  document.documentElement.style.setProperty("--accent", state.accent);
}

function getPaneRectPayload(column, entry) {
  const rect = entry.slotEl.getBoundingClientRect();
  const ribbonRect = ribbonEl.getBoundingClientRect();
  const left = Math.max(rect.left, ribbonRect.left);
  const right = Math.min(rect.right, ribbonRect.right);
  const width = Math.max(0, right - left);
  const visible =
    width > 10 &&
    rect.height > 10 &&
    rect.bottom > ribbonRect.top &&
    rect.top < ribbonRect.bottom;

  return {
    id: column.id,
    url: column.url,
    x: left,
    y: rect.top,
    width,
    height: rect.height,
    visible,
  };
}

function setPaneStatus(column, entry, text) {
  column.status = text;
  if (entry?.statusEl) entry.statusEl.textContent = text;
}

async function mountNativePane(column, entry) {
  if (!invoke) {
    setStatusError("TAURI invoke недоступен");
    setPaneStatus(column, entry, "NO_API");
    return;
  }
  if (entry.mounted) return;

  entry.mounted = true;
  setPaneStatus(column, entry, "OPEN");
  try {
    await invoke("open_pane", { rect: getPaneRectPayload(column, entry) });
    entry.lastUrl = column.url;
    setPaneStatus(column, entry, "READY");
    setStatusError("");
  } catch (error) {
    entry.mounted = false;
    setPaneStatus(column, entry, "ERR");
    setStatusError(`open_pane: ${error}`);
  }
}

async function navigateNativePane(column, entry) {
  if (!invoke) return;
  if (!entry.mounted) return mountNativePane(column, entry);

  setPaneStatus(column, entry, "NAV");
  try {
    await invoke("navigate_pane", { id: column.id, url: column.url });
    entry.lastUrl = column.url;
    setPaneStatus(column, entry, "READY");
    setStatusError("");
  } catch (error) {
    setPaneStatus(column, entry, "ERR");
    setStatusError(`navigate_pane: ${error}`);
  }
}

async function reloadNativePane(column, entry) {
  if (!invoke) return;
  setPaneStatus(column, entry, "RELOAD");
  try {
    await invoke("reload_pane", { id: column.id });
    setPaneStatus(column, entry, "READY");
  } catch (error) {
    setPaneStatus(column, entry, "ERR");
    setStatusError(`reload_pane: ${error}`);
  }
}

async function openExternalPopup(column) {
  if (!invoke) return;
  try {
    await invoke("open_pane_window", { id: column.id, url: column.url });
  } catch (error) {
    setStatusError(`open_pane_window: ${error}`);
  }
}

async function unmountNativePane(id) {
  if (!invoke) return;
  try {
    await invoke("close_pane", { id });
  } catch (error) {
    setStatusError(`close_pane: ${error}`);
  }
}

function scheduleSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  requestAnimationFrame(async () => {
    syncScheduled = false;
    const rects = [];

    for (const column of state.columns) {
      const entry = paneRegistry.get(column.id);
      if (!entry) continue;
      if (!entry.mounted) {
        await mountNativePane(column, entry);
      } else if (entry.lastUrl !== column.url) {
        await navigateNativePane(column, entry);
      }
      if (entry.mounted) rects.push(getPaneRectPayload(column, entry));
    }

    if (invoke && rects.length) {
      try {
        await invoke("sync_panes", { rects });
      } catch (error) {
        setStatusError(`sync_panes: ${error}`);
      }
    }
  });
}

function syncFocusClasses(shouldScroll = false) {
  document.querySelectorAll(".pane").forEach((pane) => {
    const active = pane.dataset.id === state.activeId;
    pane.classList.toggle("is-focused", active);
    if (active && shouldScroll) pane.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
  document.querySelectorAll(".chip").forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.id === state.activeId);
  });
}

function setActive(id, shouldScroll = false) {
  if (!state.columns.some((column) => column.id === id)) return;
  state.activeId = id;
  syncFocusClasses(shouldScroll);
  saveState();
}

function renderChips() {
  chipsEl.replaceChildren();
  state.columns.forEach((column, index) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.dataset.id = column.id;
    chip.textContent = `${String(index + 1).padStart(2, "0")} ${column.title}`;
    chip.addEventListener("click", () => setActive(column.id, true));
    chipsEl.append(chip);
  });
  syncFocusClasses();
}

function setupResize(column, pane) {
  const handle = pane.querySelector(".pane-resize-handle");
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    pane.classList.add("is-resizing");
    const startX = event.clientX;
    const startWidth = column.width;

    const move = (moveEvent) => {
      column.width = clampPaneWidth(startWidth + moveEvent.clientX - startX);
      pane.style.setProperty("--pane-w", `${column.width}px`);
      scheduleSync();
    };
    const end = () => {
      pane.classList.remove("is-resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      saveState();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  });
}

function renderPane(column) {
  const pane = document.createElement("section");
  pane.className = "pane";
  pane.dataset.id = column.id;
  pane.style.setProperty("--pane-w", `${column.width}px`);

  pane.innerHTML = `
    <header class="pane-header">
      <span class="pane-status"></span>
      <span class="pane-title" title="${escapeHtml(column.url)}">${escapeHtml(column.title)}</span>
      <div class="pane-actions">
        <button type="button" data-action="reload" title="Обновить">↻</button>
        <button type="button" data-action="popup" title="Открыть отдельным окном">↗</button>
        <button type="button" data-action="close" title="Закрыть колонку">×</button>
      </div>
    </header>
    <div class="pane-slot"></div>
    <div class="pane-resize-handle" title="Изменить ширину"></div>
  `;

  const entry = {
    pane,
    titleEl: pane.querySelector(".pane-title"),
    statusEl: pane.querySelector(".pane-status"),
    slotEl: pane.querySelector(".pane-slot"),
    mounted: false,
    lastUrl: null,
  };
  paneRegistry.set(column.id, entry);
  setPaneStatus(column, entry, column.status || "init");

  pane.addEventListener("pointerdown", () => setActive(column.id));
  pane.querySelector('[data-action="reload"]').addEventListener("click", () => {
    reloadNativePane(column, entry);
  });
  pane.querySelector('[data-action="popup"]').addEventListener("click", () => {
    openExternalPopup(column);
  });
  pane.querySelector('[data-action="close"]').addEventListener("click", () => {
    closePane(column.id);
  });

  setupResize(column, pane);
  ribbonEl.append(pane);
}

function escapeHtml(value) {
  const element = document.createElement("span");
  element.textContent = value;
  return element.innerHTML;
}

function render() {
  ribbonEl.replaceChildren();
  paneRegistry.clear();
  state.columns.forEach(renderPane);
  renderChips();
  setStatusError("");
  scheduleSync();
}

async function closePane(id) {
  const index = state.columns.findIndex((column) => column.id === id);
  if (index === -1) return;

  await unmountNativePane(id);
  paneRegistry.delete(id);
  state.columns.splice(index, 1);
  if (!state.columns.length) {
    const url = "https://example.com";
    state.columns.push({
      id: crypto.randomUUID(),
      title: getHostname(url).toUpperCase(),
      url,
      width: DEFAULT_PANE_W,
      status: "init",
    });
  }
  if (state.activeId === id) {
    state.activeId = state.columns[Math.min(index, state.columns.length - 1)].id;
  }
  saveState();
  render();
}

function addPane(rawUrl) {
  const url = normalizeUrl(rawUrl);
  if (!url) return;
  const column = {
    id: crypto.randomUUID(),
    title: getHostname(url).toUpperCase(),
    url,
    width: DEFAULT_PANE_W,
    status: "init",
  };
  state.columns.push(column);
  state.activeId = column.id;
  saveState();
  render();
  requestAnimationFrame(() => {
    ribbonEl.scrollTo({ left: ribbonEl.scrollWidth, behavior: "smooth" });
  });
}

function moveActive(direction) {
  if (!state.columns.length) return;
  const index = state.columns.findIndex((column) => column.id === state.activeId);
  const nextIndex = (Math.max(index, 0) + direction + state.columns.length) % state.columns.length;
  setActive(state.columns[nextIndex].id, true);
}

formEl.addEventListener("submit", (event) => {
  event.preventDefault();
  addPane(inputEl.value);
  inputEl.value = "";
});

document.getElementById("prev-col").addEventListener("click", () => moveActive(-1));
document.getElementById("next-col").addEventListener("click", () => moveActive(1));
document.getElementById("toggle-accent").addEventListener("click", () => {
  const index = ACCENTS.indexOf(state.accent);
  state.accent = ACCENTS[(index + 1) % ACCENTS.length];
  document.documentElement.style.setProperty("--accent", state.accent);
  saveState();
});

window.addEventListener("resize", scheduleSync);
window.addEventListener("scroll", scheduleSync, true);
ribbonEl.addEventListener("scroll", scheduleSync);

document.addEventListener("keydown", (event) => {
  if (event.ctrlKey && event.key.toLowerCase() === "k") {
    event.preventDefault();
    inputEl.focus();
  }
  if (event.altKey && event.key.toLowerCase() === "h") {
    event.preventDefault();
    moveActive(-1);
  }
  if (event.altKey && event.key.toLowerCase() === "l") {
    event.preventDefault();
    moveActive(1);
  }
});

loadState();
render();
