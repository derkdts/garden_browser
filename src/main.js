import {
  ACCENTS,
  DEFAULT_PANE_WIDTH,
  clampPaneWidth,
  createDefaultColumn,
  getHostname,
  loadBrowserState,
  normalizeUrl,
  saveBrowserState,
} from "./browser-state.js";
import { NativePaneBridge } from "./native-panes.js";

const invoke = window.__TAURI__?.core?.invoke;
const state = loadBrowserState({ viewportWidth: window.innerWidth });

const ribbonEl = document.getElementById("ribbon");
const chipsEl = document.getElementById("chips");
const countEl = document.getElementById("col-count");
const formEl = document.getElementById("open-form");
const inputEl = document.getElementById("url-input");

const paneRegistry = new Map();
let syncScheduled = false;
let syncInProgress = false;
let syncRequested = false;

function setStatusError(message) {
  const text = String(message || "");
  countEl.textContent = text
    ? `ERR: ${text.slice(0, 48)}`
    : `${state.columns.length} КОЛ.`;
  countEl.title = text;
}

function saveState() {
  saveBrowserState(state);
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

const nativePanes = new NativePaneBridge({
  invoke,
  onError: setStatusError,
  setStatus: setPaneStatus,
});

function scheduleSync() {
  syncRequested = true;
  if (syncScheduled || syncInProgress) return;
  syncScheduled = true;
  requestAnimationFrame(async () => {
    syncScheduled = false;
    syncInProgress = true;
    try {
      do {
        syncRequested = false;
        const rects = [];

        for (const column of state.columns) {
          const entry = paneRegistry.get(column.id);
          if (!entry) continue;
          if (!entry.mounted) {
            await nativePanes.mount(column, entry, getPaneRectPayload(column, entry));
          } else if (entry.lastUrl !== column.url) {
            await nativePanes.navigate(column, entry);
          }
          if (entry.mounted) rects.push(getPaneRectPayload(column, entry));
        }

        await nativePanes.sync(rects);
      } while (syncRequested);
    } finally {
      syncInProgress = false;
      if (syncRequested) scheduleSync();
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
      column.width = clampPaneWidth(startWidth + moveEvent.clientX - startX, window.innerWidth);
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
    mountPromise: null,
    lastUrl: null,
    getRect: () => getPaneRectPayload(column, entry),
  };
  paneRegistry.set(column.id, entry);
  setPaneStatus(column, entry, column.status || "init");

  pane.addEventListener("pointerdown", () => setActive(column.id));
  pane.querySelector('[data-action="reload"]').addEventListener("click", () => {
    nativePanes.reload(column, entry);
  });
  pane.querySelector('[data-action="popup"]').addEventListener("click", () => {
    nativePanes.openWindow(column, entry);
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

  await nativePanes.close(id);
  paneRegistry.delete(id);
  state.columns.splice(index, 1);
  if (!state.columns.length) {
    state.columns.push(createDefaultColumn());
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
    width: DEFAULT_PANE_WIDTH,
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

document.documentElement.style.setProperty("--accent", state.accent);
render();
