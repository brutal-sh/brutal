use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyObject, NSObjectProtocol, ProtocolObject};
use objc2_app_kit::{NSButton, NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::{NSNotificationCenter, NSPoint};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

thread_local! {
    static TITLE_BAR_OBSERVER: RefCell<Option<TitleBarObserver>> = const { RefCell::new(None) };
}

struct TitleBarObserver {
    close: Weak<NSButton>,
    container: Weak<NSView>,
    observers: [Retained<ProtocolObject<dyn NSObjectProtocol>>; 2],
}

impl Drop for TitleBarObserver {
    fn drop(&mut self) {
        let center = NSNotificationCenter::defaultCenter();
        for observer in &self.observers {
            // These are the opaque tokens returned by this notification center.
            unsafe { center.removeObserver((**observer).as_ref()) };
        }
    }
}

pub fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn fit_initial_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let Ok(native) = window.ns_window() else {
        return;
    };
    // Tauri's setup callback runs on the main thread and owns this live window.
    let Some(native) = (unsafe { native.cast::<NSWindow>().as_ref() }) else {
        return;
    };
    let Some(screen) = native.screen() else {
        return;
    };
    let visible = screen.visibleFrame();
    let mut frame = native.frame();
    if frame.size.width <= visible.size.width && frame.size.height <= visible.size.height {
        return;
    }

    frame.size.width = frame.size.width.min(visible.size.width);
    frame.size.height = frame.size.height.min(visible.size.height);
    frame.origin.x = frame.origin.x.clamp(
        visible.origin.x,
        visible.origin.x + (visible.size.width - frame.size.width),
    );
    frame.origin.y = frame.origin.y.clamp(
        visible.origin.y,
        visible.origin.y + (visible.size.height - frame.size.height),
    );
    native.setFrame_display(frame, true);
}

pub fn position_main_window_controls(app: &tauri::AppHandle) {
    static QUEUED: AtomicBool = AtomicBool::new(false);
    if QUEUED.swap(true, Ordering::Relaxed) {
        return;
    }
    let app = app.clone();
    // AppKit can lay out the title bar during the window event. Apply our inset once it returns.
    dispatch2::DispatchQueue::main().exec_async(move || {
        QUEUED.store(false, Ordering::Relaxed);
        let Some(window) = app.get_window("main") else {
            return;
        };
        let Ok(native) = window.ns_window() else {
            return;
        };
        // The main queue owns this live NSWindow and all its views.
        if let Some(native) = unsafe { native.cast::<NSWindow>().as_ref() } {
            position_controls(&app, native);
        }
    });
}

fn position_controls(app: &tauri::AppHandle, window: &NSWindow) {
    const LEFT: f64 = 22.0;
    // WorkspaceView's title row is 56 points high, including the padding around the tab bar.
    const CENTER_FROM_TOP: f64 = 28.0;

    if window.styleMask().contains(NSWindowStyleMask::FullScreen) {
        return;
    }
    let (Some(close), Some(minimize), Some(zoom)) = (
        window.standardWindowButton(NSWindowButton::CloseButton),
        window.standardWindowButton(NSWindowButton::MiniaturizeButton),
        window.standardWindowButton(NSWindowButton::ZoomButton),
    ) else {
        return;
    };
    // These views are owned by the live window and only accessed on AppKit’s main queue.
    let Some(parent) = (unsafe { close.superview() }) else {
        return;
    };
    let Some(container) = (unsafe { parent.superview() }) else {
        return;
    };

    watch_title_bar(app, &close, &container);

    // Make room for the native buttons inside the overlay title bar. Preserve system spacing.
    let window_height = window.frame().size.height;
    let mut frame = container.frame();
    let spacing = minimize.frame().origin.x - close.frame().origin.x;
    frame.size.height = frame
        .size
        .height
        .max(CENTER_FROM_TOP + close.frame().size.height / 2.0);
    frame.origin.y = window_height - frame.size.height;
    if frame != container.frame() {
        container.setFrame(frame);
    }
    for (index, button) in [close, minimize, zoom].iter().enumerate() {
        let Some(parent) = (unsafe { button.superview() }) else {
            continue;
        };
        let frame = button.frame();
        let mut origin = parent.convertPoint_fromView(
            NSPoint::new(
                LEFT + index as f64 * spacing,
                window_height - CENTER_FROM_TOP,
            ),
            None,
        );
        origin.y -= frame.size.height / 2.0;
        if origin != frame.origin {
            button.setFrameOrigin(origin);
        }
    }
}

fn watch_title_bar(app: &tauri::AppHandle, close: &NSButton, container: &NSView) {
    TITLE_BAR_OBSERVER.with_borrow_mut(|current| {
        if current.as_ref().is_some_and(|observer| {
            observer
                .close
                .load()
                .as_deref()
                .is_some_and(|view| std::ptr::eq(view, close))
                && observer
                    .container
                    .load()
                    .as_deref()
                    .is_some_and(|view| std::ptr::eq(view, container))
        }) {
            return;
        }

        let app = app.clone();
        let restore = block2::RcBlock::new(move |_| position_main_window_controls(&app));
        let center = NSNotificationCenter::defaultCenter();
        let observe = |view: &AnyObject| {
            // Each sender is an AppKit view. The callback only queues work on the main thread.
            unsafe {
                center.addObserverForName_object_queue_usingBlock(
                    Some(objc2_app_kit::NSViewFrameDidChangeNotification),
                    Some(view),
                    None,
                    &restore,
                )
            }
        };
        *current = Some(TitleBarObserver {
            close: Weak::new(close),
            container: Weak::new(container),
            observers: [observe(close), observe(container)],
        });
        close.setPostsFrameChangedNotifications(true);
        container.setPostsFrameChangedNotifications(true);
    });
}
