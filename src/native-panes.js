export class NativePaneBridge {
  constructor({ invoke, onError, setStatus }) {
    this.invoke = invoke;
    this.onError = onError;
    this.setStatus = setStatus;
  }

  async mount(column, entry, rect) {
    if (!this.invoke) {
      this.onError("TAURI invoke недоступен");
      this.setStatus(column, entry, "NO_API");
      return;
    }
    if (entry.mounted) return;
    if (entry.mountPromise) return entry.mountPromise;

    this.setStatus(column, entry, "OPEN");
    const operation = this.invoke("open_pane", { rect })
      .then(() => {
        entry.mounted = true;
        entry.lastUrl = column.url;
        this.setStatus(column, entry, "READY");
        this.onError("");
      })
      .catch((error) => {
        entry.mounted = false;
        this.setStatus(column, entry, "ERR");
        this.onError(`open_pane: ${error}`);
      })
      .finally(() => {
        entry.mountPromise = null;
      });
    entry.mountPromise = operation;
    return operation;
  }

  async navigate(column, entry) {
    if (!this.invoke) return;
    if (!entry.mounted) return this.mount(column, entry, entry.getRect());

    this.setStatus(column, entry, "NAV");
    try {
      await this.invoke("navigate_pane", { id: column.id, url: column.url });
      entry.lastUrl = column.url;
      this.setStatus(column, entry, "READY");
      this.onError("");
    } catch (error) {
      this.setStatus(column, entry, "ERR");
      this.onError(`navigate_pane: ${error}`);
    }
  }

  async reload(column, entry) {
    if (!this.invoke) return;
    this.setStatus(column, entry, "RELOAD");
    try {
      if (!entry.mounted) {
        await this.mount(column, entry, entry.getRect());
      } else {
        await this.invoke("reload_pane", { id: column.id });
        this.setStatus(column, entry, "READY");
      }
    } catch (error) {
      this.setStatus(column, entry, "ERR");
      this.onError(`reload_pane: ${error}`);
    }
  }

  async openWindow(column, entry) {
    if (!this.invoke) return;
    try {
      await this.invoke("open_pane_window", { id: column.id, url: column.url });
      this.setStatus(column, entry, "WIN");
    } catch (error) {
      this.onError(`open_pane_window: ${error}`);
    }
  }

  async close(id) {
    if (!this.invoke) return;
    try {
      await this.invoke("close_pane", { id });
    } catch (error) {
      this.onError(`close_pane: ${error}`);
    }
  }

  async sync(rects) {
    if (!this.invoke || !rects.length) return;
    try {
      await this.invoke("sync_panes", { rects });
    } catch (error) {
      this.onError(`sync_panes: ${error}`);
    }
  }
}
