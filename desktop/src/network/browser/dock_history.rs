use objc2::rc::Retained;
use objc2_web_kit::{WKBackForwardListItem, WKNavigationType, WKWebView};
use std::collections::VecDeque;
use url::Url;

use super::dock_resume::{restart_target, Scroll};

const MAX_ENTRIES: usize = 32;

#[derive(Clone, serde::Deserialize, serde::Serialize)]
pub struct RestartHistory {
    pub entries: Vec<RestartEntry>,
    pub index: usize,
}

#[derive(Clone, serde::Deserialize, serde::Serialize)]
pub struct RestartEntry {
    pub url: String,
    pub offset: Option<[f64; 2]>,
}

impl RestartHistory {
    pub(super) fn validated(self, current: &Url, dev: Option<&Url>) -> Option<Self> {
        (self.entries.len() <= MAX_ENTRIES
            && self.entries.get(self.index)?.url == current.as_str()
            && self.entries.iter().all(|entry| {
                restart_target(&entry.url, dev).is_some_and(|url| url.as_str() == entry.url)
                    && entry
                        .offset
                        .is_none_or(|offset| offset.iter().all(|n| n.is_finite()))
            }))
        .then_some(self)
    }

    pub(super) fn current(&self) -> &RestartEntry {
        &self.entries[self.index]
    }

    pub(super) fn update_scroll(&mut self, offset: [f64; 2]) {
        self.entries[self.index].offset = Some(offset);
    }
}

struct LogicalHistory {
    history: RestartHistory,
    pending: Option<usize>,
}

impl LogicalHistory {
    fn destination(&mut self, back: bool) -> Option<RestartEntry> {
        let index = if back {
            self.history.index.checked_sub(1)?
        } else {
            self.history.index + 1
        };
        let entry = self.history.entries.get(index)?.clone();
        self.pending = Some(index);
        Some(entry)
    }

    fn committed(&mut self, entry: RestartEntry, kind: WKNavigationType) {
        if let Some(index) = self.pending.take() {
            if self.history.entries[index].url == entry.url {
                self.history.index = index;
                return;
            }
        }
        if self.history.current().url == entry.url {
            return;
        }
        if kind == WKNavigationType::BackForward {
            // In-page history requests can still use the real WebKit stack. Map a
            // unique adjacent entry without treating that request as a fresh visit.
            let index = self.history.index;
            let back = index
                .checked_sub(1)
                .filter(|i| self.history.entries[*i].url == entry.url);
            let forward = self
                .history
                .entries
                .get(index + 1)
                .filter(|next| next.url == entry.url)
                .map(|_| index + 1);
            if let (Some(next), None) | (None, Some(next)) = (back, forward) {
                self.history.index = next;
                return;
            }
        }
        self.history.entries.truncate(self.history.index + 1);
        self.history.entries.push(entry);
        if self.history.entries.len() > MAX_ENTRIES {
            self.history.entries.remove(0);
        }
        self.history.index = self.history.entries.len() - 1;
    }
}

#[derive(Clone, Default)]
pub(super) struct DockSetup {
    pub logical: Option<RestartHistory>,
    pub archived_native: Option<RestartHistory>,
}

#[derive(Default)]
pub(super) struct DockHistory {
    request: Option<(Option<Url>, WKNavigationType)>,
    visited: VecDeque<(Retained<WKBackForwardListItem>, RestartEntry)>,
    restored: Option<LogicalHistory>,
    archived_native: Option<RestartHistory>,
}

impl DockHistory {
    pub(super) fn new(setup: DockSetup) -> Self {
        Self {
            restored: setup.logical.map(|history| LogicalHistory {
                history,
                pending: None,
            }),
            archived_native: setup.archived_native,
            ..Self::default()
        }
    }

    pub(super) fn set_request(&mut self, url: Option<Url>, kind: WKNavigationType) {
        self.request = Some((url, kind));
    }

    pub(super) fn observe_commit(&mut self, view: &WKWebView) {
        let Some(item) = (unsafe { view.backForwardList().currentItem() }) else {
            return;
        };
        if let Some(history) = self.archived_native.take() {
            self.bind_native_items(view, history);
        }
        let request = self.request.take();
        let saw_request = request.is_some();
        let matching = request
            .and_then(|(url, kind)| url.map(|url| (url, kind)))
            .filter(|(url, _)| {
                unsafe { item.URL() }
                    .absoluteString()
                    .is_some_and(|native| native.to_string() == url.as_str())
            });
        let Some((url, kind)) = matching else {
            // WebKit can finish an in-process snapshot restore without an action
            // callback. Keep its known current entry only in that case.
            let restored_current = !saw_request
                && self.restored.as_ref().is_some_and(|restored| {
                    unsafe { item.URL() }
                        .absoluteString()
                        .is_some_and(|url| url.to_string() == restored.history.current().url)
                });
            if !restored_current {
                self.restored = None;
            }
            if saw_request {
                self.visited
                    .retain(|(old, _)| !std::ptr::eq(&**old, &*item));
            }
            return;
        };
        let entry = RestartEntry {
            url: url.into(),
            offset: None,
        };
        if let Some(restored) = &mut self.restored {
            restored.committed(entry.clone(), kind);
        }
        // A historical navigation is eligible only if we saw that very entry load
        // via GET. A history action alone is insufficient to identify a prior POST.
        if kind == WKNavigationType::BackForward {
            return;
        }
        self.visited
            .retain(|(old, _)| !std::ptr::eq(&**old, &*item));
        self.visited.push_back((item, entry));
        if self.visited.len() > MAX_ENTRIES {
            self.visited.pop_front();
        }
    }

    fn bind_native_items(&mut self, view: &WKWebView, history: RestartHistory) {
        let list = unsafe { view.backForwardList() };
        let Some(current) = (unsafe { list.currentItem() }) else {
            return;
        };
        let back = unsafe { list.backList() }.to_vec();
        let forward = unsafe { list.forwardList() }.to_vec();
        if back.len() < history.index || forward.len() + history.index + 1 < history.entries.len() {
            return;
        }
        let items = back
            .into_iter()
            .rev()
            .take(history.index)
            .collect::<Vec<_>>();
        let mut aligned = items
            .into_iter()
            .rev()
            .chain([current])
            .chain(forward)
            .zip(history.entries)
            .collect::<VecDeque<_>>();
        if aligned.iter().all(|(item, entry)| {
            unsafe { item.URL() }
                .absoluteString()
                .is_some_and(|url| url.to_string() == entry.url)
        }) {
            self.visited.append(&mut aligned);
        }
    }

    pub(super) fn availability(&self) -> Option<(bool, bool)> {
        let state = self.restored.as_ref()?;
        let index = state.history.index;
        Some((index > 0, index + 1 < state.history.entries.len()))
    }

    pub(super) fn cancel_step(&mut self) {
        if let Some(restored) = &mut self.restored {
            restored.pending = None;
        }
    }

    pub(super) fn destination(
        &mut self,
        view: &WKWebView,
        back: bool,
        current: Option<&Scroll>,
    ) -> Option<Option<RestartEntry>> {
        if let Some(current) = current {
            self.remember_scroll(view, current);
        }
        Some(self.restored.as_mut()?.destination(back))
    }

    fn remember_scroll(&mut self, view: &WKWebView, scroll: &Scroll) {
        if let Some(restored) = &mut self.restored {
            if scroll.matches_text(&restored.history.current().url) {
                restored.history.update_scroll(scroll.offset());
            }
            return;
        }
        // A native Back/Forward step leaves the current item in WebKit's list.
        // Keep its offset with that exact eligible item for the restart snapshot.
        let Some(current) = (unsafe { view.backForwardList().currentItem() }) else {
            return;
        };
        if let Some((_, entry)) = self.visited.iter_mut().find(|(seen, entry)| {
            std::ptr::eq(&**seen, &*current) && scroll.matches_text(&entry.url)
        }) {
            entry.offset = Some(scroll.offset());
        }
    }

    pub(super) fn snapshot(&self, view: &WKWebView) -> Option<RestartHistory> {
        let list = unsafe { view.backForwardList() };
        let current = unsafe { list.currentItem() }?;
        let native_url = unsafe { view.URL() }?.absoluteString()?.to_string();
        if let Some(restored) = &self.restored {
            return (restored.history.current().url == native_url)
                .then(|| restored.history.clone());
        }
        let lookup = |item: &WKBackForwardListItem| {
            self.visited
                .iter()
                .find(|(seen, _)| std::ptr::eq(&**seen, item))
                .map(|(_, entry)| entry.clone())
        };
        let back = unsafe { list.backList() };
        let forward = unsafe { list.forwardList() };
        let mut entries = back
            .to_vec()
            .into_iter()
            .rev()
            .map_while(|item| lookup(&item))
            .collect::<Vec<_>>();
        entries.reverse();
        let index = entries.len();
        let selected = lookup(&current)?;
        if selected.url != native_url {
            return None;
        }
        entries.push(selected);
        entries.extend(forward.iter().map_while(|item| lookup(&item)));
        Some(RestartHistory { entries, index })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, offset: Option<[f64; 2]>) -> RestartEntry {
        RestartEntry {
            url: format!("https://example.test/{name}"),
            offset,
        }
    }

    #[test]
    fn restored_steps_commit_only_matching_routes_and_new_visits_truncate_forward() {
        let first = entry("first", None);
        let second = entry("second", Some([0.0, 740.0]));
        let third = entry("third", None);
        let mut history = LogicalHistory {
            history: RestartHistory {
                entries: vec![first.clone(), second.clone()],
                index: 1,
            },
            pending: None,
        };
        assert_eq!(history.destination(true).unwrap().url, first.url);
        assert_eq!(history.history.index, 1);
        // A provisional failure/cancel keeps the current cursor and can be retried.
        history.pending = None;
        assert_eq!(history.destination(true).unwrap().url, first.url);
        history.committed(first, WKNavigationType::Other);
        assert_eq!(history.history.index, 0);
        let forward = history.destination(false).unwrap();
        assert_eq!(forward.url, second.url);
        assert_eq!(forward.offset, Some([0.0, 740.0]));
        history.pending = None;
        history.committed(third.clone(), WKNavigationType::LinkActivated);
        assert_eq!(history.history.current().url, third.url);
        assert!(history.destination(false).is_none());
        assert_eq!(history.history.entries.len(), 2);
    }

    #[test]
    fn restart_history_rechecks_target_cursor_and_every_route() {
        let first = entry("first", None);
        let second = entry("second", None);
        let current = Url::parse(&second.url).unwrap();
        let state = RestartHistory {
            entries: vec![first, second],
            index: 1,
        };
        assert!(state.clone().validated(&current, None).is_some());
        let mut disallowed = state.clone();
        disallowed.entries[0].url.push_str("?token=fake");
        assert!(disallowed.validated(&current, None).is_none());
        let mut wrong_index = state;
        wrong_index.index = 0;
        assert!(wrong_index.validated(&current, None).is_none());
    }
}
