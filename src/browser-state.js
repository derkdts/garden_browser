export const DEFAULT_PAGE_URL = "https://google.com";
export const MIN_PANE_WIDTH = 280;
export const DEFAULT_PANE_WIDTH = 560;
export const ACCENTS = ["#e5b84b", "#72c7a2", "#79a8ff", "#d69ad0"];

const STORAGE_KEY = "tiling_tauri_columns_v2";

export function normalizeUrl(raw) {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (value.includes(".") && !value.includes(" ")) return `https://${value}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

export function getHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || "PAGE";
  } catch {
    return "PAGE";
  }
}

export function clampPaneWidth(value, viewportWidth) {
  const max = Math.max(MIN_PANE_WIDTH, viewportWidth - 24);
  return Math.min(max, Math.max(MIN_PANE_WIDTH, Math.round(Number(value) || DEFAULT_PANE_WIDTH)));
}

export function createDefaultColumn(createId = () => crypto.randomUUID()) {
  return {
    id: createId(),
    title: getHostname(DEFAULT_PAGE_URL).toUpperCase(),
    url: DEFAULT_PAGE_URL,
    width: DEFAULT_PANE_WIDTH,
    status: "init",
  };
}

export function loadBrowserState({
  storage,
  viewportWidth,
  createId = () => crypto.randomUUID(),
} = {}) {
  let saved = null;
  try {
    const targetStorage = storage ?? window.localStorage;
    const raw = targetStorage.getItem(STORAGE_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch {
    saved = null;
  }

  const columns = Array.isArray(saved?.columns)
    ? saved.columns
        .filter((column) => column && typeof column.id === "string" && typeof column.url === "string")
        .map((column) => ({
          id: column.id,
          title: String(column.title || getHostname(column.url)).slice(0, 80),
          url: column.url,
          width: clampPaneWidth(column.width, viewportWidth),
          status: "init",
        }))
    : [];

  if (!columns.length) columns.push(createDefaultColumn(createId));

  return {
    columns,
    activeId: columns.some((column) => column.id === saved?.activeId)
      ? saved.activeId
      : columns[0].id,
    accent: ACCENTS.includes(saved?.accent) ? saved.accent : ACCENTS[0],
  };
}

export function saveBrowserState(state, storage) {
  try {
    const targetStorage = storage ?? window.localStorage;
    targetStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // The app remains usable when storage is unavailable.
  }
}
