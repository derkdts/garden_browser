import test from "node:test";
import assert from "node:assert/strict";

import {
  ACCENTS,
  DEFAULT_PAGE_URL,
  clampPaneWidth,
  getHostname,
  loadBrowserState,
  normalizeUrl,
} from "./browser-state.js";
import { NativePaneBridge } from "./native-panes.js";

test("initial state opens Google when storage is empty", () => {
  const state = loadBrowserState({
    storage: { getItem: () => null },
    viewportWidth: 1440,
    createId: () => "first",
  });

  assert.equal(DEFAULT_PAGE_URL, "https://google.com");
  assert.equal(state.columns[0].url, DEFAULT_PAGE_URL);
  assert.equal(state.activeId, "first");
});

test("normalizes web addresses and search queries", () => {
  assert.equal(normalizeUrl("https://example.com"), "https://example.com");
  assert.equal(normalizeUrl("google.com"), "https://google.com");
  assert.equal(normalizeUrl("garden browser"), "https://duckduckgo.com/?q=garden%20browser");
  assert.equal(normalizeUrl("  "), null);
});

test("recovers invalid saved state and clamps pane widths", () => {
  const state = loadBrowserState({
    storage: {
      getItem: () => JSON.stringify({
        columns: [{ id: "saved", url: "https://example.com", width: 2000 }],
        activeId: "missing",
        accent: "invalid",
      }),
    },
    viewportWidth: 1000,
  });

  assert.equal(state.activeId, "saved");
  assert.equal(state.columns[0].width, 976);
  assert.equal(state.accent, ACCENTS[0]);
  assert.equal(getHostname("https://www.google.com"), "google.com");
  assert.equal(clampPaneWidth(100, 800), 280);
});

test("coalesces concurrent pane mounts and only marks ready after creation", async () => {
  let finishOpen;
  const calls = [];
  const statuses = [];
  const errors = [];
  const bridge = new NativePaneBridge({
    invoke: (command) => {
      calls.push(command);
      return new Promise((resolve) => {
        finishOpen = resolve;
      });
    },
    onError: (message) => errors.push(message),
    setStatus: (_column, _entry, status) => statuses.push(status),
  });
  const column = { id: "pane-1", url: "https://google.com" };
  const entry = { mounted: false, lastUrl: null };

  const firstMount = bridge.mount(column, entry, {});
  const secondMount = bridge.mount(column, entry, {});
  assert.equal(entry.mounted, false);
  assert.deepEqual(calls, ["open_pane"]);

  finishOpen();
  await Promise.all([firstMount, secondMount]);

  assert.equal(entry.mounted, true);
  assert.equal(entry.lastUrl, column.url);
  assert.deepEqual(statuses, ["OPEN", "READY"]);
  assert.deepEqual(errors, [""]);
});
