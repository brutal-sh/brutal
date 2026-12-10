use super::policy::DockBounds;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Size {
    pub width: f64,
    pub height: f64,
}

impl Size {
    pub fn validate(self) -> Result<Self, String> {
        if [self.width, self.height]
            .iter()
            .all(|value| value.is_finite() && (1.0..=8192.0).contains(value))
        {
            Ok(self)
        } else {
            Err("The browser viewport dimensions are invalid.".into())
        }
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::super::canvas_navigation;
    use super::*;
    use objc2::{rc::Retained, MainThreadMarker};
    use objc2_app_kit::{NSUserInterfaceItemIdentification, NSView};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use objc2_web_kit::WKWebView;

    const HOST: &str = "open-pen-browser-viewport";

    pub(crate) async fn with_view<T: Send + 'static>(
        view: &tauri::Webview,
        operation: impl FnOnce(&WKWebView, MainThreadMarker) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        view.with_webview(move |native| {
            let result = MainThreadMarker::new()
                .ok_or("Browser layout needs the main thread.".into())
                .and_then(|mtm| {
                    // The platform closure owns access to the live WKWebView on its main thread.
                    operation(unsafe { &*native.inner().cast::<WKWebView>() }, mtm)
                });
            let _ = sender.send(result);
        })
        .map_err(|e| e.to_string())?;
        tokio::time::timeout(std::time::Duration::from_secs(1), receiver)
            .await
            .map_err(|_| "The browser layout was not ready.")?
            .map_err(|_| "The browser closed before its layout was ready.".to_owned())?
    }

    pub(crate) async fn navigate_history(view: &tauri::Webview, back: bool) -> Result<(), String> {
        with_view(view, move |view, _| {
            if back {
                let _ = unsafe { view.goBack() };
            } else {
                let _ = unsafe { view.goForward() };
            }
            Ok(())
        })
        .await
    }

    fn host(view: &WKWebView) -> Result<Retained<NSView>, String> {
        // The retained parent stays alive throughout this main-thread operation.
        let parent = unsafe { view.superview() }.ok_or("The browser dock closed.")?;
        if parent.identifier().is_some_and(|id| id.to_string() == HOST) {
            Ok(parent)
        } else {
            Err("The browser viewport is not attached.".into())
        }
    }

    pub(crate) async fn set_bounds(
        view: &tauri::Webview,
        bounds: DockBounds,
        size: Size,
    ) -> Result<(), String> {
        set_canvas_bounds(view, bounds, size, bounds).await
    }

    fn ensure_host(view: &WKWebView, mtm: MainThreadMarker) -> Result<Retained<NSView>, String> {
        if let Ok(wrapper) = host(view) {
            return Ok(wrapper);
        }
        let parent = unsafe { view.superview() }.ok_or("The browser dock closed.")?;
        let wrapper = NSView::new(mtm);
        wrapper.setIdentifier(Some(&NSString::from_str(HOST)));
        wrapper.setClipsToBounds(true);
        parent.addSubview(&wrapper);
        view.removeFromSuperview();
        wrapper.addSubview(view);
        Ok(wrapper)
    }

    pub(crate) async fn set_canvas_bounds(
        view: &tauri::Webview,
        bounds: DockBounds,
        size: Size,
        visible: DockBounds,
    ) -> Result<(), String> {
        let view_is_canvas = view
            .label()
            .starts_with(super::super::policy::CANVAS_BROWSER_PREFIX);
        with_view(view, move |view, mtm| {
            let wrapper = ensure_host(view, mtm)?;
            let parent = unsafe { wrapper.superview() }.ok_or("The browser host closed.")?;
            let y = if parent.isFlipped() {
                visible.y
            } else {
                parent.frame().size.height - visible.y - visible.height
            };
            wrapper.setFrame(NSRect::new(
                NSPoint::new(visible.x, y),
                NSSize::new(visible.width, visible.height),
            ));
            let scale_x = size.width / bounds.width;
            let scale_y = size.height / bounds.height;
            let left = visible.x - bounds.x;
            let bottom = (bounds.y + bounds.height) - (visible.y + visible.height);
            let content = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(size.width, size.height));
            // Clip and scale the host while WebKit keeps its full CSS viewport and scroll state.
            wrapper.setBounds(NSRect::new(
                NSPoint::new(left * scale_x, bottom * scale_y),
                NSSize::new(visible.width * scale_x, visible.height * scale_y),
            ));
            view.setFrame(content);
            view.setBounds(content);
            view.setNeedsDisplay(true);
            // Canvas page zoom belongs to the child, independent of canvas pan and scale.
            if !view_is_canvas {
                unsafe { view.setPageZoom(1.0) };
            }
            Ok(())
        })
        .await
    }

    pub(crate) async fn bounds(view: &tauri::Webview) -> Result<Option<DockBounds>, String> {
        with_view(view, |view, _| {
            let Ok(wrapper) = host(view) else {
                return Ok(None);
            };
            let Some(parent) = (unsafe { wrapper.superview() }) else {
                return Ok(None);
            };
            let frame = wrapper.convertRect_toView(view.frame(), Some(&parent));
            Ok(Some(DockBounds {
                x: frame.origin.x,
                y: if parent.isFlipped() {
                    frame.origin.y
                } else {
                    parent.frame().size.height - frame.origin.y - frame.size.height
                },
                width: frame.size.width,
                height: frame.size.height,
            }))
        })
        .await
    }

    fn has_first_responder(view: &WKWebView) -> bool {
        view.window()
            .and_then(|window| window.firstResponder())
            .and_then(|responder| responder.downcast::<NSView>().ok())
            .is_some_and(|focus| focus.isDescendantOf(view))
    }

    pub(crate) async fn has_keyboard_focus(view: &tauri::Webview) -> Result<bool, String> {
        with_view(view, |view, _| {
            Ok(view.window().is_some_and(|window| window.isKeyWindow())
                && has_first_responder(view))
        })
        .await
    }

    fn set_visibility(view: &WKWebView, visible: bool) -> Result<bool, String> {
        let focused = !visible && has_first_responder(view);
        let wrapper = host(view)?;
        wrapper.setHidden(!visible);
        view.setHidden(!visible);
        Ok(focused)
    }

    pub(crate) async fn visible(view: &tauri::Webview, visible: bool) -> Result<(), String> {
        with_view(view, move |view, _| {
            set_visibility(view, visible).map(|_| ())
        })
        .await
    }

    pub(crate) async fn canvas_visibility(
        view: &tauri::Webview,
        visible: bool,
        keep_media_playing: bool,
    ) -> Result<bool, String> {
        with_view(view, move |view, _| {
            let focused = set_visibility(view, visible)?;
            canvas_navigation::set_playback_suspended(view, !visible && !keep_media_playing);
            Ok(focused)
        })
        .await
    }

    pub(crate) async fn hidden(view: &tauri::Webview) -> Result<bool, String> {
        with_view(view, |native, _| Ok(native.isHidden())).await
    }

    pub(crate) async fn detach(view: &tauri::Webview) -> Result<(), String> {
        with_view(view, |view, _| {
            let Ok(wrapper) = host(view) else {
                return Ok(());
            };
            if let Some(parent) = unsafe { wrapper.superview() } {
                // Keep Wry's child attached to the window until its queued close is processed.
                let frame = wrapper.frame();
                view.removeFromSuperview();
                parent.addSubview(view);
                view.setFrame(frame);
                view.setBounds(NSRect::new(NSPoint::new(0.0, 0.0), frame.size));
            }
            wrapper.removeFromSuperview();
            Ok(())
        })
        .await
    }
}

#[cfg(target_os = "macos")]
pub(super) use platform::{
    bounds, canvas_visibility, detach, has_keyboard_focus, hidden, navigate_history, set_bounds,
    set_canvas_bounds, visible, with_view,
};

#[cfg(not(target_os = "macos"))]
pub(super) async fn set_bounds(
    view: &tauri::Webview,
    bounds: DockBounds,
    size: Size,
) -> Result<(), String> {
    view.set_bounds(tauri::Rect {
        position: tauri::LogicalPosition::new(bounds.x, bounds.y).into(),
        size: tauri::LogicalSize::new(bounds.width, bounds.height).into(),
    })
    .map_err(|e| e.to_string())?;
    view.set_zoom(bounds.width / size.width)
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn bounds(view: &tauri::Webview) -> Result<Option<DockBounds>, String> {
    let scale = view.window().scale_factor().map_err(|e| e.to_string())?;
    let size = view
        .size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    let position = view
        .position()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    Ok(Some(DockBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    }))
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn visible(view: &tauri::Webview, visible: bool) -> Result<(), String> {
    (if visible { view.show() } else { view.hide() }).map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn canvas_visibility(
    view: &tauri::Webview,
    shown: bool,
    _keep_media_playing: bool,
) -> Result<bool, String> {
    visible(view, shown).await?;
    Ok(false)
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn detach(_view: &tauri::Webview) -> Result<(), String> {
    Ok(())
}
