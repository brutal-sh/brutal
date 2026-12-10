use super::*;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewStatus {
    url: String,
    title: String,
    x: f64,
    y: f64,
    window_label: String,
    width: f64,
    height: f64,
    capture_available: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    document_relative: bool,
    loading: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    navigation_failed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    failed_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_go_back: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    can_go_forward: Option<bool>,
}

pub(super) async fn status(
    view: &Webview,
    mut location: page_url::PageLocation,
) -> Result<Option<PreviewStatus>, String> {
    let Some(bounds) = viewport::bounds(view).await? else {
        return Ok(None);
    };
    let canvas = view.label().starts_with(policy::CANVAS_BROWSER_PREFIX);
    #[cfg(target_os = "macos")]
    let failed = if canvas || view.label() == PREVIEW_LABEL {
        canvas_navigation::failed_url(view).await?
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let failed: Option<url::Url> = None;
    let Some(url) = location.url.take().or_else(|| failed.clone()) else {
        return Ok(None);
    };
    #[cfg(target_os = "macos")]
    let logical = if view.label() == PREVIEW_LABEL {
        canvas_navigation::dock_history_availability(view).await?
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let logical: Option<(bool, bool)> = None;
    let can_go_back = if failed
        .as_ref()
        .is_some_and(|target| target != &url && matches!(url.scheme(), "http" | "https"))
    {
        Some(true)
    } else {
        logical.map(|(back, _)| back).or(location.can_go_back)
    };
    location.can_go_back = can_go_back;
    location.can_go_forward = logical
        .map(|(_, forward)| forward)
        .or(location.can_go_forward);
    Ok(build_status(view, bounds, canvas, url, location, failed))
}

fn build_status(
    view: &Webview,
    bounds: DockBounds,
    canvas: bool,
    url: url::Url,
    location: page_url::PageLocation,
    failed: Option<url::Url>,
) -> Option<PreviewStatus> {
    #[cfg(target_os = "macos")]
    let document_address = if url.scheme() == document_html::SCHEME {
        Some(if canvas {
            canvas::document_address(view, &url)?
        } else {
            view.app_handle()
                .state::<document_html::DocumentHtml>()
                .address(&url)?
        })
    } else {
        None
    };
    #[cfg(not(target_os = "macos"))]
    let document_address: Option<String> = None;
    let document_relative = document_address.is_some();
    if canvas && !document_relative && !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    Some(PreviewStatus {
        x: bounds.x,
        y: bounds.y,
        window_label: view.window().label().into(),
        title: if document_relative {
            "Local HTML".into()
        } else {
            url.host_str().unwrap_or("Browser preview").into()
        },
        url: document_address.unwrap_or_else(|| url.to_string()),
        width: bounds.width,
        height: bounds.height,
        capture_available: cfg!(target_os = "macos") && !document_relative,
        document_relative,
        loading: location.loading,
        navigation_failed: failed.is_some(),
        failed_url: failed.map(Into::into),
        can_go_back: location.can_go_back,
        can_go_forward: location.can_go_forward,
    })
}
