use super::{restart_target, viewport, NAVIGATION_GENERATION};
use crate::network::browser::page_url::PageLocation;
use block2::RcBlock;
use objc2::{runtime::AnyObject, MainThreadMarker};
use objc2_foundation::{NSError, NSString};
use objc2_web_kit::{WKContentWorld, WKWebView};
use std::{
    cell::RefCell,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::Webview;
use url::Url;

static RESTORE_TICKET: AtomicU64 = AtomicU64::new(0);

static PENDING_SCROLL: Mutex<Option<(u64, Scroll)>> = Mutex::new(None);

pub(in crate::network::browser) fn next_ticket() -> u64 {
    let ticket = RESTORE_TICKET
        .fetch_add(1, Ordering::SeqCst)
        .wrapping_add(1);
    if let Ok(mut pending) = PENDING_SCROLL.lock() {
        *pending = None;
    }
    ticket
}

fn current_ticket(ticket: u64) -> bool {
    RESTORE_TICKET.load(Ordering::SeqCst) == ticket
}

pub(in crate::network::browser) fn schedule_scroll(ticket: u64, scroll: Scroll) {
    if let Ok(mut pending) = PENDING_SCROLL.lock() {
        if current_ticket(ticket) {
            *pending = Some((ticket, scroll));
        }
    }
}

pub(in crate::network::browser) fn navigation_started(url: &Url) {
    if let Ok(mut pending) = PENDING_SCROLL.lock() {
        if pending
            .as_ref()
            .is_some_and(|(_, scroll)| !scroll.matches(url))
        {
            *pending = None;
        }
    }
}

// WKWebView can reset the visual position after its navigation delegate reports
// completion. Restore after the dock observes the settled main-frame address.
pub(in crate::network::browser) fn restore_scroll_when_ready(
    view: &Webview,
    location: &PageLocation,
) {
    let Some(url) = location
        .url
        .as_ref()
        .filter(|url| !location.loading && url.as_str() != "about:blank")
    else {
        return;
    };
    let scheduled = PENDING_SCROLL.lock().ok().and_then(|mut pending| {
        let (_, scroll) = pending.as_ref()?;
        if !scroll.matches(url) {
            return None;
        }
        pending.take()
    });
    if let Some((ticket, scroll)) = scheduled {
        if current_ticket(ticket) {
            scroll.apply(view, ticket);
        }
    }
}

pub(in crate::network::browser) struct Scroll {
    url: Url,
    offset: [f64; 2],
}

impl Scroll {
    pub(in crate::network::browser) fn matches(&self, url: &Url) -> bool {
        &self.url == url
    }

    pub(in crate::network::browser) fn matches_text(&self, url: &str) -> bool {
        self.url.as_str() == url
    }

    pub(in crate::network::browser) fn offset(&self) -> [f64; 2] {
        self.offset
    }

    pub(in crate::network::browser) fn new(url: Url, offset: [f64; 2]) -> Self {
        Self { url, offset }
    }

    pub(in crate::network::browser) fn apply_native(
        &self,
        view: &WKWebView,
        mtm: MainThreadMarker,
    ) {
        let Ok(url) = serde_json::to_string(self.url.as_str()) else {
            return;
        };
        let [x, y] = self.offset;
        let script = format!(
            "if(location.href==={url})window.scrollTo({{left:{x},top:{y},behavior:'instant'}})"
        );
        // Only the isolated main-frame world, and only for the exact saved address.
        unsafe {
            view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&script),
                None,
                &WKContentWorld::defaultClientWorld(mtm),
                None,
            );
        }
    }

    fn apply(&self, view: &Webview, ticket: u64) {
        let scroll = Self::new(self.url.clone(), self.offset);
        let _ = view.with_webview(move |platform| {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            if current_ticket(ticket) {
                scroll.apply_native(unsafe { &*platform.inner().cast::<WKWebView>() }, mtm);
            }
        });
    }

    pub(in crate::network::browser) fn from_restart(
        target: &Url,
        offset: [f64; 2],
        dev: Option<&Url>,
    ) -> Option<Self> {
        restart_target(target.as_str(), dev)?;
        offset.iter().all(|value| value.is_finite()).then(|| Self {
            url: target.clone(),
            offset,
        })
    }
}

pub(in crate::network::browser) async fn current_scroll(
    view: &Webview,
    url: Url,
) -> Option<Scroll> {
    let generation = NAVIGATION_GENERATION.load(Ordering::SeqCst);
    // A dock action can checkpoint a settled page before the status poll
    // restores its position. Capture the pending offset instead of WebKit's zero.
    let pending = PENDING_SCROLL.lock().ok().and_then(|pending| {
        let (ticket, scroll) = pending.as_ref()?;
        (current_ticket(*ticket) && scroll.matches(&url)).then(|| scroll.offset())
    });
    let offset = match pending {
        Some(offset) => offset,
        None => read_scroll(view, &url).await?,
    };
    if generation != NAVIGATION_GENERATION.load(Ordering::SeqCst) {
        return None;
    }
    Some(Scroll { url, offset })
}

async fn read_scroll(view: &Webview, url: &Url) -> Option<[f64; 2]> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let expected = serde_json::to_string(url.as_str()).ok()?;
    let script = format!(
        "location.href==={expected} ? JSON.stringify([window.scrollX, window.scrollY]) : null"
    );
    viewport::with_view(view, move |native, mtm| {
        let pending = RefCell::new(Some(sender));
        let completion = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let value = if error.is_null() {
                unsafe { value.as_ref() }
                    .and_then(AnyObject::downcast_ref::<NSString>)
                    .and_then(|value| serde_json::from_str::<[f64; 2]>(&value.to_string()).ok())
            } else {
                None
            };
            if let Some(sender) = pending.borrow_mut().take() {
                let _ = sender.send(value);
            }
        });
        unsafe {
            native.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                &NSString::from_str(&script),
                None,
                &WKContentWorld::defaultClientWorld(mtm),
                Some(&completion),
            );
        }
        Ok(())
    })
    .await
    .ok()?;
    let value = tokio::time::timeout(Duration::from_millis(450), receiver)
        .await
        .ok()?
        .ok()??;
    value.iter().all(|value| value.is_finite()).then_some(value)
}
