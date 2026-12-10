use super::*;

pub(in crate::network::browser) async fn attach(
    view: &Webview,
    editor: &Webview,
    session: &str,
    approved_target: Option<Url>,
) -> Result<(), String> {
    let app = editor.app_handle().clone();
    let editor_target = EventTarget::webview(editor.label().to_owned());
    let status_event = format!("canvas-browser-status:{session}");
    let link_event = format!("canvas-browser-link:{session}");
    let link_app = app.clone();
    let link_target = editor_target.clone();
    let worktree = approved_target.as_ref().map(|_| {
        (
            app.state::<WorktreePreviews>().inner().clone(),
            session.to_owned(),
        )
    });
    install(
        view,
        approved_target,
        worktree,
        None,
        move |status| {
            let _ = app.emit_to(editor_target.clone(), &status_event, status);
        },
        Some(move |target: Url| {
            let url: String = target.into();
            let _ = link_app.emit_to(link_target.clone(), &link_event, url);
        }),
    )
    .await
}

pub(in crate::network::browser) async fn restore_initial_viewport(
    view: &Webview,
    target: Url,
    zoom: f64,
    offset: [f64; 2],
) -> Result<(), String> {
    viewport::with_view(view, move |native, _| {
        let state = delegate(native)
            .ok_or("The canvas browser closed.")?
            .ivars();
        unsafe { native.setPageZoom(zoom) };
        if offset != [0.0, 0.0] {
            state
                .initial_scroll
                .replace(Some(Scroll::new(target, offset)));
        }
        Ok(())
    })
    .await
}

pub(in crate::network::browser) async fn observe_dock(
    view: &Webview,
    setup: DockSetup,
) -> Result<(), String> {
    install(view, None, None, Some(setup), |_| {}, None::<fn(Url)>).await
}

pub(in crate::network::browser) async fn constrain_popup(
    view: &Webview,
    target: Url,
) -> Result<(), String> {
    install(view, Some(target), None, None, |_| {}, None::<fn(Url)>).await
}

async fn install(
    view: &Webview,
    approved_target: Option<Url>,
    worktree: Option<(WorktreePreviews, String)>,
    dock_history: Option<DockSetup>,
    report: impl Fn(&'static str) + Send + 'static,
    open_link: Option<impl Fn(Url) + Send + 'static>,
) -> Result<(), String> {
    let approved_origin = approved_target.as_ref().map(Url::origin);
    let editor_dev_url = view.app_handle().config().build.dev_url.clone();
    viewport::with_view(view, move |native, mtm| {
        let original = unsafe { native.navigationDelegate() }
            .ok_or("The browser navigation delegate is unavailable.")?;
        let dock_history = dock_history.map(|setup| RefCell::new(DockHistory::new(setup)));
        let delegate = mtm.alloc::<CanvasNavigation>().set_ivars(NavigationState {
            original,
            navigation: RefCell::new(None),
            revision: Arc::default(),
            sidebar_revision: Arc::default(),
            closing: Cell::new(false),
            close_committed: RefCell::new(None),
            failed: RefCell::new(None),
            committed_page_ready: Cell::new(false),
            initial_scroll: RefCell::new(None),
            dock_history,
            playback_suspended: Cell::new(false),
            editor_dev_url,
            approved_origin,
            approved_target,
            worktree,
            report: Box::new(report),
            open_link: open_link.map(|route| Box::new(route) as Box<dyn Fn(Url)>),
        });
        let delegate: Retained<CanvasNavigation> = unsafe { msg_send![super(delegate), init] };
        // WKWebView's delegate property is weak. This view alone retains the wrapper.
        unsafe {
            ffi::objc_setAssociatedObject(
                ptr::from_ref(native).cast_mut().cast(),
                ptr::from_ref(&DELEGATE_KEY).cast(),
                Retained::as_ptr(&delegate).cast_mut().cast(),
                ffi::OBJC_ASSOCIATION_RETAIN_NONATOMIC,
            );
            native.setNavigationDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        }
        Ok(())
    })
    .await
}

pub(in crate::network::browser) fn set_playback_suspended(view: &WKWebView, suspended: bool) {
    let Some(owner) = delegate(view) else {
        return;
    };
    // Balance WebKit's interruption calls even when the view remains hidden.
    if owner.ivars().playback_suspended.replace(suspended) != suspended {
        unsafe { view.setAllMediaPlaybackSuspended_completionHandler(suspended, None) };
    }
}

pub(in crate::network::browser) async fn retire(view: &Webview) -> Result<(), String> {
    let (committed, completion) = oneshot::channel();
    viewport::with_view(view, move |native, _| {
        let state = delegate(native)
            .ok_or("The browser navigation delegate is unavailable.")?
            .ivars();
        state.closing.set(true);
        state.revision.fetch_add(1, Ordering::SeqCst);
        state.sidebar_revision.fetch_add(1, Ordering::SeqCst);
        state.close_committed.replace(Some(committed));
        native.setHidden(true);
        // A detached WKWebView can retain its page and active connections until app exit.
        // Commit empty app-owned content before asking the runtime to drop the child.
        unsafe {
            native.setUIDelegate(None);
            native.stopLoading();
            native.loadHTMLString_baseURL(ns_string!("<!doctype html>"), None)
        }
        .ok_or("The browser page could not be retired.")?;
        Ok(())
    })
    .await?;
    tokio::time::timeout(std::time::Duration::from_secs(1), completion)
        .await
        .map_err(|_| "The browser did not retire its page in time.")?
        .map_err(|_| "The browser closed before retiring its page.".to_owned())
}
