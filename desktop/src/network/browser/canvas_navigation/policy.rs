use super::*;

impl NavigationState {
    pub(super) fn record_request(&self, action: &WKNavigationAction) {
        if let Some(dock_history) = &self.dock_history {
            let request = unsafe { action.request() };
            if unsafe { action.targetFrame() }.is_some_and(|frame| unsafe { frame.isMainFrame() }) {
                let target = request
                    .HTTPMethod()
                    .filter(|method| method.to_string() == "GET")
                    .and_then(|_| request.URL())
                    .and_then(|url| url.absoluteString())
                    .and_then(|url| {
                        crate::network::browser::dock_resume::restart_target(
                            &url.to_string(),
                            self.editor_dev_url.as_ref(),
                        )
                    });
                dock_history
                    .borrow_mut()
                    .set_request(target, unsafe { action.navigationType() });
            }
        }
    }

    pub(super) fn open_command_link(
        &self,
        action: &WKNavigationAction,
        handler: &block2::Block<dyn Fn(WKNavigationActionPolicy)>,
    ) -> bool {
        if let Some(open_link) = &self.open_link {
            let command_link = unsafe {
                action.navigationType() == WKNavigationType::LinkActivated
                    && action
                        .modifierFlags()
                        .contains(NSEventModifierFlags::Command)
                    && !action.shouldPerformDownload()
            };
            if command_link {
                let url = unsafe { action.request().URL() }.and_then(|url| url.absoluteString());
                let target = url.and_then(|url| {
                    canvas_browser_target(
                        &url.to_string(),
                        self.editor_dev_url.as_ref(),
                        self.approved_origin.as_ref(),
                    )
                    .ok()
                });
                handler.call((WKNavigationActionPolicy::Cancel,));
                if let Some(target) = target {
                    open_link(target);
                }
                return true;
            }
        }
        false
    }
}

impl CanvasNavigation {
    pub(super) fn forward_response(
        &self,
        view: &WKWebView,
        response: &WKNavigationResponse,
        handler: &ResponseHandler,
    ) {
        let original = &self.ivars().original;
        if original.respondsToSelector(sel!(
            webView:decidePolicyForNavigationResponse:decisionHandler:
        )) {
            unsafe {
                original.webView_decidePolicyForNavigationResponse_decisionHandler(
                    view, response, handler,
                )
            };
        } else {
            handler.call((WKNavigationResponsePolicy::Allow,));
        }
    }

    pub(super) fn reject_response(&self, target: Option<Url>, handler: &ResponseHandler) {
        let state = self.ivars();
        state.navigation.borrow_mut().take();
        state.initial_scroll.take();
        state.failed.replace(target);
        (state.report)("failed");
        handler.call((WKNavigationResponsePolicy::Cancel,));
    }

    pub(super) fn check_worktree_response(
        &self,
        view: &WKWebView,
        response: &WKNavigationResponse,
        handler: &ResponseHandler,
        target: Url,
        (previews, session): (WorktreePreviews, String),
    ) {
        let revision = self.ivars().revision.load(Ordering::SeqCst);
        let decision = MainThreadBound::new(
            (
                self.retain(),
                view.retain(),
                response.retain(),
                handler.copy(),
            ),
            self.mtm(),
        );
        tauri::async_runtime::spawn(async move {
            let allowed = tauri::async_runtime::spawn_blocking(move || {
                previews.verify_listener(&session).is_ok()
            })
            .await
            .unwrap_or(false);
            run_on_main(move |mtm| {
                let (delegate, view, response, handler) = decision.into_inner(mtm);
                if delegate.ivars().revision.load(Ordering::SeqCst) != revision {
                    handler.call((WKNavigationResponsePolicy::Cancel,));
                } else if allowed {
                    delegate.forward_response(&view, &response, &handler);
                } else {
                    delegate.reject_response(Some(target), &handler);
                }
            });
        });
    }

    pub(super) fn matches(&self, navigation: Option<&WKNavigation>) -> bool {
        match (self.ivars().navigation.borrow().as_deref(), navigation) {
            (Some(current), Some(navigation)) => ptr::eq(current, navigation),
            (None, None) => true,
            _ => false,
        }
    }

    pub(super) fn failed(&self, navigation: Option<&WKNavigation>, error: &NSError) {
        if self.ivars().closing.get() || !self.matches(navigation) {
            return;
        }
        self.ivars().navigation.borrow_mut().take();
        self.ivars().initial_scroll.take();
        if &*error.domain() != unsafe { NSURLErrorDomain } || error.code() == NSURLErrorCancelled {
            return;
        }
        let target = error
            .userInfo()
            .objectForKey(unsafe { NSURLErrorFailingURLErrorKey })
            .and_then(|value| value.downcast::<NSURL>().ok())
            .and_then(|url| url.absoluteString())
            .and_then(|url| {
                canvas_browser_target(
                    &url.to_string(),
                    self.ivars().editor_dev_url.as_ref(),
                    self.ivars().approved_origin.as_ref(),
                )
                .ok()
            })
            .or_else(|| self.ivars().approved_target.clone());
        if let Some(target) = target {
            self.ivars().failed.replace(Some(target));
            (self.ivars().report)("failed");
        }
    }
}
