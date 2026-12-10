use super::*;

pub(in crate::network::browser) async fn settled_dock_history(
    view: &Webview,
) -> Result<Option<RestartHistory>, String> {
    viewport::with_view(view, |native, _| {
        let history = delegate(native).and_then(|delegate| {
            let state = delegate.ivars();
            if state.closing.get()
                || !state.committed_page_ready.get()
                || state.failed.borrow().is_some()
                || unsafe { native.isLoading() }
            {
                return None;
            }
            state.dock_history.as_ref()?.borrow().snapshot(native)
        });
        Ok(history)
    })
    .await
}

pub(in crate::network::browser) async fn dock_history_availability(
    view: &Webview,
) -> Result<Option<(bool, bool)>, String> {
    viewport::with_view(view, |native, _| {
        Ok(delegate(native).and_then(|delegate| {
            delegate
                .ivars()
                .dock_history
                .as_ref()?
                .borrow()
                .availability()
        }))
    })
    .await
}

pub(in crate::network::browser) async fn dock_history_destination(
    view: &Webview,
    back: bool,
    position: Option<Scroll>,
) -> Result<Option<Option<RestartEntry>>, String> {
    viewport::with_view(view, move |native, _| {
        Ok(delegate(native).and_then(|delegate| {
            delegate
                .ivars()
                .dock_history
                .as_ref()?
                .borrow_mut()
                .destination(native, back, position.as_ref())
        }))
    })
    .await
}

pub(in crate::network::browser) async fn cancel_dock_history_step(
    view: &Webview,
) -> Result<(), String> {
    viewport::with_view(view, |native, _| {
        if let Some(history) = delegate(native).and_then(|d| d.ivars().dock_history.as_ref()) {
            history.borrow_mut().cancel_step()
        }
        Ok(())
    })
    .await
}

pub(in crate::network::browser) async fn failed_url(view: &Webview) -> Result<Option<Url>, String> {
    viewport::with_view(view, |native, _| {
        Ok(delegate(native).and_then(|delegate| delegate.ivars().failed.borrow().clone()))
    })
    .await
}

/// A failed provisional load can leave the previous page live without a history entry.
pub(in crate::network::browser) async fn recover_previous_page(
    view: &Webview,
) -> Result<bool, String> {
    viewport::with_view(view, |native, _| {
        let Some(delegate) = delegate(native) else {
            return Ok(false);
        };
        let state = delegate.ivars();
        if state.closing.get() || !state.committed_page_ready.get() {
            return Ok(false);
        }
        let current = unsafe { native.URL() }
            .and_then(|url| url.absoluteString())
            .and_then(|url| Url::parse(&url.to_string()).ok())
            .filter(|url| matches!(url.scheme(), "http" | "https"));
        let mut failed = state.failed.borrow_mut();
        if !matches!((current.as_ref(), failed.as_ref()), (Some(current), Some(target)) if current != target) {
            return Ok(false);
        }
        failed.take();
        drop(failed);
        (state.report)("ready");
        Ok(true)
    })
    .await
}
