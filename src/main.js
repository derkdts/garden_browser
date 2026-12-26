const STORAGE_KEY = "tiling_tauri_columns_v2";
const MIN_PANE_W = 280;
const DEFAULT_PANE_W = 560;
const WIDTH_PRESETS = [420, 560, 840, "full"];

const invoke = window.__TAURI__?.core?.invoke;

const state = {
  columns: [],
  activeId: null,
  accent: "#e5b84b",
};

const ribbonEl = document.getElementById("ribbon");
const chipsEl = document.getElementById("chips");
const countEl = document.getElementById("col-count");
const formEl = document.getElementById("open-form");
const inputEl = document.getElementById("url-input");

// id -> { pane, titleEl, statusEl, slotEl, mounted, lastUrl }
const paneRegistry = new Map();
let syncScheduled = false;
let lastErrorText = "";

function setStatusError(err) {
  const msg = err instanceof Error ? err.message : String(err || "");
  lastErrorText = msg;
  if (msg) {
    countEl.textContent = `ERR: ${msg.slice(0, 48)}`;
    countEl.title = msg;
  } else {
    countEl.textContent = `${state.columns.length} КОЛ.`;
    countEl.title = "";
  }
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
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function clampPaneWidth(px) {
  const maxW = Math.max(MIN_PANE_W, window.innerWidth - 24);
  return Math.min(maxW, Math.max(MIN_PANE_W, Math.round(px)));
}

function applyPaneWidth(col, entry) {
  const w = clampPaneWidth(col.width ?? DEFAULT_PANE_W);
  col.width = w;
  entry.pane.style.setProperty("--pane-w", `${w}px`);
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function loadState() {
  let saved = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }

  if (saved && Array.isArray(saved.columns) && saved.columns.length) {
    state.columns = saved.columns.map((c) => ({
      ...c,
      width: typeof c.width === "number" ? clampPaneWidth(c.width) : DEFAULT_PANE_W,
      status: c.status || "init",
    }));
    state.activeId = saved.activeId || state.columns[0].id;
    state.accent = saved.accent || "#e5b84b";
  } else {
    const initialUrl = "https://example.com";
    state.columns = [
      {
        id: crypto.randomUUID(),
        title: getHostname(initialUrl).toUpperCase(),
        url: initialUrl,
        width: DEFAULT_PANE_W,
        status: "init",
      },
    ];
    state.activeId = state.columns[0].id;
  }

  document.documentElement.style.setProperty("--accent", state.accent);
}

function getColumnIndex(id) {
  return state.columns.findIndex((c) => c.id === id);
}

function getPaneRectPayload(col, entry) {
  const r = entry.slotEl.getBoundingClientRect();
  const ribbonRect = ribbonEl.getBoundingClientRect();

  const clippedLeft = Math.max(r.left, ribbonRect.left);
  const clippedRight = Math.min(r.right, ribbonRect.right);
  const clippedWidth = Math.max(0, clippedRight - clippedLeft);

  const visible =
    clippedWidth > 10 &&
    r.height > 10 &&
    r.bottom > ribbonRect.top &&
    r.top < ribbonRect.bottom;

  return {
    id: col.id,
    url: col.url,
    x: clippedLeft,
    y: r.top,
    width: clippedWidth,
    height: r.height,
    visible,
  };
}

function setPaneStatus(col, entry, text) {
  col.status = text;
  if (entry?.statusEl) {
    entry.statusEl.textContent = text;
  }
}

async function mountNativePane(col, entry) {
  if (!invoke) {
    setStatusError("TAURI invoke недоступен");
    setPaneStatus(col, entry, "NO_API");
    return;
  }
  if (entry.mounted) return;

  entry.mounted = true;
  setPaneStatus(col, entry, "OPEN");

  try {
    await invoke("open_pane", { rect: getPaneRectPayload(col, entry) });
    entry.lastUrl = col.url;
    setPaneStatus(col, entry, "READY");
    if (!lastErrorText) setStatusError("");
  } catch (err) {
    entry.mounted = false;
    setPaneStatus(col, entry, "ERR");
    setStatusError(`open_pane: ${err}`);
  }
}

async function navigateNativePane(col, entry) {
  if (!invoke) return;
  if (!entry.mounted) {
    await mountNativePane(col, entry);
    return;
  }
  setPaneStatus(col, entry, "NAV");
  try {
    await invoke("navigate_pane", { id: col.id, url: col.url });
    entry.lastUrl = col.url;
    setPaneStatus(col, entry, "READY");
    if (!lastErrorText) setStatusError("");
  } catch (err) {
    setPaneStatus(col, entry, "ERR");
    setStatusError(`navigate_pane: ${err}`);
  }
}

async function reloadNativePane(col, entry) {
  if (!invoke) return;
  setPaneStatus(col, entry, "RELOAD");
  try {
    await invoke("reload_pane", { id: col.id });
    setPaneStatus(col, entry, "READY");
  } catch (err) {
    setPaneStatus(col, entry, "ERR");
    setStatusError(`reload_pane: ${err}`);
  }
}

async function openExternalPopup(col, entry) {
  if (!invoke) return;
  try {
    await invoke("open_pane_window", { id: col.id, url: col.url });
    setPaneStatus(col, entry, "WIN");
  } catch (err) {
    setStatusError(`open_pane_window: ${err}`);
  }
}

async function unmountNativePane(id) {
  if (!invoke) return;
  try {
    await invoke("close_pane", { id });
  } catch (err) {
    setStatusError(`close_pane: ${err}`);
  }
}

function scheduleSync() {
  if (syncScheduled) return;
  syncScheduled = true;
  requestAnimationFrame(async () => {
    syncScheduled = false;
    const rects = [];

    for (const col of state.columns) {
      const entry = paneRegistry.get(col.id);
      if (!entry) continue;
      if (!entry.mounted) {
        await mountNativePane(col, entry);
      } else if (entry.lastUrl !== col.url) {
        await navigateNativePane(col, entry);
      }
      if (entry.mounted) {
        rects.push(getPaneRectPayload(col, entry));
      }
    }

    if (invoke && rects.length) {
      try {
        await invoke("sync_panes", { rects });
      } catch (err) {
        setStatusError(`sync_panes: ${err}`);
      }
    }
  });
}

function syncFocusClasses(shouldScroll = false) {
  document.querySelectorAll(".pane").forEach((pane) => {
    const active = pane.dataset.id === state.activeId;
    pane.classList.toggle("is-focused", active);
    if (active && shouldScroll) {
      pane.scrollIntoView({