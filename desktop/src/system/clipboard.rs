use tauri::Webview;

#[tauri::command]
pub async fn read_clipboard_html(webview: Webview) -> Result<Option<String>, String> {
    if webview.label() != "main" {
        return Err("Only the editor can read the clipboard.".into());
    }
    read_html().await
}

#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
async fn read_html() -> Result<Option<String>, String> {
    use arboard::{Clipboard, Error};
    const MAX_CLIPBOARD_HTML_BYTES: usize = 16 * 1024 * 1024;
    tauri::async_runtime::spawn_blocking(|| {
        let mut clipboard = Clipboard::new().map_err(|error| error.to_string())?;
        match clipboard.get().html() {
            Ok(html) if html.len() <= MAX_CLIPBOARD_HTML_BYTES => Ok(Some(html)),
            Ok(_) | Err(Error::ContentNotAvailable) => Ok(None),
            Err(error) => Err(error.to_string()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
async fn read_html() -> Result<Option<String>, String> {
    Ok(None)
}
