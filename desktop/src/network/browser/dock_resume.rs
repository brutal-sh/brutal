mod scroll;
use objc2_foundation::{NSData, NSURL};
use objc2_web_kit::WKWebView;
pub(super) use scroll::*;
use std::{
    collections::HashMap,
    sync::{atomic::Ordering, LazyLock, Mutex},
};
use tauri::Webview;
use url::Url;

use super::{
    dock_history::{DockSetup, RestartHistory},
    policy, viewport, NAVIGATION_GENERATION,
};

const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;
const MAX_SNAPSHOTS: usize = 32;
const MAX_HISTORY_ITEMS: usize = 128;

static SNAPSHOTS: LazyLock<Mutex<HashMap<String, Snapshot>>> = LazyLock::new(Mutex::default);

pub(super) struct Snapshot {
    state: Vec<u8>,
    pub(super) scroll: Scroll,
    pub(super) dock_setup: DockSetup,
    generation: u64,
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
    history.update_scroll(position.offset());
    Some(history)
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

async fn snapshot_history(view: &Webview, scroll: &Scroll) -> DockSetup {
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
    if logical {
        DockSetup {
            logical: history,
            archived_native: None,
        }
    } else {
        DockSetup {
            archived_native: history,
            logical: None,
        }
    }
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
    let dock_setup = snapshot_history(view, &scroll).await;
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
