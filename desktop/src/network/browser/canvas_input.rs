//! Observe interaction with canvas browsers and handle Escape before the page receives it.

use block2::RcBlock;
use objc2::{
    rc::{Retained, Weak},
    runtime::AnyObject,
    MainThreadMarker,
};
use objc2_app_kit::{NSEvent, NSEventMask, NSEventModifierFlags, NSEventType, NSView, NSWindow};
use objc2_web_kit::WKWebView;
use std::{cell::RefCell, ptr, rc::Rc};
use tauri::{Emitter, EventTarget, Manager, Webview};

use super::{picker, viewport};

const ESCAPE_KEY_CODE: u16 = 53;

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
enum Input {
    Focused,
    Clicked,
    PickerCancelled { token: String },
    FocusReturned,
}

struct Child {
    view: Weak<WKWebView>,
    drag: Option<String>,
    report: Rc<dyn Fn(Input)>,
}

#[derive(Default)]
struct CanvasInput {
    editor: Option<Weak<WKWebView>>,
    children: Vec<Child>,
    monitor: Option<Retained<AnyObject>>,
    swallowed_key: Option<Weak<NSWindow>>,
    pressed_browser: Option<Weak<WKWebView>>,
}

thread_local! {
    static INPUT: RefCell<CanvasInput> = RefCell::default();
}

/// The application-local monitor only claims plain Escape in a registered, visible canvas child.
fn handle_escape(event: &NSEvent) -> bool {
    let Some(mtm) = MainThreadMarker::new() else {
        return false;
    };
    if event.keyCode() != ESCAPE_KEY_CODE {
        return false;
    }
    let Some(window) = event.window(mtm) else {
        return false;
    };
    let change = INPUT.with_borrow_mut(|input| {
        let held = input
            .swallowed_key
            .as_ref()
            .and_then(Weak::load)
            .is_some_and(|held| ptr::eq(&*held, &*window));
        if event.r#type() == NSEventType::KeyUp {
            if held {
                input.swallowed_key = None;
            }
            return (held, None);
        }
        if held && event.isARepeat() {
            return (true, None);
        }
        let modifiers = NSEventModifierFlags::Shift
            | NSEventModifierFlags::Control
            | NSEventModifierFlags::Option
            | NSEventModifierFlags::Command
            | NSEventModifierFlags::Function;
        if event.modifierFlags().intersects(modifiers) || window.attachedSheet().is_some() {
            return (false, None);
        }
        let Some(responder) = window
            .firstResponder()
            .and_then(|responder| responder.downcast::<NSView>().ok())
        else {
            return (false, None);
        };
        let Some((child, view)) = input.children.iter_mut().find_map(|child| {
            let view = child.view.load()?;
            (!view.isHiddenOrHasHiddenAncestor() && responder.isDescendantOf(&view))
                .then_some((child, view))
        }) else {
            return (false, None);
        };
        if event.isARepeat() {
            return (true, None);
        }
        let editor = input.editor.as_ref().and_then(Weak::load);
        input.swallowed_key = Some(Weak::new(&window));
        (
            true,
            Some((view, editor, child.drag.take(), child.report.clone())),
        )
    });
    if let Some((view, editor, drag, report)) = change.1 {
        if let Some(token) = drag {
            picker::cancel_canvas_drag(&view, mtm, &token, None::<fn()>);
            report(Input::PickerCancelled { token });
        } else {
            cancel_picked_siblings(&window, &view, mtm);
            if focus_editor(&window, editor.as_deref()) {
                report(Input::FocusReturned);
            }
        }
    }
    change.0
}

fn pointer_hit(window: &NSWindow, event: &NSEvent) -> Option<Retained<NSView>> {
    let content = window.contentView()?;
    // AppKit hitTest uses superview coordinates. Events report window coordinates.
    let parent = unsafe { content.superview() }?;
    content.hitTest(parent.convertPoint_fromView(event.locationInWindow(), None))
}

fn inside_browser(hit: &NSView, browser: &WKWebView) -> bool {
    let browser: &NSView = browser;
    ptr::eq(hit, browser) || hit.isDescendantOf(browser)
}

fn plain_pointer(event: &NSEvent) -> bool {
    !event.modifierFlags().intersects(
        NSEventModifierFlags::Shift
            | NSEventModifierFlags::Control
            | NSEventModifierFlags::Option
            | NSEventModifierFlags::Command
            | NSEventModifierFlags::Function,
    )
}

fn remember_browser_press(event: &NSEvent) {
    let target = MainThreadMarker::new()
        .and_then(|mtm| event.window(mtm))
        .filter(|window| window.attachedSheet().is_none())
        .filter(|_| plain_pointer(event))
        .and_then(|window| pointer_hit(&window, event));
    INPUT.with_borrow_mut(|input| {
        input.pressed_browser = target.and_then(|target| {
            input.children.iter().find_map(|child| {
                let view = child.view.load()?;
                (child.drag.is_none() && inside_browser(&target, &view))
                    .then(|| Weak::<WKWebView>::new(&view))
            })
        });
    });
}

fn report_focused_browser(event: &NSEvent) {
    let pressed =
        INPUT.with_borrow_mut(|input| input.pressed_browser.take().and_then(|view| view.load()));
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Some(window) = event
        .window(mtm)
        .filter(|window| window.attachedSheet().is_none())
    else {
        return;
    };
    let clicked = pressed
        .filter(|_| plain_pointer(event))
        .filter(|view| pointer_hit(&window, event).is_some_and(|hit| inside_browser(&hit, view)));
    let responder = window
        .firstResponder()
        .and_then(|responder| responder.downcast::<NSView>().ok());
    let (focused, activation) = INPUT.with_borrow(|input| {
        let focused = input.children.iter().find_map(|child| {
            let view = child.view.load()?;
            (!view.isHiddenOrHasHiddenAncestor()
                && responder
                    .as_ref()
                    .is_some_and(|responder| responder.isDescendantOf(&view)))
            .then(|| child.report.clone())
        });
        let activation = clicked.as_ref().and_then(|clicked| {
            input.children.iter().find_map(|child| {
                let view = child.view.load()?;
                (child.drag.is_none() && ptr::eq(&**clicked, &*view)).then(|| child.report.clone())
            })
        });
        (focused, activation)
    });
    if let Some(report) = focused {
        report(Input::Focused);
    }
    if let Some(report) = activation {
        report(Input::Clicked);
    }
}

fn cancel_picked_siblings(window: &NSWindow, origin: &WKWebView, mtm: MainThreadMarker) {
    let siblings: Vec<_> = INPUT.with_borrow(|input| {
        input
            .children
            .iter()
            .filter_map(|child| {
                let token = child.drag.as_ref()?;
                let view = child.view.load()?;
                (!ptr::eq(&*view, origin)
                    && !view.isHiddenOrHasHiddenAncestor()
                    && view.window().is_some_and(|owner| ptr::eq(&*owner, window)))
                .then(|| (view, token.clone()))
            })
            .collect()
    });
    for (view, token) in siblings {
        let sibling = Weak::<WKWebView>::new(&view);
        let current_token = token.clone();
        picker::cancel_canvas_drag(
            &view,
            mtm,
            &token,
            Some(move || {
                let Some(sibling) = sibling.load() else {
                    return;
                };
                let report = INPUT.with_borrow_mut(|input| {
                    let child = input.children.iter_mut().find(|child| {
                        child.drag.as_ref() == Some(&current_token)
                            && child
                                .view
                                .load()
                                .is_some_and(|view| ptr::eq(&*view, &*sibling))
                    })?;
                    child.drag = None;
                    Some(child.report.clone())
                });
                if let Some(report) = report {
                    report(Input::PickerCancelled {
                        token: current_token.clone(),
                    });
                }
            }),
        );
    }
}

fn focus_editor(window: &NSWindow, editor: Option<&WKWebView>) -> bool {
    editor.is_some_and(|editor| {
        editor
            .window()
            .is_some_and(|owner| ptr::eq(&*owner, window))
            && window.makeFirstResponder(Some(editor))
    })
}

pub(super) async fn attach(view: &Webview, editor: &Webview, session: &str) -> Result<(), String> {
    viewport::with_view(editor, |editor, _| {
        INPUT.with_borrow_mut(|input| input.editor = Some(Weak::new(editor)));
        Ok(())
    })
    .await?;
    let app = editor.app_handle().clone();
    let editor_target = EventTarget::webview(editor.label().to_owned());
    let event = format!("canvas-browser-input:{session}");
    viewport::with_view(view, move |view, _| {
        INPUT.with_borrow_mut(|input| {
            if input.monitor.is_none() {
                let handler = RcBlock::new(move |event: ptr::NonNull<NSEvent>| {
                    // AppKit runs the block on the main thread with a live event.
                    let native = unsafe { event.as_ref() };
                    match native.r#type() {
                        NSEventType::LeftMouseDown => remember_browser_press(native),
                        NSEventType::LeftMouseDragged => {
                            INPUT.with_borrow_mut(|input| input.pressed_browser = None);
                        }
                        NSEventType::LeftMouseUp => report_focused_browser(native),
                        _ if handle_escape(native) => return ptr::null_mut(),
                        _ => {}
                    }
                    event.as_ptr()
                });
                input.monitor = unsafe {
                    NSEvent::addLocalMonitorForEventsMatchingMask_handler(
                        NSEventMask::KeyDown
                            | NSEventMask::KeyUp
                            | NSEventMask::LeftMouseDown
                            | NSEventMask::LeftMouseDragged
                            | NSEventMask::LeftMouseUp,
                        &handler,
                    )
                };
                if input.monitor.is_none() {
                    return Err("The browser keyboard controls are unavailable.".into());
                }
            }
            input.children.push(Child {
                view: Weak::new(view),
                drag: None,
                report: Rc::new(move |payload| {
                    let _ = app.emit_to(editor_target.clone(), &event, payload);
                }),
            });
            Ok(())
        })
    })
    .await
}

pub(super) async fn detach(view: &Webview) -> Result<(), String> {
    viewport::with_view(view, |view, _| {
        let monitor = INPUT.with_borrow_mut(|input| {
            if input
                .pressed_browser
                .as_ref()
                .and_then(Weak::load)
                .is_some_and(|pressed| ptr::eq(&*pressed, view))
            {
                input.pressed_browser = None;
            }
            input.children.retain(|child| {
                child
                    .view
                    .load()
                    .is_some_and(|other| !ptr::eq(&*other, view))
            });
            if input.children.is_empty() {
                input.editor = None;
                input.swallowed_key = None;
                input.pressed_browser = None;
                input.monitor.take()
            } else {
                None
            }
        });
        if let Some(monitor) = monitor {
            unsafe { NSEvent::removeMonitor(&monitor) };
        }
        Ok(())
    })
    .await
}

#[derive(Clone, Copy)]
pub(super) enum Drag {
    Arm,
    Check,
    Clear,
    Extracted,
}

pub(super) async fn drag(view: &Webview, token: &str, action: Drag) -> Result<(), String> {
    let token = token.to_owned();
    viewport::with_view(view, move |view, _| {
        let editor = INPUT.with_borrow_mut(|input| {
            let child = input
                .children
                .iter_mut()
                .find(|child| {
                    child
                        .view
                        .load()
                        .is_some_and(|other| ptr::eq(&*other, view))
                })
                .ok_or_else(|| "The canvas browser closed.".to_owned())?;
            match action {
                Drag::Arm => child.drag = Some(token),
                Drag::Check | Drag::Extracted if child.drag.as_ref() != Some(&token) => {
                    return Err("The browser element drag ended.".to_owned());
                }
                Drag::Clear if child.drag.as_ref() == Some(&token) => child.drag = None,
                Drag::Extracted => return Ok(input.editor.as_ref().and_then(Weak::load)),
                Drag::Check | Drag::Clear => {}
            }
            Ok(None)
        })?;
        if let (Some(editor), Some(window)) = (editor, view.window()) {
            let focused = window
                .firstResponder()
                .and_then(|responder| responder.downcast::<NSView>().ok())
                .is_some_and(|responder| responder.isDescendantOf(view));
            if focused {
                focus_editor(&window, Some(&editor));
            }
        }
        Ok(())
    })
    .await
}

/// A new main frame no longer owns the previous page's picker.
pub(super) fn navigation_started(view: &WKWebView) {
    let cancelled = INPUT.with_borrow_mut(|input| {
        let child = input.children.iter_mut().find(|child| {
            child
                .view
                .load()
                .is_some_and(|other| ptr::eq(&*other, view))
        })?;
        Some((child.drag.take()?, child.report.clone()))
    });
    if let Some((token, report)) = cancelled {
        if let Some(mtm) = MainThreadMarker::new() {
            picker::cancel_canvas_drag(view, mtm, &token, None::<fn()>);
        }
        report(Input::PickerCancelled { token });
    }
}
