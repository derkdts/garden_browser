#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Deserialize;
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl,
    WebviewWindowBuilder,
};

#[derive(Debug, Deserialize)]
struct PaneRect {
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
}

fn label_for(id: &str) -> String {
    let safe_id: String = id
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    format!("pane-{safe_id}")
}

fn parse_external_url(raw: &str) -> Result<tauri::Url, String> {
    let parsed: tauri::Url = raw.parse().map_err(|e| format!("Invalid URL {raw}: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        other => Err(format!("Unsupported URL scheme: {other}")),
    }
}

#[tauri::command]
async fn open_pane(app: AppHandle, rect: PaneRect) -> Result<(), String> {
    let parsed = parse_external_url(&rect.url)?;
    let window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let label = label_for(&rect.id);
    let position = LogicalPosition::new(rect.x, rect.y);
    let size = LogicalSize::new(rect.width.max(1.0), rect.height.max(1.0));

    if let Some(wv) = app.get_webview(&label) {
        wv.navigate(parsed)
            .map_err(|e| format!("navigate failed: {e}"))?;
        wv.set_position(position)
            .map_err(|e| format!("set_position failed: {e}"))?;
        wv.set_size(size)
            .map_err(|e| format!("set_size failed: {e}"))?;
        if rect.visible {
            wv.show().map_err(|e| format!("show failed: {e}"))?;
        } else {
            wv.hide().map_err(|e| format!("hide failed: {e}"))?;
        }
        return Ok(());
    }

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed));

    let webview = window
        .add_child(builder, position, size)
        .map_err(|e| format!("add_child failed: {e}"))?;

    if !rect.visible {
        webview.hide().map_err(|e| format!("hide failed: {e}"))?;
    }

    Ok(())
}

#[tauri::command]
async fn navigate_pane(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let parsed = parse_external_url(&url)?;
    let label = label_for(&id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("Webview {label} not found"))?;
    wv.navigate(parsed)
        .map_err(|e| format!("navigate failed: {e}"))
}

#[tauri::command]
async fn reload_pane(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id);
    let wv = app
        .get_webview(&label)
        .ok_or_else(|| format!("Webview {label} not found"))?;
    wv.reload().map_err(|e| format!("reload failed: {e}"))
}

#[tauri::command]
async fn open_pane_window(app: AppHandle, id: String, url: String) -> Result<(), String> {
    let parsed = parse_external_url(&url)?;
    let label = format!("win-{id}");

    if let Some(existing) = app.get_webview_window(&label) {
        existing
            .navigate(parsed)
            .map_err(|e| format!("navigate failed: {e}"))?;
        existing
            .set_focus()
            .map_err(|e| format!("set_focus failed: {e}"))?;
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .title(url)
        .inner_size(960.0, 720.0)
        .build()
        .map_err(|e| format!("window build failed: {e}"))?;

    Ok(())
}

#[tauri::command]
async fn sync_panes(app: AppHandle, rects: Vec<PaneRect>) -> Result<(), String> {
    for rect in rects {
        let label = label_for(&rect.id);
        if let Some(wv) = app.get_webview(&label) {
            if !rect.visible || rect.width < 4.0 || rect.height < 4.0 {
                wv.hide().map_err(|e| format!("hide {label} failed: {e}"))?;
            } else {
                wv.set_position(LogicalPosition::new(rect.x, rect.y))
                    .map_err(|e| format!("set_position {label} failed: {e}"))?;
                wv.set_size(LogicalSize::new(rect.width, rect.height))
                    .map_err(|e| format!("set_size {label} failed: {e}"))?;
                wv.show().map_err(|e| format!("show {label} failed: {e}"))?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn close_pane(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id);
    if let Some(wv) = app.get_webview(&label) {
        wv.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            open_pane,
            navigate_pane,
            reload_pane,
            open_pane_window,
            sync_panes,
            close_pane
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{label_for, parse_external_url};

    #[test]
    fn pane_labels_are_scoped_and_safe() {
        assert_eq!(label_for("column_1"), "pane-column_1");
        assert_eq!(label_for("column/1"), "pane-column_1");
    }

    #[test]
    fn only_http_urls_are_accepted_for_webviews() {
        assert!(parse_external_url("https://google.com").is_ok());
        assert!(parse_external_url("http://example.com").is_ok());
        assert!(parse_external_url("javascript:alert(1)").is_err());
        assert!(parse_external_url("file:///tmp/page").is_err());
    }
}
