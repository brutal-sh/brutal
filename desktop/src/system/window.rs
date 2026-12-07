use objc2::rc::{Retained, Weak};
use objc2::runtime::{AnyObject, NSObjectProtocol, ProtocolObject};
use objc2_app_kit::{NSButton, NSView, NSWindow, NSWindowButton, NSWindowStyleMask};
use objc2_foundation::{NSNotificationCenter, NSPoint, NSRect, NSSize, NSString, NSURL};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

thread_local! {
    static TITLE_BAR_OBSERVER: RefCell<Option<TitleBarObserver>> = const { RefCell::new(None) };
    static DISPLAY_OBSERVER: RefCell<Option<NotificationObserver>> = const { RefCell::new(None) };
}

struct TitleBarObserver {
    close: Weak<NSButton>,
    container: Weak<NSView>,
    _observers: [NotificationObserver; 2],
}

struct NotificationObserver(Retained<ProtocolObject<dyn NSObjectProtocol>>);

impl Drop for NotificationObserver {
    fn drop(&mut self) {
        let center = NSNotificationCenter::defaultCenter();
        // This is the opaque token returned by this notification center.
        unsafe { center.removeObserver((*self.0).as_ref()) };
    }
}

pub fn show_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn fit_main_window_to_displays(app: &tauri::AppHandle) {
    fit_main_window(app);
    let app = app.clone();
    let on_display_change = block2::RcBlock::new(move |_| {
        let app = app.clone();
        // Allow AppKit to finish applying the new screen geometry before reading it.
        dispatch2::DispatchQueue::main().exec_async(move || fit_main_window(&app));
    });
    // AppKit posts this app-wide notification on the main thread.
    let observer = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(objc2_app_kit::NSApplicationDidChangeScreenParametersNotification),
            None,
            None,
            &on_display_change,
        )
    };
    DISPLAY_OBSERVER.with_borrow_mut(|current| *current = Some(NotificationObserver(observer)));
}

fn fit_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_window("main") else {
        return;
    };
    let Ok(native) = window.ns_window() else {
        return;
    };
    // Both setup and display reconfiguration access the live window on the main thread.
    let Some(native) = (unsafe { native.cast::<NSWindow>().as_ref() }) else {
        return;
    };
    if native.styleMask().contains(NSWindowStyleMask::FullScreen) || native.isMiniaturized() {
        return;
    }
    let Some(screen) = native.screen() else {
        return;
    };
    let visible = screen.visibleFrame();
    if visible.size.width <= 0.0 || visible.size.height <= 0.0 {
        return;
    }

    let current = native.frame();
    let fitted = frame_in_visible_bounds(current, visible, native.minSize());
    if fitted != current {
        native.setFrame_display(fitted, true);
    }
}

fn frame_in_visible_bounds(mut frame: NSRect, visible: NSRect, minimum: NSSize) -> NSRect {
    // Fit temporarily smaller desktops and restore the minimum when the space returns.
    frame.size.width = frame.size.width.max(minimum.width).min(visible.size.width);
    frame.size.height = frame
        .size
        .height
        .max(minimum.height)
        .min(visible.size.height);
    frame.origin.x = frame.origin.x.clamp(
        visible.origin.x,
        visible.origin.x + (visible.size.width - frame.size.width),
    );
    frame.origin.y = frame.origin.y.clamp(
        visible.origin.y,
        visible.origin.y + (visible.size.height - frame.size.height),
    );
    frame
}

#[tauri::command]
pub fn set_represented_document(window: tauri::Window, path: Option<String>) -> Result<(), String> {
    let path = path.filter(|path| std::path::Path::new(path).is_absolute() && !path.contains('\0'));
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let Ok(native) = target.ns_window() else {
                return;
            };
            // The live AppKit window is borrowed only on the main thread.
            if let Some(native) = unsafe { native.cast::<NSWindow>().as_ref() } {
                let url = path.as_deref().map(|path| {
                    NSURL::fileURLWithPath_isDirectory(&NSString::from_str(path), false)
                });
                native.setRepresentedURL(url.as_deref());
            }
        })
        .map_err(|error| error.to_string())
}

#[cfg(feature = "native-test")]
#[tauri::command]
pub async fn native_test_represented_document(
    window: tauri::Window,
) -> Result<Option<String>, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let path = target
                .ns_window()
                .map_err(|error| error.to_string())
                .and_then(|native| {
                    // AppKit still owns the live test window on this queue.
                    let native = unsafe { native.cast::<NSWindow>().as_ref() }
                        .ok_or("The native test window is missing.")?;
                    Ok(native
                        .representedURL()
                        .and_then(|url| url.path())
                        .map(|path| path.to_string()))
                });
            let _ = sender.send(path);
        })
        .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?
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
            NotificationObserver(unsafe {
                center.addObserverForName_object_queue_usingBlock(
                    Some(objc2_app_kit::NSViewFrameDidChangeNotification),
                    Some(view),
                    None,
                    &restore,
                )
            })
        };
        *current = Some(TitleBarObserver {
            close: Weak::new(close),
            container: Weak::new(container),
            _observers: [observe(close), observe(container)],
        });
        close.setPostsFrameChangedNotifications(true);
        container.setPostsFrameChangedNotifications(true);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fits_a_window_after_the_display_shrinks() {
        let visible = NSRect::new(NSPoint::new(-768.0, 40.0), NSSize::new(768.0, 520.0));
        let oversized = NSRect::new(NSPoint::new(-1024.0, 0.0), NSSize::new(1024.0, 768.0));
        let minimum = NSSize::new(560.0, 400.0);
        assert_eq!(
            frame_in_visible_bounds(oversized, visible, minimum),
            visible
        );

        let fitting = NSRect::new(NSPoint::new(-690.0, 56.0), minimum);
        assert_eq!(frame_in_visible_bounds(fitting, visible, minimum), fitting);

        let outside = NSRect::new(NSPoint::new(-130.0, 340.0), fitting.size);
        let moved = NSRect::new(NSPoint::new(-560.0, 160.0), fitting.size);
        assert_eq!(frame_in_visible_bounds(outside, visible, minimum), moved);

        let tiny_display = NSRect::new(fitting.origin, NSSize::new(520.0, 360.0));
        assert_eq!(
            frame_in_visible_bounds(fitting, tiny_display, minimum),
            tiny_display
        );
        assert_eq!(
            frame_in_visible_bounds(tiny_display, visible, minimum),
            fitting
        );
    }
}
