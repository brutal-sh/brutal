//! Documents on disk: `.fig` export and the recent files list.

#[cfg(target_os = "macos")]
mod artwork;
pub mod fig;
#[cfg(target_os = "macos")]
pub mod pen_assets;
#[cfg(target_os = "macos")]
pub mod pdf;
#[cfg(target_os = "macos")]
pub mod photoshop;
pub mod recent;
#[cfg(target_os = "macos")]
pub mod rename;
#[cfg(target_os = "macos")]
pub mod save;
