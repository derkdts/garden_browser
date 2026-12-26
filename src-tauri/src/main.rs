#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Deserialize;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};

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
    format!("pane-{id}")
}

#[tauri::command]
fn open_pane(app: AppHandle, rect: PaneRect) -> Result<(), String> {
    let window = app
        .get_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;
    let label = label_for(&rect.id);

    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_position(LogicalPosition::new(rect.x, rect.y));
        let _ = wv.set_size(LogicalSize::new(rect.width.max(1.0), rect.height.max(1.0)));
        if rect.visible {
            let _ = wv.show();
        } else {
            let _ = wv.hide();
        }
        return Ok(());
    }

    let parsed = rect
        .url
        .parse()
        .map_err(|e| format!("Invalid URL {}: {e}", rect.url))?;

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed));

    window
        .add_child(
            builder,
            LogicalPosition::new(rect.x, rect.y),
            LogicalSize::new(rect.width.max(1.0), rect.height.max(1.0)),
        )
        .map_err(|e| format!("Failed to add child webview: {e}"))?;

    if !rect.visible {
        if let Some(wv) = app.get_webview(&label) {
            let _ = wv.hide();
        }
    }

    Ok(())
}

#[tauri::command]
fn sync_panes(app: AppHandle, rects: Vec<PaneRect>) -> Result<(), String> {
    for rect in rects {
        let label = label_for(&rect.id);
        if let Some(wv) = app.get_webview(&label) {
            if !rect.visible || rect.width < 4.0 || rect.height < 4.0 {
                let _ = wv.hide();
            } else {
                let _ = wv.set_position(LogicalPosition::new(rect.x, rect.y));
                let _ = wv.set_size(LogicalSize::new(rect.width, rect.height));
                let _ = wv.show();
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn close_pane(app: AppHandle, id: String) -> Result<(), String> {
    let label = label_for(&id);
    if let Some(wv) = app.get_webview(&label) {
        wv.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![open_pane, sync_panes, close_pane])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}