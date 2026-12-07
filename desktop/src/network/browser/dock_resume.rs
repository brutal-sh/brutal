use std::{
    cell::RefCell,
    collections::HashMap,
    sync::{
        atomic::{AtomicU64, Ordering},
        LazyLock, Mutex,
    },
    time::Duration,
};

use block2::RcBlock;
use objc2::{runtime::AnyObject, MainThreadMarker};
use objc2_foundation::{NSData, NSError, NSString, NSURL};
use objc2_web_kit::{WKContentWorld, WKWebView};
use tauri::Webview;
use url::Url;

use super::{
    dock_history::{DockSetup, RestartHistory},
    policy, viewport, NAVIGATION_GENERATION,
};

const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;
const MAX_SNAPSHOTS: usize = 32;
const MAX_HISTORY_ITEMS: usize = 128;

static RESTORE_TICKET: AtomicU64 = AtomicU64::new(0);

static PENDING_SCROLL: Mutex<Option<(u64, Scroll)>> = Mutex::new(None);
static SNAPSHOTS: LazyLock<Mutex<HashMap<String, Snapshot>>> = LazyLock::new(Mutex::default);

pub(super) fn next_ticket() -> u64 {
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

pub(super) fn schedule_scroll(ticket: u64, scroll: Scroll) {
    if let Ok(mut pending) = PENDING_SCROLL.lock() {
        if current_ticket(ticket) {
            *pending = Some((ticket, scroll));
        }
    }
}

pub(super) fn navigation_started(url: &Url) {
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
pub(super) fn restore_scroll_when_ready(view: &Webview, location: &super::page_url::PageLocation) {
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

pub(super) struct Snapshot {
    state: Vec<u8>,
    pub(super) scroll: Scroll,
    pub(super) dock_setup: DockSetup,
    generation: u64,
}

pub(super) struct Scroll {
    url: Url,
    offset: [f64; 2],
}

impl Scroll {
    pub(super) fn matches(&self, url: &Url) -> bool {
        &self.url == url
    }

    pub(super) fn matches_text(&self, url: &str) -> bool {
        self.url.as_str() == url
    }

    pub(super) fn offset(&self) -> [f64; 2] {
        self.offset
    }

    pub(super) fn apply(&self, view: &Webview, ticket: u64) {
        let Ok(url) = serde_json::to_string(self.url.as_str()) else {
            return;
        };
        let [x, y] = self.offset;
        let script = format!(
            "if(location.href==={url})window.scrollTo({{left:{x},top:{y},behavior:'instant'}})"
        );
        let _ = view.with_webview(move |platform| {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            if current_ticket(ticket) {
                // Script runs in the isolated main-frame world on the WK main thread.
                unsafe {
                    let view = &*platform.inner().cast::<WKWebView>();
                    view.evaluateJavaScript_inFrame_inContentWorld_completionHandler(
                        &NSString::from_str(&script),
                        None,
                        &WKContentWorld::defaultClientWorld(mtm),
                        None,
                    );
                }
            }
        });
    }
}

pub(super) fn restart_target(input: &str, dev: Option<&Url>) -> Option<Url> {
    if input.len() > 2048 {
        return None;
    }
    let target = policy::preview_url(input, dev).ok()?;
    // A restart is a new request. Query strings and fragments can carry one-time
    // callbacks or credentials and are not eligible for automatic replay.
    (target.query().is_none() && target.fragment().is_none()).then_some(target)
}

pub(super) async fn current_scroll(view: &Webview, url: Url) -> Option<Scroll> {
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

pub(super) async fn restart_history(view: &Webview) -> Option<RestartHistory> {
    let generation = NAVIGATION_GENERATION.load(Ordering::SeqCst);
    let mut history = super::canvas_navigation::settled_dock_history(view)
        .await
        .ok()??;
    let url = Url::parse(&history.current().url).ok()?;
    let position = current_scroll(view, url).await?;
    if generation != NAVIGATION_GENERATION.load(Ordering::SeqCst) {
        return None;
    }
    history.update_scroll(position.offset);
    Some(history)
}

impl Scroll {
    pub(super) fn from_restart(target: &Url, offset: [f64; 2], dev: Option<&Url>) -> Option<Self> {
        restart_target(target.as_str(), dev)?;
        offset.iter().all(|value| value.is_finite()).then(|| Self {
            url: target.clone(),
            offset,
        })
    }
}

pub(super) fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

pub(super) fn forget(id: &str) -> Option<Snapshot> {
    SNAPSHOTS.lock().ok()?.remove(id)
}

fn allowed(url: &NSURL, dev: Option<&Url>) -> bool {
    url.absoluteString().is_some_and(|url| {
        let url = url.to_string();
        url == "about:blank" || policy::preview_url(&url, dev).is_ok()
    })
}

fn interaction_state(view: &WKWebView, dev: Option<&Url>) -> Option<Vec<u8>> {
    // Restoring an opaque WK session can populate Back and Forward. Inspect both
    // lists and the original URLs before ever retaining the opaque data.
    unsafe {
        let history = view.backForwardList();
        let back = history.backList();
        let forward = history.forwardList();
        let current = history.currentItem()?;
        if back.count() + forward.count() + 1 > MAX_HISTORY_ITEMS
            || !back
                .iter()
                .chain(forward.iter())
                .chain([current])
                .all(|item| allowed(&item.URL(), dev) && allowed(&item.initialURL(), dev))
        {
            return None;
        }
        let data = view.interactionState()?.downcast::<NSData>().ok()?;
        (data.len() <= MAX_SNAPSHOT_BYTES).then(|| data.to_vec())
    }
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

pub(super) async fn suspend(view: &Webview, id: &str, dev: Option<Url>) {
    forget(id);
    let generation = NAVIGATION_GENERATION.load(Ordering::SeqCst);
    let result = viewport::with_view(view, move |native, _| {
        if unsafe { native.isLoading() } {
            return Ok(None);
        }
        let url = unsafe { native.URL() }
            .and_then(|url| url.absoluteString())
            .and_then(|url| policy::preview_url(&url.to_string(), dev.as_ref()).ok());
        Ok(url.zip(interaction_state(native, dev.as_ref())))
    })
    .await;
    let Ok(Some((url, state))) = result else {
        return;
    };
    let Some(scroll) = current_scroll(view, url).await else {
        return;
    };
    let mut history = super::canvas_navigation::settled_dock_history(view)
        .await
        .ok()
        .flatten();
    if let Some(history) = &mut history {
        if scroll.matches_text(&history.current().url) {
            history.update_scroll(scroll.offset());
        }
    }
    let logical = super::canvas_navigation::dock_history_availability(view)
        .await
        .ok()
        .flatten()
        .is_some();
    let dock_setup = if logical {
        DockSetup {
            logical: history,
            archived_native: None,
        }
    } else {
        DockSetup {
            archived_native: history,
            logical: None,
        }
    };
    if generation != NAVIGATION_GENERATION.load(Ordering::SeqCst) {
        return;
    }
    if let Ok(mut snapshots) = SNAPSHOTS.lock() {
        if snapshots.len() == MAX_SNAPSHOTS {
            if let Some(oldest) = snapshots
                .iter()
                .min_by_key(|(_, snapshot)| snapshot.generation)
                .map(|(key, _)| key.clone())
            {
                snapshots.remove(&oldest);
            }
        }
        snapshots.insert(
            id.to_owned(),
            Snapshot {
                state,
                scroll,
                dock_setup,
                generation,
            },
        );
    }
}

impl Snapshot {
    pub(super) async fn restore_state(view: &Webview, state: Vec<u8>) -> Result<(), String> {
        viewport::with_view(view, move |view, _| {
            let data = NSData::with_bytes(&state);
            // The state was captured from a trusted WKWebView with validated routes.
            unsafe { view.setInteractionState(Some(data.as_ref())) };
            Ok(())
        })
        .await
    }

    pub(super) fn into_parts(self) -> (Vec<u8>, Scroll) {
        (self.state, self.scroll)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restart_targets_keep_only_plain_preview_routes() {
        let dev = Url::parse("http://localhost:1420").unwrap();
        assert_eq!(
            restart_target("http://127.0.0.1:61872/orchid/second", Some(&dev))
                .unwrap()
                .path(),
            "/orchid/second"
        );
        for input in [
            "https://example.com/callback?token=synthetic",
            "https://example.com/#synthetic",
            "https://user:synthetic@example.com/",
            "file:///tmp/test.html",
            "http://localhost:1420/",
        ] {
            assert!(restart_target(input, Some(&dev)).is_none(), "{input}");
        }
    }
}
