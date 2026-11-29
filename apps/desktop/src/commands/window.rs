//! Multi-window helpers — standalone Settings and Git windows.
//!
//! Frontend contract (see apps/frontend/src/lib/tauri.ts):
//!
//!   invoke("settings_window_open", { pane? })   -> ()  // open / focus, optionally on a pane
//!   invoke("settings_broadcast_changed")        -> ()  // ping sibling windows
//!   invoke("git_window_open")                   -> ()  // open / focus

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const SETTINGS_LABEL: &str = "settings";
const GIT_LABEL: &str = "git";

/// Open the Settings window, or focus it if it's already open. The window
/// loads the same frontend bundle as the main window with `?view=settings`
/// so `main.tsx` renders the SettingsPage.
///
/// `pane` opens it on that page (e.g. "claude"): passed as `&pane=` to a new
/// window, or sent as `settings://open-pane` to one that's already open.
#[tauri::command]
pub async fn settings_window_open(app: AppHandle, pane: Option<String>) -> Result<(), String> {
    // It ends up in a URL, so only accept a plain id.
    let pane = pane.filter(|p| {
        !p.is_empty() && p.len() <= 32 && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
    });

    if let Some(existing) = app.get_webview_window(SETTINGS_LABEL) {
        if let Some(p) = &pane {
            let _ = app.emit_to(SETTINGS_LABEL, "settings://open-pane", p);
        }
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = match &pane {
        Some(p) => format!("index.html?view=settings&pane={p}"),
        None => "index.html?view=settings".to_string(),
    };
    let win = WebviewWindowBuilder::new(&app, SETTINGS_LABEL, WebviewUrl::App(url.into()))
        .title("Arc — Settings")
        .inner_size(960.0, 700.0)
        .min_inner_size(640.0, 480.0)
        .resizable(true)
        .decorations(false)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

/// Notify every window that settings just changed. Each window's frontend
/// listens for `settings://changed` and re-pulls from SQLite — so the
/// terminal/editor in the main window picks up a theme change made in
/// the Settings window without restart.
///
/// The payload is the sender's label so it can skip its own echo: re-reading
/// SQLite there would overwrite anything changed since the save started.
#[tauri::command]
pub async fn settings_broadcast_changed(app: AppHandle, window: tauri::Window) -> Result<(), String> {
    app.emit("settings://changed", window.label()).map_err(|e| e.to_string())
}

/// Open the Git history window. Same one-bundle, `?view=git` dispatch as
/// Settings — `main.tsx` renders `<GitPage>` when the flag is present.
#[tauri::command]
pub async fn git_window_open(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(GIT_LABEL) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let url = WebviewUrl::App("index.html?view=git".into());
    let win = WebviewWindowBuilder::new(&app, GIT_LABEL, url)
        .title("ARC — Git")
        .inner_size(1100.0, 720.0)
        .min_inner_size(720.0, 480.0)
        .resizable(true)
        .decorations(false)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}
