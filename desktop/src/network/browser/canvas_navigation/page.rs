use super::*;

pub(in crate::network::browser) struct SourcePage {
    revision: Arc<AtomicU64>,
    reviewed: u64,
}

impl SourcePage {
    pub(in crate::network::browser) fn is_current(&self) -> bool {
        self.revision.load(Ordering::SeqCst) == self.reviewed
    }
}

pub(in crate::network::browser) struct SidebarPage {
    page: SourcePage,
    sidebar: SourcePage,
}

impl SidebarPage {
    pub(in crate::network::browser) fn same_document(&self) -> bool {
        self.page.is_current()
    }

    pub(in crate::network::browser) fn is_current(&self) -> bool {
        self.same_document() && self.sidebar.is_current()
    }
}

fn review_revision(revision: &Arc<AtomicU64>) -> SourcePage {
    SourcePage {
        reviewed: revision.load(Ordering::SeqCst),
        revision: revision.clone(),
    }
}

fn review_page(native: &WKWebView, url: &str) -> Result<SourcePage, String> {
    let delegate = delegate(native).ok_or("Reopen the attached preview.")?;
    let current = unsafe { native.URL() }
        .and_then(|url| url.absoluteString())
        .and_then(|url| Url::parse(&url.to_string()).ok());
    if unsafe { native.isLoading() } || current.as_ref().map(Url::as_str) != Some(url) {
        return Err(
            "The live preview changed. Return to the imported page and review again.".into(),
        );
    }
    Ok(review_revision(&delegate.ivars().revision))
}

pub(in crate::network::browser) async fn source_page(
    view: &Webview,
    url: String,
) -> Result<SourcePage, String> {
    viewport::with_view(view, move |native, _| review_page(native, &url)).await
}

pub(in crate::network::browser) async fn sidebar_page(
    view: &Webview,
    url: String,
) -> Result<SidebarPage, String> {
    viewport::with_view(view, move |native, _| {
        let page = review_page(native, &url)?;
        let delegate = delegate(native).ok_or("Reopen the attached preview.")?;
        Ok(SidebarPage {
            page,
            sidebar: review_revision(&delegate.ivars().sidebar_revision),
        })
    })
    .await
}

pub(in crate::network::browser) async fn cancel_sidebar_operations(
    view: &Webview,
) -> Result<(), String> {
    viewport::with_view(view, |native, _| {
        if let Some(delegate) = delegate(native) {
            delegate
                .ivars()
                .sidebar_revision
                .fetch_add(1, Ordering::SeqCst);
        }
        Ok(())
    })
    .await
}
